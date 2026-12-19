// NeoPixel strip, driven from Node. The driver needs root, so it runs in a
// small helper process (leds-worker.js) started with `sudo -n`, the same way
// hoh ran leds.py with sudo. Off the Pi it only logs.
const { spawn } = require("node:child_process");
const path = require("node:path");
const { log } = require("../log");

class Leds {
  constructor({ count, gpio }, isPi) {
    this.current = null;
    this.worker = null;
    if (!isPi) return;
    const script = path.join(__dirname, "leds-worker.js");
    this.worker = spawn("sudo", ["-n", process.execPath, script, String(count), String(gpio)], {
      stdio: ["pipe", "inherit", "inherit"]
    });
    this.worker.on("exit", code => {
      log("leds", `worker exited (${code})`);
      this.worker = null;
    });
    this.worker.on("error", err => log("leds", "worker failed to start", err.message));
  }

  // quiet: don't log it when there are no lights (for moving lights)
  color(hex, { quiet } = {}) {
    if (hex === this.current) return;
    this.current = hex;
    if (this.worker && this.worker.stdin.writable) {
      this.worker.stdin.write(JSON.stringify({ color: hex }) + "\n");
    } else if (!quiet) {
      log("leds", `color ${hex}`);
    }
  }

  off() {
    this.color("#000000");
  }

  close() {
    if (this.worker) this.worker.stdin.end();
  }
}

module.exports = Leds;
