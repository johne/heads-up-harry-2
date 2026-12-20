// What time of year it is for Harry, and what he's been dressed up in.
// Seasons are in config.json -> seasons (add family dates in config.local.json).
// The outfit is whatever people tell him he's wearing, saved in
// data/outfit.json so he remembers it after being unplugged.
const path = require("node:path");
const { writeFileAtomic, readJson } = require("./util");
const { log } = require("./log");

const monthDay = d => `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Days a season lasts, so a birthday wins over the season it falls in.
const length = ({ from, to }) => {
  const day = md => Date.UTC(2001, Number(md.slice(0, 2)) - 1, Number(md.slice(3))) / 86400000;
  return (day(to) - day(from) + 365) % 365;
};

// The season on a date, or null. from/to are "MM-DD", both included, and may
// run over New Year.
const currentSeason = (config, date = new Date()) => {
  const today = monthDay(date);
  const found = Object.entries(config.seasons || {})
    .filter(([name, s]) => !name.startsWith("_") && s && s.from && s.to)
    .map(([name, s]) => ({ name, ...s }))
    .filter(s => (s.from <= s.to ? today >= s.from && today <= s.to : today >= s.from || today <= s.to));
  return found.sort((a, b) => length(a) - length(b))[0] || null;
};

const outfitFile = config => path.join(config.dataDir, "outfit.json");

// { wearing, since } or null.
const getOutfit = config => {
  const o = config.dataDir ? readJson(outfitFile(config), null) : null;
  return o && o.wearing ? o : null;
};

const setOutfit = (config, wearing, date = new Date()) => {
  const text = String(wearing || "").trim().replace(/[.!?]+$/, "").slice(0, 200);
  const outfit = text ? { wearing: text, since: date.toLocaleDateString("en-US", { month: "long", day: "numeric" }) } : null;
  writeFileAtomic(outfitFile(config), JSON.stringify(outfit || {}));
  log("outfit", text || "nothing");
  return outfit;
};

const makeOutfitTool = config => ({
  name: "set_outfit",
  description:
    "Remember what costume or decorations you (Harry) are wearing. Use it only when someone says that YOU are wearing something ('you're wearing...', 'we put a hat on you'), or that yours came off. When they talk about their own clothes ('I'm wearing...') or anyone else's, don't use it. " +
    "wearing is every costume piece or decoration you have on now (leave out your usual clothes), with articles, e.g. 'an elf hat and bells around your neck'. Use an empty string when it all came off. You keep your usual clothes on either way.",
  parameters: { type: "object", properties: { whose: { type: "string", enum: ["harry", "the user", "someone else"], description: "Who is wearing it. 'I' or 'my' means the user." }, wearing: { type: "string" } }, required: ["whose", "wearing"] },
  run: ({ whose, wearing }) => {
    if (whose !== "harry") return { error: "Those aren't your clothes, so nothing was saved. Just answer what they said." };
    if (typeof wearing !== "string") return { error: "Say what Harry is wearing, or an empty string for nothing." };
    const outfit = setOutfit(config, wearing);
    return { ok: true, now_wearing: outfit ? outfit.wearing : "just your usual clothes" };
  }
});

// Lines for his personality. Whether he may bring it up unasked is decided
// here, not by the model, which would otherwise do it in every answer.
const seasonLines = (config, { date = new Date(), rand = Math.random() } = {}) => {
  const season = currentSeason(config, date);
  const outfit = getOutfit(config);
  const lines = [];
  if (season && season.mood) lines.push(`Time of year: ${season.mood}`);
  lines.push(
    outfit
      ? `The people you live with have dressed you up: on top of your usual clothes, you are wearing ${outfit.wearing} (since ${outfit.since}). You act put-upon and undignified about it, but secretly you're a little pleased that they bother.`
      : "You aren't wearing any costume or decorations right now, just your usual clothes. Don't say or hint that you have a costume on."
  );
  if (season || outfit) {
    const what = [season && "the time of year", outfit && "what you're wearing"].filter(Boolean).join(" or ");
    lines.push(
      rand < (config.seasonalJokeChance ?? 0.3)
        ? `In this answer you may make one short dry joke about ${what}, after answering, if it fits.`
        : `In this answer don't mention ${what} unless the user brings it up.`
    );
  }
  return lines;
};

// What he may say when he wakes up: one of his usual lines, the season's, or
// one about his outfit, each kind equally often.
const pickGreeting = (config, { date = new Date(), rand = Math.random } = {}) => {
  const season = currentSeason(config, date);
  const outfit = getOutfit(config);
  const worn = outfit && outfit.wearing.replace(/\byour\b/gi, "my");
  const kinds = [
    config.greetings,
    season && season.greetings,
    worn && [`I have risen. And I'm still wearing ${worn}.`, `Ah. I see I'm still wearing ${worn}. Wonderful.`]
  ].filter(k => k && k.length);
  const one = list => list[Math.floor(rand() * list.length)];
  return one(one(kinds));
};

module.exports = { currentSeason, getOutfit, setOutfit, makeOutfitTool, seasonLines, pickGreeting };
