const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { makeTools, findFood, fits, tidy } = require("../src/tools/cooks");
const { runTool } = require("../src/tools");
const { persona } = require("../src/brain/persona");

// A stand-in for the cooking app. answer("GET /api/status", body) -> [status, reply], or null to stay silent.
const app = async (t, answer, timeoutMs = 2000) => {
  const got = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const what = `${req.method} ${req.url}`;
    const body = raw ? JSON.parse(raw) : undefined;
    got.push({ what, body, origin: req.headers.origin });
    const reply = answer(what, body);
    if (!reply) return;
    res.writeHead(reply[0], { "Content-Type": "application/json" });
    res.end(typeof reply[1] === "string" ? reply[1] : JSON.stringify(reply[1]));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { got, tools: makeTools({ cooks: { url: `http://127.0.0.1:${server.address().port}`, timeoutMs } }) };
};
// Someone says something new.
const speak = (tools, text = "Pizza oven, next step.") => tools.forEach(x => x.onQuestion && x.onQuestion(text));
const FOODS = ["Pulled pork", "Shawarma", "Pork belly"];

test("cooks: off without an address", () => {
  assert.deepEqual(makeTools({}), []);
  assert.deepEqual(makeTools({ cooks: { url: null } }), []);
  assert.doesNotMatch(persona({ name: "Harry" }), /get_cook_status/);
  assert.match(persona({ name: "Harry", cooks: { url: "http://x" } }), /get_cook_status/);
});

test("cooks: finds the food someone means, but never guesses between two", () => {
  assert.equal(findFood(FOODS, "pulled pork"), "Pulled pork");
  assert.equal(findFood(FOODS, "the shawarma"), "Shawarma");
  assert.equal(findFood(FOODS, "belly"), "Pork belly");
  assert.equal(findFood(FOODS, "pork"), null);
  assert.equal(findFood(FOODS, "brisket"), null);
  assert.equal(findFood(FOODS, ""), null);
});

test("cooks: reads the probes, with or without a cook", async t => {
  const probes = [{ name: "Probe 1", lowestF: 141, ambientF: 238, secondsAgo: 4 }];
  const a = await app(t, () => [200, { cook: { name: "Pulled pork", targetF: 165 }, probes }]);
  assert.deepEqual(await runTool(a.tools, "get_cook_status"), { cook: { name: "Pulled pork", targetF: 165 }, probes });
  const b = await app(t, () => [200, { cook: null, probes }]);
  assert.equal((await runTool(b.tools, "get_cook_status")).cook, "nothing is cooking");
});

test("cooks: old readings are taken out and pointed out", async t => {
  const { tools } = await app(t, () => [200, { cook: { name: "Pulled pork", step: { waitingFor: "temperature" } }, probes: [{ name: "Probe 1", lowestF: 141, secondsAgo: 4 }, { name: "Probe 2", lowestF: 147, secondsAgo: 900 }] }]);
  const r = await runTool(tools, "get_cook_status");
  assert.equal(r.probes[0].lowestF, 141);
  assert.equal(r.probes[1].lowestF, undefined);
  assert.match(r.probes[1].problem, /15 minutes ago/);
  assert.match(r.mustMention, /Probe 2/);
});

const foods = [200, { foods: FOODS.map(name => ({ name, steps: 3 })) }];

test("cooks: no probes while the meat rests isn't a problem to mention", async t => {
  const { tools } = await app(t, () => [200, { cook: { name: "Pulled pork", step: { id: "s9", name: "Rest", waitingFor: "timer", minutesLeft: 40 } }, probes: [] }]);
  assert.equal((await runTool(tools, "get_cook_status")).mustMention, undefined);
});

test("cooks: probes that are put away aren't a problem, and were never heard 'minutes ago'", async t => {
  const { tools } = await app(t, what => (what === "GET /api/foods" ? [200, { foods: [] }] : [200, { cook: null, probes: [{ name: "Probe 1", lowestF: null, secondsAgo: 999999 }] }]));
  const r = await runTool(tools, "get_cook_status");
  assert.equal(r.mustMention, undefined);
  assert.match(r.probes[0].problem, /not heard lately/);
  assert.match((await runTool(tools, "start_cook", { name: "pork" })).error, /No foods are saved/);
});

