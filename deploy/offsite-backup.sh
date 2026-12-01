#!/usr/bin/env bash
# Cópia cifrada com ping independente, condicionado à presença de backup recente no remoto.
set -euo pipefail

OFFSITE_ENV_FILE="${OFFSITE_ENV_FILE:-/etc/todocontrole-offsite.env}"
if [ -f "$OFFSITE_ENV_FILE" ]; then
  # shellcheck disable=SC1090
  . "$OFFSITE_ENV_FILE"
fi

BACKUP_DIR="${BACKUP_DIR:-/var/backups/todocontrole}"
OFFSITE_REMOTE="${OFFSITE_REMOTE:-offsite-crypt:}"
OFFSITE_MAX_AGE="${OFFSITE_MAX_AGE:-6h}"
: "${OFFSITE_PING_URL:?configure a URL do monitor de backup externo}"
filters=(--include 'todocontrole-*.db.gz' --max-age "$OFFSITE_MAX_AGE")

rclone copy "$BACKUP_DIR" "$OFFSITE_REMOTE" "${filters[@]}"
remote_backups="$(rclone lsf "$OFFSITE_REMOTE" --files-only "${filters[@]}")"
if [ -z "$remote_backups" ]; then
  echo "$(date -Is) backup externo atrasado: nenhuma cópia com até $OFFSITE_MAX_AGE" >&2
  exit 1
fi
if ! curl -fsS -m 10 "$OFFSITE_PING_URL" > /dev/null; then
  echo "$(date -Is) falha no ping do monitor de backup externo" >&2
  exit 1
fi
echo "$(date -Is) backup externo recente confirmado"
