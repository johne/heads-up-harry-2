const test = require("node:test");
const assert = require("node:assert");
const { goodbye } = require("../src/goodbye");

test("goodbye: knows when they're done, and when they aren't", () => {
  for (const t of ["Thanks, Harry.", "Thank you!", "Okay, thanks.", "No thanks.", "Great, thank you so much, Harry.", "Thanks for the help."]) assert.equal(goodbye(t), "thanks", t);
  for (const t of ["Go back to sleep.", "Never mind.", "That's all, thanks.", "Good night, Harry.", "Goodbye", "Stop.", "Okay, that's it.", "Thanks. Go to sleep now."]) assert.equal(goodbye(t), "sleep", t);
  for (const t of ["", "Okay.", "No.", "Harry.", "Thanks, what about tomorrow?", "How do I go to sleep faster?", "Stop the timer.", "How do you say thank you in Italian?", "Say good night to the kids."]) assert.equal(goodbye(t), null, t);
});

test("goodbye: a lone OK counts only right after an answer", () => {
  for (const t of ["Ok.", "Okay, great.", "Cool.", "OK, Harry."]) {
    assert.equal(goodbye(t, { answered: true }), "ok", t);
    assert.equal(goodbye(t), null, t);
  }
  assert.equal(goodbye("Okay, thanks.", { answered: true }), "thanks");
  for (const t of ["No.", "Harry.", "Okay, what about tomorrow?", "Good question."]) assert.equal(goodbye(t, { answered: true }), null, t);
});

test("he keeps listening after weather and scores, not after other quick tasks", () => {
  const { isDone } = require("../src/assistant");
  const more = require("../src/config").brain.followUpTools;
  const done = (tools, text = "Fine.") => isDone({ tools, text }, more);
  assert.equal(done(["get_weather"]), false);
  assert.equal(done(["get_time", "get_sports_scores"]), false);
  assert.equal(done(["get_time"]), true);
  assert.equal(done(["set_reminder"]), true);
  assert.equal(done(["set_plug"], "Which lights?"), false);
  assert.equal(done([]), false);
});
