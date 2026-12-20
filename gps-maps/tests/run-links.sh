#!/usr/bin/env bash
# Runs links-e2e.js for one city and device (CI): bash run-links.sh BASE_URL OUT_DIR
#   env REGION, DEVICE desktop|android|iphone|legacy, SITE_DIR (the built site with data/)
set -uo pipefail
cd "$(dirname "$0")"
BASE="$1"; OUT="$2"
case "${DEVICE:-desktop}" in
  legacy) sep='?'; case "$BASE" in *\?*) sep='&';; esac
          BASE_URL="${BASE}${sep}legacy=1" DEVICE=android PW_CHANNEL=chromium OUT="$OUT" node links-e2e.js ;;
  iphone) BASE_URL="$BASE" DEVICE=iphone OUT="$OUT" node links-e2e.js ;;
  *)      BASE_URL="$BASE" PW_CHANNEL=chromium OUT="$OUT" node links-e2e.js ;;
esac
