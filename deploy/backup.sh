#!/usr/bin/env bash
# Backup diário do SQLite com a API no ar (sqlite3 .backup), retendo 14 cópias.
# Cron do host:  15 3 * * * /opt/todocontrole/deploy/backup.sh >> /var/log/todocontrole-backup.log 2>&1
# Requer: sudo apt-get install -y sqlite3   (rodar como root para ler o volume Docker)
set -euo pipefail

# opcional: HEALTHCHECK_PING_URL=https://hc-ping.com/<uuid>  (arquivo root:root 600)
if [ -f /etc/todocontrole-backup.env ]; then
  # shellcheck disable=SC1091
  . /etc/todocontrole-backup.env
fi

VOLUME_NAME="${VOLUME_NAME:-todocontrole-data}"
DB_FILE="${DB_FILE:-todocontrole.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/todocontrole}"
KEEP="${KEEP:-14}"

SRC_DIR="$(docker volume inspect -f '{{ .Mountpoint }}' "$VOLUME_NAME")"
SRC="$SRC_DIR/$DB_FILE"
[ -f "$SRC" ] || { echo "banco não encontrado: $SRC" >&2; exit 1; }

umask 077
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$BACKUP_DIR/todocontrole-$STAMP.db"

sqlite3 "$SRC" ".backup '$DEST'"
if [ "$(sqlite3 "$DEST" 'PRAGMA integrity_check;')" != "ok" ]; then
  echo "integrity_check falhou: $DEST" >&2
  exit 1
fi
gzip -9 "$DEST"

# confere o arquivo final: descompacta numa cópia temporária e roda integrity_check
TMP_CHECK="$(mktemp "${TMPDIR:-/tmp}/todocontrole-check.XXXXXX")"
trap 'rm -f "$TMP_CHECK"' EXIT
gunzip -c "$DEST.gz" > "$TMP_CHECK"
if [ "$(sqlite3 "$TMP_CHECK" 'PRAGMA integrity_check;')" != "ok" ]; then
  echo "integrity_check do .gz falhou: $DEST.gz" >&2
  exit 1
fi
rm -f "$TMP_CHECK"

# mantém só as $KEEP mais recentes
ls -1t "$BACKUP_DIR"/todocontrole-*.db.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f --

echo "$(date -Is) backup ok: $DEST.gz"

if [ -n "${HEALTHCHECK_PING_URL:-}" ]; then
  curl -fsS -m 10 "$HEALTHCHECK_PING_URL" > /dev/null || echo "aviso: ping de monitoramento falhou" >&2
fi
