#!/usr/bin/env bash
# Runs e2e.js for one city and device (CI): bash run-e2e.sh BASE_URL OUT_DIR
#   env REGION (a city in web/regions.json), DEVICE desktop|android|iphone|legacy
# "legacy" = the MapLibre 1.15 engine used by old Android WebViews, on the android profile.
set -uo pipefail
cd "$(dirname "$0")"
BASE="$1"; OUT="$2"
case "${DEVICE:-desktop}" in
  legacy) sep='?'; case "$BASE" in *\?*) sep='&';; esac
          BASE_URL="${BASE}${sep}legacy=1" DEVICE=android PW_CHANNEL=chromium OUT="$OUT" node e2e.js ;;
  iphone) BASE_URL="$BASE" DEVICE=iphone OUT="$OUT" node e2e.js ;;
  *)      BASE_URL="$BASE" PW_CHANNEL=chromium OUT="$OUT" node e2e.js ;;
esac
