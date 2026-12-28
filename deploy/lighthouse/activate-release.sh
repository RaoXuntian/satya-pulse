#!/usr/bin/env bash
# Activate a Satya Pulse static release on the Lighthouse host (invoked via TAT).
set -euo pipefail

ROOT="/opt/satya-pulse"
RELEASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CURRENT="${ROOT}/current"

log() {
  printf '[satya-pulse] %s\n' "$*"
}

copy_proxy_from_current() {
  local src="${CURRENT}/proxy"
  if [[ ! -d "${src}" ]]; then
    log "no existing proxy/ to reuse; skip"
    return 0
  fi
  rm -rf "${RELEASE_DIR}/proxy"
  cp -a "${src}" "${RELEASE_DIR}/proxy"
  log "copied proxy/ from current release"
}

sqlite_post_count() {
  local db_path="$1"
  if [[ ! -f "${db_path}" ]]; then
    echo "0"
    return 0
  fi
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "${db_path}" "SELECT COUNT(*) FROM posts;" 2>/dev/null || echo "0"
    return 0
  fi
  stat -c%s "${db_path}" 2>/dev/null || echo "0"
}

pick_richer_sqlite() {
  local new_db="${RELEASE_DIR}/out/data/satya.sqlite"
  local live_db="${CURRENT}/out/data/satya.sqlite"
  local dest_dir="${RELEASE_DIR}/out/data"

  mkdir -p "${dest_dir}"

  if [[ ! -f "${live_db}" ]]; then
    log "no live sqlite; keep build artifact"
    return 0
  fi
  if [[ ! -f "${new_db}" ]]; then
    log "build has no sqlite; copy live database forward"
    cp -a "${live_db}" "${new_db}"
    return 0
  fi

  local new_score live_score
  new_score="$(sqlite_post_count "${new_db}")"
  live_score="$(sqlite_post_count "${live_db}")"

  if [[ "${live_score}" -gt "${new_score}" ]]; then
    log "keeping live sqlite (score ${live_score}) over artifact (${new_score})"
    cp -a "${live_db}" "${new_db}"
  else
    log "keeping artifact sqlite (score ${new_score}) over live (${live_score})"
  fi
}

switch_current_symlink() {
  ln -sfn "${RELEASE_DIR}" "${CURRENT}"
  log "current -> ${RELEASE_DIR}"
}

restart_proxy_if_needed() {
  if systemctl is-active --quiet satya-pulse-proxy 2>/dev/null; then
    systemctl restart satya-pulse-proxy
    log "restarted satya-pulse-proxy"
    return 0
  fi
  if systemctl is-enabled --quiet satya-pulse-proxy 2>/dev/null; then
    systemctl restart satya-pulse-proxy || true
    log "attempted restart of satya-pulse-proxy"
    return 0
  fi
  log "satya-pulse-proxy not active; no restart"
}

main() {
  log "activating release at ${RELEASE_DIR}"
  copy_proxy_from_current
  pick_richer_sqlite
  switch_current_symlink
  restart_proxy_if_needed
  log "done"
}

main "$@"