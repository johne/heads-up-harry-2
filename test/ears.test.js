const test = require("node:test");
const assert = require("node:assert");
const Ears = require("../src/speech/ears");

// Stand-ins for the speech models: each "word" is 0.5 s of one loudness, and
// the recognizer reads the words back. 0 = silence.
const RATE = 16000;
const WORDS = { hey: 0.1, harry: 0.2, time: 0.3, okay: 0.4, thud: 0.9 };
const sound = (...words) => {
  const out = [];
  for (const w of words) {
    const n = typeof w === "number" ? w * RATE : RATE / 2;
    out.push(new Float32Array(n).fill(typeof w === "number" ? 0 : WORDS[w]));
  }
  const all = new Float32Array(out.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of out) {
    all.set(p, o);
    o += p.length;
  }
  return all;
};
const recognizer = {
  createStream: () => ({ acceptWaveform({ samples }) { this.samples = samples; } }),
  decode() {},
  getResult: ({ samples }) => {
    const text = Object.entries(WORDS)
      .map(([word, level]) => ({ word, n: samples.filter(v => Math.abs(v - level) < 0.01).length, at: samples.findIndex(v => Math.abs(v - level) < 0.01) }))
      .filter(w => w.n > RATE * 0.3 && w.word !== "thud")
      .sort((a, b) => a.at - b.at)
      .map(w => w.word)
      .join(" ");
    return { text };
  }
};
const makeVad = () => ({
  reset() { this.pos = 0; this.start = null; this.quiet = 0; this.segs = []; this.all = []; },
  acceptWaveform(w) {
    if (w[0] || w[w.length - 1]) {
      if (this.start === null) this.start = this.pos;
      this.quiet = 0;
    } else if (this.start !== null && (this.quiet += w.length) > RATE * 0.8) {
      const end = this.pos - this.quiet + w.length;
      this.segs.push({ start: this.start, samples: new Float32Array(end - this.start) });
      this.start = null;
    }
    this.pos += w.length;
  },
  isDetected() { return this.start !== null; },
  isEmpty() { return !this.segs.length; },
  front() { return this.segs[0]; },
  pop() { this.segs.shift(); }
});
const spotter = { createStream: () => ({ acceptWaveform() {} }), isReady: () => false };

const makeEars = () => {
  const vad = makeVad();
  vad.reset();
  const config = { wake: { backup: true, backupMaxSec: 6, earlyCheckSec: [1.1, 1.7] }, listen: { noSpeechTimeoutMs: 300, preRollSec: 0.6 } };
  return new Ears(config, { spotter, vad, recognizer });
};
// Feeds 0.1 s at a time; returns how many seconds had gone by when stop() was true.
const feed = (ears, samples, stop = () => false) => {
  for (let i = 0; i < samples.length; i += 1600) {
    ears.feed(samples.slice(i, i + 1600));
    if (stop()) return (i + 1600) / RATE;
  }
  return null;
};

test("ears: wakes while they're still talking, and hears the whole request", async () => {
  const ears = makeEars();
  let woke = false;
  let heard;
  ears.on("wake", (k, info) => {
    woke = info;
    heard = ears.listen(300, { preRoll: true });
  });
  ears.waitForWakeWord();
  const audio = sound(1, "hey", "harry", "time", "time", "time", 1.2);
  const at = feed(ears, audio, () => woke);
  assert.ok(at && at < 3, `woke at ${at} s; they stop talking at 3.5 s`);
  assert.equal(woke.early, true);
  feed(ears, audio.slice(at * RATE));
  assert.equal(await heard, "time");
});

test("ears: a sound without words, or just the wake word, doesn't end the listening", async () => {
  for (const first of ["thud", "harry"]) {
    const ears = makeEars();
    const heard = ears.listen(300, { preRoll: true });
    feed(ears, sound(first, 1.5, "time", 1.2));
    assert.equal(await heard, "time", first);
  }
});

test("ears: scraps of the wake word aren't requests", () => {
  const { matchWake } = require("../src/wake/backup");
  for (const t of ["Hey Harry.", "Hey", "Paying Harry.", "K. howry"]) assert.ok(matchWake.isLeftover(t), t);
  for (const t of ["What time is it?", "Stop", "Tell Harry a joke", "I'm hungry now"]) assert.ok(!matchWake.isLeftover(t), t);
});

test("ears: gives up when only noise follows; a plain 'okay' is still an answer", async () => {
  const ears = makeEars();
  const nothing = ears.listen(50, { preRoll: true });
  await new Promise(r => setTimeout(r, 120));
  assert.equal(await nothing, null);
  const answer = ears.listen(300);
  feed(ears, sound("okay", 1.2));
  assert.equal(await answer, "okay");
});

test("ears: other talk doesn't wake him", () => {
  const ears = makeEars();
  let woke = false;
  ears.on("wake", () => (woke = true));
  ears.waitForWakeWord();
  feed(ears, sound(1, "time", "okay", "time", 1.2, "time", "hey", "harry", 1.2));
  assert.equal(woke, false);
});

test("ears: remembers the last things it heard, oldest first", () => {
  const ears = makeEars();
  feed(ears, sound(30, "time", 14.5, "okay"));
  const tape = ears.lastHeard();
  assert.equal(tape.length, RATE * 45);
  assert.ok(Math.abs(tape[tape.length - 1] - WORDS.okay) < 0.001);
  assert.ok(Math.abs(tape[RATE * 29.75] - WORDS.time) < 0.001);
});

test("ears: long speech is cut at pauses, because the recognizer fails on 10 s", async () => {
  const { splitAtPauses } = require("../src/speech/pieces");
  const talk = sound(...Array(10).fill("time"), 0.5, ...Array(10).fill("harry"), 0.5, "okay", "okay");
  const pieces = splitAtPauses(talk);
  assert.equal(pieces.reduce((n, p) => n + p.length, 0), talk.length);
  assert.ok(pieces.length > 1 && pieces.every(p => p.length <= RATE * 7.5));
  assert.ok(pieces.slice(0, -1).every(p => p[p.length - 1] === 0), "cut in a pause");

  const ears = makeEars();
  ears.recognizer = { ...recognizer, getResult: st => (st.samples.length >= RATE * 10 ? { text: "" } : recognizer.getResult(st)) };
  const heard = ears.listen();
  feed(ears, sound(...Array(10).fill("time"), 0.5, ...Array(10).fill("harry"), 0.5, "okay", "okay", 1.5));
  assert.equal(await heard, "time harry okay");
});

test("mic test: scores how many words were heard right", () => {
  const { wordScore } = require("../tools/mic-test");
  assert.equal(wordScore("Set your volume to eighty percent.", "Set your volume to 80%"), 1);
  assert.equal(wordScore("What time is it?", ""), 0);
  assert.equal(wordScore("Turn on the holiday lights.", "Turn on the holiday night."), 0.8);
});
