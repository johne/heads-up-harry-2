// Harry's brain: Gemini when it's reachable, the offline model when it isn't.
// Keeps a short conversation history so follow-up questions make sense.
const Gemini = require("./gemini");
const { failure } = Gemini;
const { LocalBrain } = require("./local");
const { tryCommand } = require("./offline-commands");
const { persona } = require("./persona");
const { splitMood } = require("../body/moods");
const { dropBodyless } = require("./whole");
const { log } = require("../log");

const MAX_TURNS = 10;

// What he says when he can't answer, by the reason (see failure in gemini.js).
const EXCUSES = {
  busy: "The spirits are busy tonight. Ask me again in a minute.",
  limit: "I've done too much thinking for now. Ask me again in a minute.",
  slow: "The spirits are taking too long to answer. Ask me again in a minute.",
  offline: "I can't reach the spirits. Check the internet. I can still do simple things, like the time and timers.",
  key: "The spirits won't let me in. Check my API key. I can still do simple things, like the time and timers.",
  unknown: "Something went wrong inside my head. Ask me again in a minute."
};
const DONE = "That's done, but the spirits went quiet before I could say more.";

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
    for (const t of this.tools) if (t.onQuestion) t.onQuestion(text);
    const rand = Math.random(); // same choice for both brains
    const request = { system: persona(this.config, { head, date, rand }), history: this.history, text, tools: this.tools };
    let answer = null;
    let why = "key"; // no key at all
    let acted = false;
    if (this.gemini) {
      try {
        answer = await this.gemini.ask({ ...request, system: persona(this.config, { moods: true, head, date, rand }), onTool });
      } catch (err) {
        why = failure(err);
        acted = Boolean(err.acted);
        log("brain", `Gemini unavailable (${why}): ${err.message}`);
      }
    }
    // He already did it (set the timer...): don't do it again.
    if (!answer && acted) answer = { text: DONE, model: "none", offline: true, tools: ["done"] };
    if (!answer) {
      // Offline: simple commands work instantly; anything else goes to the
      // slow offline model, so warn first.
      const command = await tryCommand(text, this.tools);
      if (command) answer = { text: command, model: "offline-commands", offline: true, tools: ["offline-command"] };
    }
    if (!answer && this.local.available) {
      if (onOffline) await onOffline();
      try {
        answer = await this.local.ask(request);
        answer.offline = true;
      } catch (err) {
        log("brain", `offline brain failed: ${err.message}`);
      }
    }
    const failed = !answer;
    if (failed) answer = { text: EXCUSES[why], model: "none", offline: true };
    const { mood, text: words } = splitMood(answer.text);
    answer.mood = mood;
    answer.text = this.config.appearance && this.config.appearance.body ? dropBodyless(words) : words;
    if (answer.text !== words) log("brain", `left out: he does have a body ("${words}")`);
    if (!answer.text) answer.text = "I have nothing to say to that.";
    // An excuse isn't part of the conversation.
    if (!failed) this.history.push({ role: "user", text }, { role: "model", text: `[${mood}] ${answer.text}` });
    this.history = this.history.slice(-MAX_TURNS * 2);
    log("brain", `(${answer.model}) [${mood}] ${answer.text}`);
    return answer;
  }
}

module.exports = Brain;
module.exports.EXCUSES = EXCUSES;
