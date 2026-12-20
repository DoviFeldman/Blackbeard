#!/usr/bin/env bash
# Prints screenshots as base64 JPEG between markers in the job log, so they can be
# inspected from environments that can read job logs but not download artifacts.
#   bash log-images.sh DIR...      (LOG_CANVAS=1 also prints the *-canvas.png read-backs,
#                                   LOG_CANVAS='*route-quiet*' only matching ones)
for dir in "$@"; do
  for f in "$dir"/*.png; do
    [ -f "$f" ] || continue
    case "$f" in *-canvas.png)
      [ "${LOG_CANVAS:-0}" = 1 ] || { [ "${LOG_CANVAS:-0}" != 0 ] && [[ "$(basename "$f")" == ${LOG_CANVAS} ]]; } || continue ;; esac
    tmp="$(mktemp --suffix=.jpg)"
    if command -v convert >/dev/null; then convert "$f" -resize '700x900>' -quality 70 "$tmp"; else cp "$f" "$tmp"; fi
    echo "IMG-BEGIN $(basename "$dir")-$(basename "$f")"
    base64 -w 0 "$tmp" | fold -w 6000
    echo
    echo "IMG-END $(basename "$dir")-$(basename "$f")"
    rm -f "$tmp"
  done
done
