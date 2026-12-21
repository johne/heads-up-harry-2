#!/bin/sh
# Moves Harry's Pi to Node 26. Run it on the Pi, in ~/hoh2, after sync-up.sh.
#
#   scripts/upgrade-node.sh try    test Node 26 in its own folder. Harry isn't touched.
#   scripts/upgrade-node.sh go     back up, switch to Node 26, restart Harry (HE MOVES)
#   scripts/upgrade-node.sh back   undo "go": the old Node and the backup (HE MOVES)
#   scripts/upgrade-node.sh clean  delete the test folder and the backup when all is well
#
# "go" needs a successful "try" first.
set -eu
cd "$(dirname "$0")/.."

NODE=26.15.1
MAJOR=${NODE%%.*}
APP=$PWD
TRIAL=$HOME/node$MAJOR-trial
BACKUP=$HOME/hoh2-before-node$MAJOR
SERVICE=pm2-$(id -un)
LIST=${NODE_LIST:-/etc/apt/sources.list.d/nodesource.list}

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
# What the code and packages looked like, so "go" can't use an outdated "try".
stamp() { cat package.json package-lock.json scripts/patch-leds.js | sha256sum | cut -d' ' -f1; }

case "${1:-}" in try | go | back | clean) ;; *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac
[ "$(uname -s)-$(uname -m)" = Linux-aarch64 ] || die "run this on the Pi (64-bit), not here."

# Loads every part that has to be built or matched to the Node version. Opens
# the I2C bus but sends nothing, and doesn't touch the lights, switches or sound.
check_parts() {
  "$1" -e '
    const bus = require("i2c-bus").openSync(require("./config.json").body.i2cBus);
    bus.closeSync();
    console.log("  motors (i2c-bus)        ok");
    const { Epoll } = require("epoll");
    new Epoll(() => {}).close();
    require("onoff");
    console.log("  head switches (epoll)   ok");
    if (!require("node:fs").readFileSync("node_modules/rpi-ws281x-native/src/rpi_ws281x/rpihw.c", "utf8").includes("0xc03115")) throw new Error("the Pi 4 v1.5 light fix is missing");
    console.log("  lights (Pi 4 v1.5 fix)  ok");
    require("sherpa-onnx-node");
    require("onnxruntime-node");
    console.log("  hearing and voice       ok");
    require("@google/genai");
    import("node-llama-cpp").then(() => console.log("  brains                  ok"));
  '
  # The light driver only loads for root (otherwise it hands back a stand-in),
  # and Harry runs it as root, so check it the same way. This doesn't light anything.
  sudo -n "$1" -e 'require("./node_modules/rpi-ws281x-native/build/Release/rpi_ws281x.node")' &&
    echo "  light driver as root     ok"
}

# Restarts pm2 through its boot service, so it runs on the new Node too. That
# starts Harry from pm2's saved list. Then waits until he's listening, reading only what he logs
# from now on (an older "listening" line doesn't count).
start_harry() {
  out=$HOME/.pm2/logs/harry-out.log
  before=$(wc -l < "$out")
  pm2 kill
  sudo systemctl restart "$SERVICE"
  i=0
  while [ $i -lt 90 ]; do
    sleep 1
    i=$((i + 1))
    now=$(wc -l < "$out")
    [ "$now" -ge "$before" ] || before=0   # the log was rotated
    if tail -n "+$((before + 1))" "$out" | grep -aq "listening for"; then
      sleep 3
      tail -n "+$((before + 1))" "$out" | tail -20
      return 0
    fi
  done
  tail -n 30 "$out"
  tail -n 30 "$HOME/.pm2/logs/harry-error.log"
  return 1
}

