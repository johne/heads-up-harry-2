// Ties everything together:
//   power on -> start-up show and greeting -> wait for "hey harry"
//   -> listen -> think (Gemini or offline) -> speak -> follow-up window -> sleep
const path = require("node:path");
const Body = require("./body/harry");
const Mic = require("./audio/mic");
const Ears = require("./speech/ears");
const Voice = require("./speech/voice");
const Brain = require("./brain");
const Reminders = require("./reminders");
const { makeTools, runMissedActions } = require("./tools");
const { createKeywordSpotter, createRecognizer, createVad, createTts, sherpa } = require("./speech/engine");
const { sleep } = require("./util");
const { log } = require("./log");
const { startControl } = require("./control");
const { startNetwork } = require("./network");
const { pose, isQuiet } = require("./body/moods");
const { pickGreeting } = require("./season");
const { goodbye } = require("./goodbye");

const pick = list => list[Math.floor(Math.random() * list.length)];

// He asked something, even if he added a remark after it ("Skip it anyway?
// Keep your head."), so he should listen for the reply.
const asks = text => /\?/.test(text || "");

// An answer that came from a tool and doesn't ask anything needs no follow-up.
const isQuickAnswer = answer =>
  Boolean(answer && answer.tools && answer.tools.length) && !asks(answer.text);

// After weather or scores people often ask more ("what about tomorrow?"), so
// those keep the follow-up window; other quick tasks don't.
const isDone = (answer, followUpTools = []) => isQuickAnswer(answer) && !answer.tools.some(t => followUpTools.includes(t));

class Assistant {
  constructor(config) {
    this.config = config;
    this.body = new Body(config);
    this.reminders = new Reminders(config.dataDir);
    this.sleepRequested = false;
    this.tools = makeTools({ config, reminders: this.reminders, onSleep: () => (this.sleepRequested = true), announce: text => this.remoteSay(text) });
    this.brain = new Brain(config, this.tools);
    this.busy = false;
    this.pendingReminders = [];
  }

  async start() {
    const cfg = this.config;
    const t0 = Date.now();

    // 1. Everything off: after a power cut the outputs could be in any state.
    await this.body.init();
    await this.body.allOff();

    // 2. Home the head (down), with a timeout so a stuck switch can't stall it.
    await this.body.headDown();

    // 3. Wake-up show while the speech models load.
    const models = Promise.all([createTts(cfg), createRecognizer(cfg)]);
    const show = this.body.wakeUpShow();
    const spotter = createKeywordSpotter(cfg);
    const vad = createVad(cfg);
    const [tts, recognizer] = await models;
    await show;
    this.voice = new Voice(cfg, tts, this.body);
    this.ears = new Ears(cfg, { spotter, vad, recognizer });
    log("harry", `models ready after ${Date.now() - t0} ms`);

    // 4. Greeting (local voice only, so it works before Wi-Fi is up).
    this.busy = true;
    this.body.light("awake");
    if (!this.quiet) await this.body.headUp();
    await this.say(pickGreeting(cfg));

    // 5. Reminders that came due while Harry was unplugged.
    const missed = this.reminders.takeMissed();
    const spoken = missed.filter(r => !r.action && !r.say);
    if (spoken.length) {
      const list = spoken.map(r => r.text).join(", and ");
      await this.say(`While I was dead, you wanted me to remind you: ${list}.`);
    }
    const sayings = missed.filter(r => !r.action && r.say);
    if (sayings.length) {
      const list = sayings.map(r => r.say.replace(/[.!?]+$/, "")).join(", and ");
      await this.say(`While I was dead, you wanted me to say: ${list}.`);
    }
    // Scheduled plug actions missed while unplugged: done late (in the
    // background, once the network is up) or, if very late, skipped.
    if (missed.some(r => r.action)) this.catchUpActions(missed);
    await this.body.headDown();
    this.body.light("off");
    this.busy = false;

    // 6. Start listening.
    this.reminders.on("due", r => this.onReminder(r));
    this.reminders.on("action-failed", (r, error) => this.onReminder({ ...r, say: `I couldn't ${r.text}. ${error}` }));
    this.reminders.start();
    this.mic = new Mic(cfg.audio, cfg.isPi);
    this.mic.on("samples", s => this.ears.feed(s));
    this.ears.on("wake", (keyword, { request, early } = {}) => this.conversation(request, { early }).catch(err => this.recover(err)));
    this.mic.start();
    this.ears.waitForWakeWord();
    if (this.pendingReminders.length) this.onReminder(this.pendingReminders.shift());
    // Command channel for tools/tell.js (say / ask from a terminal or ssh).
    this.control = startControl(path.join(cfg.dataDir, "harry.sock"), {
      say: text => this.remoteSay(text),
      ask: text => this.remoteAsk(text),
      missed: () => this.saveLastHeard()
    });
    // The same "say", for other projects on the home network.
    if (cfg.network && cfg.network.enabled) this.network = startNetwork(cfg.network, text => this.remoteSay(text));
    log("harry", `listening for ${cfg.wake.phrases.join(" / ")} (${Date.now() - t0} ms after start)`);
  }

