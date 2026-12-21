#!/bin/sh
# Copy hoh2 to Harry and install packages. Run from this folder on the Mac.
# Put your Pi's login in deploy.local, e.g.: HARRY=pi@harry.local
# It does NOT restart Harry: on the Pi, run `pm2 restart harry` when ready.
# .env (your keys) and config.local.json are copied too; .env is readable only by you on the Pi.
# (models/, node_modules/ and data/ stay on the Pi and aren't copied.)
set -e
cd "$(dirname "$0")"
[ ! -f deploy.local ] || . ./deploy.local
HARRY="${HARRY:-pi@harry.local}"
rsync --verbose -a --links \
  --exclude node_modules --exclude hardware --exclude models --exclude data --exclude .git --exclude deploy.local --exclude '*.local.md' --exclude .DS_Store \
  ./ "$HARRY:hoh2/"
ssh "$HARRY" 'cd hoh2 && ([ -f .env ] && chmod 600 .env || true) && npm install --omit=dev --no-audit --no-fund && echo "Synced. Harry was not restarted: on the Pi, run: pm2 restart harry"'
