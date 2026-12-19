// Turns text into something a voice can read out loud: numbers, times,
// symbols and abbreviations become words.
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const numberToWords = n => {
  if (n < 0) return "minus " + numberToWords(-n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + numberToWords(n % 100) : "");
  for (const [size, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) {
    if (n >= size) {
      const rest = n % size;
      return numberToWords(Math.floor(n / size)) + " " + name + (rest ? " " + numberToWords(rest) : "");
    }
  }
  return String(n);
};

const yearToWords = y => {
  if (y % 100 === 0) return numberToWords(y / 100) + " hundred";
  if (y >= 2000 && y < 2010) return numberToWords(y);
  const hi = Math.floor(y / 100);
  const lo = y % 100;
  return numberToWords(hi) + " " + (lo < 10 ? "oh " + ONES[lo] : numberToWords(lo));
};

const ORDINAL = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const ordinal = n => {
  const words = numberToWords(n).split(" ");
  const last = words.pop();
  const ord = ORDINAL[last] || (last.endsWith("y") ? last.slice(0, -1) + "ieth" : last + "th");
  return [...words, ord].join(" ");
};

const normalize = text =>
  text
    .replace(/[*_#`]/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1") // 1,000 -> 1000
    .replace(/(\d{1,2}):(\d{2})\s*([ap])\.?m\b/gi, (_, h, m, ap) =>
      `${numberToWords(+h)} ${+m === 0 ? "" : (+m < 10 ? "oh " : "") + numberToWords(+m)} ${ap.toUpperCase()} M`)
    .replace(/(\d{1,2}):(\d{2})/g, (_, h, m) =>
      `${numberToWords(+h)} ${+m === 0 ? "o'clock" : (+m < 10 ? "oh " : "") + numberToWords(+m)}`)
    .replace(/\b(\d{1,2})\s*([ap])\.?m\b/gi, (_, h, ap) => `${numberToWords(+h)} ${ap.toUpperCase()} M`)
    .replace(/(\d+)\s*°\s*F?/g, (_, n) => `${n} degrees`)
    .replace(/(\d+)\s*%/g, (_, n) => `${n} percent`)
    .replace(/\$(\d+)(?:\.(\d{2}))?/g, (_, d, c) => `${d} dollars${c && +c ? ` and ${+c} cents` : ""}`)
    .replace(/\b(\d+)(st|nd|rd|th)\b/g, (_, n) => ordinal(+n))
    .replace(/\b(1[1-9]\d\d|20\d\d)\b/g, (_, y) => yearToWords(+y))
    .replace(/(\d+)\.(\d+)/g, (_, a, b) => `${numberToWords(+a)} point ${b.split("").map(d => ONES[+d]).join(" ")}`)
    .replace(/\d+/g, n => numberToWords(+n))
    .replace(/&/g, " and ")
    .replace(/\bmph\b/gi, "miles per hour")
    .replace(/\bkm\/h\b/gi, "kilometers per hour")
    .replace(/\s+/g, " ")
    .trim();

// Split into sentences so long answers can start playing sooner.
const sentences = text =>
  normalize(text)
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean);

// Split into short phrases with the pause to leave after each, so speech
// isn't rushed: [{ text, pauseMs }]. Commas, semicolons and colons get
// commaPauseMs; sentence ends get sentencePauseMs (nothing after the last).
// Numbers are turned into words first, so "1,000" isn't split at its comma.
const phrases = (text, { sentencePauseMs = 0, commaPauseMs = 0 } = {}) => {
  const out = [];
  for (const sentence of sentences(text)) {
    const parts = commaPauseMs ? sentence.split(/(?<=[,;:])\s+/) : [sentence];
    parts.forEach((part, i) => {
      const t = part.trim();
      if (t) out.push({ text: t, pauseMs: i < parts.length - 1 ? commaPauseMs : sentencePauseMs });
    });
  }
  if (out.length) out[out.length - 1].pauseMs = 0;
  return out;
};

module.exports = { normalize, sentences, phrases, numberToWords };
