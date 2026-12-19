// Harry's original voice: the Mimic3 "vctk_low" model (speaker p311 by
// default), run directly with ONNX Runtime so no Python is needed.
//
// Mimic3 normally uses a Python phonemizer. Instead we look words up in the
// vits-vctk pronunciation dictionary (sorted, so we binary-search it without
// loading a million entries into memory) and convert its phonemes to the
// Mimic3 phoneme set.
const fs = require("node:fs");
const path = require("node:path");
const { sentences } = require("./text");
const { log } = require("../log");

// Dictionary phonemes -> Mimic3 phonemes. Pairs are merged first.
const PAIRS = { "a ɪ": "aɪ", "a ʊ": "aʊ", "e ɪ": "eɪ", "o ʊ": "oʊ", "ɔ ɪ": "ɔɪ", "d ʒ": "d͡ʒ", "t ʃ": "t͡ʃ", "ɜ ɹ": "ɚ" };
const SINGLES = {
  "ɾ": "t", "ᵻ": "ɪ", "ɐ": "ə", "ʔ": "t", "r": "ɹ", "x": "k", "ɬ": "l", "ç": "h",
  "o": "oʊ", "a": "æ", "e": "ɛ", "ɜ": "ɚ", "ɑ": "ɑ"
};
const DROP = new Set(["ː", "̩", ".", "̃", "ʲ"]);

// Little words run into the next word ("to the grave"); with wordPauseMs, the
// gap goes before the next longer word instead.
const ATTACH = new Set(("a an the to of in on at by for and or but is are was am be it it's i i'm my your his her its our their " +
  "you he she we they that this as if so with from has have had will would can could do does not no").split(" "));

// Shorten every silence inside a piece of speech to `keep` samples at most.
// Silence at the very start and end is left alone.
const squeezeGaps = (samples, keep, window = 150) => {
  const n = Math.floor(samples.length / window);
  const level = new Float32Array(n);
  let max = 0;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * window; j < (i + 1) * window; j++) sum += samples[j] * samples[j];
    level[i] = Math.sqrt(sum / window);
    max = Math.max(max, level[i]);
  }
  const loud = i => level[i] >= max * 0.04;
  const pieces = [];
  let from = 0; // start of what still has to be copied
  let last = -1; // last loud window
  for (let i = 0; i < n; i++) {
    if (!loud(i)) continue;
    const gap = (i - last - 1) * window;
    if (last >= 0 && gap > keep) {
      // Cut the middle out, keeping the fade-out and the attack.
      pieces.push(samples.subarray(from, (last + 1) * window + Math.floor(keep / 2)));
      from = i * window - Math.ceil(keep / 2);
    }
    last = i;
  }
  pieces.push(samples.subarray(from));
  const out = new Float32Array(pieces.reduce((t, p) => t + p.length, 0));
  let pos = 0;
  for (const p of pieces) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
};

class Lexicon {
  constructor(file) {
    this.buf = fs.readFileSync(file);
    this.cache = new Map();
  }

  // Binary search for a line starting with "<word> ".
  lookup(word) {
    if (this.cache.has(word)) return this.cache.get(word);
    const key = Buffer.from(word + " ");
    const buf = this.buf;
    let lo = 0;
    let hi = buf.length;
    let found = null;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      let start = mid;
      while (start > 0 && buf[start - 1] !== 10) start--;
      let end = buf.indexOf(10, start);
      if (end === -1) end = buf.length;
      const cmp = Buffer.compare(buf.subarray(start, Math.min(start + key.length, end + 1)), key);
      if (cmp === 0) {
        found = buf.toString("utf8", start + key.length, end).trim().split(" ");
        break;
      }
      if (cmp < 0) lo = end + 1;
      else hi = start;
    }
    this.cache.set(word, found);
    return found;
  }
}

const toMimic = phones => {
  const out = [];
  const list = phones.filter(p => !DROP.has(p));
  for (let i = 0; i < list.length; i++) {
    const pair = list[i] + " " + list[i + 1];
    if (PAIRS[pair]) {
      out.push(PAIRS[pair]);
      i++;
    } else {
      out.push(SINGLES[list[i]] || list[i]);
    }
  }
  return out;
};

class Mimic3 {
  static async create(config, voice = config.voice) {
    const ort = require("onnxruntime-node");
    const dir = config.resolve(voice.dir || "models/mimic3-vctk_low");
    const self = new Mimic3();
    self.voice = voice;
    self.playbackRatio = config.audio.playbackRatio || 1;
    self.ort = ort;
    self.session = await ort.InferenceSession.create(path.join(dir, "generator.onnx"), {
      intraOpNumThreads: 2
    });
    self.ids = new Map(
      fs.readFileSync(path.join(dir, "phonemes.txt"), "utf8")
        .split("\n").filter(Boolean)
        .map(line => {
          const [id, ph] = line.split(" ");
          return [ph, Number(id)];
        })
    );
    self.speakers = fs.readFileSync(path.join(dir, "speakers.txt"), "utf8").split("\n").filter(Boolean);
    self.lexicon = new Lexicon(config.resolve(voice.lexicon || "models/vits-vctk/lexicon.txt"));
    self.sampleRate = 22050;
    self.numSpeakers = self.speakers.length;
    return self;
  }

