#!/usr/bin/env bash
# One-command setup for the self-hosted router + web app.
#
#   REGION=north-america/us/vermont ./setup.sh                 # HTTP on port 80
#   REGION=europe/germany/bremen DOMAIN=maps.example.com ./setup.sh   # + automatic HTTPS
#
# REGION is a Geofabrik path, see https://download.geofabrik.de/ (e.g.
# north-america/us/ohio, europe/netherlands, asia/japan/kanto).
#
# Options:
#   --update    re-download the OSM extract (and PMTiles) and rebuild the graph
#   --rebuild   rebuild the routing graph (needed after editing custom_models/quiet.json)
#   --no-tiles  skip the PMTiles map extract (the web app then uses OpenFreeMap tiles)
#
# Settings are remembered in router/.env.
set -euo pipefail
cd "$(dirname "$0")"

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARN:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

UPDATE=0; REBUILD=0; TILES_FLAG=""
for a in "$@"; do
  case "$a" in
    --update) UPDATE=1 ;;
    --rebuild) REBUILD=1 ;;
    --no-tiles) TILES_FLAG=0 ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) die "unknown option: $a" ;;
  esac
done

# Remember previous settings, but let the environment override them.
ENV_REGION="${REGION:-}"; ENV_DOMAIN="${DOMAIN:-}"; ENV_TILES="${TILES:-}"; ENV_OPTS="${GH_JAVA_OPTS:-}"
# shellcheck source=/dev/null
if [ -f .env ]; then set -a; . ./.env; set +a; fi
REGION="${ENV_REGION:-${REGION:-north-america/us/vermont}}"
DOMAIN="${ENV_DOMAIN:-${DOMAIN:-}}"
TILES="${TILES_FLAG:-${ENV_TILES:-${TILES:-1}}}"
TILES_MAXZOOM="${TILES_MAXZOOM:-15}"
GEOFABRIK="${GEOFABRIK:-https://download.geofabrik.de}"

# ---------- Docker ----------
if ! command -v docker >/dev/null 2>&1; then
  if [ "$(id -u)" = 0 ]; then
    log "Installing Docker (get.docker.com)…"
    curl -fsSL https://get.docker.com | sh
  else
    die "Docker is not installed. Run as root to auto-install, or install Docker first."
  fi
fi
if docker compose version >/dev/null 2>&1; then DC="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then DC="docker-compose"
else die "docker compose plugin not found (apt install docker-compose-plugin)"; fi

# ---------- RAM / heap ----------
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
SWAP_MB=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
if [ -z "$ENV_OPTS" ] && [ -z "${GH_JAVA_OPTS:-}" ]; then
  HEAP=$(( MEM_MB * 6 / 10 )); [ "$HEAP" -lt 512 ] && HEAP=512; [ "$HEAP" -gt 6144 ] && HEAP=6144
  GH_JAVA_OPTS="-Xmx${HEAP}m -Xms128m"
else
  GH_JAVA_OPTS="${ENV_OPTS:-$GH_JAVA_OPTS}"
fi
log "RAM: ${MEM_MB} MB, swap: ${SWAP_MB} MB, GraphHopper heap: ${GH_JAVA_OPTS}"
if [ "$MEM_MB" -lt 3000 ] && [ "$SWAP_MB" -lt 1024 ]; then
  if [ "$(id -u)" = 0 ] && [ "${ADD_SWAP:-1}" = 1 ] && [ ! -e /swapfile ]; then
    log "Low RAM and no swap: creating a 2 GB /swapfile (set ADD_SWAP=0 to skip)"
    if { fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048; } \
        && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile; then
      grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    else
      warn "Could not create swap; continuing without it."
    fi
  else
    warn "Low RAM and little swap. Import of a large region may run out of memory; add swap or use a smaller region."
  fi
fi

mkdir -p data/tiles

# ---------- OSM extract ----------
PBF=data/region.osm.pbf
PREV_REGION="$(cat data/.region 2>/dev/null || true)"
if [ "$PREV_REGION" != "$REGION" ] || [ ! -s "$PBF" ] || [ "$UPDATE" = 1 ]; then
  log "Downloading OSM extract: $GEOFABRIK/$REGION-latest.osm.pbf"
  curl -fL --retry 3 -o "$PBF.part" "$GEOFABRIK/$REGION-latest.osm.pbf" || die "download failed – check REGION ($REGION) on https://download.geofabrik.de/"
  mv "$PBF.part" "$PBF"
  echo "$REGION" > data/.region
  REBUILD=1
  rm -f data/tiles/region.pmtiles  # region changed → map extract must follow
