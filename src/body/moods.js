// Harry's moods: what he does with his head for each answer.
//   "up"    all the way up        "half"  partway, and answer from there
//   "down"  stay (or sink back) down      "stay"  leave the head where it is
const MOODS = ["neutral", "curious", "menacing", "amused", "bored", "sulking", "offended"];

// The brain starts each answer with its mood, e.g. "[bored] It's Tuesday."
// Returns { mood, text } with every mood tag removed from what he says, and
// tags for moods he made up ("[confused]"), which he would read out loud.
const splitMood = raw => {
  const s = String(raw || "");
  const tag = new RegExp(`[\\[(*]+\\s*(?:mood:?\\s*)?(${MOODS.join("|")})\\s*[\\])*]+[:,]?\\s*`, "gi");
  const first = tag.exec(s);
  return { mood: first ? first[1].toLowerCase() : "neutral", text: s.replace(tag, "").replace(/\[[a-z ]{1,20}\]\s*/gi, "").trim() };
};

const RISES = new Set(["curious", "menacing"]);
const DROPS = new Set(["offended", "sulking"]);

// quick: a task was done (time, plugs, timers...). turn: 1 for the first
// question. head: "down", "part" or "up". rand: 0-1.
const pose = ({ mood, text, quick, turn, head, quiet, rand }, { longWords = 22, halfChance = 0.25 } = {}) => {
  if (quiet) return head === "down" ? "stay" : "down";
  if (DROPS.has(mood)) return "down";
  if (head === "up") return "stay";
  if (quick) return "down";
  if (RISES.has(mood)) return "up";
  if (mood !== "bored" && (turn > 1 || text.split(/\s+/).length >= longWords)) return "up";
  return rand < halfChance ? "half" : "down";
};

const isQuiet = (quiet, date = new Date()) => {
  if (!quiet || !quiet.enabled || quiet.from === quiet.to) return false;
  const h = date.getHours() + date.getMinutes() / 60;
  return quiet.from < quiet.to ? h >= quiet.from && h < quiet.to : h >= quiet.from || h < quiet.to;
};

module.exports = { MOODS, splitMood, pose, isQuiet };