  speakerId(sid) {
    if (typeof sid === "number") return sid;
    const i = this.speakers.indexOf(String(sid));
    return i === -1 ? 0 : i;
  }

  wordPhones(word) {
    const clean = word.toLowerCase().replace(/[^a-z']/g, "");
    if (!clean) return [];
    let phones = this.lexicon.lookup(clean);
    if (!phones && clean.endsWith("'s")) {
      const base = this.lexicon.lookup(clean.slice(0, -2));
      if (base) phones = [...base, "z"];
    }
    if (!phones && clean.includes("'")) phones = this.lexicon.lookup(clean.replace(/'/g, ""));
    if (!phones) {
      // Unknown word: spell it out letter by letter.
      log("mimic3", `no pronunciation for "${clean}", spelling it`);
      phones = [...clean.replace(/'/g, "")].flatMap(ch => this.lexicon.lookup(ch) || []);
    }
    return toMimic(phones);
  }

  // The input format of the phonemes2ids library (MIT), "tokens_and_words":
  //   ^ _ [p _ p _ # _] [p _ p _ # _] ... $
  // Every phoneme is followed by "_", every word ends with "# _", and
  // punctuation becomes pause "words" ("·" for commas, "· ·" at sentence ends).
  sentenceIds(sentence) {
    const words = [];
    // Mimic3 auto-appends "."; a phrase that ends in a comma (Harry speaks
    // long sentences a phrase at a time) keeps its comma pause instead.
    const text = /[.!?,;:]$/.test(sentence) ? sentence : sentence + ".";
    const list = text.split(/\s+/);
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      // "A M" / "P M" are letters, kept apart so they don't sound like "am".
      const letter = /^[AP]$/.test(raw) && /^M\b/.test(list[i + 1] || "");
      // The word "a" is "uh"; the dictionary only has the letter ("ay").
      const phones = !letter && /^a$/i.test(raw) ? ["ə"] : this.wordPhones(raw);
      if (phones.length) words.push(phones);
      if (/[,;:]$/.test(raw)) words.push(["·"]);
      else if (/[.!?]$/.test(raw)) words.push(["·", "·"]);
      else if (letter || (this.voice.wordPauseMs && i < list.length - 1 && !ATTACH.has(raw.toLowerCase()))) words.push(["·"]);
    }
    const blank = this.ids.get("_");
    const ids = [this.ids.get("^"), blank];
    for (const word of words) {
      for (const ph of [...word, "#"]) {
        const id = this.ids.get(ph);
        if (id === undefined) {
          log("mimic3", `unknown phoneme "${ph}"`);
          continue;
        }
        ids.push(id, blank);
      }
    }
    ids.push(this.ids.get("$"));
    return ids;
  }

  async synthesize(sentence, sid) {
    const ids = this.sentenceIds(sentence);
    const { Tensor } = this.ort;
    const v = this.voice;
    const feeds = {
      input: new Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new Tensor("float32", Float32Array.from([v.noiseScale ?? 0.333, v.lengthScale ?? 1.2, v.noiseScaleW ?? 0.333]), [3]),
      sid: new Tensor("int64", BigInt64Array.from([BigInt(this.speakerId(sid))]), [1])
    };
    const result = await this.session.run(feeds);
    const samples = Float32Array.from(result.output.data);
    const gapMs = v.wordPauseMs || (/\b[AP] M\b/.test(sentence) ? 90 : 0);
    if (!gapMs) return samples;
    // The model's pauses vary a lot; trim them all to the length asked for
    // (as heard, at Harry's slowed-down playback).
    return squeezeGaps(samples, Math.round((gapMs / 1000) * this.sampleRate * this.playbackRatio));
  }

  // Same shape as sherpa-onnx's OfflineTts.generateAsync, so either engine
  // can be Harry's voice.
  async generateAsync({ text, sid, onProgress }) {
    const parts = [];
    const list = sentences(text);
    for (let i = 0; i < list.length; i++) {
      const samples = await this.synthesize(list[i], sid);
      parts.push(samples);
      if (onProgress && onProgress({ samples, progress: (i + 1) / list.length }) === false) break;
    }
    const total = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let pos = 0;
    for (const p of parts) {
      total.set(p, pos);
      pos += p.length;
    }
    return { samples: total, sampleRate: this.sampleRate };
  }
}

module.exports = { Mimic3, toMimic, Lexicon, squeezeGaps };
