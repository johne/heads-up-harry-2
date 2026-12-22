// The Moonshine base recognizer crashes (and returns nothing) on 10 seconds of
// audio or more, so longer speech is cut into pieces, each at the quietest
// moment in the second half of what fits: usually a pause between words.
const RATE = 16000;
const STEP = RATE / 50; // 20 ms
const PAUSE = 8; // steps: how long a pause to look for (0.16 s)

const splitAtPauses = (samples, maxSec = 7.5) => {
  const max = Math.round(maxSec * RATE);
  const pieces = [];
  let start = 0;
  while (samples.length - start > max) {
    const energy = [];
    for (let i = start + max / 2; i + STEP <= start + max; i += STEP) {
      let e = 0;
      for (let j = i; j < i + STEP; j++) e += samples[j] * samples[j];
      energy.push(e);
    }
    let best = 0;
    let lowest = Infinity;
    for (let i = 0; i + PAUSE <= energy.length; i++) {
      let e = 0;
      for (let j = i; j < i + PAUSE; j++) e += energy[j];
      if (e < lowest) {
        lowest = e;
        best = i;
      }
    }
    const cut = start + max / 2 + (best + PAUSE / 2) * STEP;
    pieces.push(samples.slice(start, cut));
    start = cut;
  }
  pieces.push(samples.slice(start));
  return pieces;
};

module.exports = { splitAtPauses };
