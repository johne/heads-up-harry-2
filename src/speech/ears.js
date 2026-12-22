// Harry's ears. Two modes:
//   "wake":   the keyword spotter listens for "hey harry" and emits "wake".
//             As a backup (wake.backup), each stretch of speech also goes to
//             the main recognizer, and "hey Harry" at its start wakes him too
//             (see wake/backup.js); a request said in the same breath is
//             passed along. To light up while someone is still talking, the
//             first second or so of each stretch is checked straight away.
//   "listen": voice activity detection waits for one spoken request, then
//             Moonshine turns it into text. Sounds without words (a cough, or
//             the end of "hey Harry" itself) don't count: he keeps listening.
// While Harry is talking the ears are muted, so he doesn't hear himself.
const EventEmitter = require("node:events");
const { VAD_WINDOW } = require("./engine");
const { splitAtPauses } = require("./pieces");
const { log } = require("../log");
const { matchWake, wakeFromSpeech } = require("../wake/backup");

const RATE = 16000;

class Ears extends EventEmitter {
  constructor(config, { spotter, vad, recognizer }) {
    super();
    this.config = config;
    this.spotter = spotter;
    this.vad = vad;
    this.recognizer = recognizer;
    this.mode = "off";
    this.muted = false;
    this.kwsStream = null;
    this.pending = new Float32Array(0); // samples waiting to fill a VAD window
    this.request = null; // { resolve, timer, heardSpeech }
    // The last few seconds of audio, so a request that starts right after the
    // wake word (before he's sure he heard it) isn't cut off.
    this.preRoll = Math.round(RATE * (config.listen.preRollSec ?? 0.6));
    this.recent = new Float32Array(Math.max(this.preRoll, RATE * 4));
    // What the mic heard lately, in memory only, for "tell.js missed".
    this.tape = new Int16Array(RATE * 45);
    this.taped = 0;
    this.fed = 0; // samples heard since the ears were last unmuted
    this.wakeAudio = 0; // how much of "recent" belongs to the wake word and request
    this.backup = config.wake.backup !== false && recognizer && vad;
    this._resetWakeVad();
  }

  // Backup wake listener state: recent audio by absolute sample position since
  // the VAD was reset, so each piece of speech can start a little early.
  _resetWakeVad() {
    this.wakePending = new Float32Array(0);
    this.wakeHistory = new Float32Array(0);
    this.wakeHistoryStart = 0;
    this.speech = null; // { start, checks }: the stretch of speech going on now
    if (this.backup && this.mode === "wake") this.vad.reset();
  }

  _remember(samples) {
    const r = this.recent;
    this.fed += samples.length;
    if (samples.length >= r.length) {
      r.set(samples.subarray(samples.length - r.length));
    } else {
      r.copyWithin(0, samples.length);
      r.set(samples, r.length - samples.length);
    }
  }

  _tape(samples) {
    for (let i = 0; i < samples.length; i++) this.tape[(this.taped + i) % this.tape.length] = samples[i] * 32767;
    this.taped += samples.length;
  }

  // The last 45 seconds (not counting while he was talking), oldest first.
  lastHeard() {
    const n = Math.min(this.taped, this.tape.length);
    return Float32Array.from({ length: n }, (_, i) => this.tape[(this.taped - n + i) % this.tape.length] / 32767);
  }

  feed(samples) {
    if (this.muted) return;
    this._tape(samples);
    this._remember(samples);
    if (this.mode === "wake") {
      this._spot(samples);
      if (this.mode === "wake" && this.backup) this._wakeVad(samples);
    }
    else if (this.mode === "listen") this._vad(samples);
  }

  waitForWakeWord() {
    this._cancelRequest(null);
    this.kwsStream = this.spotter.createStream();
    this.mode = "wake";
    this._resetWakeVad();
  }

  mute(on) {
    this.muted = on;
    if (!on) this.fed = 0; // what was heard before the pause is old news
    if (!on && this.mode === "wake") {
      this.kwsStream = this.spotter.createStream();
      this._resetWakeVad();
    }
  }

