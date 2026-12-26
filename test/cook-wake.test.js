const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const EventEmitter = require("node:events");
const { makeTools, runTool, runMissedActions } = require("../src/tools");

const FOODS = ["Pulled pork", "Shawarma", "Pork belly"];
const until = async (ok, ms = 4000) => {
  for (const t0 = Date.now(); !ok(); ) {
    if (Date.now() - t0 > ms) throw new Error("took too long");
    await new Promise(r => setTimeout(r, 10));
  }
};

// A pretend kitchen: a Wyze plug, and a cooking app that comes up a moment
// after the plug is switched on. Nothing real is switched.
const kitchen = async (t, { on = false, bootMs = 120, foods = FOODS, probes = [{ name: "Probe 1", secondsAgo: 3 }], known, cooking = null, reply, online = true, waitMs = 2000, first = {} } = {}) => {
  const k = { cook: cooking, posts: [], switched: [], said: [], probes };
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/api/status") return send(200, { cook: k.cook, probes: k.probes });
    if (req.url === "/api/foods") return send(200, { foods: foods.map(name => ({ name })) });
    k.posts.push(JSON.parse(raw));
    const special = reply && reply(k, k.posts.length);
    if (special === "lost") return res.destroy();
    if (special) return send(...special);
    if (k.cook) return send(409, { error: `${k.cook.name} is already cooking.` });
    k.cook = { name: k.posts.at(-1).name, step: { id: "s1", name: "Cook to 165", waitingFor: "temperature" }, ...first };
    send(201, { cook: k.cook });
  });
  // Take a free port now, and listen on it when the "Pi" is up.
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  let boot;
  const up = () => server.listen(port, "127.0.0.1");
  if (!on) await new Promise(r => server.close(r));
  t.after(() => {
    clearTimeout(boot);
    server.closeAllConnections();
    server.close();
  });
  const device = (nickname, state) => ({ nickname, product_type: "Plug", conn_state: online ? 1 : 0, device_params: { switch_state: state ? 1 : 0 } });
  const devices = [device("Pizza oven", on), device("Lamp", true)];
  const turn = to => async d => {
    k.switched.push(`${d.nickname} ${to ? "on" : "off"}`);
    d.device_params.switch_state = to ? 1 : 0;
    if (to && d.nickname === "Pizza oven" && bootMs != null) boot = setTimeout(up, bootMs);
    return { code: "1" };
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-cook-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  if (known) fs.writeFileSync(path.join(dataDir, "cooks.json"), JSON.stringify(known));
  k.dataDir = dataDir;
  k.reminders = Object.assign(new EventEmitter(), { list: () => [] });
  k.tools = makeTools({
    config: {
      dataDir,
      location: {},
      scripts: {},
      audio: {},
      wyze: { groups: { "Whole kitchen": ["Pizza oven", "Lamp"] } },
      cooks: { url: `http://127.0.0.1:${port}`, timeoutMs: 500, plug: "pizza oven", wake: { pollMs: 30, waitMs } }
    },
    reminders: k.reminders,
    onSleep: () => {},
    announce: async text => k.said.push(text),
    wyzeClient: { getDeviceList: async () => devices, turnOn: turn(true), turnOff: turn(false) }
  });
  k.speak = text => k.tools.forEach(x => x.onQuestion && x.onQuestion(text));
  k.run = (name, args) => runTool(k.tools, name, args);
  return k;
};

test("cook wake: switches the oven on, waits for the app, starts and announces", async t => {
  const k = await kitchen(t);
  const r = await k.run("start_cook", { name: "pulled pork" });
  assert.equal(r.cookStarted, false);
  assert.match(r.mustMention, /NOT started yet.*waking the pizza oven/);
  assert.deepEqual(k.said, []);
  await until(() => k.said.length);
  assert.deepEqual(k.switched, ["Pizza oven on"]);
  assert.deepEqual(k.posts, [{ name: "Pulled pork" }]);
  assert.deepEqual(k.said, ["The Pulled pork has started. First step: Cook to 165."]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(k.dataDir, "cooks.json"))), FOODS);
});

