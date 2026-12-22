// Head moves, moods, quiet hours and lights, with a simulated head: a crank
// with an "up" and a "down" switch that coasts a little when it stops.
const test = require("node:test");
const assert = require("node:assert");
const Body = require("../src/body/harry");
const { splitMood, pose, isQuiet } = require("../src/body/moods");
const { loudness } = require("../src/speech/voice");
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Degrees: 0 = down, 180 = up. 10x faster than the real thing.
const makeBody = (angle = 0) => {
  const base = require("../config.json");
  const config = { body: { ...base.body, headMoveTimeoutMs: 600 }, leds: base.leds, isPi: false };
  const body = new Body(config);
  const sim = { angle, both: false, travel: 0, coast: 0 };
  const near = a => Math.abs(((sim.angle - a + 540) % 360) - 180) < 5;
  const was = { up: near(180), down: near(0) };
  Object.defineProperty(body.switches, "hasHardware", { get: () => true });
  body.switches.isAt = w => near(w === "up" ? 180 : 0);
  let dir = 0;
  const tick = setInterval(() => {
    const f = body.i2c.state[7], r = body.i2c.state[6];
    if (f && r) sim.both = true;
    const d = f ? 1 : r ? -1 : 0;
    if (d) (dir = d), (sim.coast = 6);
    const step = d ? 2 * d : sim.coast > 0 ? (sim.coast--, 2 * dir) : 0;
    sim.angle = (sim.angle + step + 360) % 360;
    sim.travel += Math.abs(step);
    for (const [w, a] of [["up", 180], ["down", 0]]) {
      const now = near(a);
      if (now && !was[w] && body.switches.callbacks[w]) body.switches.callbacks[w]();
      was[w] = now;
    }
  }, 1);
  sim.end = () => clearInterval(tick);
  sim.off = () => !body.i2c.state[7] && !body.i2c.state[6];
  sim.from = a => Math.abs(((sim.angle - a + 540) % 360) - 180);
  return { body, sim };
};

test("head homes from anywhere, then goes up and down by reversing", async () => {
  for (const start of [0, 12, 348, 90, 180, 200, 300]) {
    const { body, sim } = makeBody(start);
    assert.equal(await body.headDown(), true, `home from ${start}`);
    await sleep(20);
    assert.ok(sim.from(0) < 25, `home from ${start}: at ${sim.angle}`);
    for (let i = 0; i < 3; i++) {
      assert.equal(await body.headUp(), true);
      await sleep(20);
      assert.ok(sim.from(180) < 25, `up: at ${sim.angle}`);
      assert.equal(await body.headDown(), true);
      await sleep(20);
      assert.ok(sim.from(0) < 25, `down: at ${sim.angle}`);
    }
    const t = sim.travel;
    await body.headDown(); // already down: no noisy trip around
    assert.equal(sim.travel, t);
    assert.equal(sim.both, false, "never both directions at once");
    assert.ok(sim.off());
    sim.end();
  }
});

test("a rise can be called off and sinks back; later rises still stop at the top", async () => {
  const { body, sim } = makeBody(0);
  await body.headDown();
  for (let i = 0; i < 3; i++) {
    body.nudge(30);
    const rise = body.headUp();
    await sleep(80);
    await body.stopRise();
    await rise;
    assert.equal(body.headPos, "part");
    assert.ok(sim.off());
    assert.equal(await body.headDown(), true);
    assert.equal(await body.headUp(), true);
    await sleep(20);
    assert.ok(sim.from(180) < 25, `at ${sim.angle}`);
    await body.headDown();
  }
  await body.nudge(2); // too small to leave the switch
  assert.equal(await body.headDown(), true);
  await sleep(20);
  assert.ok(sim.from(0) < 25);
  assert.equal(sim.both, false);
  sim.end();
});