  _spot(samples) {
    this.kwsStream.acceptWaveform({ samples, sampleRate: 16000 });
    while (this.spotter.isReady(this.kwsStream)) {
      this.spotter.decode(this.kwsStream);
      const result = this.spotter.getResult(this.kwsStream);
      if (result.keyword) {
        log("ears", `heard wake word (${result.keyword})`);
        this.spotter.reset(this.kwsStream);
        this._wake(result.keyword, { request: "", early: true });
        return;
      }
    }
  }

  // Someone said "hey Harry". early: they may still be talking, so listen()
  // starts again from where they started, and drops the wake word from the text.
  _wake(keyword, { request, early }) {
    const since = early && this.speech ? this.fed - this.speech.start : 0;
    this.wakeAudio = Math.min(this.recent.length, this.fed, Math.max(this.preRoll, since));
    this.mode = "off";
    this.emit("wake", keyword, { request, early });
  }

  // While someone is still talking: does it start with "hey Harry"? Checked at
  // a few moments (wake.earlyCheckSec), so he can light up without waiting for
  // the end of the sentence. True if it woke him.
  _checkEarly() {
    if (!this.vad.isDetected()) {
      this.speech = null;
      return false;
    }
    // The VAD notices speech about 0.25 s after it starts; allow a bit more.
    if (!this.speech) this.speech = { start: Math.max(0, this.fed - RATE * 0.6), checks: 0 };
    const at = this.config.wake.earlyCheckSec || [];
    const length = this.fed - this.speech.start;
    if (this.speech.checks >= at.length || length < at[this.speech.checks] * RATE) return false;
    this.speech.checks++;
    const speech = this.recent.slice(-Math.min(length, this.recent.length));
    const { text, match } = wakeFromSpeech((x, pad) => this._recognize(x, pad), speech, null, [1600, 4000]);
    if (!match) return false;
    log("ears", `heard wake word (early: "${text}")`);
    this._wake("early", { request: "", early: true });
    return true;
  }

  _wakeVad(samples) {
    const all = new Float32Array(this.wakePending.length + samples.length);
    all.set(this.wakePending);
    all.set(samples, this.wakePending.length);
    let pos = 0;
    for (; pos + VAD_WINDOW <= all.length; pos += VAD_WINDOW) {
      const window = all.slice(pos, pos + VAD_WINDOW);
      this._rememberWake(window);
      this.vad.acceptWaveform(window);
      while (!this.vad.isEmpty()) {
        const segment = this.vad.front(false);
        this.vad.pop();
        if (this._checkBackup(segment)) return;
      }
    }
    this.wakePending = all.slice(pos);
    this._checkEarly();
  }

  _rememberWake(window) {
    const keep = 16000 * ((this.config.wake.backupMaxSec ?? 6) + 2);
    const all = new Float32Array(this.wakeHistory.length + window.length);
    all.set(this.wakeHistory);
    all.set(window, this.wakeHistory.length);
    const drop = Math.max(0, all.length - keep);
    this.wakeHistory = all.subarray(drop);
    this.wakeHistoryStart += drop;
  }

  // True if this piece of speech woke Harry.
  _checkBackup(segment) {
    // Long stretches (TV, conversation) aren't someone calling Harry; skip
    // them to save the Pi's CPU.
    if (segment.samples.length > 16000 * (this.config.wake.backupMaxSec ?? 6)) return false;
    const from = Math.max(this.wakeHistoryStart, segment.start - 4800);
    const to = segment.start + segment.samples.length;
    const speech =
      to <= from ? segment.samples : this.wakeHistory.slice(from - this.wakeHistoryStart, to - this.wakeHistoryStart);
    const { text, match } = wakeFromSpeech(
      (x, pad) => this._recognize(x, pad),
      speech,
      process.env.EARS_DEBUG ? (pad, t) => log("ears", `backup heard (pad ${pad}): "${t}"`) : null
    );
    if (!match) return false;
    log("ears", `heard wake word (backup: "${text}")`);
    this._wake("backup", { request: match.request });
    return true;
  }

  // Resolves with the text of one request, or null if nobody spoke within
  // timeoutMs (or nothing understandable was said).
  listen(timeoutMs = this.config.listen.noSpeechTimeoutMs, { preRoll = false } = {}) {
    this._cancelRequest(null);
    this.vad.reset();
    this.pending = preRoll ? this.recent.slice(this.recent.length - (this.wakeAudio || this.preRoll)) : new Float32Array(0);
    this.wakeAudio = 0;
    this.heard = []; // every chunk given to the VAD since listen() started
    this.heardLength = 0;
    this.mode = "listen";
    return new Promise(resolve => {
      this.request = { resolve, heardSpeech: false, afterWake: preRoll, started: Date.now(), timeoutMs };
      this._waitForSpeech(timeoutMs);
    });
  }

