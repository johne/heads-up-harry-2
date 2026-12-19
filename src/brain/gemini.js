// Gemini (Google AI Studio free tier) with tool calling.
const { GoogleGenAI } = require("@google/genai");
const { runTool } = require("../tools");
const { log } = require("../log");

const SKIP = /(tts|image|live|audio|embedding|vision|aqa|imagen|veo|robotics|computer|native|learnlm)/i;

// "gemini-2.5-flash-lite" -> [2, 5]
const version = name => {
  const m = /gemini-(\d+)(?:\.(\d+))?/.exec(name);
  return m ? [Number(m[1]), Number(m[2] || 0)] : [0, 0];
};

class Gemini {
  constructor(config, apiKey) {
    this.config = config;
    this.ai = new GoogleGenAI({ apiKey });
    this.models = null;
  }

  // Resolves "auto:<pattern>" entries to real model names using the model
  // list Google returns for this key. Done once.
  async resolveModels() {
    if (this.models) return this.models;
    const wanted = this.config.brain.geminiModels;
    let available = [];
    if (wanted.some(w => w.startsWith("auto:"))) {
      const pager = await this.ai.models.list({ config: { pageSize: 100 } });
      for await (const m of pager) {
        const name = (m.name || "").replace(/^models\//, "");
        const actions = m.supportedActions || [];
        if (name.startsWith("gemini-") && actions.includes("generateContent") && !SKIP.test(name)) available.push(name);
      }
    }
    const pick = pattern => {
      const matches = available.filter(n => {
        if (!n.includes(pattern)) return false;
        // "flash" shouldn't match "flash-lite"
        const rest = n.slice(n.indexOf(pattern) + pattern.length);
        return !rest.startsWith("-lite");
      });
      const stable = matches.filter(n => !/preview|exp|latest/.test(n));
      const pool = stable.length ? stable : matches;
      return pool.sort((a, b) => {
        const [a1, a2] = version(a);
        const [b1, b2] = version(b);
        return b1 - a1 || b2 - a2 || a.length - b.length;
      })[0];
    };
    this.models = wanted.map(w => (w.startsWith("auto:") ? pick(w.slice(5)) : w)).filter(Boolean);
    this.models = [...new Set(this.models)];
    log("gemini", `models: ${this.models.join(", ") || "none found"}`);
    if (!this.models.length) throw new Error("no usable Gemini model found for this API key");
    return this.models;
  }

  // history: [{ role: "user"|"model", text }]
  async ask({ system, history, text, tools, onTool }) {
    const models = await this.resolveModels();
    let lastErr;
    for (const model of models) {
      try {
        return await this._ask(model, { system, history, text, tools, onTool });
      } catch (err) {
        lastErr = err;
        const status = err.status || err.code;
        log("gemini", `${model} failed (${status || ""}): ${String(err.message).slice(0, 200)}`);
        // Rate limit / overloaded / unknown model: try the next model.
        if (![429, 404, 500, 503].includes(Number(status))) break;
      }
    }
    throw lastErr;
  }

  async _ask(model, { system, history, text, tools, onTool }) {
    const contents = [
      ...history.map(h => ({ role: h.role, parts: [{ text: h.text }] })),
      { role: "user", parts: [{ text }] }
    ];
    const cfg = {
      systemInstruction: system,
      tools: [
        {
          functionDeclarations: tools.map(t => ({
            name: t.name,
            description: t.description,
            parametersJsonSchema: t.parameters
          }))
        }
      ],
      maxOutputTokens: 1024,
      abortSignal: AbortSignal.timeout(20000)
    };
    const used = []; // names of the tools called, so Harry knows it was a quick task
    for (let round = 0; round <= this.config.brain.maxToolRounds; round++) {
      const response = await this.ai.models.generateContent({ model, contents, config: cfg });
      const calls = response.functionCalls || [];
      if (!calls.length || round === this.config.brain.maxToolRounds) {
        return { text: (response.text || "").trim(), model, tools: used };
      }
      // Keep the model's turn exactly as returned (it may carry thought
      // signatures the API needs back), then answer every call.
      contents.push(response.candidates[0].content);
      const parts = [];
      for (const call of calls) {
        log("gemini", `tool ${call.name}`, call.args);
        used.push(call.name);
        if (onTool) onTool(call.name);
        const result = await runTool(tools, call.name, call.args);
        parts.push({ functionResponse: { id: call.id, name: call.name, response: { output: result } } });
      }
      contents.push({ role: "user", parts });
    }
    return { text: "", model, tools: used };
  }
}

module.exports = Gemini;
