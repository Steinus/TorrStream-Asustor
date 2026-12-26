#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DATA_DIR=${VIDAA_DATA_DIR:-/volume1/Docker/Vidaa}
PUBLIC_DIR="$DATA_DIR/program/public"
APP_DIR="$ROOT/app"
[ -d "$PUBLIC_DIR" ] || { echo "ERROR: TorrStream public UI missing: $PUBLIC_DIR" >&2; exit 1; }
[ -s "$ROOT/plugins/myshows/myshows.js" ] || { echo 'ERROR: plugin JS missing' >&2; exit 1; }
cp "$ROOT/plugins/myshows/myshows.js" "$PUBLIC_DIR/myshows.js"
chmod 644 "$PUBLIC_DIR/myshows.js"
APKG_PKG_DIR="$APP_DIR" VIDAA_DATA_DIR="$DATA_DIR" sh "$APP_DIR/bin/install-myshows-watch-hook.sh"
echo
printf '%s\n' 'Extension file installed. In TorrStream go to:'
printf '%s\n' 'Settings -> Extensions -> Add (enter URL below, replace NAS_IP)'
printf '%s\n' 'http://NAS_IP:8098/myshows.js'
printf '%s\n' 'If the bridge is not active, automatic marking cannot work.'
printf '%s\n' 'After a TorrStream upstream update, run this installer again.'