  // Quiet hours: the head stays still and he speaks softly.
  get quiet() {
    return isQuiet(this.config.quiet);
  }

  // Speak with the ears muted, so Harry doesn't hear himself. Never while the
  // head is moving: the motor drowns out his voice. loud: full volume even in
  // quiet hours (reminders and alarms).
  async say(text, { loud = false } = {}) {
    this.ears && this.ears.mute(true);
    try {
      await this.body.headStill();
      this.body.lightVoice();
      await this.voice.say(text, { gain: this.quiet && !loud ? this.config.quiet.volume ?? 1 : 1 });
    } finally {
      await sleep(250);
      this.ears && this.ears.mute(false);
    }
  }

  // request: text already heard with the wake word ("Hey Harry, what time is
  // it?" caught by the backup listener), answered without listening again.
  // early: he noticed the wake word while they may still be talking.
  async conversation(request = "", { onAnswer, early } = {}) {
    this.busy = true;
    this.sleepRequested = false;
    const { followUpSeconds } = this.config.brain;
    this.body.light("listening");
    // The eye motor is next to the microphone, so not while they're talking.
    if (!early) this.body.blinkEyes(400);
    let timeoutMs = this.config.listen.noSpeechTimeoutMs;
    let turn = 0;
    let answered = false; // his last answer didn't ask them anything

    for (;;) {
      // The first request may start right after "hey harry", so include the
      // last moment of audio.
      const text = turn === 0 && request ? request : await this.hear(timeoutMs, turn === 0);
      turn++;
      if (!text) break; // nobody said anything: go back to sleep

      // "Thanks, Harry", "go to sleep": done, no need to ask the brain.
      const lines = (this.config.goodbyes || {})[goodbye(text, { answered })];
      if (lines && lines.length) {
        const line = pick(lines);
        log("harry", `they're done ("${text}")`);
        if (onAnswer) onAnswer(line);
        await this.say(line);
        break;
      }

      this.body.light("thinking");
      this.body.eyes(true);
      const answer = await this.thinkAbout(text, turn);
      await this.body.eyes(false);
      if (onAnswer) {
        onAnswer(answer.text);
        onAnswer = null;
      }
      await this.say(answer.text);
      answered = !asks(answer.text);

      if (this.sleepRequested || !followUpSeconds) break;
      // Quick tasks (time, timers, plugs...) are done in one go: no follow-up
      // window, unless Harry asked something back.
      if (isDone(answer, this.config.brain.followUpTools)) break;
      // Follow-up window: keep listening (lights on) without the wake word.
      this.body.light("listening");
      timeoutMs = followUpSeconds * 1000;
    }
    await this.endConversation();
  }

  // Listen for one request. If nothing follows "hey Harry", bump the head
  // once ("go on"), with the ears muted for that moment because the motor is
  // right next to the microphone.
  async hear(timeoutMs, first) {
    const { enabled, goOnMs, bumpMs } = this.moves;
    const heard = this.ears.listen(timeoutMs, { preRoll: first });
    let timer = null;
    let bump = Promise.resolve();
    if (first && enabled && goOnMs && !this.quiet) {
      timer = setTimeout(() => {
        if (!this.ears.isWaiting) return; // already talking
        bump = (async () => {
          this.ears.mute(true);
          await this.body.nudge(bumpMs);
          await sleep(250);
          this.ears.mute(false);
        })();
      }, goOnMs);
    }
    const text = await heard;
    clearTimeout(timer);
    await bump;
    return text;
  }

  get moves() {
    return this.config.body.moves || { enabled: false };
  }

  // Ask the brain, moving the head meanwhile: a bump at once ("got it"), then
  // it starts to rise if the answer takes a while. A quick task stops that,
  // and the mood of the answer decides where the head ends up. Resolves with
  // the answer once the head is where it belongs.
  async thinkAbout(text, turn) {
    const { body, moves } = this;
    const ask = onTool =>
      this.brain.ask(text, {
        head: body.headPos === "up" ? "up" : "down",
        onTool,
        onOffline: async () => {
          clearTimeout(rise);
          await body.stopRise();
          await this.say("My brain is foggy. Give me a moment.");
          body.light("thinking");
        }
      });
    let rise = null;
    let rising = false;
    if (!moves.enabled) {
      if (!this.quiet) body.headUp();
      const answer = await ask();
      await body.headStill();
      return answer;
    }

    if (!this.quiet && body.headPos !== "up") {
      body.nudge(moves.bumpMs);
      rise = setTimeout(() => {
        rising = true;
        body.headUp();
      }, moves.thinkRiseMs);
    }
    const answer = await ask(() => {
      clearTimeout(rise);
      body.stopRise();
    });
    clearTimeout(rise);

    const go = pose(
      { mood: answer.mood, text: answer.text, quick: isQuickAnswer(answer), turn, head: body.headPos, quiet: this.quiet, rand: Math.random() },
      moves
    );
    log("harry", `mood ${answer.mood}: head ${body.headPos} -> ${go}`);
    if (go === "up") await body.headUp();
    else if (go !== "stay") {
      await body.stopRise();
      if (go === "half") {
        // If it was already rising, wherever it stopped is halfway enough.
        if (!rising) await body.nudge(Math.max(0, moves.halfMs - moves.bumpMs));
      } else if (go === "down" && body.headPos !== "down") {
        await sleep(400); // a beat, as if thinking better of it
        await body.headDown();
      }
    } else await body.headStill();
    return answer;
  }

