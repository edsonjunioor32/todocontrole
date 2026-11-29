#!/usr/bin/env bash
# Backup diário do SQLite com a API no ar (sqlite3 .backup), retendo 14 cópias.
# Cron do host:  15 3 * * * /opt/todocontrole/deploy/backup.sh >> /var/log/todocontrole-backup.log 2>&1
# Requer: sudo apt-get install -y sqlite3   (rodar como root para ler o volume Docker)
set -euo pipefail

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

# mantém só as $KEEP mais recentes
ls -1t "$BACKUP_DIR"/todocontrole-*.db.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f --

echo "$(date -Is) backup ok: $DEST.gz"
