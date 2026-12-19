// Plays raw 16-bit mono audio by piping it to `aplay` (Pi) or sox `play`
// (Mac). Playing at a lower rate than the audio was made at slows it down and
// lowers the pitch: that's Harry's creepy voice.
const { spawn } = require("node:child_process");
const { log } = require("../log");

const toInt16 = samples => {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  return out;
};

class Player {
  // One playback, fed in chunks; end() resolves when the sound has finished.
  constructor(rate, { speakerDevice }, isPi) {
    this.rate = rate;
    const [cmd, args] = isPi
      ? ["aplay", ["-q", "-D", speakerDevice, "-t", "raw", "-f", "S16_LE", "-c", "1", "-r", String(rate)]]
      : // --ignore-length: on macOS Node feeds stdin through a socket, and sox
        // takes the bytes waiting at startup as the whole length (it would
        // stop after a fraction of a second when audio is written at once).
        ["play", ["-q", "--ignore-length", "-t", "raw", "-r", String(rate), "-e", "signed", "-b", "16", "-c", "1", "-"]];
    this.proc = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"] });
    this.proc.stderr.on("data", d => log("speaker", d.toString().trim()));
    this.proc.stdin.on("error", () => {});
    this.done = new Promise(resolve => {
      this.proc.on("close", resolve);
      this.proc.on("error", err => {
        log("speaker", `can't run ${cmd}`, err.message);
        resolve();
      });
    });
  }

  // Returns how long this chunk takes to play, in ms.
  write(samples) {
    if (this.proc.stdin.writable) this.proc.stdin.write(toInt16(samples));
    return (samples.length / this.rate) * 1000;
  }

  end() {
    if (this.proc.stdin.writable) this.proc.stdin.end();
    return this.done;
  }

  kill() {
    this.proc.kill();
  }
}

module.exports = { Player, toInt16 };
