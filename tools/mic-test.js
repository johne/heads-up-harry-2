// How well does Harry understand you through his own microphone? You read ten
// phrases out loud; it shows what he heard and saves the recordings, so mic
// positions (and speech models) can be compared on the same real speech.
// On the Pi, with Harry stopped (only one program can use the mic):
//   pm2 stop harry
//   node tools/mic-test.js covered      mic where it is now
//   node tools/mic-test.js open         mic uncovered or moved
//   pm2 start harry
// The name is up to you. Recordings go to data/mic-test/<name>/ and stay on
// the Pi. Nothing is sent anywhere. Stand where you normally talk to him.
const fs = require("node:fs");
const path = require("node:path");
const config = require("../src/config");
const Mic = require("../src/audio/mic");
const { createRecognizer, sherpa } = require("../src/speech/engine");
const { sleep } = require("../src/util");

const PHRASES = [
  "Hey Harry, what time is it?",
  "Hey Harry, will I need a jacket tomorrow?",
  "Hey Harry, set a timer for ten minutes.",
  "What was the football score today?",
  "Turn on the holiday lights.",
  "Tell me about Leonardo da Vinci's drawings.",
  "What is the plot of Mixed Nuts?",
  "Set your volume to eighty percent.",
  "Can you speak Italian?",
  "Remind me to take out the trash at seven."
];
const SECONDS = 5;

const NUMBERS = { ten: "10", eighty: "80", seven: "7", percent: "%" };
const words = s =>
  s.toLowerCase().replace(/%/g, " % ").replace(/['’]/g, "").replace(/[^a-z0-9% ]/g, " ").split(/\s+/).filter(Boolean).map(w => NUMBERS[w] || w);

// Share of the words he got right, in order (0-1).
const wordScore = (said, heard) => {
  const a = words(said);
  const b = words(heard);
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  a.forEach((w, i) => {
    const next = [i + 1];
    b.forEach((v, j) => next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (w === v ? 0 : 1))));
    row = next;
  });
  return Math.max(0, 1 - row[b.length] / a.length);
};

const main = async () => {
  const name = process.argv[2];
  if (!name || !/^[\w-]+$/.test(name)) {
    console.log("Give this test a name, e.g.: node tools/mic-test.js covered");
    process.exit(2);
  }
  const dir = path.join(config.dataDir, "mic-test", name);
  if (fs.existsSync(dir)) {
    console.log(`There's already a test called "${name}" in ${dir}. Pick another name.`);
    process.exit(2);
  }
  console.log("Loading...");
  const recognizer = await createRecognizer(config);
  const recognize = speech => {
    const padded = new Float32Array(speech.length + 8000);
    padded.set(speech, 4000);
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples: padded, sampleRate: 16000 });
    recognizer.decode(stream);
    return recognizer.getResult(stream).text.trim();
  };

  const mic = new Mic(config.audio, config.isPi);
  let chunks = null;
  let alive = false;
  mic.on("samples", s => {
    alive = true;
    if (chunks) chunks.push(s);
  });
  mic.start();
  for (let i = 0; i < 50 && !alive; i++) await sleep(100);
  if (!alive) {
    console.log("No sound from the mic. Is Harry still running? Stop him first: pm2 stop harry");
    process.exit(1);
  }

  fs.mkdirSync(dir, { recursive: true });
  console.log(`\nRead each phrase when it says GO, in your normal voice. You have ${SECONDS} seconds.\n`);
  await sleep(3000);
  const results = [];
  for (const [i, said] of PHRASES.entries()) {
    console.log(`${i + 1}/${PHRASES.length}   ${said}`);
    await sleep(2500);
    console.log("       GO");
    chunks = [];
    await sleep(SECONDS * 1000);
    const samples = Float32Array.from(chunks.flatMap(c => Array.from(c)));
    chunks = null;
    const file = `${String(i + 1).padStart(2, "0")}.wav`;
    sherpa.writeWave(path.join(dir, file), { samples, sampleRate: 16000 });
    const heard = recognize(samples);
    const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-5);
    const score = wordScore(said, heard);
    results.push({ file, said, heard, score, peakDb: Math.round(20 * Math.log10(peak)) });
    console.log(`       heard: "${heard}"  (${Math.round(score * 100)}%)\n`);
  }
  mic.stop();
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(results, null, 2));

  const mean = k => results.reduce((n, r) => n + r[k], 0) / results.length;
  console.log(`"${name}": ${Math.round(mean("score") * 100)}% of the words right, loudest sound about ${Math.round(mean("peakDb"))} dB.`);
  const root = path.dirname(dir);
  for (const other of fs.readdirSync(root).filter(d => d !== name)) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(root, other, "results.json"), "utf8"));
      console.log(`"${other}": ${Math.round((r.reduce((n, x) => n + x.score, 0) / r.length) * 100)}%`);
    } catch {}
  }
  process.exit(0);
};

if (require.main === module) main();
module.exports = { wordScore };
