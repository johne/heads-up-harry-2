// Compare voices by ear. Plays the same line in each voice.
//   node tools/voice-test.js                       the voices that suit Harry (those downloaded)
//   node tools/voice-test.js "Who dares to wake me?"
//   node tools/voice-test.js --speakers p311,p226,p245   other speakers of his first, deep voice
//   node tools/voice-test.js --effects             also try the creepy effects
//   node tools/voice-test.js --save                write .wav files to data/voice-test/
//   node tools/voice-test.js --ratio 0.8,0.72,0.65  compare playback ratios (lower = slower and deeper)
//   node tools/voice-test.js --length 1.5,1.25,1.1   compare speaking speeds at the same pitch (lower = faster)
//   node tools/voice-test.js --gravel 0,0.3,0.6,0.9  compare gravel levels on Harry's voice
//   node tools/voice-test.js --pitch 0.72,0.68,0.64  compare depths at Harry's current pace
//                                                     (each playback ratio gets a matching lengthScale)
const fs = require("node:fs");
const path = require("node:path");
const config = require("../src/config");
const { createTts, sherpa } = require("../src/speech/engine");
const { Player } = require("../src/audio/speaker");
const { applyEffects } = require("../src/speech/effects");

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
};
const line = args.find(a => !a.startsWith("--") && ![option("--speakers"), option("--ratio"), option("--length"), option("--gravel"), option("--pitch")].includes(a)) ||
  "Who dares to wake me? I was having such a lovely nightmare.";

// His first, deep voice. --speakers, --length, --gravel and --pitch try
// settings on it (get it with scripts/get-models.sh deep-voice).
const DEEP = { engine: "mimic3", dir: "models/mimic3-vctk_low", speaker: "p311", lengthScale: 1.18, noiseScale: 0.333, noiseScaleW: 0.333 };
const DEEP_RATIO = 0.68;

// The voices that suit him; see Voices in README.md.
const SEMAINE = { engine: "sherpa", model: "vits-piper-en_GB-semaine-medium", lengthScale: 1.0, noiseScale: 0.5, noiseScaleW: 0.333 };
const OTHER = { engine: "sherpa", speaker: 0, lengthScale: 1.0, noiseScale: 0.667, noiseScaleW: 0.8 };
const SUITABLE = {
  Obadiah: { ...SEMAINE, speaker: 2 },
  Spike: { ...SEMAINE, speaker: 1 },
  "HAL 9000": { ...OTHER, model: "vits-piper-hal-9000" },
  Alan: { ...OTHER, model: "vits-piper-en_GB-alan-medium" }
};

const voices = () => {
  if (!["--speakers", "--length", "--gravel", "--pitch"].some(flag)) {
    return Object.entries(SUITABLE)
      .filter(([, v]) => fs.existsSync(config.resolve(path.join("models", v.model))))
      .map(([label, voice]) => ({ label, voice }));
  }
  const list = [];
  const speakers = (option("--speakers") || DEEP.speaker).split(",");
  // --pitch: same pace as now (lengthScale / playbackRatio stays constant).
  if (option("--pitch")) {
    const pace = DEEP.lengthScale / DEEP_RATIO;
    for (const s of speakers) {
      for (const ratio of option("--pitch").split(",").map(Number)) {
        const ls = Math.round(pace * ratio * 100) / 100;
        const semis = (12 * Math.log2(ratio)).toFixed(1);
        list.push({ label: `mimic3 ${s} ratio ${ratio} (${semis} semitones) length ${ls}`, ratio, voice: { ...DEEP, speaker: s, lengthScale: ls } });
      }
    }
    return list;
  }
  const lengths = option("--length") ? option("--length").split(",").map(Number) : [DEEP.lengthScale];
  for (const s of speakers) {
    for (const ls of lengths) {
      list.push({ label: `mimic3 ${s} length ${ls}`, voice: { ...DEEP, speaker: s, lengthScale: ls } });
    }
  }
  return list;
};

const play = async (samples, rate) => {
  const p = new Player(rate, config.audio, config.isPi);
  p.write(samples);
  await p.end();
};

(async () => {
  const outDir = path.join(config.dataDir, "voice-test");
  if (flag("--save")) fs.mkdirSync(outDir, { recursive: true });
  const effectSets = option("--gravel")
    ? option("--gravel").split(",").map(Number).map(g => [`gravel ${g}`, { ...config.voice.effects, gravel: { amount: g } }])
    : flag("--effects")
    ? [["none", {}], ["gravel", { gravel: true }], ["tremolo", { tremolo: true }], ["echo", { echo: true }], ["crush", { crush: true }], ["all", { gravel: true, tremolo: true, echo: true, crush: { bits: 10 } }]]
    : [["config", config.voice.effects || {}]];
  for (const { label, voice, ratio: fixedRatio } of voices()) {
    const tts = await createTts(config, voice);
    const defaultRatio = voice.engine === "mimic3" ? DEEP_RATIO : 1.0;
    const sid = voice.speaker;
    const audio = await tts.generateAsync({ text: line, sid, speed: 1.0 });
    for (const [fx, effects] of effectSets) {
      const samples = applyEffects(audio.samples, audio.sampleRate, effects);
      const rates = fixedRatio
        ? [fixedRatio]
        : option("--ratio")
        ? option("--ratio").split(",").map(Number)
        : flag("--normal") ? [1.0, defaultRatio] : [defaultRatio];
      for (const ratio of rates) {
        const rate = Math.round(audio.sampleRate * ratio);
        const name = `${label} | effects: ${fx} | speed ${Math.round(ratio * 100)}%`;
        console.log(`playing: ${name}`);
        if (flag("--save")) {
          const file = path.join(outDir, `${name.replace(/[^\w]+/g, "_")}.wav`);
          sherpa.writeWave(file, { samples, sampleRate: rate });
        }
        await play(samples, rate);
      }
    }
  }
  process.exit(0);
})().catch(err => {
  console.error(err.message);
  process.exit(1);
});