case "${1:-}" in
  try)
    say "Getting Node $NODE into $TRIAL (Harry keeps running)"
    rm -rf "$TRIAL"
    mkdir -p "$TRIAL/app"
    name=node-v$NODE-linux-arm64
    (
      cd "$TRIAL"
      curl -fsSLO "https://nodejs.org/dist/v$NODE/$name.tar.xz"
      curl -fsSL "https://nodejs.org/dist/v$NODE/SHASUMS256.txt" | grep " $name.tar.xz\$" | sha256sum -c -
      tar xJf "$name.tar.xz"
      rm "$name.tar.xz"
    )
    say "Installing and building the packages with it (a few minutes)"
    cp -R package.json package-lock.json config.json scripts "$TRIAL/app/"
    (
      cd "$TRIAL/app"
      # "&&" throughout: "set -e" doesn't work inside ( ) || ...
      export PATH="$TRIAL/$name/bin:$PATH" &&
        npm ci --omit=dev --no-audit --no-fund &&
        say "Checking that each part loads on $(node -v)" &&
        check_parts node
    ) || die "Node $NODE isn't ready for Harry. Nothing about him has changed."
    stamp > "$TRIAL/passed"
    say "Passed. Next, with everyone's hands clear of Harry: scripts/upgrade-node.sh go"
    ;;

  go)
    [ -f "$TRIAL/passed" ] && [ "$(cat "$TRIAL/passed")" = "$(stamp)" ] || die "run 'scripts/upgrade-node.sh try' first."
    [ -f "$LIST" ] || die "$LIST is missing, so Node didn't come from NodeSource."
    systemctl cat "$SERVICE" >/dev/null 2>&1 || die "there's no $SERVICE service to start Harry with."
    grep -q '"harry"' "$HOME/.pm2/dump.pm2" || die "Harry isn't in pm2's saved list. Run 'pm2 save' while he's running."
    [ ! -e "$BACKUP" ] || die "$BACKUP is already there. Run 'back' or 'clean' first."

    say "Stopping Harry and backing up to $BACKUP"
    trap 'printf "\nThe backup did not finish and nothing was changed. Delete %s, then: pm2 restart harry\n" "$BACKUP" >&2' EXIT
    pm2 stop harry
    mkdir "$BACKUP"
    dpkg-query -W -f='${Version}' nodejs > "$BACKUP/node-version"
    cp "$LIST" "$BACKUP/nodesource.list"
    cp "$HOME/.pm2/dump.pm2" "$BACKUP/dump.pm2"
    mkdir "$BACKUP/app"
    tar cf - --exclude=./models --exclude=./data/harry.sock . | tar xf - -C "$BACKUP/app"

    trap 'printf "\nIt did not finish. To put Harry back: scripts/upgrade-node.sh back\n" >&2' EXIT
    say "Installing Node $MAJOR from NodeSource"
    sudo sed -i -E "s#/node_[0-9]+\.x#/node_$MAJOR.x#" "$LIST"
    sudo apt-get update
    sudo apt-get install -y "nodejs=$NODE-1nodesource1"
    [ "$(/usr/bin/node -v)" = "v$NODE" ] || die "Node is $(/usr/bin/node -v), not v$NODE."

    say "Rebuilding Harry's packages"
    npm ci --omit=dev --no-audit --no-fund
    check_parts /usr/bin/node

    say "Starting Harry: HANDS CLEAR"
    start_harry || die "Harry didn't start listening."
    pm2 save
    trap - EXIT
    say "Harry is on Node $(node -v). Check his head, mouth, lights, voice and hearing."
    echo "All good in a few days? scripts/upgrade-node.sh clean"
    echo "Something wrong?        scripts/upgrade-node.sh back"
    ;;

  back)
    [ -f "$BACKUP/node-version" ] && [ -d "$BACKUP/app/node_modules" ] || die "there's no complete backup in $BACKUP."
    old=$(cat "$BACKUP/node-version")
    say "Going back to Node $old"
    pm2 stop harry || true
    sudo cp "$BACKUP/nodesource.list" "$LIST"
    sudo apt-get update
    sudo apt-get install -y --allow-downgrades "nodejs=$old"
    # Only the packages are restored; his code runs on either Node, and data/
    # (reminders, outfit) may be newer than the backup.
    rm -rf node_modules
    cp -a "$BACKUP/app/node_modules" node_modules
    say "Starting Harry: HANDS CLEAR"
    start_harry || die "Harry didn't start. The backup is still in $BACKUP."
    pm2 save
    rm -rf "$BACKUP"
    say "Harry is back on Node $(node -v)."
    ;;

  clean)
    [ "$(node -v)" = "v$NODE" ] || die "Harry isn't on Node $NODE, so the backup stays."
    rm -rf "$TRIAL" "$BACKUP"
    say "Deleted the test folder and the backup."
    ;;
esac
