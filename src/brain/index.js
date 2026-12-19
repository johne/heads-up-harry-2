// Harry's brain: Gemini when it's reachable, the offline model when it isn't.
// Keeps a short conversation history so follow-up questions make sense.
const Gemini = require("./gemini");
const { LocalBrain } = require("./local");
const { tryCommand } = require("./offline-commands");
const { persona } = require("./persona");
const { splitMood } = require("../body/moods");
const { log } = require("../log");

const MAX_TURNS = 10;

class Brain {
  constructor(config, tools) {
    this.config = config;
    this.tools = tools;
    this.history = [];
    const key = process.env.GEMINI_API_KEY;
    this.gemini = key ? new Gemini(config, key) : null;
    if (!key) log("brain", "no GEMINI_API_KEY in .env: using the offline brain only");
    this.local = new LocalBrain(config);
  }

  reset() {
    this.history = [];
  }

  // Returns { text, mood, model, offline, tools } (tools: names of the tools
  // used). head: "up" or "down", where his head is now. date: pretend it's
  // another day (for testing). onTool(name) is called as soon as he starts doing something.
  async ask(text, { onOffline, onTool, head, date } = {}) {
    const rand = Math.random(); // same choice for both brains
    const request = { system: persona(this.config, { head, date, rand }), history: this.history, text, tools: this.tools };
    let answer = null;
    if (this.gemini) {
      try {
        answer = await this.gemini.ask({ ...request, system: persona(this.config, { moods: true, head, date, rand }), onTool });
      } catch (err) {
        log("brain", `Gemini unavailable: ${err.message}`);
      }
    }
    if (!answer) {
      // Offline: simple commands work instantly; anything else goes to the
      // slow offline model, so warn first.
      const command = await tryCommand(text, this.tools);
      if (command) answer = { text: command, model: "offline-commands", offline: true, tools: ["offline-command"] };
    }
    if (!answer) {
      if (onOffline) await onOffline();
      try {
        answer = await this.local.ask(request);
        answer.offline = true;
      } catch (err) {
        log("brain", `offline brain failed: ${err.message}`);
        answer = { text: "My brain is disconnected, so I can only do simple things like the time and timers. Check the internet, or my API key.", model: "none", offline: true };
      }
    }
    const { mood, text: words } = splitMood(answer.text);
    answer.mood = mood;
    answer.text = words;
    if (!answer.text) answer.text = "I have nothing to say to that.";
    this.history.push({ role: "user", text }, { role: "model", text: `[${mood}] ${answer.text}` });
    this.history = this.history.slice(-MAX_TURNS * 2);
    log("brain", `(${answer.model}) [${mood}] ${answer.text}`);
    return answer;
  }
}

module.exports = Brain;
