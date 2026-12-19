// Harry's body: head, eyes, mouth and LEDs. Ported from
// hoh/src/helpers/harry/index.js, but driven by explicit calls instead of
// Google Assistant events, and every head move now has a timeout.
const I2C = require("./i2c");
const LimitSwitches = require("./limit-switches");
const Leds = require("./leds");
const { sleep } = require("../util");
const { log } = require("../log");

// "#ff4000" at half brightness -> "#802000"
const dim = (hex, level) => {
  const k = Math.max(0, Math.min(1, level));
  return "#" + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
};

class Body {
  constructor(config) {
    this.cfg = config.body;
    this.ledCfg = config.leds;
    this.pins = config.body.pins;
    this.i2c = new I2C(config.body.i2cBus);
    this.switches = new LimitSwitches(config.body.headUpGpio, config.body.headDownGpio);
    this.leds = new Leds(config.leds, config.isPi);
    this.talkUntil = 0;
    this.talking = null; // promise of the running flap loop
    this.headBusy = Promise.resolve();
    this.headPos = "unknown";
    this.halted = false;
    this.riseCancelled = false;
    this.cancelRise = null;
    this.anim = null; // timer of the moving lights (thinking, talking)
    this.speech = []; // loudness of what's being said: { start, stepMs, levels }
    this.baseColor = "#000000";
  }

  async init() {
    await this.i2c.open();
    await this.i2c.allOff();
  }

  // ---------- head ----------

  // The head motor turns a crank: channel `head` takes it from down to up (and
  // on over the top, back down), channel `headReverse` runs it the other way.
  // Switches mark fully up and fully down. The head coasts a little past a
  // switch when it stops, so its position is remembered here instead of read.
  //   headPos: "down" | "part" | "up" | "unknown"
  // Moves are queued so two never overlap.
  _queueMove(move) {
    this.headBusy = this.headBusy.then(move);
    return this.headBusy;
  }

  // Run the motor one way until the `until` switch closes (true), or `ms` has
  // passed or stopRise() was called (false). Never drives both channels, and
  // pauses before a change of direction (reversing at speed is hard on the
  // H-bridge).
  async _runHead(forward, { until = null, ms, rise = false }) {
    const { head, headReverse } = this.pins;
    if (this.headForward !== undefined && this.headForward !== forward) await sleep(300);
    if (this.halted || (rise && this.riseCancelled)) return false;
    // Already on the switch (a small bump may not have left it).
    if (until && this.switches.isAt(until) === true) return true;
    this.headForward = forward;
    let timer, stop;
    const ended = new Promise(resolve => {
      stop = resolve;
      timer = setTimeout(() => resolve(false), ms);
    });
    if (rise) this.cancelRise = () => stop(false);
    if (until && this.switches.hasHardware) this.switches.waitFor(until, ms + 100).then(ok => ok && stop(true));
    if (!this.switches.hasHardware) {
      // No motor here (the Mac): pretend a full trip takes 2 seconds.
      if (until) setTimeout(() => stop(true), 2000);
    }
    await this.i2c.set({ [head]: forward, ...(headReverse === undefined ? {} : { [headReverse]: !forward }) });
    const hit = await ended;
    clearTimeout(timer);
    this.cancelRise = null;
    await this.i2c.set({ [head]: false, ...(headReverse === undefined ? {} : { [headReverse]: false }) });
    return hit;
  }

  // All the way up (does nothing if it's there).
  headUp() {
    this.riseCancelled = false;
    return this._queueMove(async () => {
      if (this.headPos === "up" || this.riseCancelled) return this.headPos === "up";
      const limit = this.cfg.headMoveTimeoutMs;
      const ok = await this._runHead(true, { until: "up", ms: limit, rise: true });
      this.headPos = ok ? "up" : this.riseCancelled ? "part" : "unknown";
      if (!ok && !this.riseCancelled && !this.halted) log("body", `WARNING: head did not reach up within ${limit} ms, motor stopped`);
      else log("body", `head ${this.headPos}`);
      return ok;
    });
  }

  // Part of the way up from where it is: a small bump, or halfway.
  nudge(ms) {
    return this._queueMove(async () => {
      if (this.headPos !== "down" && this.headPos !== "part") return;
      const top = await this._runHead(true, { until: "up", ms });
      this.headPos = top ? "up" : "part";
    });
  }

  // Stop a headUp() that's on its way; resolves once the motor has stopped.
  async stopRise() {
    this.riseCancelled = true;
    if (this.cancelRise) this.cancelRise();
    await this.headBusy;
  }

  // Resolves once the head has stopped moving.
  headStill() {
    return this.headBusy;
  }

