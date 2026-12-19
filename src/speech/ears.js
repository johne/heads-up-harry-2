// Harry's ears. Two modes:
//   "wake":   the keyword spotter listens for "hey harry" and emits "wake".
//             As a backup (wake.backup), each stretch of speech also goes to
//             the main recognizer, and "hey Harry" at its start wakes him too
//             (see wake/backup.js); a request said in the same breath is
//             passed along.
//   "listen": voice activity detection waits for one spoken request, then
//             Moonshine turns it into text.
// While Harry is talking the ears are muted, so he doesn't hear himself.
const EventEmitter = require("node:events");
const { VAD_WINDOW } = require("./engine");
const { log } = require("../log");
const { wakeFromSpeech } = require("../wake/backup");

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
    // The last moment of audio, so a request that starts right after the wake
    // word (before the spotter has confirmed it) isn't cut off.
    this.recent = new Float32Array(Math.round(16000 * (config.listen.preRollSec ?? 0.6)));
    this.backup = config.wake.backup !== false && recognizer && vad;
    this._resetWakeVad();
  }

  // Backup wake listener state: recent audio by absolute sample position since
  // the VAD was reset, so each piece of speech can start a little early.
  _resetWakeVad() {
    this.wakePending = new Float32Array(0);
    this.wakeHistory = new Float32Array(0);
    this.wakeHistoryStart = 0;
    if (this.backup && this.mode === "wake") this.vad.reset();
  }

  _remember(samples) {
    const r = this.recent;
    if (samples.length >= r.length) {
      r.set(samples.subarray(samples.length - r.length));
    } else {
      r.copyWithin(0, samples.length);
      r.set(samples, r.length - samples.length);
    }
  }

  feed(samples) {
    if (this.muted) return;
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
        this.mode = "off";
        this.emit("wake", result.keyword, { request: "" });
        return;
      }
    }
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
    this.mode = "off";
    this.emit("wake", "backup", match);
    return true;
  }

  // Resolves with the text of one request, or null if nobody spoke within
  // timeoutMs (or nothing understandable was said).
  listen(timeoutMs = this.config.listen.noSpeechTimeoutMs, { preRoll = false } = {}) {
    this._cancelRequest(null);
    this.vad.reset();
    this.pending = preRoll ? Float32Array.from(this.recent) : new Float32Array(0);
    this.heard = []; // every chunk given to the VAD since listen() started
    this.heardLength = 0;
    this.mode = "listen";
    return new Promise(resolve => {
      const request = { resolve, heardSpeech: false };
      request.timer = setTimeout(() => {
        if (!request.heardSpeech) this._cancelRequest(null);
      }, timeoutMs);
      this.request = request;
    });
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
        this.vad.clear();
        this._transcribe(this._withLeadIn(segment));
        return;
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

  _transcribe(speech) {
    this.mode = "off";
    const text = this._recognize(speech);
    log("ears", `heard: "${text}"`);
    this._cancelRequest(text || null);
  }
}

module.exports = Ears;
