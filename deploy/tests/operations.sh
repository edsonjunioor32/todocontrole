#!/usr/bin/env bash
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TEMP_ROOT="$(cd "${TMPDIR:-/tmp}" && pwd -P)"
SANDBOX="$(mktemp -d "$TEMP_ROOT/todocontrole-ops.XXXXXXXX")"
[[ "$SANDBOX" == "$TEMP_ROOT"/todocontrole-ops.* ]]
trap 'rm -rf -- "$SANDBOX"' EXIT
mkdir -p "$SANDBOX/deploy" "$SANDBOX/bin" "$SANDBOX/backups"
cp "$DEPLOY_DIR"/*.sh "$SANDBOX/deploy/"
cp "$DEPLOY_DIR/rollback-probe.cjs" "$SANDBOX/deploy/"
export PATH="$SANDBOX/bin:$PATH"
export TRACE="$SANDBOX/trace" BACKUP_SCRIPT="$SANDBOX/deploy/backup.sh"
export OFFSITE_ENV_FILE="$SANDBOX/offsite.env" BACKUP_DIR="$SANDBOX/backups"
export OFFSITE_PING_URL="https://example.invalid/synthetic-offsite-check"
export HEALTH_TIMEOUT=2

cat > "$SANDBOX/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "docker ${IMAGE_TAG:-} $*" >> "$TRACE"
case "$1 $2" in
  'volume create') printf '%s\n' "${@: -1}" ;;
  'image inspect') echo sha256:synthetic-old-image ;;
  'compose -f')
    if [ "$4" = up ] && [ "${IMAGE_TAG:-}" = bbbbbbb ] && [ "$SCENARIO" = up-fails ]; then
      exit 33
    fi
    ;;
  'run --rm')
    if [ "$SCENARIO" = incompatible ] && [[ " $* " == *' sha256:synthetic-old-image node - previous '* ]]; then
      exit 42
    fi
    ;;
  'inspect -f') echo healthy ;;
esac
MOCK

cat > "$SANDBOX/bin/sudo" <<'MOCK'
#!/usr/bin/env bash
echo "sudo $*" >> "$TRACE"
MOCK

cat > "$SANDBOX/bin/rclone" <<'MOCK'
#!/usr/bin/env bash
set -eu
echo "rclone $*" >> "$TRACE"
case "$1:$SCENARIO" in
  copy:upload-fails|lsf:list-fails) exit 30 ;;
  lsf:fresh) echo todocontrole-20261201-031500.db.gz ;;
esac
MOCK

cat > "$SANDBOX/bin/curl" <<'MOCK'
#!/usr/bin/env bash
echo 'curl offsite' >> "$TRACE"
MOCK
chmod +x "$SANDBOX/bin/"*

includes() { grep -qF -- "$1" "$TRACE" || { echo "chamada ausente: $1"; return 1; }; }
excludes() { if grep -qF -- "$1" "$TRACE"; then echo "chamada inesperada: $1"; return 1; fi; }
in_order() {
  local before after
  before="$(grep -nF -- "$1" "$TRACE" | head -n 1)" || return 1
  after="$(grep -nF -- "$2" "$TRACE" | head -n 1)" || return 1
  [ "${before%%:*}" -lt "${after%%:*}" ]
}

deploy() { bash "$SANDBOX/deploy/deploy.sh" bbbbbbb; }
offsite() { bash "$SANDBOX/deploy/offsite-backup.sh"; }

up_failure_rolls_back() {
  ! deploy && includes 'docker aaaaaaa compose -f deploy/docker-compose.yml up' &&
    [ "$(cat "$SANDBOX/deploy/.last-good-tag")" = aaaaaaa ]
}

checks_copy_before_switch() {
  deploy &&
    includes 'src=todocontrole-data,dst=/source,readonly' &&
    includes 'run --rm --network none' &&
    in_order 'todocontrole-api:bbbbbbb node - candidate' 'sha256:synthetic-old-image node - previous' &&
    in_order 'sha256:synthetic-old-image node - previous' 'docker bbbbbbb compose -f deploy/docker-compose.yml up' &&
    includes 'docker  volume rm todocontrole-rollback-check-' &&
    [ "$(cat "$SANDBOX/deploy/.last-good-tag")" = bbbbbbb ]
}

incompatible_copy_blocks_switch() {
  ! deploy && excludes 'compose -f deploy/docker-compose.yml up' &&
    includes 'docker  volume rm todocontrole-rollback-check-' &&
    [ "$(cat "$SANDBOX/deploy/.last-good-tag")" = aaaaaaa ]
}

offsite_stale_skips_ping() {
  ! offsite && includes 'rclone lsf offsite-crypt:' && excludes 'curl offsite'
}

offsite_upload_failure_skips_ping() {
  ! offsite && includes 'rclone copy' && excludes 'curl offsite'
}

offsite_listing_failure_skips_ping() {
  ! offsite && includes 'rclone lsf offsite-crypt:' && excludes 'curl offsite'
}

offsite_fresh_pings_after_check() {
  offsite && includes '--max-age 6h' &&
    in_order 'rclone copy' 'rclone lsf offsite-crypt:' &&
    in_order 'rclone lsf offsite-crypt:' 'curl offsite'
}

failures=0
run() {
  local test="$1"
  export SCENARIO="$2"
  : > "$TRACE"
  printf 'aaaaaaa\n' > "$SANDBOX/deploy/.last-good-tag"
  if "$test"; then
    echo "PASS $test"
  else
    echo "FAIL $test" >&2
    failures=$((failures + 1))
  fi
}

run up_failure_rolls_back up-fails
run checks_copy_before_switch healthy
run incompatible_copy_blocks_switch incompatible
run offsite_stale_skips_ping stale
run offsite_upload_failure_skips_ping upload-fails
run offsite_listing_failure_skips_ping list-fails
run offsite_fresh_pings_after_check fresh
[ "$failures" -eq 0 ]
