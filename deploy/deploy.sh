#!/usr/bin/env bash
# Deploy da API na VPS com backup prévio, healthcheck e rollback automático.
# Uso na VPS, a partir da raiz do checkout:
#   bash deploy/deploy.sh "$(git rev-parse --short HEAD)"
set -euo pipefail

if [ $# -ne 1 ] || ! [[ "$1" =~ ^[0-9a-f]{7,40}$ ]]; then
  echo "uso: $0 <sha-curto>" >&2
  exit 2
fi
NEW_TAG="$1"

cd "$(dirname "$0")/.."
COMPOSE_FILE="deploy/docker-compose.yml"
SERVICE="todocontrole-api"
CONTAINER="todocontrole-api"
IMAGE_REPO="todocontrole-api"
DATA_VOLUME="todocontrole-data"
LAST_GOOD_FILE="deploy/.last-good-tag"
BACKUP_SCRIPT="${BACKUP_SCRIPT:-/opt/todocontrole/deploy/backup.sh}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-60}"
KEEP_IMAGES="${KEEP_IMAGES:-3}"

log() { echo "$(date -Is) [deploy] $*"; }

compose() { docker compose -f "$COMPOSE_FILE" "$@"; }

wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) status
  while [ "$SECONDS" -lt "$deadline" ]; do
    status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$CONTAINER" 2>/dev/null || echo missing)"
    case "$status" in
      healthy) return 0 ;;
      unhealthy) return 1 ;;
    esac
    sleep 2
  done
  return 1
}

# O SQLite Online Backup inclui o WAL sem parar a API. Só o processo que
# copia o banco recebe o volume de origem, sempre em modo somente leitura.
check_rollback() (
  local scratch="todocontrole-rollback-check-$$-$RANDOM-$RANDOM"
  local -a sandbox=(--network none --read-only --tmpfs /tmp --cap-drop ALL
                    --security-opt no-new-privileges
                    --mount "type=volume,src=$scratch,dst=/data")
  local probe="deploy/rollback-probe.cjs"
  docker volume create "$scratch" > /dev/null || exit 1
  trap 'docker volume rm "$scratch" > /dev/null || log "AVISO: falha ao remover $scratch"' EXIT

  docker run --rm "${sandbox[@]}" -i \
    --mount "type=volume,src=$DATA_VOLUME,dst=/source,readonly" \
    "$PREV_IMAGE" node - snapshot /source/todocontrole.db /data/todocontrole.db < "$probe" || exit 1
  docker run --rm "${sandbox[@]}" -i \
    "$IMAGE_REPO:$NEW_TAG" node - candidate /data/todocontrole.db "$scratch" "$HEALTH_TIMEOUT" < "$probe" || exit 1
  docker run --rm "${sandbox[@]}" -i \
    "$PREV_IMAGE" node - previous /data/todocontrole.db "$scratch" "$HEALTH_TIMEOUT" < "$probe"
)

PREV_TAG=""
[ -f "$LAST_GOOD_FILE" ] && PREV_TAG="$(tr -d '[:space:]' < "$LAST_GOOD_FILE")"
PREV_IMAGE=""
if [[ "$PREV_TAG" =~ ^[0-9a-f]{7,40}$ ]]; then
  PREV_IMAGE="$(docker image inspect -f '{{.Id}}' "$IMAGE_REPO:$PREV_TAG" 2>/dev/null || true)"
fi
if [ -z "$PREV_IMAGE" ]; then
  PREV_TAG=latest
  PREV_IMAGE="$(docker inspect -f '{{.Image}}' "$CONTAINER" 2>/dev/null || true)"
fi

# 0. reinstala o backup.sh usado pelo cron (idempotente; só copia se mudou)
if ! cmp -s deploy/backup.sh "$BACKUP_SCRIPT"; then
  if sudo -n true 2>/dev/null; then
    log "instalando deploy/backup.sh em $BACKUP_SCRIPT"
    sudo -n install -D -m 755 deploy/backup.sh "$BACKUP_SCRIPT"
  else
    log "AVISO: $BACKUP_SCRIPT difere do repo e sudo -n indisponível; rode: sudo install -D -m 755 deploy/backup.sh $BACKUP_SCRIPT"
  fi
fi

# 1. backup antes de qualquer mudança (migrações só avançam)
HAS_DATA=false
if docker volume inspect "$DATA_VOLUME" > /dev/null 2>&1; then
  HAS_DATA=true
  if [ -z "$PREV_IMAGE" ]; then
    log "ERRO: volume existente sem imagem anterior identificável para testar o rollback"
    exit 1
  fi
  log "backup: $BACKUP_SCRIPT"
  sudo "$BACKUP_SCRIPT"
else
  log "volume ainda não existe (primeiro deploy); pulando backup"
fi

# 2. build com a tag do commit e ensaio de rollback em uma cópia descartável.
if [ "$NEW_TAG" = "$PREV_TAG" ] && [ -n "$PREV_IMAGE" ]; then
  log "reutilizando a imagem já validada $IMAGE_REPO:$NEW_TAG"
else
  log "build $IMAGE_REPO:$NEW_TAG"
  IMAGE_TAG="$NEW_TAG" compose build
fi
if "$HAS_DATA"; then
  log "testando migração e rollback em cópia descartável"
  if ! check_rollback; then
    log "ERRO: ensaio de rollback falhou; API atual permanece em serviço"
    exit 1
  fi
fi

# 3. sobe e espera healthy
log "subindo $NEW_TAG"
deploy_ok=false
if IMAGE_TAG="$NEW_TAG" compose up -d --no-build "$SERVICE"; then
  if wait_healthy; then
    deploy_ok=true
  else
    log "ERRO: $NEW_TAG não ficou healthy em ${HEALTH_TIMEOUT}s"
  fi
else
  log "ERRO: compose up falhou para $NEW_TAG"
fi
if [ "$deploy_ok" = false ]; then
  docker logs --tail 50 "$CONTAINER" >&2 || true
  if [ -n "$PREV_IMAGE" ]; then
    log "rollback para $PREV_TAG"
    if docker tag "$PREV_IMAGE" "$IMAGE_REPO:$PREV_TAG" &&
      IMAGE_TAG="$PREV_TAG" compose up -d --no-build "$SERVICE" &&
      wait_healthy; then
      log "rollback ok ($PREV_TAG); banco ativo preservado"
    else
      log "ERRO: rollback para $PREV_TAG falhou; banco ativo preservado para diagnóstico"
    fi
  else
    log "sem tag anterior válida em $LAST_GOOD_FILE; rollback impossível"
  fi
  exit 1
fi

# 4. sucesso: registra tag e limpa
docker tag "$IMAGE_REPO:$NEW_TAG" "$IMAGE_REPO:latest"
echo "$NEW_TAG" > "$LAST_GOOD_FILE"
log "deploy ok: $NEW_TAG"

# remove imagens antigas mantendo as $KEEP_IMAGES mais recentes (nunca a atual/anterior)
docker image ls "$IMAGE_REPO" --format '{{.CreatedAt}}\t{{.Tag}}' \
  | { grep -v -E $'\t(latest|<none>)$' || true; } \
  | sort -r \
  | cut -f2 \
  | tail -n +"$((KEEP_IMAGES + 1))" \
  | while read -r tag; do
      if [ "$tag" = "$NEW_TAG" ] || [ "$tag" = "$PREV_TAG" ]; then continue; fi
      log "removendo imagem antiga $IMAGE_REPO:$tag"
      docker image rm "$IMAGE_REPO:$tag" > /dev/null || true
    done

docker builder prune -af --filter until=168h > /dev/null || true
log "limpeza concluída"
