// End-to-end test without hardware: a fake microphone "says" things using a
// Piper voice, Harry's real ears/brain/voice handle them, and the speaker is
// replaced with a silent timer. Usage:
//   node tools/simulate.js "what time is it" "go to sleep"
// The first line is preceded by "Hey Harry". Needs models (core + one Piper
// voice from `scripts/get-models.sh voices`) and a brain (Gemini key or the
// offline model).
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const EventEmitter = require("node:events");

const config = require("../src/config");
config.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-sim-"));
config.isPi = false;
config.greetings = ["I have risen."];
config.brain.followUpSeconds = Number(process.env.FOLLOW_UP || 6);

const lines = process.argv.slice(2);
if (!lines.length) lines.push("What time is it?");

// Silent speaker: just waits as long as the audio would play.
const speaker = require("../src/audio/speaker");
speaker.Player = class {
  constructor(rate) {
    this.rate = rate;
    this.ms = 0;
  }
  write(samples) {
    const ms = (samples.length / this.rate) * 1000;
    this.ms += ms;
    return ms;
  }
  end() {
    return new Promise(r => setTimeout(r, this.ms));
  }
  kill() {}
};

// Fake mic: plays a queue of audio in real time, silence otherwise.
const queue = [];
class FakeMic extends EventEmitter {
  start() {
    const chunk = 1600; // 100 ms
    this.timer = setInterval(() => {
      let out = new Float32Array(chunk);
      if (queue.length) {
        const head = queue[0];
        out = head.subarray(0, chunk);
        if (out.length < chunk) {
          const padded = new Float32Array(chunk);
          padded.set(out);
          out = padded;
        }
        queue[0] = head.subarray(chunk);
        if (!queue[0].length) queue.shift();
      }
      this.emit("samples", out);
    }, 100);
  }
  stop() {
    clearInterval(this.timer);
  }
}
require.cache[require.resolve("../src/audio/mic")] = { exports: FakeMic };

const Assistant = require("../src/assistant");
const { createTts, sherpa } = require("../src/speech/engine");
const { log } = require("../src/log");

(async () => {
  const userVoice = await createTts(config, { engine: "sherpa", model: "vits-piper-en_GB-alan-medium", speaker: 0, lengthScale: 1.0, noiseScale: 0.667, noiseScaleW: 0.8 });
  const speech = async text => {
    const a = await userVoice.generateAsync({ text, sid: 0, speed: 1.0 });
    return new sherpa.LinearResampler(a.sampleRate, 16000).flush(a.samples);
  };
  const silence = sec => new Float32Array(Math.round(16000 * sec));

  const harry = new Assistant(config);
  const t0 = Date.now();
  await harry.start();
  log("sim", `start-up took ${Date.now() - t0} ms`);

  const said = [];
  const origSay = harry.voice.say.bind(harry.voice);
  harry.voice.say = async text => {
    said.push(text);
    return origSay(text);
  };

  // Wake word, then each line; wait for Harry to answer before the next.
  queue.push(silence(1), await speech("Hey Harry."), silence(Number(process.env.GAP || 0.3)), await speech(lines[0]), silence(1.5));
  for (let i = 1; i < lines.length; i++) {
    const before = said.length;
    while (said.length === before) await new Promise(r => setTimeout(r, 200));
    while (harry.ears.muted) await new Promise(r => setTimeout(r, 100));
    queue.push(silence(0.5), await speech(lines[i]), silence(1.5));
  }
  const before = said.length;
  while (said.length === before) await new Promise(r => setTimeout(r, 200));
  while (harry.busy) await new Promise(r => setTimeout(r, 200));
  if (process.env.WAIT_AFTER) {
    await new Promise(r => setTimeout(r, Number(process.env.WAIT_AFTER) * 1000));
    while (harry.busy) await new Promise(r => setTimeout(r, 200));
  }
  log("sim", `Harry said: ${JSON.stringify(said)}`);
  log("sim", `back to waiting for the wake word: ${harry.ears.mode === "wake"}`);
  await harry.shutdown();
  process.exit(0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