test("cooks: an incomplete time estimate is never passed on as the time left", async t => {
  const cook = complete => ({ id: 3, name: "Pulled pork", step: { id: "s1", name: "Cook to 165", waitingFor: "temperature" }, steps: [{}], estimate: { totalMinutes: 90, minutesLeft: 61, complete } });
  const status = async complete => (await runTool((await app(t, () => [200, { cook: cook(complete), probes: [] }])).tools, "get_cook_status")).cook;
  const part = await status(false);
  assert.match(part.everythingReady, /^unknown/);
  assert.doesNotMatch(JSON.stringify(part), /61|90/);
  assert.match((await status(true)).everythingReady, /^around \d+:\d\d [AP]M/);
});

test("cooks: time left, stalls and the oven are put in plain words", () => {
  const now = new Date(2027, 0, 5, 16, 2).getTime();
  const cook = (step = {}, estimate = {}, oven = null) =>
    tidy({ name: "Pulled pork", startedMinutesAgo: 90, step: { id: "s1", name: "Cook to 165", waitingFor: "temperature", targetF: 165, oven: { low: 225, high: 300 }, minutesLeft: 41, basis: "trend", stalled: false, ...step }, oven, steps: [], estimate: { minutesLeft: 149, readyAt: 1, complete: true, ...estimate } }, now);
  const all = cook();
  assert.equal(all.everythingReady, "around 6:30 PM");
  assert.equal(all.step.timeLeft, "around 40 minutes until it hits 165 degrees");
  assert.doesNotMatch(JSON.stringify(all), /149|trend|readyAt|stalled/);
  assert.match(cook({ minutesLeft: 131 }).step.timeLeft, /^around 2 hours 10 minutes until/);
  assert.match(cook({ minutesLeft: 119 }).step.timeLeft, /^around 2 hours until/);
  assert.equal(cook({ minutesLeft: 1 }).step.timeLeft, "any minute now");
  assert.match(cook({}, { complete: false }).everythingReady, /^no earlier than 6:30 PM/);
  assert.equal(cook({}, { minutesLeft: 600 }).everythingReady, "around 2:00 AM tomorrow");
  // Not known, or stalled: no time at all, even though the app sends a total.
  for (const step of [{ minutesLeft: null }, { stalled: true }]) {
    const r = cook(step, { complete: false });
    assert.match(r.everythingReady, /^can't/);
    assert.doesNotMatch(JSON.stringify(r), /6:30|around/);
  }
  assert.match(cook({ stalled: true }).step.timeLeft, /barely rising/);
  const oven = (state, changeF = null) => cook({}, {}, { averageF: 312.4, changeF, overMinutes: 15, state }).ovenNow;
  assert.equal(oven("hot", 8), "running too hot: 312 degrees, should be 225 to 300, up 8 degrees in 15 minutes");
  assert.match(oven("good"), /^just right: 312/);
  assert.match(oven("cool", -5), /^running too cool.*down 5/);
  assert.match(oven("warming"), /^still warming up/);
  assert.match(oven(null), /^312 degrees/);
  assert.equal("ovenNow" in all, false);
  const rest = tidy({ name: "Pulled pork", step: { id: "s5", name: "Rest", waitingFor: "timer", minutesLeft: 20, endsAt: 5 }, estimate: { minutesLeft: 20, complete: true } }, now);
  assert.deepEqual([rest.step.minutesLeft, rest.everythingReady], [20, "around 4:20 PM"]);
});

test("cooks: starts one by its saved name", async t => {
  const { got, tools } = await app(t, (what, body) => (what === "GET /api/foods" ? foods : [201, { cook: { name: body.name } }]));
  assert.equal((await runTool(tools, "start_cook", { name: "the shawarma" })).started, "Shawarma");
  assert.deepEqual(got[1], { what: "POST /api/cooks", body: { name: "Shawarma" }, origin: undefined });
  const r = await runTool(tools, "start_cook", { name: "pork" });
  assert.match(r.error, /No single saved cook/);
  assert.deepEqual(r.cooks, FOODS);
  assert.equal(got.filter(m => m.what.startsWith("POST")).length, 1);
});

test("cooks: failures are plain words, and a lost answer isn't called a failure", async t => {
  const busy = await app(t, what => (what === "GET /api/foods" ? foods : [409, { error: "Pulled pork is already cooking." }]));
  assert.deepEqual(await runTool(busy.tools, "start_cook", { name: "shawarma" }), { error: "Pulled pork is already cooking." });
  const lost = await app(t, what => (what === "GET /api/foods" ? foods : null), 300);
  assert.match((await runTool(lost.tools, "start_cook", { name: "shawarma" })).error, /may or may not have worked/);
  const junk = await app(t, () => [200, "<html>"]);
  assert.match((await runTool(junk.tools, "get_cook_status")).error, /unreadable/);
  const off = makeTools({ cooks: { url: "http://127.0.0.1:9" } });
  assert.match((await runTool(off, "get_cook_status")).error, /can't reach the cooking app/);
});

// A small cook that follows the app's side of the agreement.
const cookingApp = steps => {
  let n = 0;
  const cook = () => (steps[n] ? { name: "Pulled pork", step: steps[n] } : null);
  const answer = (what, body) => {
    if (what === "GET /api/status") return [200, { cook: cook(), probes: [] }];
    if (what !== "POST /api/cook/advance") return [404, { error: "Not found." }];
    if (!cook()) return [409, { error: "Nothing is cooking." }];
    if (body.stepId !== steps[n].id) return [409, { reason: "step_changed", error: "That step is already finished.", cook: cook() }];
    if (steps[n].waitingFor !== "you" && !body.force) return [409, { reason: "needs_confirmation", error: "It's only at 152 of 165. Skip it anyway?" }];
    n++;
    return [200, { cook: cook() }];
  };
  return { answer, tapDone: () => n++ };
};
const STEPS = [
  { id: "s1", name: "Wrap in foil", waitingFor: "you" },
  { id: "s2", name: "Cook to 200", waitingFor: "temperature" },
  { id: "s3", name: "Check", waitingFor: "you" }
];
const finish = (tools, args) => runTool(tools, "finish_cook_step", args);

test("cooks: finishes a step only after looking at it, one per question", async t => {
  const { got, tools } = await app(t, cookingApp(STEPS).answer);
  speak(tools);
  const blind = await finish(tools, { stepId: "s1" });
  assert.match(blind.error, /Nothing was done/);
  assert.equal(blind.cook.step.name, "Wrap in foil");
  const done = await finish(tools, { stepId: "s1" });
  assert.equal(done.cook.step.id, "s2");
  assert.match(done.mustMention, /Cook to 200/);
  assert.match((await finish(tools, { stepId: "s2", confirmed: true })).error, /One step at a time/);
  assert.equal(got.filter(m => m.what.startsWith("POST")).length, 1);
});

test("cooks: skips an unfinished step only after the person was asked", async t => {
  const { got, tools } = await app(t, cookingApp(STEPS.slice(1)).answer);
  speak(tools);
  await runTool(tools, "get_cook_status");
  // Claiming a yes straight away, twice, doesn't work.
  for (const _ of [1, 2]) assert.match((await finish(tools, { stepId: "s2", confirmed: true })).askTheUser, /Skip it anyway/);
  assert.ok(got.filter(m => m.body).every(m => m.body.force === false));
  speak(tools, "Yes.");
  assert.equal((await finish(tools, { stepId: "s2", confirmed: true })).cook.step.id, "s3");
  speak(tools);
  assert.match((await finish(tools, { stepId: "s3" })).cook, /finished/);
});

test("cooks: a yes doesn't carry over to a later question", async t => {
  const { got, tools } = await app(t, cookingApp(STEPS.slice(1)).answer);
  await runTool(tools, "get_cook_status");
  speak(tools);
  await finish(tools, { stepId: "s2" });
  speak(tools, "What's the weather?");
  speak(tools);
  assert.match((await finish(tools, { stepId: "s2", confirmed: true })).askTheUser, /Skip it anyway/);
  assert.ok(got.filter(m => m.body).every(m => m.body.force === false));
});

test("cooks: someone tapped Done meanwhile, so nothing extra is skipped", async t => {
  const cook = cookingApp(STEPS);
  const { tools } = await app(t, cook.answer);
  speak(tools);
  await runTool(tools, "get_cook_status");
  cook.tapDone();
  const r = await finish(tools, { stepId: "s1" });
  assert.match(r.error, /already finished/);
  assert.equal(r.cook.step.id, "s2");
});

test("cooks: the brain tells the tools when someone says something new", async () => {
  const Brain = require("../src/brain");
  const told = [];
  const brain = new Brain({ name: "Harry", brain: { localModel: "none.gguf" }, resolve: p => p }, [{ name: "x", onQuestion: text => told.push(text) }]);
  brain.gemini = { ask: async () => ({ text: "[bored] Fine.", tools: [] }) };
  await brain.ask("one");
  await brain.ask("two");
  assert.deepEqual(told, ["one", "two"]);
});

test("cooks: what they said has to fit the step", () => {
  for (const [said, step] of [
    ["I've covered the pulled pork", "Wrap in foil"],
    ["The foil's on", "Cover with foil"],
    ["Pizza oven, next step", "Check it's tender"],
    ["I checked it", "Check it's tender"],
    ["I just basted it", "Baste"],
    ["It's out of the oven", "Take it out to rest"],
    ["I took the pork out", "Take it out to rest"],
    ["That's done", "Wrap in foil"],
    ["I added the wood chips", "Add wood chips"]
  ]) assert.equal(fits(said, step), true, `${said} / ${step}`);
  for (const [said, step] of [
    ["I've put the foil on", "Check it's tender"],
    ["I'm done wrapping it", "Check it's tender"],
    ["I've unwrapped it", "Wrap in foil"],
    ["I covered the pork", "Cook to 200"],
    ["What a lovely evening", "Wrap in foil"],
    [null, "Wrap in foil"]
  ]) assert.equal(fits(said, step), false, `${said} / ${step}`);
});

test("cooks: words that don't fit the step finish nothing until they say yes", async t => {
  const { got, tools } = await app(t, cookingApp(STEPS.slice(2)).answer);
  const posts = () => got.filter(m => m.body).length;
  speak(tools, "I've put the foil on.");
  await runTool(tools, "get_cook_status");
  assert.match((await finish(tools, { stepId: "s3", confirmed: true })).askTheUser, /"Check"\. Is that done\?/);
  speak(tools, "No, not yet.");
  assert.match((await finish(tools, { stepId: "s3", confirmed: true })).askTheUser, /Is that done/);
  assert.equal(posts(), 0);
  speak(tools, "Yes.");
  assert.equal((await finish(tools, { stepId: "s3", confirmed: true })).ok, true);
  assert.equal(posts(), 1);
});

test("cooks: a yes to 'is that done?' isn't a yes to skipping", async t => {
  const { got, tools } = await app(t, () => [200, { cook: { step: { id: "s2", name: "Cook to 200", waitingFor: "temperature" } } }]);
  speak(tools, "I covered the pork.");
  await runTool(tools, "get_cook_status");
  assert.match((await finish(tools, { stepId: "s2" })).error, /current step is "Cook to 200"/);
  assert.ok(got.every(m => !m.body));
});

test("cooks: a cook waiting for its probes hasn't started, and can't be hurried", async t => {
  const step = { id: "w1", name: "Wait for both probes", waitingFor: "probes", missing: ["Probe 2"] };
  let cook = { name: "Shawarma", startedMinutesAgo: 4, step, nextStep: { name: "Cook to 170" }, notify: { phone: true, harry: true } };
  const { got, tools } = await app(t, what => (what === "GET /api/foods" ? foods : [what === "POST /api/cooks" ? 201 : 200, { cook, probes: [{ name: "Probe 2", secondsAgo: 999999 }] }]));
  const r = await runTool(tools, "start_cook", { name: "shawarma" });
  assert.equal(r.cookStarted, false);
  assert.match(r.mustMention, /NOT started.*Get the Shawarma ready/);
  const whole = await runTool(tools, "get_cook_status");
  assert.deepEqual([whole.probes, whole.mustMention], [[], undefined]);
  const status = whole.cook;
  assert.match(status.state, /NOT started/);
  assert.deepEqual(status.probesNotHeardYet, ["Probe 2"]);
  assert.equal(status.startedMinutesAgo, undefined);
  for (const args of [{ stepId: "w1" }, { stepId: "w1", confirmed: true }, { stepId: "x" }]) {
    speak(tools);
    assert.match((await finish(tools, args)).error, /NOT started yet/);
  }
  assert.ok(got.every(m => m.what !== "POST /api/cook/advance"));
  // Both probes were heard at once: the app announces that start itself.
  cook = { name: "Shawarma", step: { id: "s1", name: "Cook to 170", waitingFor: "temperature" }, notify: { phone: true, harry: true } };
  assert.match((await runTool(tools, "start_cook", { name: "shawarma" })).mustMention, /announced separately/);
});

test("cooks: he always says so when the temperature is barely rising", async t => {
  const { tools } = await app(t, () => [200, { cook: { name: "Pulled pork", step: { id: "s1", name: "Cook to 165", waitingFor: "temperature", stalled: true } }, probes: [{ name: "Probe 1", lowestF: 150, secondsAgo: 3 }, { name: "Probe 2", secondsAgo: 900 }] }]);
  assert.match((await runTool(tools, "get_cook_status")).mustMention, /Probe 2.*barely rising/);
});
