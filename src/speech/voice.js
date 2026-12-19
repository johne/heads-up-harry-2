// Harry's voice: text -> speech (sherpa-onnx), played slowed-down through the
// speaker while the mouth flaps for exactly as long as each piece of audio.
const { Player } = require("../audio/speaker");
const { applyEffects } = require("./effects");
const { phrases } = require("./text");
const { log } = require("../log");

// Loudness of a piece of audio in steps of stepMs, 0-1, for the lights.
const loudness = (samples, rate, stepMs = 50) => {
  const n = Math.max(1, Math.round((rate * stepMs) / 1000));
  const levels = [];
  for (let i = 0; i < samples.length; i += n) {
    let sum = 0;
    const end = Math.min(samples.length, i + n);
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    levels.push(Math.min(1, Math.sqrt(sum / (end - i)) / 0.12));
  }
  return { levels, stepMs };
};

class Voice {
  constructor(config, tts, body) {
    this.config = config;
    this.tts = tts;
    this.body = body;
    this.player = null;
  }

  get playbackRate() {
    return Math.round(this.tts.sampleRate * this.config.audio.playbackRatio);
  }

  // Speaks `text`; resolves when the sound has finished playing.
  // gain: 1 = normal, less = quieter (quiet hours).
  async say(text, { gain = 1 } = {}) {
    if (!text) return;
    log("voice", `saying: "${text}"`);
    const voice = this.config.voice;
    const player = new Player(this.playbackRate, this.config.audio, this.config.isPi);
    this.player = player;
    const play = samples => {
      const out = applyEffects(samples, this.tts.sampleRate, voice.effects);
      const sound = loudness(out, this.playbackRate); // before gain: full light at night too
      const ms = player.write(gain === 1 ? out : out.map(v => v * gain));
      this.body.talk(ms, sound);
    };
    // Phrases are played as soon as each one is ready, so long answers start
    // talking sooner, with a short silence after each comma and sentence so
    // he doesn't rush.
    const silence = ms => new Float32Array(Math.round((this.tts.sampleRate * ms) / 1000));
    for (const { text: phrase, pauseMs } of phrases(text, voice)) {
      if (this.player !== player) break; // interrupted
      await this.tts.generateAsync({
        text: phrase,
        sid: voice.speaker,
        speed: 1.0,
        onProgress: ({ samples }) => {
          if (samples && samples.length) play(Float32Array.from(samples));
          return this.player === player; // stop generating if interrupted
        }
      });
      if (pauseMs && this.player === player) play(silence(pauseMs));
    }
    await player.end();
    await this.body.stopTalking();
    if (this.player === player) this.player = null;
  }

  stop() {
    if (this.player) {
      this.player.kill();
      this.player = null;
    }
    return this.body.stopTalking();
  }
}

module.exports = Voice;
module.exports.loudness = loudness;
