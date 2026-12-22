// Gemini tool loop and model picking, against a fake API (no key needed).
const test = require("node:test");
const assert = require("node:assert");
const Gemini = require("../src/brain/gemini");

const config = { brain: { geminiModels: ["auto:flash-lite", "auto:flash"], maxToolRounds: 3 } };

const fakeAi = (calls, models) => ({
  models: {
    list: async () =>
      (async function* () {
        for (const name of models) yield { name: `models/${name}`, supportedActions: ["generateContent"] };
      })(),
    generateContent: async req => {
      calls.push(req);
      if (req.model === "gemini-9.9-flash-lite") {
        const err = new Error("quota");
        err.status = 429;
        throw err;
      }
      const last = req.contents[req.contents.length - 1];
      if (last.parts[0].functionResponse) {
        return { text: `It is ${last.parts[0].functionResponse.response.output.time}.`, functionCalls: [] };
      }
      return {
        functionCalls: [{ id: "c1", name: "get_time", args: {} }],
        candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "c1", name: "get_time", args: {} } }] } }]
      };
    }
  }
});

const tools = [{ name: "get_time", description: "time", parameters: { type: "object", properties: {} }, run: () => ({ time: "3:45 PM" }) }];

test("picks newest stable flash-lite then flash, skipping previews and tts", async () => {
  const g = new Gemini(config, "fake");
  g.ai = fakeAi([], [
    "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.6-flash-lite", "gemini-3.6-flash",
    "gemini-3.8-flash-preview", "gemini-3.6-flash-tts", "gemini-3.1-pro"
  ]);
  assert.deepEqual(await g.resolveModels(), ["gemini-3.6-flash-lite", "gemini-3.6-flash"]);
});

test("runs tools and returns the final answer; falls through on 429", async () => {
  const calls = [];
  const g = new Gemini(config, "fake");
  g.ai = fakeAi(calls, ["gemini-9.9-flash-lite", "gemini-9.8-flash"]);
  const answer = await g.ask({ system: "s", history: [{ role: "user", text: "hi" }, { role: "model", text: "yo" }], text: "time?", tools });
  assert.equal(answer.text, "It is 3:45 PM.");
  assert.equal(answer.model, "gemini-9.8-flash");
  const final = calls[calls.length - 1];
  assert.equal(final.contents.length, 5); // 2 history + question + model call + tool result
  assert.equal(final.contents[4].parts[0].functionResponse.id, "c1");
});

const busy = (status = 503) => Object.assign(new Error("high demand"), { status });
// An API that follows a script: an Error is thrown, a string is the answer, { name, args } is a tool call.
const scripted = steps => ({
  models: {
    list: async () => (async function* () { for (const n of ["gemini-9.9-flash-lite", "gemini-9.8-flash"]) yield { name: `models/${n}`, supportedActions: ["generateContent"] }; })(),
    generateContent: async () => {
      const s = steps.shift();
      if (s instanceof Error) throw s;
      if (typeof s === "string") return { text: s, functionCalls: [] };
      return { functionCalls: [{ id: "x", ...s }], candidates: [{ content: { role: "model", parts: [] } }] };
    }
  }
});
const makeTimer = () => {
  const set = [];
  return { set, tools: [{ name: "set_reminder", description: "", parameters: {}, run: a => (set.push(a), { ok: true }) }] };
};
const gemini = steps => Object.assign(new Gemini(config, "fake"), { ai: scripted(steps), retryMs: 1 });
const timer = { name: "set_reminder", args: { text: "tea" } };

test("tries again when every model is busy", async () => {
  const a = await gemini([busy(), busy(), "Hello."]).ask({ system: "s", history: [], text: "hi", tools: [] });
  assert.equal(a.text, "Hello.");
});

test("a retry doesn't set the timer twice", async () => {
  const { set, tools } = makeTimer();
  const a = await gemini([timer, busy(), timer, "Set."]).ask({ system: "s", history: [], text: "timer", tools });
  assert.equal(a.text, "Set.");
  assert.equal(set.length, 1);
});

test("two timers in one request are both set", async () => {
  const { set, tools } = makeTimer();
  await gemini([timer, timer, "Set."]).ask({ system: "s", history: [], text: "two timers", tools });
  assert.equal(set.length, 2);
});

test("gives the real reason when he can't answer, and never repeats what's done", async () => {
  const Brain = require("../src/brain");
  const { tools, set } = makeTimer();
  const ask = async (steps, text = "who was Poe") => {
    const b = new Brain({ ...require("../src/config"), brain: { ...config.brain, localModel: "models/none.gguf" } }, tools);
    b.gemini = gemini(steps);
    const a = await b.ask(text);
    return { text: a.text, history: b.history.length };
  };
  const all = err => [err, err, err, err];
  assert.deepEqual(await ask(all(busy())), { text: Brain.EXCUSES.busy, history: 0 });
  assert.equal((await ask(all(busy(429)))).text, Brain.EXCUSES.limit);
  assert.equal((await ask([new TypeError("fetch failed")])).text, Brain.EXCUSES.offline);
  assert.equal((await ask([Object.assign(new Error("API key not valid"), { status: 400 })])).text, Brain.EXCUSES.key);
  assert.equal((await ask(all(Object.assign(new Error("This operation was aborted"), { name: "AbortError", code: 20 })))).text, Brain.EXCUSES.slow);
  const a = await ask([timer, busy(), busy(), busy(), busy()], "set a timer for ten minutes");
  assert.match(a.text, /^That's done/);
  assert.equal(set.length, 1);
});

// A model that never answers, until it's told to give up.
const silent = () => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError", code: 20 })), 5));

test("a silent model: tries the other one, and doesn't repeat what's done", async () => {
  const { set, tools } = makeTimer();
  const g = gemini([]);
  const steps = [timer, silent, timer, "Set."];
  const script = scripted([]);
  const signals = [];
  g.ai = { models: { list: script.models.list, generateContent: async req => {
    signals.push(req.config.abortSignal);
    const s = steps.shift();
    if (typeof s === "function") return s();
    if (typeof s === "string") return { text: s, functionCalls: [] };
    return { functionCalls: [{ id: "x", ...s }], candidates: [{ content: { role: "model", parts: [] } }] };
  } } };
  const a = await g.ask({ system: "s", history: [], text: "timer", tools });
  assert.equal(a.text, "Set.");
  assert.equal(a.model, "gemini-9.8-flash");
  assert.equal(set.length, 1);
  assert.equal(new Set(signals).size, 4); // each request has its own time limit
});

test("both models silent: he sets the volume himself, once, without asking them again", async () => {
  const Brain = require("../src/brain");
  const levels = [];
  const tools = [{ name: "set_volume", description: "", parameters: {}, run: a => (levels.push(a.level), { ok: true, volume: a.level }) }];
  const b = new Brain({ ...require("../src/config"), brain: { ...config.brain, localModel: "models/none.gguf" } }, tools);
  const g = gemini([]);
  let asked = 0;
  g.silentMs = 20;
  g.ai = { models: { list: scripted([]).models.list, generateContent: ({ config: c }) => {
    asked++;
    return new Promise((_, reject) => c.abortSignal.addEventListener("abort", () => reject(c.abortSignal.reason)));
  } } };
  b.gemini = g;
  // (keeps Node running while only the time limits are waiting)
  const alive = setTimeout(() => {}, 5000);
  const a = await b.ask("Hey, Harry, set your volume to seventy.");
  clearTimeout(alive);
  assert.equal(a.text, "Volume 70.");
  assert.deepEqual(levels, [70]);
  assert.equal(asked, 2);
});
