#!/usr/bin/env bash
# Emulator smoke test (run by .github/workflows/gps-maps.yml inside android-emulator-runner):
#   install APK -> launch MainActivity -> inject a GPS fix in Chicago with `adb emu geo fix`
#   -> assert the native GPS chip shows it, the bundled web app loaded the map, got the fix
#   (blue dot) and picked the Chicago city data -> screenshot
#   -> open a route through the "route" intent extra -> assert the Chicago road graph was
#   loaded (only now: city data is loaded on first use) and the built-in router found it
#   -> screenshot. Screenshots, UI dump and logcat go to $OUT.
#   With PREV_APK (the APK published before, same signature) that one is installed first and
#   this APK installed over it: updates must work without uninstalling.
set -uo pipefail

APK="${APK:-gps-maps/android/app/build/outputs/apk/release/app-release.apk}"
PKG="app.gpsmaps"
OUT="${OUT:-smoke-artifacts}"
# Chicago Loop. Values exactly representable in NMEA minutes, so the emulator reports them unchanged.
LAT="41.87500"
LON="-87.62500"
EXPECT="${LAT}, ${LON}"
# Union Station -> Lincoln Park Zoo, quiet & straight
ROUTE="41.8790,-87.6400;41.9214,-87.6340;quiet"

mkdir -p "$OUT"
adb wait-for-device
# shellcheck disable=SC2016  # expanded on the device
adb shell 'while [ "$(getprop sys.boot_completed)" != "1" ]; do sleep 1; done'
adb shell getprop ro.build.version.release
adb shell dumpsys webviewupdate 2>/dev/null | grep -iE "current webview package|version" | head -3 || true

echo "build type: $(adb shell getprop ro.build.type)"
# The emulator renders GL with SwiftShader, which the stock WebView 66 GPU blocklist rejects
# for WebGL. Real phones have a GPU; here we ask WebView to ignore the blocklist
# (WebView reads this file on userdebug/eng builds such as the AOSP emulator image).
adb shell "echo '_ --ignore-gpu-blacklist --ignore-gpu-blocklist' > /data/local/tmp/webview-command-line"
adb shell chmod 644 /data/local/tmp/webview-command-line || true

echo "== enabling GPS provider"
adb shell settings put secure location_providers_allowed +gps || true
adb shell settings get secure location_providers_allowed || true

update=skipped
if [ -n "${PREV_APK:-}" ] && [ -s "$PREV_APK" ]; then
  # the APK published before, then this one over it: the update must install cleanly
  echo "== installing the previously published APK $PREV_APK, then updating it"
  adb install -g "$PREV_APK" || { echo "install of the previous APK failed"; exit 1; }
  old=$(adb shell dumpsys package "$PKG" | grep -m1 -o "versionCode=[0-9]*")
  if adb install -r -g "$APK"; then
    new=$(adb shell dumpsys package "$PKG" | grep -m1 -o "versionCode=[0-9]*")
    echo "== update OK: $old -> $new"; update=ok
  else
    echo "update over the previous APK FAILED"; exit 1
  fi
else
  echo "== installing $APK (granting runtime permissions)"
  adb install -r -g "$APK" || { echo "install failed"; exit 1; }
fi
adb shell pm grant "$PKG" android.permission.ACCESS_FINE_LOCATION || true

adb logcat -c
echo "== launching"
adb shell am start -W -n "$PKG/.MainActivity"
sleep 5

web_log() { adb logcat -d -s GpsMapsWeb:V 2>/dev/null; }
wait_log() { # pattern timeout_s
  local i
  for i in $(seq 1 "$2"); do
    if web_log | grep -q "$1"; then return 0; fi
    sleep 1
  done
  return 1
}

chip=0
for i in $(seq 1 30); do
  # geo fix <longitude> <latitude> [<altitude> [<satellites>]]
  adb emu geo fix "$LON" "$LAT" 15 8 >/dev/null
  sleep 2
  if adb logcat -d -s GpsMaps:V | grep -q "chip: $EXPECT"; then chip=1; echo "== attempt $i: chip shows '$EXPECT'"; break; fi
  echo "   attempt $i: not shown yet"
done

# keep feeding fixes in the background (the web app needs them after it has loaded)
( for _ in $(seq 1 120); do adb emu geo fix "$LON" "$LAT" 15 8 >/dev/null 2>&1; sleep 2; done ) &
FEEDER=$!

map=0; dot=0; graph=0; route=0; city=0
wait_log "GPSMAPS map loaded" 90 && map=1
wait_log "GPSMAPS location 41.87500,-87.62500" 60 && dot=1
wait_log "GPSMAPS region chicago" 30 && city=1
# the map canvas must contain more than a background: roads loaded and drawn
sleep 10 # let the tiles render
wait_log "GPSMAPS render:" 60
render=0
if web_log | grep "GPSMAPS render:" | tail -1 | grep -qE "road features=[1-9][0-9]* canvas colours=([5-9]|[1-9][0-9]+) "; then render=1; fi
adb exec-out screencap -p > "$OUT/01-map-location.png" || true
# The screenshot itself must show a map: count colours in the map area (left of the
# buttons, between the search bar and the GPS chip). A blank map has only a handful.
colours=$(python3 "$(dirname "$0")/../../tests/png_colours.py" "$OUT/01-map-location.png" 0 300 850 1000 2>/dev/null || echo 0)
echo "map area colours on screen: $colours"
[ "${colours:-0}" -ge 60 ] || render=0
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml > "$OUT/ui-dump.xml" 2>/dev/null || true

echo "== opening route $ROUTE"
adb shell am start -n "$PKG/.MainActivity" --es route "'$ROUTE'"
wait_log "GPSMAPS graph loaded (chicago)" 90 && graph=1
wait_log "GPSMAPS route ok" 90 && route=1
sleep 6
adb exec-out screencap -p > "$OUT/02-route.png" || true

sleep 15
adb exec-out screencap -p > "$OUT/03-route-later.png" || true

kill "$FEEDER" 2>/dev/null || true
adb logcat -d > "$OUT/logcat.txt" || true
echo "== web console"
grep -E "GpsMapsWeb" "$OUT/logcat.txt" | tail -40 || true
grep -E "GpsMaps |chip:|AndroidRuntime" "$OUT/logcat.txt" | tail -10 || true

echo "chip=$chip map=$map render=$render dot=$dot city=$city graph=$graph route=$route update=$update"
if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
  echo "App crashed:"; grep -A 20 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -40
  exit 1
fi
if [ "$chip$map$render$dot$city$graph$route" = "1111111" ]; then
  echo "SMOKE TEST PASSED"
  exit 0
fi
echo "SMOKE TEST FAILED"
exit 1