  async endConversation() {
    this.brain.reset();
    await this.body.stopRise();
    await this.body.headDown(); // does nothing if it's down
    this.body.light("off");
    this.busy = false;
    if (this.pendingReminders.length) {
      const r = this.pendingReminders.shift();
      return this.onReminder(r);
    }
    this.ears.waitForWakeWord();
  }

  async onReminder(r) {
    if (this.busy) {
      this.pendingReminders.push(r);
      return;
    }
    this.busy = true;
    this.ears.mode = "off";
    try {
      // Reminders, timers and alarms: always all the way up, even at night.
      this.body.light("awake");
      await this.body.headUp();
      await this.body.blinkEyes(400);
      await this.say(r.say || `Reminder. ${r.text}.`, { loud: true });
      await this.body.headDown();
      if (r.done) r.done();
    } catch (err) {
      log("harry", "reminder failed", err.message);
      if (r.done) r.done(err);
    }
    await this.endConversation();
  }

  // Missed scheduled actions: try now, and retry failures a couple of times
  // (right after power-on the Wi-Fi may not be up yet).
  async catchUpActions(missed) {
    let todo = missed.filter(r => r.action);
    for (const wait of [0, 30000, 120000]) {
      if (wait) await sleep(wait);
      const res = await runMissedActions(this.tools, this.reminders, todo);
      for (const t of res.done) log("harry", `caught up on: ${t}`);
      for (const t of res.skipped) log("harry", `too late, skipped: ${t}`);
      if (res.skipped.length && wait === 0) {
        this.onReminder({ text: "", say: `While I was dead, I missed: ${res.skipped.join(", and ")}. Too late now.` });
      }
      todo = todo.filter(r => res.failed.includes(r.text));
      if (!todo.length) return;
    }
    for (const r of todo) this.reminders.emit("action-failed", r, "My connection to Wyze is down.");
  }

  // From tools/tell.js: head up, say exactly this, head down. Waits its turn
  // if Harry is busy (like a reminder); resolves once it has been said.
  remoteSay(text) {
    return new Promise((resolve, reject) =>
      this.onReminder({ text, say: text, done: err => (err ? reject(err) : resolve({})) })
    );
  }

  // From tools/tell.js: he ignored someone. Save what his mic heard lately, to
  // find out why. It stays on the Pi; only the last one is kept.
  saveLastHeard() {
    const samples = this.ears.lastHeard();
    const file = path.join(this.config.dataDir, "missed.wav");
    sherpa.writeWave(file, { samples, sampleRate: 16000 });
    const state = this.busy ? "busy" : this.ears.muted ? "muted" : this.ears.mode === "wake" ? "waiting for hey Harry" : this.ears.mode;
    return { text: `saved ${Math.round(samples.length / 16000)} s to ${file}; he was ${state}` };
  }

  // From tools/tell.js: as if someone said "Hey Harry, <text>". Resolves with
  // his answer as soon as he starts saying it.
  remoteAsk(text) {
    if (this.busy) return Promise.reject(new Error("Harry is busy talking. Try again in a moment."));
    this.ears.mode = "off"; // not listening for the wake word meanwhile
    return new Promise((resolve, reject) => {
      this.conversation(text, { onAnswer: answer => resolve({ text: answer }) }).catch(err => {
        reject(err);
        this.recover(err);
      });
    });
  }

  async recover(err) {
    log("harry", "conversation error", err.stack || err.message);
    try {
      await this.say("Something rattled loose in my head.");
    } catch {}
    await this.endConversation();
  }

  async shutdown() {
    try {
      this.control && this.control.close();
      this.network && this.network.close();
      this.mic && this.mic.stop();
      this.voice && (await this.voice.stop());
      this.reminders.stop();
      await Promise.race([this.body.allOff({ halt: true }), sleep(1500)]);
      this.body.close();
    } catch (err) {
      log("harry", "shutdown error", err.message);
    }
  }
}

module.exports = Assistant;
module.exports.isQuickAnswer = isQuickAnswer;
module.exports.isDone = isDone;
