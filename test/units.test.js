const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const root = path.join(__dirname, "..");

test("wake phrase is spelled with the wake model's pieces", () => {
  const { keywordsBuffer } = require("../src/wake/keywords");
  const tokens = path.join(root, "models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/tokens.txt");
  if (!fs.existsSync(tokens)) return; // models not downloaded
  const buf = keywordsBuffer(["hey harry"], tokens, { boost: 1.5, threshold: 0.25 });
  assert.match(buf, /^▁HE Y ▁HA R RY :1\.5 #0\.25 @HEY_HARRY$/m);
});

test("text normalization reads numbers and times out loud", () => {
  const { normalize } = require("../src/speech/text");
  assert.equal(normalize("It's 72°F at 3:45 pm"), "It's seventy two degrees at three forty five P M");
  assert.equal(normalize("Wind 15 mph, 40% chance"), "Wind fifteen miles per hour, forty percent chance");
  assert.equal(normalize("In 1964 on the 3rd"), "In nineteen sixty four on the third");
  assert.equal(normalize("7:00"), "seven o'clock");
});

test("mimic3 phoneme conversion merges diphthongs and drops length marks", () => {
  const { toMimic } = require("../src/speech/mimic3");
  assert.deepEqual(toMimic(["m", "ˈ", "a", "ɪ"]), ["m", "ˈ", "aɪ"]);
  assert.deepEqual(toMimic(["t", "ʃ", "ˈ", "ɜ", "ː", "t", "ʃ"]), ["t͡ʃ", "ˈ", "ɚ", "t͡ʃ"]);
  assert.deepEqual(toMimic(["w", "ˈ", "ɔ", "ː", "ɾ", "ɚ"]), ["w", "ˈ", "ɔ", "t", "ɚ"]);
});

test("reminder times: HH:MM in the past means tomorrow", () => {
  const { parseAt } = require("../src/tools/reminders");
  const past = new Date(Date.now() - 3600_000);
  const hhmm = `${past.getHours()}:${String(past.getMinutes()).padStart(2, "0")}`;
  const at = parseAt(hhmm);
  assert.ok(at > Date.now());
  assert.ok(at - Date.now() < 24 * 3600_000);
  assert.equal(parseAt("nonsense"), null);
});

test("reminders survive a restart and missed ones are reported", () => {
  const Reminders = require("../src/reminders");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-"));
  const a = new Reminders(dir);
  a.add("past thing", Date.now() - 1000);
  a.add("future thing", Date.now() + 3600_000);
  a.stop();
  const b = new Reminders(dir);
  assert.deepEqual(b.takeMissed().map(r => r.text), ["past thing"]);
  assert.deepEqual(b.list().map(r => r.text), ["future thing"]);
  assert.deepEqual(b.cancel("future").map(r => r.text), ["future thing"]);
  assert.equal(new Reminders(dir).list().length, 0);
});

test("i2c word sets one bit per pin", () => {
  const I2C = require("../src/body/i2c");
  const i2c = new I2C(2);
  i2c.state = { 0: true, 2: false, 3: true, 7: true };
  assert.equal(i2c.word(), 0b10001001);
});

test("only configured scripts can run", async () => {
  const { makeTool } = require("../src/tools/scripts");
  assert.equal(makeTool({ scripts: { _example: { command: "/bin/echo" } } }), null);
  const tool = makeTool({ scripts: { hello: { command: "/bin/echo", args: ["hi there"], description: "says hi" } } });
  assert.deepEqual(tool.parameters.properties.name.enum, ["hello"]);
  assert.deepEqual(await tool.run({ name: "hello" }), { ok: true, output: "hi there" });
  assert.match((await tool.run({ name: "rm" })).error, /no script/);
});

test("offline commands handle timers, reminders, time and sleep without the model", async () => {
  const { tryCommand } = require("../src/brain/offline-commands");
  const Reminders = require("../src/reminders");
  const { makeTools } = require("../src/tools");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-"));
  const reminders = new Reminders(dir);
  let slept = false;
  const tools = makeTools({ config: { location: {}, scripts: {} }, reminders, onSleep: () => (slept = true) });
  assert.match(await tryCommand("What time is it?", tools), /^It's \d/);
  assert.match(await tryCommand("Set a timer for five minutes.", tools), /Timer set/);
  assert.match(await tryCommand("Remind me to check the oven in 10 minutes", tools), /remind you to check the oven/);
  assert.match(await tryCommand("Remind me to call mom at 3:30 pm", tools), /call mom/);
  assert.equal(reminders.list().length, 3);
  assert.match(await tryCommand("What reminders do I have?", tools), /check the oven/);
  assert.match(await tryCommand("Cancel my reminders", tools), /Cancelled three/);
  assert.equal(await tryCommand("Who was Uncle Fester?", tools), null);
  await tryCommand("Okay, go to sleep.", tools);
  assert.ok(slept);
  reminders.stop();
});

test("offline commands know every number, as a word or in digits", async () => {
  const { tryCommand } = require("../src/brain/offline-commands");
  const seen = [];
  const tools = [
    { name: "set_volume", run: a => (seen.push(a), { ok: true, volume: a.level }) },
    { name: "set_reminder", run: a => (seen.push(a.minutes_from_now), { ok: true, when: "soon" }) }
  ];
  const said = {
    "Hey, set your volume to seventy.": { level: 70 },
    "Set your volume to eighty percent.": { level: 80 },
    "Set your volume to eighty-five.": { level: 85 },
    "Set your volume to 70%.": { level: 70 },
    "Turn your volume down to thirteen.": { level: 13 },
    "Volume one hundred": { level: 100 },
    "Set a timer for seventy five minutes.": 75,
    "Set a timer for an hour.": 60,
    "Set a timer for half an hour.": undefined
  };
  for (const [text, want] of Object.entries(said)) {
    seen.length = 0;
    await tryCommand(text, tools);
    assert.deepEqual(seen[0], want, text);
  }
  seen.length = 0;
  await tryCommand("Turn the volume a little lower.", tools);
  assert.ok(!seen.some(a => a.level === 1));
});

test("offline clock parsing", () => {
  const { clock } = require("../src/brain/offline-commands");
  assert.equal(clock("3 pm"), "15:00");
  assert.equal(clock("3:30 p.m."), "15:30");
  assert.equal(clock("12 am"), "0:00");
  assert.equal(clock("noon"), "12:00");
});

test("volume uses amixer on the configured card and control", async () => {
  // A fake amixer that remembers the level in a file.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "harry-bin-"));
  const state = path.join(bin, "level");
  fs.writeFileSync(state, "92");
  fs.writeFileSync(path.join(bin, "amixer"), `#!/bin/sh
echo "$@" >> "${bin}/calls"
case "$3" in
  sget) echo "  Front Left: Playback 931 [$(cat "${state}")%] [-4.82dB] [on]";;
  sset) echo "$5" | tr -d % > /dev/null; echo "$5" | tr -d % > "${state}";;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "sudo"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const { makeTools } = require("../src/tools/volume");
    const [, tool] = makeTools({ audio: { volumeCard: 0, volumeControl: "Speaker" } });
    assert.deepEqual(await tool.run({ change: -10 }), { ok: true, volume: 82, was: 92 });
    assert.deepEqual(await tool.run({ level: 150 }), { ok: true, volume: 100, was: 82 });
    const calls = fs.readFileSync(path.join(bin, "calls"), "utf8");
    assert.match(calls, /^-c 0 sset Speaker 82% unmute$/m);
    const [, bad] = makeTools({ audio: { volumeCard: 0, volumeControl: "Nope" } });
    process.env.PATH = oldPath; // no amixer at all (like the Mac)
    assert.match((await bad.run({ level: 50 })).error, /Couldn't change the volume/);
  } finally {
    process.env.PATH = oldPath;
  }
});

test("wyze: matches spoken names, never touches Harry's own plug, retries a failed switch", async () => {
  const { makeTools, matchPlug } = require("../src/tools/wyze");
  const devices = [
    { nickname: "Harry", product_type: "Plug", product_model: "WLPP1", mac: "H1", conn_state: 1, device_params: { power_switch: 1 } },
    { nickname: "Porch Light", product_type: "OutdoorPlug", product_model: "WLPPO-SUB", mac: "P1", conn_state: 1, device_params: { power_switch: 0 } },
    { nickname: "Office Fan", product_type: "Plug", product_model: "WLPP1CFH", mac: "F1", conn_state: 1, device_params: { switch_state: 1 } },
    { nickname: "Wyze Plug Outdoor", product_type: "OutdoorPlug", product_model: "WLPPO", mac: "O0", conn_state: 1, device_params: { switch_state: 1 } },
    { nickname: "Garage Fan", product_type: "Plug", product_model: "WLPP1", mac: "F2", conn_state: 0, device_params: { power_switch: 0 } },
    { nickname: "Front Door Cam", product_type: "Camera", product_model: "WYZEC1", mac: "C1", conn_state: 1 }
  ];
  const calls = [];
  let failNext = true;
  const client = {
    getDeviceList: async () => devices,
    setTokens: async () => calls.push("relogin"),
    turnOn: async d => {
      calls.push(`on ${d.mac}`);
      if (failNext) {
        failNext = false;
        return { code: "2001", msg: "AccessTokenError" };
      }
      return { code: "1" };
    },
    turnOff: async d => (calls.push(`off ${d.mac}`), { code: "1" })
  };
  const [list, set] = makeTools({ wyze: { protected: ["Harry"] }, dataDir: os.tmpdir() }, { client });

  assert.deepEqual((await list.run()).plugs.map(p => [p.name, p.on]), [["Porch Light", false], ["Office Fan", true], ["Garage Fan", false]]);
  assert.match((await set.run({ name: "Harry", on: false })).error, /is protected/);
  assert.match((await set.run({ name: "harry's plug", on: false })).error, /no plug called/);
  assert.match((await set.run({ name: "fan", on: false })).error, /More than one/);
  assert.deepEqual(await set.run({ name: "the office fan", on: false }), { ok: true, plug: "Office Fan", on: false });
  assert.deepEqual(await set.run({ name: "porch lights", on: true }), { ok: true, plug: "Porch Light", on: true });
  assert.match((await set.run({ name: "garage fan", on: true })).error, /offline/);
  assert.ok(!calls.some(c => c.endsWith("H1")), "never switched Harry's plug");
  assert.deepEqual(calls, ["off F1", "on P1", "relogin", "on P1"]);

  assert.equal(matchPlug("porch", [{ name: "Porch Light" }]).plug.name, "Porch Light");
});

test("offline 'turn on/off' uses the plug tool when there is one", async () => {
  const { tryCommand } = require("../src/brain/offline-commands");
  const seen = [];
  const tools = [{ name: "set_plug", run: args => (seen.push(args), { ok: true, plug: "Porch Light", on: args.on }) }];
  assert.equal(await tryCommand("Turn off the porch light.", tools), "Porch Light is off.");
  assert.equal(await tryCommand("switch the porch light on", tools), "Porch Light is on.");
  assert.deepEqual(seen, [{ name: "porch light", on: false }, { name: "porch light", on: true }]);
  assert.equal(await tryCommand("Turn off the porch light.", []), null);
});

test("wyze groups switch all their plugs together", async () => {
  const { makeTools } = require("../src/tools/wyze");
  const devices = [
    { nickname: "Front lights", product_type: "Plug", mac: "N", conn_state: 1, device_params: { power_switch: 0 } },
    { nickname: "Back lights", product_type: "Plug", mac: "S", conn_state: 1, device_params: { power_switch: 1 } }
  ];
  const calls = [];
  const client = {
    getDeviceList: async () => devices,
    turnOn: async d => (calls.push(`on ${d.mac}`), { code: "1" }),
    turnOff: async d => (calls.push(`off ${d.mac}`), { code: "1" })
  };
  const [list, set] = makeTools({ wyze: { groups: { "Holiday lights": ["Front lights", "Back lights"] } }, dataDir: os.tmpdir() }, { client });
  const g = (await list.run()).plugs.find(p => p.name === "Holiday lights");
  assert.deepEqual(g, { name: "Holiday lights", on: null, online: true, group_of: ["Front lights", "Back lights"] });
  assert.deepEqual(await set.run({ name: "the holiday lights", on: true }), { ok: true, plug: "Holiday lights", on: true });
  assert.deepEqual(calls, ["on N", "on S"]);
  assert.deepEqual(await set.run({ name: "front lights", on: false }), { ok: true, plug: "Front lights", on: false });
});

test("scheduled plug actions switch the plug when due, and missed ones are caught up", async () => {
  const Reminders = require("../src/reminders");
  const { makeTools, runMissedActions } = require("../src/tools");
  const { tryCommand } = require("../src/brain/offline-commands");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-"));
  const reminders = new Reminders(dir);
  const calls = [];
  const wyzeClient = {
    getDeviceList: async () => [
      { nickname: "Front lights", product_type: "Plug", mac: "N", conn_state: 1, device_params: { switch_state: 1 } },
      { nickname: "Back lights", product_type: "Plug", mac: "S", conn_state: 1, device_params: { switch_state: 1 } },
      { nickname: "Harry", product_type: "Plug", mac: "H", conn_state: 1, device_params: { switch_state: 1 } }
    ],
    turnOn: async d => (calls.push(`on ${d.mac}`), { code: "1" }),
    turnOff: async d => (calls.push(`off ${d.mac}`), { code: "1" })
  };
  const config = {
    location: {}, scripts: {}, dataDir: dir,
    wyze: { protected: ["Harry"], groups: { "Holiday lights": ["Front lights", "Back lights"] } }
  };
  const tools = makeTools({ config, reminders, onSleep: () => {}, wyzeClient });
  const schedule = tools.find(t => t.name === "schedule_plug");

  const r = await schedule.run({ name: "holiday lights", on: false, minutes_from_now: 0.01 });
  assert.equal(r.scheduled, "turn off Holiday lights");
  assert.match((await schedule.run({ name: "Harry", on: false, minutes_from_now: 5 })).error, /is protected/);
  assert.equal(reminders.list().length, 1);
  await new Promise(res => setTimeout(res, 900));
  assert.deepEqual(calls, ["off N", "off S"]);
  assert.equal(reminders.list().length, 0);

  // Offline pattern.
  assert.match(await tryCommand("Turn off the holiday lights in 10 minutes.", tools), /I'll turn off Holiday lights today at/);
  assert.match(await tryCommand("turn on front lights at 11 pm", tools), /I'll turn on Front lights/);
  reminders.cancel("all");

  // Missed while unplugged: 30 minutes late is done, 5 hours late is skipped.
  const now = Date.now();
  const missed = [
    { text: "turn on Front lights", at: now - 30 * 60000, action: { tool: "set_plug", args: { name: "Front lights", on: true } } },
    { text: "turn on Back lights", at: now - 5 * 3600000, action: { tool: "set_plug", args: { name: "Back lights", on: true } } },
    { text: "call mom", at: now - 60000 }
  ];
  calls.length = 0;
  assert.deepEqual(await runMissedActions(tools, reminders, missed), { done: ["turn on Front lights"], failed: [], skipped: ["turn on Back lights"] });
  assert.deepEqual(calls, ["on N"]);
  reminders.stop();
});

test("gravel effect keeps length and loudness, and is repeatable", () => {
  const { applyEffects } = require("../src/speech/effects");
  const rate = 22050;
  const x = Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 120 * i) / rate));
  const a = applyEffects(x, rate, { gravel: { amount: 0.6 } });
  const b = applyEffects(x, rate, { gravel: { amount: 0.6 } });
  assert.equal(a.length, x.length);
  assert.deepEqual(a, b);
  const peak = arr => arr.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(Math.abs(peak(a) - peak(x)) < 1e-3);
  assert.notDeepEqual(a, x);
  assert.deepEqual(applyEffects(x, rate, { gravel: { amount: 0 } }), x);
});

test("backup wake listener: 'hey Harry' at the start, request passed along", () => {
  const { matchWake } = require("../src/wake/backup");
  for (const t of ["Hey, Harry.", "Hey, Gary,", "A hairy,", "Say, hair,", "Harry.", "Hey, Harry. Hey, Harry."]) {
    assert.deepEqual(matchWake(t), { request: "" }, t);
  }
  assert.deepEqual(matchWake("Hey Harry, what time is it?"), { request: "what time is it?" });
  for (const t of ["Other stuff.", "Hey, there.", "I told Harry about it", "Harry, turn that off right now.", "Hair is long", "Thats up, Harry.", "", null]) {
    assert.equal(matchWake(t), null, String(t));
  }
});

test("quick answers (tool used, no question back) end the conversation", () => {
  const { isQuickAnswer } = require("../src/assistant");
  assert.equal(isQuickAnswer({ text: "It's 3:45 pm.", tools: ["get_time"] }), true);
  assert.equal(isQuickAnswer({ text: "Which lights, the porch or the holiday ones?", tools: ["list_plugs"] }), false);
  assert.equal(isQuickAnswer({ text: "Skip it anyway? Keep your head.", tools: ["finish_cook_step"] }), false);
  assert.equal(isQuickAnswer({ text: "Uncle Fester was a ghoul.", tools: [] }), false);
  assert.equal(isQuickAnswer({ text: "Timer set.", tools: ["offline-command"] }), true);
});

test("'say exactly' reminders: stored, spoken verbatim, listed", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const Reminders = require("../src/reminders");
  const { makeTools } = require("../src/tools/reminders");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-"));
  const reminders = new Reminders(dir);
  const tools = makeTools(reminders);
  const set = tools.find(t => t.name === "set_reminder");
  const r = set.run({ say_exactly: '"Dinner is ready."', minutes_from_now: 0.001 });
  assert.equal(r.ok, true);
  assert.equal(r.will_say, "Dinner is ready.");
  const listed = tools.find(t => t.name === "list_reminders").run();
  assert.equal(listed.reminders[0].will_say_exactly, true);
  const due = await new Promise(resolve => {
    reminders.once("due", resolve);
  });
  assert.equal(due.say, "Dinner is ready.");
  assert.equal(set.run({ minutes_from_now: 5 }).error !== undefined, true);
  reminders.stop();
});

test("command channel: say/ask reach Harry, errors come back, no Harry = clear message", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { startControl, sendControl } = require("../src/control");
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "harry-")), "harry.sock");
  const heard = [];
  const control = startControl(sock, {
    say: async text => (heard.push(["say", text]), {}),
    ask: async text => (heard.push(["ask", text]), { text: "It is midnight." })
  });
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(await sendControl(sock, "say", "Boo."), { ok: true });
  assert.deepEqual(await sendControl(sock, "ask", "What time is it?"), { ok: true, text: "It is midnight." });
  assert.equal((await sendControl(sock, "dance", "now")).ok, false);
  assert.equal((await sendControl(sock, "say", "  ")).ok, false);
  assert.deepEqual(heard, [["say", "Boo."], ["ask", "What time is it?"]]);
  assert.equal((fs.statSync(sock).mode & 0o777).toString(8), "600");
  control.close();
  await assert.rejects(sendControl(sock, "say", "anyone?"), /isn't running/);
});

test("wyze: a neverOff plug can be turned on but never off, however it's asked", async () => {
  const { makeTools } = require("../src/tools");
  const Reminders = require("../src/reminders");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "harry-"));
  const reminders = new Reminders(dir);
  const calls = [];
  const plug = (nickname, mac) => ({ nickname, product_type: "Plug", mac, conn_state: 1, device_params: { switch_state: 1 } });
  const wyzeClient = {
    getDeviceList: async () => [plug("Shop printer", "T"), plug("Desk lamp", "D")],
    turnOn: async d => (calls.push(`on ${d.mac}`), { code: "1" }),
    turnOff: async d => (calls.push(`off ${d.mac}`), { code: "1" })
  };
  const config = { location: {}, scripts: {}, dataDir: dir, wyze: { protected: ["Harry"], neverOff: ["Shop printer"], groups: { Everything: ["Shop printer", "Desk lamp"] } } };
  const tools = makeTools({ config, reminders, onSleep: () => {}, wyzeClient });
  const set = tools.find(t => t.name === "set_plug");
  const schedule = tools.find(t => t.name === "schedule_plug");
  for (const name of ["Shop printer", "the shop printer plug", "printer", "everything"]) {
    for (const on of [false, undefined, null, 0]) assert.match((await set.run({ name, on })).error, /never allowed/, name);
    assert.match((await schedule.run({ name, on: false, minutes_from_now: 5 })).error, /never allowed/, name);
  }
  assert.deepEqual(calls, []);
  assert.equal(reminders.list().length, 0);
  assert.equal((await set.run({ name: "shop printer", on: true })).ok, true);
  assert.equal((await set.run({ name: "desk lamp", on: false })).ok, true);
  assert.deepEqual(calls, ["on T", "off D"]);
  reminders.stop();
});

test("word gaps are trimmed to the length asked for, ends left alone", () => {
  const { squeezeGaps } = require("../src/speech/mimic3");
  const tone = n => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 5));
  const x = Float32Array.from([...new Float32Array(3000), ...tone(3000), ...new Float32Array(6000), ...tone(3000), ...new Float32Array(900), ...tone(3000), ...new Float32Array(3000)]);
  const y = squeezeGaps(x, 1500);
  assert.equal(y.length, x.length - 4500);
  assert.equal(y.reduce((s, v) => s + v * v, 0).toFixed(3), x.reduce((s, v) => s + v * v, 0).toFixed(3), "no speech lost");
  assert.deepEqual(squeezeGaps(tone(5000), 100), tone(5000));
});

test("config.local.json is laid over config.json: objects merge, lists replace", () => {
  const { merge } = require("../src/config");
  const base = { wyze: { protected: ["Harry"], neverOff: [], groups: { _groups: "note" } }, location: { name: null, units: "fahrenheit" } };
  const over = { wyze: { neverOff: ["Printer"], groups: { All: ["A", "B"] } }, location: { name: "Denver, CO" } };
  assert.deepEqual(merge(base, over), {
    wyze: { protected: ["Harry"], neverOff: ["Printer"], groups: { _groups: "note", All: ["A", "B"] } },
    location: { name: "Denver, CO", units: "fahrenheit" }
  });
  assert.deepEqual(base.wyze.neverOff, []);
});

test("config.json, which is public, holds no town, plug names or home folders", () => {
  const pub = require("../config.json");
  assert.equal(pub.location.name ?? pub.location.latitude ?? pub.location.longitude, null);
  assert.deepEqual(pub.wyze.neverOff, []);
  assert.deepEqual(Object.keys(pub.wyze.groups).filter(k => !k.startsWith("_")), []);
});
