#!/bin/sh
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TEMP=$(mktemp -d)
trap 'rm -rf "$TEMP"' EXIT
export VIDAA_DATA_DIR="$TEMP/data"
export APKG_PKG_DIR="$TEMP/app"
mkdir -p "$VIDAA_DATA_DIR/program/public/js" "$APKG_PKG_DIR/bin"
cp "$ROOT/app/bin/myshows-ext-bridge.js" "$APKG_PKG_DIR/bin/"
cp "$ROOT/app/bin/myshows-player-bridge.js" "$APKG_PKG_DIR/bin/"
cp "$ROOT/app/bin/install-myshows-watch-hook.sh" "$APKG_PKG_DIR/bin/"
cat > "$VIDAA_DATA_DIR/program/public/js/extensions.js" <<'JS'
(function() {
  function emitAll(name, data) { window.lastEmitted = { name: name, data: data }; }
  window.Extensions = {
    install: function() {}
  };
})();
JS
cat > "$VIDAA_DATA_DIR/program/public/js/player.js" <<'JS'
var currentTimecodeData = { hash: 'xxx', fileId: 1, duration: 0 };
var AppState = { currentDetailItem: { id: 33, title: 'Movie' } };
var currentEpisodeFiles = [];
function resolvePlayerTmdbRef() { return { id: 33, type: 'movie' }; }
function findLoadedTorrent() { return { name: 'Movie' }; }
function updateTimeDisplay() {
  var totalDuration = 110;
  var absoluteTime = 90;
  if (totalDuration && isFinite(totalDuration) && totalDuration > 0) currentTimecodeData.duration = totalDuration;
}
JS
sh "$APKG_PKG_DIR/bin/install-myshows-watch-hook.sh"
grep -q MYSHOWS_WATCH_HOOK "$VIDAA_DATA_DIR/program/public/js/extensions.js"
grep -q MYSHOWS_WATCH_HOOK "$VIDAA_DATA_DIR/program/public/js/player.js"
node --check "$VIDAA_DATA_DIR/program/public/js/extensions.js"
node --check "$VIDAA_DATA_DIR/program/public/js/player.js"
cp "$VIDAA_DATA_DIR/program/public/js/extensions.js" "$TEMP/ext.before"
cp "$VIDAA_DATA_DIR/program/public/js/player.js" "$TEMP/player.before"
sh "$APKG_PKG_DIR/bin/install-myshows-watch-hook.sh"
cmp "$TEMP/ext.before" "$VIDAA_DATA_DIR/program/public/js/extensions.js"
cmp "$TEMP/player.before" "$VIDAA_DATA_DIR/program/public/js/player.js"
test -f "$VIDAA_DATA_DIR/program/public/js/extensions.js.myshows-original"
test -f "$VIDAA_DATA_DIR/program/public/js/player.js.myshows-original"
node - "$VIDAA_DATA_DIR/program/public/js/extensions.js" "$VIDAA_DATA_DIR/program/public/js/player.js" <<'JS'
const fs = require('fs'), vm=require('vm'), assert=require('assert');
const ctx={window: {}, Date, isFinite};ctx.window.window=ctx.window;ctx.window.Date=Date;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[2],'utf8'),ctx);
vm.runInContext(fs.readFileSync(process.argv[3],'utf8'),ctx);
vm.runInContext('updateTimeDisplay()',ctx);
assert.equal(ctx.window.lastEmitted.name,'watch-progress');
assert.equal(ctx.window.lastEmitted.data.position,90);
assert.equal(ctx.window.lastEmitted.data.tmdbId,'33');
console.log('PASS: bridge notifies plugins of native playback');
JS
printf '%s\n' 'PASS: patch is safe, idempotent and syntax-valid'