  // All the way down, by the way it came.
  headDown() {
    return this._queueMove(async () => {
      if (this.headPos === "down") return true;
      const limit = this.cfg.headMoveTimeoutMs;
      let ok = this.switches.isAt("down") === true;
      if (!ok && this.pins.headReverse !== undefined) {
        // After a power cut the head is usually just past the switch on
        // either side: try a short way forward before going back.
        if (this.headPos === "unknown") ok = await this._runHead(true, { until: "down", ms: 400 });
        ok = ok || (await this._runHead(false, { until: "down", ms: limit }));
        if (!ok) log("body", "head did not get down in reverse, going over the top");
      }
      ok = ok || (await this._runHead(true, { until: "down", ms: limit }));
      this.headPos = ok ? "down" : "unknown";
      if (!ok) log("body", `WARNING: head did not reach down within ${limit} ms, motor stopped`);
      else log("body", "head down");
      return ok;
    });
  }

  // ---------- eyes ----------

  eyes(on) {
    return this.i2c.set({ [this.pins.eyes]: on });
  }

  async blinkEyes(ms = 500) {
    await this.eyes(true);
    await sleep(ms);
    await this.eyes(false);
  }

  // ---------- mouth ----------

  // Flap the mouth for `ms` more milliseconds. Calling again while talking
  // extends the time, so audio can be fed in chunks.
  // `sound` ({ levels, stepMs }, levels 0-1) makes the lights follow the voice.
  talk(ms, sound = null) {
    const now = Date.now();
    const start = Math.max(this.talkUntil, now);
    this.talkUntil = start + ms;
    if (sound) this.speech.push({ start: start + (this.ledCfg.voiceLagMs || 0), ...sound });
    if (!this.talking) this.talking = this._flapLoop();
    return this.talking;
  }

  stopTalking() {
    this.talkUntil = 0;
    this.speech = [];
    return this.talking || Promise.resolve();
  }

  async _flapLoop() {
    let open = true;
    while (Date.now() < this.talkUntil) {
      await this.i2c.set({ [this.pins.mouthOpen]: open, [this.pins.mouthClose]: !open });
      await sleep(this.cfg.mouthFlapMs);
      open = !open;
    }
    await this.i2c.set({ [this.pins.mouthOpen]: false, [this.pins.mouthClose]: false });
    this.talking = null;
  }

  // ---------- lights ----------

  light(state) {
    const colors = {
      awake: this.ledCfg.awakeColor,
      listening: this.ledCfg.listeningColor,
      thinking: this.ledCfg.thinkingColor
    };
    clearInterval(this.anim);
    this.anim = null;
    this.baseColor = state === "off" ? "#000000" : colors[state] || state;
    this.leds.color(this.baseColor);
    // Thinking: a slow pulse, so it's clear he heard.
    if (state === "thinking" && this.ledCfg.pulseMs) {
      const t0 = Date.now();
      this._animate(() => 0.55 + 0.45 * Math.cos((2 * Math.PI * (Date.now() - t0)) / this.ledCfg.pulseMs));
    }
  }

  // Lights follow his voice until the next light(...).
  lightVoice() {
    this.light("awake");
    const floor = this.ledCfg.voiceFloor ?? 0.15;
    this._animate(() => floor + (1 - floor) * this._loudness(Date.now()));
  }

  _animate(level) {
    this.anim = setInterval(() => this.leds.color(dim(this.baseColor, level()), { quiet: true }), 50);
    this.anim.unref();
  }

  // Loudness (0-1) of the voice at time t; silence between pieces is 0.
  _loudness(t) {
    while (this.speech.length && t >= this.speech[0].start + this.speech[0].levels.length * this.speech[0].stepMs) this.speech.shift();
    const s = this.speech[0];
    return s && t >= s.start ? s.levels[Math.floor((t - s.start) / s.stepMs)] : 0;
  }

  // ---------- sequences ----------

  // The hoh wakeUp(): lights on, eyes moving, a second of mouth, then still.
  async wakeUpShow() {
    this.light("awake");
    await this.eyes(true);
    const mouth = this.talk(1000);
    await sleep(2000);
    await mouth;
    await this.eyes(false);
  }

  // Everything off, right now. Used at startup and when the program dies.
  // halt: also refuse any further head moves (the program is ending).
  async allOff({ halt = false } = {}) {
    if (halt) this.halted = true;
    this.talkUntil = 0;
    clearInterval(this.anim);
    this.riseCancelled = true;
    if (this.cancelRise) this.cancelRise();
    await this.i2c.allOff();
    this.leds.off();
  }

  close() {
    this.leds.close();
    this.switches.close();
  }
}

module.exports = Body;