test("cook wake: when the app is already up, it starts at once", async t => {
  const k = await kitchen(t, { on: true });
  assert.equal((await k.run("start_cook", { name: "shawarma" })).started, "Shawarma");
  assert.deepEqual([k.switched, k.said], [[], []]);
});

test("cook wake: asks which food before switching anything on", async t => {
  const k = await kitchen(t, { known: FOODS });
  for (const name of ["pork", "cold fork"]) assert.deepEqual((await k.run("start_cook", { name })).cooks, FOODS);
  assert.match((await k.run("start_cook", {})).error, /what to cook/);
  assert.deepEqual(k.switched, []);
  assert.deepEqual((await k.run("list_cooks")).cooks, FOODS);
});

test("cook wake: a plug that's on but quiet is never switched off and on", async t => {
  const k = await kitchen(t, { bootMs: null, waitMs: 150 });
  await k.run("set_plug", { name: "pizza oven", on: true });
  const r = await k.run("start_cook", { name: "shawarma" });
  assert.match(r.mustMention, /on but isn't answering/);
  assert.match((await k.run("get_cook_status")).cook, /still waking up/);
  await until(() => k.said.length);
  assert.match(k.said[0], /never woke up, so the shawarma hasn't started/);
  assert.deepEqual(k.switched, ["Pizza oven on"]);
});

test("cook wake: changing your mind stops it, and the oven stays on", async t => {
  const k = await kitchen(t);
  await k.run("start_cook", { name: "shawarma" });
  assert.equal((await k.run("cancel_cook_start")).ok, true);
  await new Promise(r => setTimeout(r, 400));
  assert.deepEqual([k.posts, k.said, k.switched], [[], [], ["Pizza oven on"]]);
  assert.match((await k.run("cancel_cook_start")).error, /No cook is waiting/);
});

test("cook wake: asking twice starts it once; asking for another replaces it", async t => {
  const k = await kitchen(t, { known: FOODS });
  await k.run("start_cook", { name: "shawarma" });
  await k.run("start_cook", { name: "shawarma" });
  await k.run("start_cook", { name: "pulled pork" });
  await until(() => k.said.length);
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(k.posts, [{ name: "Pulled pork" }]);
  assert.equal(k.said.length, 1);
});

test("cook wake: says so if something else is cooking", async t => {
  const busy = await kitchen(t, { cooking: { name: "Shawarma" } });
  await busy.run("start_cook", { name: "pulled pork" });
  await until(() => busy.said.length);
  assert.match(busy.said[0], /couldn't start the pulled pork. Shawarma is already cooking/);
});

const WAITING = { step: { id: "w1", name: "Wait for both probes", waitingFor: "probes", missing: ["Probe 2"] }, nextStep: { name: "Cook to 165" }, notify: { phone: true, harry: true } };

test("cook wake: the app waits for the probes, so he says to get the food ready", async t => {
  const k = await kitchen(t, { first: WAITING });
  await k.run("start_cook", { name: "pulled pork" });
  await until(() => k.said.length);
  assert.deepEqual(k.said, ["The pizza oven is ready. Get the Pulled pork ready, and put both probes in."]);
  assert.match((await k.run("set_plug", { name: "pizza oven", on: false })).askTheUser, /waiting to start/);
});

test("cook wake: when the app announces the start, he doesn't say it twice", async t => {
  const k = await kitchen(t, { first: { notify: { phone: true, harry: true } } });
  await k.run("start_cook", { name: "pulled pork" });
  await until(() => k.cook);
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(k.said, []);
  const muted = await kitchen(t, { first: { notify: { phone: true, harry: false } } });
  await muted.run("start_cook", { name: "pulled pork" });
  await until(() => muted.said.length);
  assert.match(muted.said[0], /has started/);
});

test("cook wake: not ready yet, then a lost answer: started once, no false alarm", async t => {
  const k = await kitchen(t, {
    reply: (kit, n) => {
      if (n === 1) return [503, { error: "Not ready." }];
      if (n === 2) {
        kit.cook = { name: "Pulled pork", step: { name: "Cook to 165" } };
        return "lost";
      }
    }
  });
  await k.run("start_cook", { name: "pulled pork" });
  await until(() => k.said.length);
  assert.deepEqual(k.said, ["The Pulled pork has started. First step: Cook to 165."]);
});

test("cook wake: an unplugged or unreachable plug is said plainly", async t => {
  const k = await kitchen(t, { online: false });
  assert.match((await k.run("start_cook", { name: "shawarma" })).error, /isn't connected/);
  assert.deepEqual(k.switched, []);
});

test("cook wake: asking about the food doesn't switch the oven on", async t => {
  const k = await kitchen(t);
  const r = await k.run("get_cook_status");
  assert.equal(r.cook, "nothing is cooking");
  assert.match(r.pizzaOven, /switched off/);
  assert.deepEqual(k.switched, []);
});

test("cook plug: never off during a cook without a yes, alone or in a group", async t => {
  const k = await kitchen(t, { on: true, cooking: { name: "Pulled pork" } });
  for (const name of ["pizza oven", "whole kitchen"]) {
    k.speak(`Turn off the ${name}.`);
    for (const _ of [1, 2]) assert.match((await k.run("set_plug", { name, on: false, confirmed: true })).askTheUser, /still cooking. Turn the .* off anyway/);
    k.speak("No, don't.");
    assert.ok((await k.run("set_plug", { name, on: false, confirmed: true })).askTheUser);
  }
  assert.deepEqual(k.switched, []);
  k.speak("Yes."); // to the whole kitchen, so not to the oven alone
  assert.ok((await k.run("set_plug", { name: "pizza oven", on: false, confirmed: true })).askTheUser);
  k.speak("Yes.");
  assert.equal((await k.run("set_plug", { name: "pizza oven", on: false, confirmed: true })).ok, true);
  assert.deepEqual(k.switched, ["Pizza oven off"]);
});

test("cook plug: other plugs, and an idle oven, switch off as before", async t => {
  const k = await kitchen(t, { on: true, cooking: { name: "Pulled pork" } });
  assert.equal((await k.run("set_plug", { name: "lamp", on: false })).ok, true);
  k.cook = null;
  assert.equal((await k.run("set_plug", { name: "pizza oven", on: false })).ok, true);
  assert.deepEqual(k.switched, ["Lamp off", "Pizza oven off"]);
});

test("cook plug: when the app doesn't answer, he asks instead of assuming", async t => {
  const k = await kitchen(t, { bootMs: null });
  assert.equal((await k.run("set_plug", { name: "pizza oven", on: false })).ok, true); // off already: nothing to protect
  await k.run("set_plug", { name: "pizza oven", on: true });
  k.speak("Turn off the pizza oven.");
  assert.match((await k.run("set_plug", { name: "pizza oven", on: false })).askTheUser, /can't tell if something is cooking. Turn the Pizza oven off anyway/);
  assert.match((await runTool(k.tools, "set_plug", { name: "Pizza oven", on: false }, { scheduled: true })).error, /can't tell/);
  assert.deepEqual(k.switched, ["Pizza oven off", "Pizza oven on"]);
  k.speak("Yes.");
  assert.equal((await k.run("set_plug", { name: "pizza oven", on: false, confirmed: true })).ok, true);
});

test("cook plug: a scheduled switch-off is refused during a cook, and reported", async t => {
  const k = await kitchen(t, { on: true, cooking: { name: "Pulled pork" } });
  const failed = [];
  k.reminders.on("action-failed", (r, error) => failed.push(error));
  const action = { text: "turn off Pizza oven", at: Date.now(), action: { tool: "set_plug", args: { name: "Pizza oven", on: false } } };
  k.reminders.emit("action", action);
  await until(() => failed.length);
  assert.deepEqual(failed, ["The Pulled pork is still cooking."]);
  assert.deepEqual((await runMissedActions(k.tools, k.reminders, [action])).failed, ["turn off Pizza oven"]);
  assert.deepEqual(k.switched, []);
});
