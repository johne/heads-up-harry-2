// Shows how loud the microphone hears you and when the wake word fires,
// so you can tune the mic and wake-word sensitivity. On the Pi, stop Harry
// first (only one program can use the mic):
//   pm2 stop harry && node tools/wake-test.js ; pm2 start harry
// Options (try one at a time, then put the winner in config.json):
//   --gain 2         software mic boost (config: audio.micGain)
//   --threshold 0.15 lower = wakes more easily, more false wakes (config: wake.threshold)
//   --boost 2.5      higher = favours "hey harry" more (config: wake.boost)
// After each thing you say, it also prints what Harry's main speech
// recognizer heard, and whether the wake-word model caught it:
//   [CAUGHT] "Hey Harry."      or      [missed] "Hey Harry, what time is it?"
// [BACKUP] means the spotter missed it but the backup listener (wake.backup:
// "hey Harry" at the start of what the recognizer heard) would have woken him.
// --save writes each piece of speech to data/wake-test/ as a .wav, plus the
// whole session as session.wav, for analysis.
const fs = require("node:fs");
const path = require("node:path");
const config = require("../src/config");
const { sherpa } = require("../src/speech/engine");
const Mic = require("../src/audio/mic");
const { wakeFromSpeech } = require("../src/wake/backup");
const { createKeywordSpotter, createVad, createRecognizer, VAD_WINDOW } = require("../src/speech/engine");

const opt = name => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : Number(process.argv[i + 1]);
};
const gain = opt("gain") ?? (config.isPi ? config.audio.micGain ?? 1 : 1);
config.audio.micGain = gain;
config.wake.threshold = opt("threshold") ?? config.wake.threshold;
config.wake.boost = opt("boost") ?? config.wake.boost;

const spotter = createKeywordSpotter(config);
let stream = spotter.createStream();
const mic = new Mic(config.audio, config.isPi);
mic.gain = gain;

const db = v => (v > 0 ? 20 * Math.log10(v) : -99);
let peak = 0;
let sumSq = 0;
let count = 0;
let wakes = 0;
let backups = 0;
const save = process.argv.includes("--save");
const saveDir = path.join(config.dataDir, "wake-test");
if (save) {
  fs.rmSync(saveDir, { recursive: true, force: true });
  fs.mkdirSync(saveDir, { recursive: true });
}
let clip = 0;
const session = [];
let wokeDuringSegment = false;

// The main recognizer, on each stretch of speech the VAD finds.
const vad = createVad(config);
let recognizer = null;
let pending = new Float32Array(0);
// Recent audio (absolute sample positions), to start each piece of speech
// 0.3 s before the VAD noticed it, as Harry's ears do.
let history = new Float32Array(0);
let historyStart = 0;
let fed = 0;
const remember = w => {
  const keep = 16000 * 30;
  const all = new Float32Array(history.length + w.length);
  all.set(history);
  all.set(w, history.length);
  const drop = Math.max(0, all.length - keep);
  history = all.subarray(drop);
  historyStart += drop;
  fed += w.length;
};
const withLeadIn = seg => {
  const from = Math.max(historyStart, seg.start - 4800);
  const to = seg.start + seg.samples.length;
  return to <= from ? seg.samples : history.slice(from - historyStart, to - historyStart);
};
const transcribe = (speech, pad = 4000) => {
  if (!recognizer) return "(recognizer still loading)";
  const padded = new Float32Array(speech.length + pad * 2);
  padded.set(speech, pad);
  const st = recognizer.createStream();
  st.acceptWaveform({ samples: padded, sampleRate: 16000 });
  recognizer.decode(st);
  return recognizer.getResult(st).text.trim();
};
const feedVad = samples => {
  const all = new Float32Array(pending.length + samples.length);
  all.set(pending);
  all.set(samples, pending.length);
  let pos = 0;
  for (; pos + VAD_WINDOW <= all.length; pos += VAD_WINDOW) {
    const w = all.slice(pos, pos + VAD_WINDOW);
    remember(w);
    vad.acceptWaveform(w);
    while (!vad.isEmpty()) {
      const seg = vad.front(false);
      vad.pop();
      const text = transcribe(withLeadIn(seg));
      const sec = (seg.samples.length / 16000).toFixed(1);
      const backup =
        !wokeDuringSegment &&
        config.wake.backup !== false &&
        seg.samples.length <= 16000 * (config.wake.backupMaxSec ?? 6) &&
        recognizer &&
        wakeFromSpeech(transcribe, withLeadIn(seg)).match;
      if (backup) backups++;
      const tag = wokeDuringSegment
        ? "[CAUGHT]"
        : backup
        ? "[BACKUP]"
        : /harr|hairy|haree/i.test(text)
        ? "[missed]"
        : "[      ]";
      console.log(`\n   ${tag} ${sec}s  heard: "${text}"`);
      if (save) {
        clip++;
        const name = `${String(clip).padStart(2, "0")}-${tag.replace(/[^a-z]/gi, "") || "other"}.wav`;
        sherpa.writeWave(path.join(saveDir, name), { samples: withLeadIn(seg), sampleRate: 16000 });
        console.log(`   saved ${name}`);
      }
      wokeDuringSegment = false;
    }
  }
  pending = all.slice(pos);
};

