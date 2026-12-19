// The I2C relay/driver board: one 16-bit word, one bit per output pin.
// Ported from hoh/src/helpers/harry/i2c.js. On a machine without I2C (the Mac)
// it only logs, so the rest of Harry can be tested without hardware.
const { log } = require("../log");

class I2C {
  constructor(busNumber) {
    this.busNumber = busNumber;
    this.state = {}; // pin -> boolean
    this.bus = null;
    this.address = null;
    this.queue = Promise.resolve(); // writes go out one at a time, in order
  }

  async open() {
    let i2cBus;
    try {
      i2cBus = require("i2c-bus");
    } catch {
      log("i2c", "i2c-bus not available: running without hardware");
      return;
    }
    this.bus = await i2cBus.openPromisified(this.busNumber);
    const addrs = await this.bus.scan();
    if (!addrs.length) throw new Error(`no device found on I2C bus ${this.busNumber}`);
    this.address = addrs[0];
    log("i2c", `board at 0x${this.address.toString(16)} on bus ${this.busNumber}`);
    await this._write();
  }

  word() {
    return Object.keys(this.state).reduce(
      (value, pin) => (this.state[pin] ? value | (1 << Number(pin)) : value),
      0
    );
  }

  _write() {
    const value = this.word();
    this.queue = this.queue.then(async () => {
      if (!this.bus) return;
      await this.bus.writeWord(this.address, value & 0xff, (value >> 8) & 0xff);
    });
    return this.queue;
  }

  // changes: { pin: true|false, ... }
  set(changes) {
    Object.assign(this.state, changes);
    return this._write();
  }

  allOff() {
    for (const pin of Object.keys(this.state)) this.state[pin] = false;
    return this._write();
  }
}

module.exports = I2C;
