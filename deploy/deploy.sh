#!/usr/bin/env bash
# Deploy da API na VPS com backup prévio, healthcheck e rollback automático.
# Uso (na VPS, a partir da raiz do repo, ex. ~/todocontrole):
#   ./deploy/deploy.sh "$(git rev-parse --short HEAD)"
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

PREV_TAG=""
[ -f "$LAST_GOOD_FILE" ] && PREV_TAG="$(tr -d '[:space:]' < "$LAST_GOOD_FILE")"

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
if docker volume inspect todocontrole-data > /dev/null 2>&1; then
  log "backup: $BACKUP_SCRIPT"
  sudo "$BACKUP_SCRIPT"
else
  log "volume ainda não existe (primeiro deploy); pulando backup"
fi

# 2. build com a tag do commit + latest
log "build $IMAGE_REPO:$NEW_TAG"
IMAGE_TAG="$NEW_TAG" compose build
docker tag "$IMAGE_REPO:$NEW_TAG" "$IMAGE_REPO:latest"

# 3. sobe e espera healthy
log "subindo $NEW_TAG"
IMAGE_TAG="$NEW_TAG" compose up -d --no-build "$SERVICE"
if ! wait_healthy; then
  log "ERRO: $NEW_TAG não ficou healthy em ${HEALTH_TIMEOUT}s"
  docker logs --tail 50 "$CONTAINER" >&2 || true
  if [ -n "$PREV_TAG" ] && docker image inspect "$IMAGE_REPO:$PREV_TAG" > /dev/null 2>&1; then
    log "rollback para $PREV_TAG"
    docker tag "$IMAGE_REPO:$PREV_TAG" "$IMAGE_REPO:latest"
    IMAGE_TAG="$PREV_TAG" compose up -d --no-build "$SERVICE"
    if wait_healthy; then
      log "rollback ok ($PREV_TAG). Se o esquema mudou, restaure o backup."
    else
      log "ERRO: rollback para $PREV_TAG também não ficou healthy"
    fi
  else
    log "sem tag anterior válida em $LAST_GOOD_FILE; rollback impossível"
  fi
  exit 1
fi

# 4. sucesso: registra tag e limpa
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
