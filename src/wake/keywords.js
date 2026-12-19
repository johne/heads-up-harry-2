// Turns plain wake phrases ("hey harry") into the token form the sherpa-onnx
// keyword spotter needs ("▁HE Y ▁HA R RY"), in pure Node.
//
// The spotter's model splits words into sub-word pieces from its tokens.txt.
// We don't know exactly how it will split a word, so for each word we list
// the few shortest ways to spell it with those pieces and give the spotter
// every combination. Any of them matching counts as the wake phrase.
const fs = require("node:fs");

const MAX_PER_WORD = 3;
const MAX_LINES = 12;

const loadPieces = tokensFile =>
  new Set(
    fs
      .readFileSync(tokensFile, "utf8")
      .split("\n")
      .map(line => line.split(" ")[0])
      .filter(Boolean)
  );

// All ways to write `word` as pieces; the first piece carries the "▁"
// word-start marker (or is "▁" on its own). Shortest spellings first.
const spellings = (word, pieces) => {
  const results = [];
  const rest = (pos, acc) => {
    if (results.length > 200) return;
    if (pos === word.length) {
      results.push(acc);
      return;
    }
    for (let end = word.length; end > pos; end--) {
      const piece = word.slice(pos, end);
      if (pieces.has(piece)) rest(end, [...acc, piece]);
    }
  };
  for (let end = word.length; end > 0; end--) {
    const first = "▁" + word.slice(0, end);
    if (pieces.has(first)) rest(end, [first]);
  }
  if (pieces.has("▁")) rest(0, ["▁"]);
  return results.sort((a, b) => a.length - b.length);
};

const tokenizePhrase = (phrase, pieces) => {
  const words = phrase.toUpperCase().replace(/[^A-Z' ]/g, " ").split(/\s+/).filter(Boolean);
  let combos = [[]];
  for (const word of words) {
    const options = spellings(word, pieces).slice(0, MAX_PER_WORD);
    if (!options.length) throw new Error(`can't spell "${word}" for the wake word model`);
    combos = combos.flatMap(c => options.map(o => [...c, ...o]));
  }
  return { words, combos: combos.slice(0, MAX_LINES) };
};

// One line per spelling: "<tokens> :<boost> #<threshold> @<LABEL>"
const keywordsBuffer = (phrases, tokensFile, { boost, threshold }) => {
  const pieces = loadPieces(tokensFile);
  const lines = [];
  for (const phrase of phrases) {
    const { words, combos } = tokenizePhrase(phrase, pieces);
    const label = words.join("_");
    for (const combo of combos) lines.push(`${combo.join(" ")} :${boost} #${threshold} @${label}`);
  }
  return lines.join("\n") + "\n";
};

module.exports = { keywordsBuffer, tokenizePhrase, loadPieces };
