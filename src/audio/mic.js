// Microphone: 16 kHz mono 16-bit, delivered as Float32 samples in [-1, 1].
// Runs arecord on the Pi and sox (rec) on the Mac, and reads their output
// directly; nothing is written to disk.
//
// Raw sound, not WAV (arecord's default): with WAV it quits without an error
// after 2 GB, which is 18.6 hours. A watchdog starts it again if it stops for
// any other reason, or if no sound data arrives. A quiet room still sends data.
const EventEmitter = require("node:events");
const { spawn } = require("node:child_process");
const { log } = require("../log");

const TICK_MS = 1000;
const SILENT_TICKS = 5; // seconds without any data before starting it again
const RETRY_TICKS = 3; // seconds between tries

const command = ({ micDevice, micSampleRate }, isPi) =>
  isPi
    ? ["arecord", ["-q", "-t", "raw", "-c", "1", "-r", String(micSampleRate), "-f", "S16_LE", "-D", micDevice]]
    : ["rec", ["-q", "-b", "16", "--endian", "little", "-c", "1", "-r", String(micSampleRate), "-e", "signed-integer", "-t", "raw", "-"]];

class Mic extends EventEmitter {
  constructor(audio, isPi, { spawnImpl = spawn, tickMs = TICK_MS } = {}) {
    super();
    // Software boost for Harry's quiet microphone (the Pi only: the Mac's
    // built-in mic doesn't need it).
    this.gain = isPi ? audio.micGain ?? 1 : 1;
    this.command = command(audio, isPi);
    this.spawn = spawnImpl;
    this.tickMs = tickMs;
    this.child = null;
    this.timer = null;
    this.lost = false;
  }

  start() {
    if (this.timer) return;
    this._run();
    log("mic", "started");
    // Counts ticks rather than time: while Harry is busy recognizing speech
    // nothing is read for a few seconds, and that isn't the mic's fault.
    this.timer = setInterval(() => this._check(), this.tickMs);
  }

  _run() {
    this.leftover = Buffer.alloc(0);
    this.ticks = 0;
    const child = this.spawn(...this.command, { stdio: ["ignore", "pipe", "ignore"] });
    this.child = child;
    const ended = why => {
      if (this.child !== child) return; // an old one, or stopped on purpose
      this.child = null;
      this.ticks = 0;
      this._lost(why);
    };
    child.on("error", err => ended(err.message));
    child.on("exit", (code, signal) => ended(`${this.command[0]} stopped (${signal || code})`));
    child.stdout.on("data", buf => {
      if (this.child !== child) return;
      this.ticks = 0;
      if (this.lost) {
        this.lost = false;
        log("mic", "working again");
      }
      this._onData(buf);
    });
  }

  // Logged once, not at every try.
  _lost(why) {
    if (!this.lost) log("mic", `WARNING: ${why}, starting it again`);
    this.lost = true;
  }

  _check() {
    this.ticks++;
    if (this.child && this.ticks >= SILENT_TICKS) {
      this._lost("no sound data");
      this._kill();
      this._run();
    } else if (!this.child && this.ticks >= RETRY_TICKS) this._run();
  }

  _kill() {
    const child = this.child;
    this.child = null;
    if (child) child.kill("SIGKILL");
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
    clearInterval(this.timer);
    this.timer = null;
    this._kill();
  }
}

module.exports = Mic;
