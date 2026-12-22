// Harry has a whole body (config.json -> appearance), but the small Gemini
// model likes to joke that he's only a head. Drops sentences like "Time
// marches on, even when you have no feet", unless nothing else would be left.
const PART = "(?:body|torso|legs?|feet|foot|toes|knees|shoes|lower half)";
const SELF = /\b(i|i'm|i've|i'd|i'll|me|my|mine|you|your|you're|you've)\b/i;
const MISSING = new RegExp(
  `\\bdisembodied\\b|\\b(?:just|only|merely|nothing but) a (?:\\w+ )?(?:head|skull)\\b|\\bbodiless\\b|\\blegless\\b|\\bfootless\\b|` +
    `\\b(?:no|without(?: an?| any| my)?|lack(?:ing)?(?: an?| any)?|missing(?: an?| my)?|(?:don't|do not|didn't) (?:even )?have(?: an?| any)?|haven't got(?: an?| any)?) ${PART}\\b`,
  "i"
);

const dropBodyless = text => {
  const sentences = String(text || "").split(/(?<=[.!?]["')]?)\s+/);
  const kept = sentences.filter(s => !(MISSING.test(s.replace(/’/g, "'")) && SELF.test(s.replace(/’/g, "'"))));
  return kept.length && kept.length < sentences.length ? kept.join(" ") : text;
};

module.exports = { dropBodyless };
