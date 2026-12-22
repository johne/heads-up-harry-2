const test = require("node:test");
const assert = require("node:assert");
const { dropBodyless } = require("../src/brain/whole");

test("he never says he has no body, legs or feet", () => {
  assert.equal(dropBodyless("It is 8:17 pm. Time marches on, even when you have no feet."), "It is 8:17 pm.");
  assert.equal(dropBodyless("It is 11:03 am. Time flies when you have no body to slow you down."), "It is 11:03 am.");
  assert.equal(dropBodyless("I am a disembodied ghoul, not a bookie. The Jets won."), "The Jets won.");
  assert.equal(dropBodyless("I’m just a head. I don’t have legs. It is Monday."), "It is Monday.");
});

test("other answers are left alone", () => {
  for (const t of [
    "Snakes have no legs. They manage.",
    "Don't lose your head. I did.",
    "Nobody called. My feet are fine.",
    "I am a disembodied head.", // nothing else would be left
    "It is 3.5 miles. My arms are tired.",
    ""
  ]) assert.equal(dropBodyless(t), t);
});
