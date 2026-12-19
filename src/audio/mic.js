// Microphone: 16 kHz mono 16-bit, delivered as Float32 samples in [-1, 1].
// Uses the `mic` package (arecord on the Pi, sox on the Mac), as hoh did.
const EventEmitter = require("node:events");
const mic = require("mic");
const { log } = require("../log");

class Mic extends EventEmitter {
  constructor({ micDevice, micSampleRate, micGain = 1 }, isPi) {
    super();
    // Software boost for Harry's quiet microphone (the Pi only: the Mac's
    // built-in mic doesn't need it).
    this.gain = isPi ? micGain : 1;
    this.instance = mic({
      rate: String(micSampleRate),
      channels: "1",
      bitwidth: "16",
      encoding: "signed-integer",
      endian: "little",
      exitOnSilence: 0,
      ...(isPi ? { device: micDevice } : {})
    });
    this.leftover = Buffer.alloc(0);
  }

  start() {
    const stream = this.instance.getAudioStream();
    stream.on("data", buf => this._onData(buf));
    stream.on("error", err => log("mic", "error", err.message));
    this.instance.start();
    log("mic", "started");
  }

  _onData(buf) {
    // 16-bit samples can straddle two chunks; keep any odd byte for next time.
    const data = this.leftover.length ? Buffer.concat([this.leftover, buf]) : buf;
    const n = Math.floor(data.length / 2);
    this.leftover = data.subarray(n * 2);
    const samples = new Float32Array(n);
    const g = this.gain / 32768;
    for (let i = 0; i < n; i++) samples[i] = Math.max(-1, Math.min(1, data.readInt16LE(i * 2) * g));
    this.emit("samples", samples);
  }

  stop() {
    this.instance.stop();
  }
}

module.exports = Mic;
