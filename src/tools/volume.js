// Speaker volume, through ALSA's `amixer` on Harry's sound card.
// The card and control come from config.json (audio.volumeCard and
// audio.volumeControl; Harry's USB card calls it "Speaker").
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);

const clamp = v => Math.max(0, Math.min(100, Math.round(v)));

// Two tools: get_volume only looks, set_volume changes it.
const makeTools = (config, { exec = run } = {}) => {
  const audio = config.audio || {};
  const card = String(audio.volumeCard ?? 0);
  const control = audio.volumeControl || "Speaker";

  const amixer = async (...args) => (await exec("amixer", ["-c", card, ...args], { timeout: 5000 })).stdout;
  // "Front Left: Playback 931 [92%] [-4.82dB] [on]" -> 92
  const read = async () => {
    const m = /\[(\d+)%\]/.exec(await amixer("sget", control));
    if (!m) throw new Error(`no volume found for control ${control}`);
    return Number(m[1]);
  };

  const getVolume = {
    name: "get_volume",
    description: "Check how loud Harry's speaker is set now (0-100), without changing it. Always use this when asked what the volume is or how loud you are.",
    parameters: { type: "object", properties: {} },
    run: async () => {
      try {
        return { volume: await read() };
      } catch (err) {
        return { error: `Couldn't read the volume: ${err.message.split("\n")[0]}` };
      }
    }
  };

  const setVolume = {
    name: "set_volume",
    description: "Change Harry's speaker volume. Give level (0-100) to set it, or change (e.g. 10 or -10) to turn it up or down.",
    parameters: {
      type: "object",
      properties: {
        level: { type: "number", description: "New volume 0-100." },
        change: { type: "number", description: "Amount to turn up (positive) or down (negative)." }
      }
    },
    run: async ({ level, change }) => {
      try {
        const current = await read();
        const next = clamp(typeof level === "number" ? level : current + (typeof change === "number" ? change : 0));
        await amixer("sset", control, `${next}%`, "unmute");
        // Save it so it survives the plug being pulled (best effort; needs
        // passwordless sudo, as the LEDs do).
        exec("sudo", ["-n", "alsactl", "store"], { timeout: 5000 }).catch(() => {});
        return { ok: true, volume: next, was: current };
      } catch (err) {
        return { error: `Couldn't change the volume: ${err.message.split("\n")[0]}` };
      }
    }
  };

  return [getVolume, setVolume];
};

module.exports = { makeTools };
