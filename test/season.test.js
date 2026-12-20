const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { currentSeason, getOutfit, makeOutfitTool, seasonLines, pickGreeting } = require("../src/season");
const { persona } = require("../src/brain/persona");
const pub = require("../config.json");

const temp = () => ({ ...pub, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "harry-")) });
const on = (m, d) => new Date(2026, m - 1, d, 12);
const name = (m, d, c = pub) => currentSeason(c, on(m, d))?.name ?? null;

test("seasons: right one on the right day, over New Year too", () => {
  assert.equal(name(12, 1), "Christmas");
  assert.equal(name(12, 26), "Christmas");
  assert.equal(name(12, 27), "New Year");
  assert.equal(name(1, 2), "New Year");
  assert.equal(name(1, 3), null);
  assert.equal(name(10, 31), "Halloween");
  assert.equal(name(11, 2), null);
  for (const d of [22, 28]) assert.equal(name(11, d), "Thanksgiving");
  assert.equal(currentSeason({}), null);
});

test("seasons: a birthday beats the season around it", () => {
  const c = { seasons: { ...pub.seasons, Birthday: { from: "12-19", to: "12-19", mood: "x" } } };
  assert.equal(name(12, 19, c), "Birthday");
  assert.equal(name(12, 20, c), "Christmas");
});

test("outfit: remembered until it comes off, never invented", () => {
  const c = temp();
  const tool = makeOutfitTool(c);
  assert.match(seasonLines(c, { date: on(12, 19) }).join(" "), /aren't wearing any costume/);
  assert.equal(tool.run({ whose: "harry", wearing: "an elf hat and bells around your neck." }).now_wearing, "an elf hat and bells around your neck");
  assert.match(persona(c, { date: on(12, 19) }), /you are wearing an elf hat and bells around your neck/);
  assert.match(pickGreeting(c, { date: on(12, 19), rand: () => 0.99 }), /bells around my neck/);
  assert.equal(tool.run({ whose: "harry", wearing: "" }).now_wearing, "just your usual clothes");
  assert.equal(getOutfit(c), null);
  assert.ok(tool.run({ whose: "harry" }).error);
  assert.ok(tool.run({ whose: "the user", wearing: "a red sweater" }).error);
  assert.equal(getOutfit(c), null);
});

test("appearance: he knows his body and clothes, with or without a costume", () => {
  const c = temp();
  const knows = () => {
    const p = persona(c, { date: on(12, 19) });
    for (const part of [c.appearance.body, c.appearance.looks, c.appearance.clothes]) assert.ok(p.includes(part));
    return p;
  };
  assert.match(knows(), /just your usual clothes/);
  makeOutfitTool(c).run({ whose: "harry", wearing: "an elf hat" });
  assert.match(knows(), /on top of your usual clothes, you are wearing an elf hat/);
  assert.doesNotMatch(persona({ ...c, appearance: undefined }), /undefined/);
});

test("seasonal jokes are only allowed part of the time", () => {
  const c = temp();
  const says = (rand, date) => seasonLines(c, { date, rand }).join(" ");
  assert.match(says(0.1, on(12, 19)), /you may make one short dry joke/);
  assert.match(says(0.9, on(12, 19)), /don't mention the time of year unless/);
  assert.doesNotMatch(says(0.1, on(3, 15)), /may make one|time of year/i);
});

test("greetings: always something to say, any day", () => {
  const c = temp();
  for (let i = 0; i < 366; i++) assert.ok(pickGreeting(c, { date: new Date(2028, 0, 1 + i, 12) }).length > 3);
});
