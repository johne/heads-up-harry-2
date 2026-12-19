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