fi
log "Extract: $(du -h "$PBF" | cut -f1) for $REGION"
if [ "$REBUILD" = 1 ] && [ -d data/graph-cache ]; then
  log "Removing old routing graph (will be rebuilt on start)"
  rm -rf data/graph-cache
fi

# ---------- PMTiles map extract (optional) ----------
if [ "$TILES" = 1 ] && { [ ! -s data/tiles/region.pmtiles ] || [ "$UPDATE" = 1 ]; }; then
  log "Building PMTiles map extract (Protomaps basemap) for $REGION"
  BBOX=""
  if curl -fsSL -o data/region.poly "$GEOFABRIK/$REGION.poly"; then
    BBOX=$(awk 'NF==2 && $1 ~ /^[-+0-9.eE]+$/ && $2 ~ /^[-+0-9.eE]+$/ {
                 x=$1+0; y=$2+0; if(n==0){a=x;b=y;c=x;d=y}
                 if(x<a)a=x; if(y<b)b=y; if(x>c)c=x; if(y>d)d=y; n++ }
               END { if(n) printf "%.5f,%.5f,%.5f,%.5f", a,b,c,d }' data/region.poly)
  fi
  BUILD=""
  for i in 0 1 2 3 4 5 6 7 8 9 10; do
    D=$(date -u -d "-$i day" +%Y%m%d 2>/dev/null || date -u -v-"$i"d +%Y%m%d)
    if curl -fsI "https://build.protomaps.com/$D.pmtiles" >/dev/null 2>&1; then BUILD="https://build.protomaps.com/$D.pmtiles"; break; fi
  done
  if [ -n "$BBOX" ] && [ -n "$BUILD" ]; then
    log "Extracting bbox $BBOX (maxzoom $TILES_MAXZOOM) from $BUILD"
    if docker run --rm -v "$PWD/data/tiles:/out" protomaps/go-pmtiles \
         extract "$BUILD" /out/region.pmtiles.part --bbox="$BBOX" --maxzoom="$TILES_MAXZOOM"; then
      mv data/tiles/region.pmtiles.part data/tiles/region.pmtiles
      log "Map extract: $(du -h data/tiles/region.pmtiles | cut -f1)"
    else
      warn "PMTiles extract failed; the web app will fall back to OpenFreeMap tiles."
      rm -f data/tiles/region.pmtiles.part
    fi
  else
    warn "Could not determine bbox ($BBOX) or Protomaps build ($BUILD); skipping map extract."
  fi
fi

# ---------- write .env and start ----------
if [ -n "$DOMAIN" ]; then
  HTTP_PORT="127.0.0.1:8080"; PROFILES="https"
else
  HTTP_PORT="${HTTP_PORT:-80}"; PROFILES=""
  case "$HTTP_PORT" in 127.0.0.1:*) HTTP_PORT=80 ;; esac
fi
cat > .env <<EOF
REGION="$REGION"
DOMAIN="$DOMAIN"
TILES="$TILES"
HTTP_PORT="$HTTP_PORT"
GH_JAVA_OPTS="$GH_JAVA_OPTS"
COMPOSE_PROFILES="$PROFILES"
EOF

log "Starting containers…"
$DC up -d --build

IP=$(curl -fsS -4 --max-time 5 https://ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')
if [ -n "$DOMAIN" ]; then URL="https://$DOMAIN"
elif [ "$HTTP_PORT" = 80 ]; then URL="http://${IP:-SERVER-IP}"
else URL="http://${IP:-SERVER-IP}:$HTTP_PORT"; fi
cat <<EOF

Done. Web app:   $URL
Router API:      $URL/api/route   (health: $URL/api/health)
Map extract:     $URL/tiles/region.pmtiles  $( [ -s data/tiles/region.pmtiles ] && echo "(ready)" || echo "(not built; OpenFreeMap tiles are used)")

The FIRST start imports the OSM data and prepares the graph: a few minutes for a
small state, up to an hour for a big one. Watch it with:
    cd $(pwd) && $DC logs -f graphhopper
In the Android app, set Settings > Server URL to: $URL
EOF