test("shutting down stops the head and refuses queued moves", async () => {
  const { body, sim } = makeBody(0);
  await body.headDown();
  body.headUp();
  body.headDown();
  body.nudge(50);
  await sleep(40);
  await body.allOff({ halt: true });
  for (let i = 0; i < 40; i++) {
    assert.ok(sim.off());
    await sleep(10);
  }
  sim.end();
});

test("a stuck head stops at the timeout", async () => {
  const { body, sim } = makeBody(0);
  await body.headDown();
  sim.end(); // motor no longer turns
  assert.equal(await body.headUp(), false);
  assert.ok(sim.off());
  assert.equal(body.headPos, "unknown");
});

test("mood tags are read and never spoken", () => {
  assert.deepEqual(splitMood("[bored] It's Tuesday."), { mood: "bored", text: "It's Tuesday." });
  assert.deepEqual(splitMood("[Mood: Menacing]: Boo."), { mood: "menacing", text: "Boo." });
  assert.deepEqual(splitMood("*amused* Ha. [bored] Fine."), { mood: "amused", text: "Ha. Fine." });
  assert.deepEqual(splitMood("No tag here."), { mood: "neutral", text: "No tag here." });
  assert.deepEqual(splitMood("[neutral] [confused] What dial?"), { mood: "neutral", text: "What dial?" });
  assert.deepEqual(splitMood("[bored]"), { mood: "bored", text: "" });
});

test("where the head goes for each kind of answer", () => {
  const p = o => pose({ mood: "neutral", text: "Short one.", quick: false, turn: 1, head: "part", quiet: false, rand: 0.9, ...o });
  const long = "word ".repeat(30).trim();
  assert.equal(p({ quick: true }), "down");
  assert.equal(p({ quick: true, head: "up", turn: 2 }), "stay");
  assert.equal(p({ mood: "curious" }), "up");
  assert.equal(p({ mood: "menacing" }), "up");
  assert.equal(p({ text: long }), "up");
  assert.equal(p({ text: long, mood: "bored" }), "down");
  assert.equal(p({}), "down");
  assert.equal(p({ rand: 0.1 }), "half");
  assert.equal(p({ turn: 2, head: "down" }), "up");
  assert.equal(p({ mood: "offended", head: "up", turn: 3 }), "down");
  assert.equal(p({ quiet: true, mood: "curious", head: "down" }), "stay");
});

test("quiet hours cross midnight", () => {
  const at = (h, m = 0) => new Date(2026, 0, 5, h, m);
  const q = { enabled: true, from: 22, to: 9 };
  assert.deepEqual([at(21, 59), at(22), at(3), at(8, 59), at(9), at(13)].map(d => isQuiet(q, d)), [false, true, true, true, false, false]);
  assert.equal(isQuiet({ enabled: true, from: 5, to: 5 }, at(5)), false);
  assert.equal(isQuiet(undefined, at(3)), false);
  assert.equal(isQuiet({ enabled: false, from: 0, to: 24 }), false);
  assert.equal(isQuiet(require("../src/config").quiet, new Date(2026, 0, 5, 3)), false);
});

test("lights follow the voice, then go dark in silence", async () => {
  const { body, sim } = makeBody(0);
  const seen = [];
  body.leds.color = c => seen.push(parseInt(c.slice(1, 3), 16));
  const rate = 16000;
  const loud = loudness(new Float32Array(rate / 5).fill(0.3), rate);
  const hush = loudness(new Float32Array(rate / 5), rate);
  body.ledCfg = { ...body.ledCfg, voiceLagMs: 0 };
  body.lightVoice();
  body.talk(200, loud);
  body.talk(200, hush);
  await sleep(400);
  body.light("off");
  assert.ok(Math.max(...seen.slice(1)) === 255, "bright while loud");
  assert.ok(seen.slice(-3, -1).every(v => v < 60), "dim when silent");
  assert.equal(seen.at(-1), 0);
  const n = seen.length;
  await sleep(120);
  assert.equal(seen.length, n, "animation stopped");
  await body.stopTalking();
  sim.end();
});
