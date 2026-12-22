// Backup wake word: decides from the main speech recognizer's text whether
// someone said "hey Harry". The small wake-word spotter misses some real
// "hey Harry"s; the recognizer often still gets something close ("Hey, Gary",
// "A hairy", "Say, hair").
//
// To keep the TV or a conversation from waking Harry, the name has to come at
// the very START of what was said:
//   - a greeting-like word, then a Harry-like word ("hey harry", "a hairy"), or
//   - a Harry-like word on its own ("Harry.")
// Anything said after it is returned as the request, so
// "Hey Harry, what time is it?" wakes him AND asks the question.

// Words the recognizer writes for "hey" (or the "hey" got swallowed).
const GREETING = new Set(["hey", "hay", "hi", "say", "a", "eh", "ay", "they", "okay", "ok", "oh", "yo"]);
// Words the recognizer writes for "Harry".
const NAME = /^(harry|harrys|hairy|harri|harrie|haree|hari|harr|hary|gary|barry|larry)$/;
// "hair", "Mary" and the like are only trusted right after a greeting word
// ("say hair", "hey Mary").
const WEAK_NAME = /^(hair|hare|heri|mary|hurry)$/;

const words = text =>
  text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

// Returns null, or { request } with whatever was said after the name ("" if
// nothing).
const matchWake = text => {
  const w = words(text || "");
  if (!w.length) return null;
  let i = 0;
  const greeted = GREETING.has(w[0]);
  if (greeted) i = 1;
  const name = w[i];
  if (!name) return null;
  const strong = NAME.test(name);
  if (!strong && !(greeted && WEAK_NAME.test(name))) return null;
  // Without a greeting, only the name on its own (possibly repeated) counts:
  // "Harry, turn that off" on TV shouldn't wake him.
  const rest = w.slice(i + 1);
  if (!greeted && rest.some(x => !NAME.test(x) && !GREETING.has(x))) return null;
  // The request is the text after the name in the original wording.
  const original = String(text).trim();
  const re = new RegExp(`^.*?\\b${name.replace(/s$/, "")}\\w*[\\s,.!?:;-]*`, "i");
  let request = original.replace(re, "").trim();
  // "Hey Harry. Hey Harry." is just the wake word twice.
  if (!request || matchWake.isOnlyWake(request)) request = "";
  return { request };
};

matchWake.isOnlyWake = text => {
  const w = words(text);
  return w.length > 0 && w.every(x => GREETING.has(x) || NAME.test(x) || WEAK_NAME.test(x));
};

// Right after the wake word: a scrap of it misheard, like "Paying Harry." or
// "K. howry", rather than a request.
matchWake.isLeftover = text => {
  const w = words(text);
  return matchWake.isOnlyWake(text) || (w.length === 2 && (NAME.test(w[1]) || /^h[a-z]*r+(y|ie|i)$/.test(w[1])));
};

// The recognizer is erratic on short clips: the same "hey Harry" can come out
// as text or as nothing depending on the silence around it. So try a few
// paddings (in samples at 16 kHz) and take the first that sounds like the wake
// word. recognize(speech, pad) returns text. Returns { text, match }.
const PADS = [0, 1600, 800, 4000];
const wakeFromSpeech = (recognize, speech, onTry, pads = PADS) => {
  let text = "";
  for (const pad of pads) {
    text = recognize(speech, pad);
    const match = matchWake(text);
    if (onTry) onTry(pad, text);
    if (match) return { text, match };
    // A whole sentence came out fine and isn't for him: don't try again.
    if (words(text).length >= 4) break;
  }
  return { text, match: null };
};

module.exports = { matchWake, wakeFromSpeech };
