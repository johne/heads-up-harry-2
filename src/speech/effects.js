// Optional creepy effects, applied to the voice before playback.
// All off by default; set them in config.json → voice.effects.

// Wobbling volume, like a failing old speaker. depth 0..1, rateHz ~4-8.
const tremolo = (samples, sampleRate, { depth = 0.3, rateHz = 5 } = {}) => {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const lfo = 1 - depth * (0.5 + 0.5 * Math.sin((2 * Math.PI * rateHz * i) / sampleRate));
    out[i] = samples[i] * lfo;
  }
  return out;
};

// A single echo, like a crypt. delayMs ~120-250, mix 0..0.6.
const echo = (samples, sampleRate, { delayMs = 180, mix = 0.35 } = {}) => {
  const d = Math.round((delayMs / 1000) * sampleRate);
  const out = new Float32Array(samples.length + d);
  out.set(samples);
  for (let i = 0; i < samples.length; i++) out[i + d] += samples[i] * mix;
  return out;
};

// Grit: fewer volume steps (bits 4..12). Lower = crunchier.
const crush = (samples, sampleRate, { bits = 8 } = {}) => {
  const steps = 2 ** (bits - 1);
  return samples.map(v => Math.round(v * steps) / steps);
};

// Gravel: a rough, rattling throat. All parts scale with amount (0..1, up
// to 1.5 for extreme):
//  - a choppy, uneven flutter of the volume at rateHz (vocal fry / death
//    rattle; Harry's slow playback lowers it further),
//  - strong soft-clipping distortion that roughens the tone,
//  - a buzz from the rectified voice (adds harsh harmonics),
//  - a breathy hiss that follows the voice.
// Random but repeatable, so the same line always sounds the same.
const gravel = (samples, sampleRate, { amount = 0.5, rateHz = 32 } = {}) => {
  const a = Math.max(0, Math.min(1.5, amount));
  if (!a) return samples;
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

  const out = new Float32Array(samples.length);
  const depth = Math.min(0.95, 0.9 * a);
  const drive = 1 + 14 * Math.pow(a, 1.3);
  const norm = Math.tanh(drive);
  let phase = 0;
  let step = rateHz / sampleRate;
  let cycleDepth = depth;
  let env = 0;
  let hiss = 0;
  let dc = 0;
  let peakIn = 0;
  let peakOut = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    phase += step;
    if (phase >= 1) {
      phase -= 1;
      step = (rateHz * (0.6 + 0.8 * rand())) / sampleRate; // uneven rhythm
      cycleDepth = depth * (0.5 + 0.5 * rand()); // uneven strength
    }
    // Short bursts with gaps between them: choppy, not a smooth wobble.
    const pulse = Math.pow(Math.sin(Math.PI * phase), 8);
    const flutter = 1 - cycleDepth * (1 - pulse);
    let y = Math.tanh(drive * x * flutter) / norm;
    // Buzz: mix in the rectified signal (minus its average) for harshness.
    const r = Math.abs(y);
    dc += (r - dc) * 0.001;
    y += 0.6 * a * (r - dc);
    // Breath.
    env += (Math.abs(x) - env) * 0.002;
    hiss += ((rand() * 2 - 1) - hiss) * 0.4;
    y += hiss * env * 1.5 * a;
    out[i] = y;
    peakIn = Math.max(peakIn, Math.abs(x));
    peakOut = Math.max(peakOut, Math.abs(y));
  }
  // Same loudness peak as the clean voice.
  if (peakOut > 0 && peakIn > 0) {
    const g = peakIn / peakOut;
    for (let i = 0; i < out.length; i++) out[i] *= g;
  }
  return out;
};

const EFFECTS = { gravel, tremolo, echo, crush };

// effects: { gravel: { amount: 0.5 } | true, tremolo: {...} | true, echo: {...} | true, crush: {...} | true }
const applyEffects = (samples, sampleRate, effects = {}) => {
  let out = samples;
  for (const [name, opts] of Object.entries(effects)) {
    if (!opts || !EFFECTS[name]) continue;
    out = EFFECTS[name](out, sampleRate, opts === true ? {} : opts);
  }
  return out;
};

module.exports = { applyEffects };