let ready = false;
mic.on("samples", samples => {
  if (!ready) {
    ready = true;
    console.log(`\n=== READY: START SPEAKING NOW (${((Date.now() - t0) / 1000).toFixed(1)} s to start) ===\n`);
  }
  for (const s of samples) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
    sumSq += s * s;
  }
  count += samples.length;
  stream.acceptWaveform({ sampleRate: 16000, samples });
  if (save) session.push(samples);
  feedVad(samples);
  while (spotter.isReady(stream)) {
    spotter.decode(stream);
    const result = spotter.getResult(stream);
    if (result.keyword) {
      wakes++;
      wokeDuringSegment = true;
      console.log(`\n   >>> WAKE WORD #${wakes} (${result.keyword})`);
      spotter.reset(stream);
    }
  }
});

// Twice a second: a level meter. Speech at normal distance should reach
// roughly -30 to -10 dB peak; quieter than -40 dB is too quiet to hear well.
setInterval(() => {
  if (!count) return;
  const rms = Math.sqrt(sumSq / count);
  const p = db(peak);
  const bar = "#".repeat(Math.max(0, Math.round((p + 60) / 2)));
  const note = p >= -1 ? "  CLIPPING: too loud" : p < -45 ? "  (quiet)" : "";
  process.stdout.write(`\rpeak ${p.toFixed(0).padStart(4)} dB  avg ${db(rms).toFixed(0).padStart(4)} dB  |${bar.padEnd(30)}|${note}          `);
  peak = 0;
  sumSq = 0;
  count = 0;
}, 500);

const t0 = Date.now();
console.log("Loading the speech models and starting the mic... wait for READY.");
(async () => {
  recognizer = await createRecognizer(config);
  console.log(`Say "${config.wake.phrases.join('" or "')}" from where you'd normally talk to Harry. Ctrl-C to stop.`);
  console.log(`gain ${gain}, threshold ${config.wake.threshold}, boost ${config.wake.boost}\n`);
  mic.start();
})();
process.on("SIGINT", () => {
  mic.stop();
  console.log(`\n\n${wakes} wake word(s) heard by the spotter, plus ${backups} more by the backup listener (${wakes + backups} in all).`);
  if (save && session.length) {
    const total = session.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const c of session) {
      all.set(c, o);
      o += c.length;
    }
    sherpa.writeWave(path.join(saveDir, "session.wav"), { samples: all, sampleRate: 16000 });
    console.log(`Saved ${clip} clips and session.wav in ${saveDir}`);
  }
  process.exit(0);
});
