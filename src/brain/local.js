// Offline fallback brain for general chat: a small model running inside
// Node with node-llama-cpp. (Commands like timers are handled by
// offline-commands.js; this model is too small to use tools reliably.)
// Slow on a Pi 4 (seconds per answer), so it's only used when
// Gemini can't be reached. Loaded on first use.
const fs = require("node:fs");
const { log } = require("../log");

// The offline model rambles; keep at most three sentences for speaking.
const shorten = text => (text.match(/[^.!?]+[.!?]+/g) || [text]).slice(0, 3).join(" ").trim();

class LocalBrain {
  constructor(config) {
    this.config = config;
    this.modelPath = config.resolve(config.brain.localModel);
    this.ready = null;
  }

  get available() {
    return fs.existsSync(this.modelPath);
  }

  _load() {
    if (!this.ready) {
      this.ready = (async () => {
        const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
        const t = Date.now();
        // Use the prebuilt engine only: building from source on a Pi takes ages.
        const llama = await getLlama({ build: "never" });
        // CPU only (the Pi has no GPU; it also avoids Metal problems on older Macs).
        const model = await llama.loadModel({ modelPath: this.modelPath, gpuLayers: 0 });
        const context = await model.createContext({ contextSize: 4096, threads: 4 });
        log("local-brain", `loaded in ${Date.now() - t} ms`);
        return { LlamaChatSession, context };
      })();
      this.ready.catch(() => (this.ready = null));
    }
    return this.ready;
  }

  async ask({ system, history, text }) {
    if (!this.available) throw new Error(`no offline model at ${this.modelPath} (run scripts/get-models.sh brain)`);
    const { LlamaChatSession, context } = await this._load();
    const sequence = context.getSequence();
    try {
      const session = new LlamaChatSession({ contextSequence: sequence, systemPrompt: system });
      session.setChatHistory([
        { type: "system", text: system },
        ...history.map(h => (h.role === "user" ? { type: "user", text: h.text } : { type: "model", response: [h.text] }))
      ]);
      // No tools here: commands were handled above, this is just chat.
      const answer = await session.prompt(text, { maxTokens: 120 });
      return { text: shorten(answer.trim()), model: "local" };
    } finally {
      sequence.dispose();
    }
  }
}

module.exports = { LocalBrain };
