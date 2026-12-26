#!/bin/sh
# Idempotent local browser extension bridge injection.
set -eu
APP_DIR=${APKG_PKG_DIR:-/usr/local/AppCentral/vidaa-torrstream}
DATA_DIR=${VIDAA_DATA_DIR:-/volume1/Docker/Vidaa}
PUBLIC_DIR="$DATA_DIR/program/public"
FRAG_EXT="$APP_DIR/bin/myshows-ext-bridge.js"
FRAG_PLAYER="$APP_DIR/bin/myshows-player-bridge.js"
[ -s "$FRAG_EXT" ] && [ -s "$FRAG_PLAYER" ] || { echo 'Missing MyShows bridge fragments' >&2; exit 1; }

patch_one() {
  target=$1
  fragment=$2
  pattern=$3
  [ -f "$target" ] || return 1
  if grep -q 'MYSHOWS_WATCH_HOOK' "$target"; then return 0; fi
  tmp="$target.myshows.$$"
  if ! awk -v needle="$pattern" '
    NR==FNR { insert=insert $0 "\n"; next }
    { print $0; if (!done && index($0,needle)>0) { printf "%s",insert; done=1 } }
    END { if (!done) exit 3 }
  ' "$fragment" "$target" > "$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  if [ ! -f "$target.myshows-original" ]; then
    cp -p "$target" "$target.myshows-original" || { rm -f "$tmp"; return 1; }
  fi
  chmod 644 "$tmp" || true
  mv -f "$tmp" "$target"
}

patched=0
for folder in "$PUBLIC_DIR/js" "$PUBLIC_DIR/msx/js"; do
  [ -f "$folder/extensions.js" ] && [ -f "$folder/player.js" ] || continue
  grep -Eq '^[[:space:]]*window\.Extensions = \{[[:space:]]*$' "$folder/extensions.js" || continue
  grep -Fq 'if (totalDuration && isFinite(totalDuration) && totalDuration > 0) currentTimecodeData.duration = totalDuration;' "$folder/player.js" || continue
  if patch_one "$folder/extensions.js" "$FRAG_EXT" 'window.Extensions = {' &&
     patch_one "$folder/player.js" "$FRAG_PLAYER" 'if (totalDuration && isFinite(totalDuration) && totalDuration > 0) currentTimecodeData.duration = totalDuration;'; then
    patched=1
    echo "TorrStream MyShows: playback event bridge active ($folder)"
  fi
done
if [ "$patched" -eq 0 ]; then
  echo 'TorrStream MyShows: unsupported UI layout, auto-scrobble unavailable.' >&2
fi
exit 0
