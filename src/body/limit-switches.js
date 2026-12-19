// Head position limit switches (from hoh/src/helpers/harry/up-dn.js).
// GPIO numbers 528/531 are the kernel's numbers for BCM GPIO 16/19 on a Pi 4
// running Bookworm (sysfs numbering starts at 512).
const { log } = require("../log");

class LimitSwitches {
  constructor(upGpio, downGpio) {
    this.callbacks = { up: null, down: null };
    this.pins = {};
    let Gpio;
    try {
      Gpio = require("onoff").Gpio;
    } catch {
      log("switches", "onoff not available: running without hardware");
      return;
    }
    if (!Gpio.accessible) {
      log("switches", "GPIO not accessible: running without hardware");
      return;
    }
    this.pins.up = new Gpio(upGpio, "in", "both");
    this.pins.down = new Gpio(downGpio, "in", "both");
    for (const which of ["up", "down"]) {
      this.pins[which].watch((err, value) => {
        if (!err && value === 1 && this.callbacks[which]) this.callbacks[which]();
      });
    }
  }

  get hasHardware() {
    return Boolean(this.pins.up);
  }

  // true/false when known, null when there is no hardware
  isAt(which) {
    if (!this.pins[which]) return null;
    return this.pins[which].readSync() === 1;
  }

  // Resolves when the given switch closes, or after timeoutMs (resolves false).
  waitFor(which, timeoutMs) {
    return new Promise(resolve => {
      // Only ever clear our own callback: a newer wait may have replaced it.
      const hit = () => {
        clearTimeout(timer);
        if (this.callbacks[which] === hit) this.callbacks[which] = null;
        resolve(true);
      };
      const timer = setTimeout(() => {
        if (this.callbacks[which] === hit) this.callbacks[which] = null;
        resolve(false);
      }, timeoutMs);
      this.callbacks[which] = hit;
    });
  }

  close() {
    for (const pin of Object.values(this.pins)) pin.unexport();
  }
}

module.exports = LimitSwitches;