  // Give up if nobody starts talking within ms.
  _waitForSpeech(ms) {
    const request = this.request;
    clearTimeout(request.timer);
    request.heardSpeech = false;
    request.timer = setTimeout(() => {
      if (!request.heardSpeech && this.request === request) this._cancelRequest(null);
    }, ms);
  }

  // Listening for a request, and nobody has started talking yet.
  get isWaiting() {
    return Boolean(this.request && !this.request.heardSpeech);
  }

  _cancelRequest(value) {
    const request = this.request;
    if (!request) return;
    clearTimeout(request.timer);
    this.request = null;
    if (this.mode === "listen") this.mode = "off";
    request.resolve(value);
  }

  _vad(samples) {
    const all = new Float32Array(this.pending.length + samples.length);
    all.set(this.pending);
    all.set(samples, this.pending.length);
    let pos = 0;
    while (pos + VAD_WINDOW <= all.length) {
      const window = all.slice(pos, pos + VAD_WINDOW);
      this.heard.push(window);
      this.heardLength += window.length;
      this.vad.acceptWaveform(window);
      pos += VAD_WINDOW;
      if (this.request && !this.request.heardSpeech && this.vad.isDetected()) {
        this.request.heardSpeech = true;
        this.emit("speech-start");
      }
      if (!this.vad.isEmpty()) {
        const segment = this.vad.front(false);
        this.vad.pop();
        if (this._transcribe(this._withLeadIn(segment))) return;
      }
    }
    this.pending = all.slice(pos);
  }

  // The VAD's segment starts a little after the first sound of the first
  // word; take the audio from a bit earlier so that word isn't clipped.
  _withLeadIn(segment) {
    const leadIn = Math.round(16000 * 0.3);
    const start = Math.max(0, segment.start - leadIn);
    const end = Math.min(this.heardLength, segment.start + segment.samples.length);
    if (end <= start) return segment.samples;
    const all = new Float32Array(this.heardLength);
    let pos = 0;
    for (const chunk of this.heard) {
      all.set(chunk, pos);
      pos += chunk.length;
    }
    return all.slice(start, end);
  }

  // A little silence on both sides helps Moonshine catch first and last words.
  _recognize(speech, pad = 4000) {
    const padded = new Float32Array(speech.length + pad * 2);
    padded.set(speech, pad);
    const stream = this.recognizer.createStream();
    stream.acceptWaveform({ samples: padded, sampleRate: 16000 });
    this.recognizer.decode(stream);
    return this.recognizer.getResult(stream).text.trim();
  }

  // The recognizer sometimes returns nothing for real speech, depending on the
  // silence around it, so try a few paddings.
  _words(speech) {
    for (const pad of [4000, 1600, 0]) {
      const text = this._recognize(speech, pad);
      if (/[a-z0-9]/i.test(text)) return text;
    }
    return "";
  }

  // True if that was a request. A sound without words, or just "hey Harry",
  // isn't: then he goes on listening for the time that's left (at least a
  // moment more, but not forever if it's simply noisy).
  _transcribe(speech) {
    const request = this.request;
    let text = splitAtPauses(speech).map(piece => this._words(piece)).filter(Boolean).join(" ");
    log("ears", `heard: "${text}"`);
    // Right after the wake word, a lone "hey" is what's left of it; later on,
    // "okay" can be an answer.
    const wake = matchWake(text);
    if (request && request.afterWake) text = matchWake.isLeftover(text) ? "" : wake ? wake.request : text;
    else if (wake && !wake.request) text = "";
    if (text || !request) {
      this._cancelRequest(text || null);
      return true;
    }
    const elapsed = Date.now() - request.started;
    const left = Math.max(request.timeoutMs - elapsed, elapsed < request.timeoutMs * 2 ? 2500 : 0);
    log("ears", `no request in that: listening for ${(left / 1000).toFixed(1)} s more`);
    this._waitForSpeech(left);
    return false;
  }
}

module.exports = Ears;
