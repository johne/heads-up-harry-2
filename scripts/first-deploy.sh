#!/bin/sh
# Run ONCE on the Pi, in ~/hoh2, after the first sync-up.sh.
# Points the pm2 app "harry" (which starts at boot) at hoh2 instead of hoh.
set -e
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No .env: put GEMINI_API_KEY in hoh2/.env on the Mac and run sync-up.sh again."; exit 1; }
scripts/get-models.sh core
pm2 delete harry 2>/dev/null || true
pm2 start "$PWD/harry.js" --name harry --cwd "$PWD" --kill-timeout 4000
pm2 save
echo "Harry (hoh2) is running and will start on every power-on. Logs: pm2 logs harry"
