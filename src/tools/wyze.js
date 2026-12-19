// Wyze smart plugs, through Wyze's cloud (the unofficial `wyze-node` client).
// Needs WYZE_EMAIL, WYZE_PASSWORD, WYZE_KEY_ID and WYZE_API_KEY in .env.
// Plugs listed in config.wyze.protected (Harry's own plug!) are never touched;
// ones in config.wyze.neverOff (the 3D printer) can be turned on but never off.
const fs = require("node:fs");
const path = require("node:path");
const { log } = require("../log");

const CREDS = ["WYZE_EMAIL", "WYZE_PASSWORD", "WYZE_KEY_ID", "WYZE_API_KEY"];
const hasCreds = () => CREDS.every(k => (process.env[k] || "").trim());

const FILLER = new Set(["the", "my", "a", "plug", "plugs", "outlet", "smart", "wyze", "switch"]);
const words = s =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(w => w && !FILLER.has(w));
const norm = s => words(s).join(" ");

// Best plug for a spoken name. Returns { plug } or { error, choices }.
const matchPlug = (name, plugs) => {
  const want = norm(name);
  if (!want) return { error: "Which plug?", choices: plugs.map(p => p.name) };
  const wantWords = new Set(want.split(" "));
  const scored = plugs
    .map(p => {
      const have = norm(p.name);
      let score = 0;
      if (have === want) score = 100;
      else if (have.includes(want) || want.includes(have)) score = 50;
      else {
        const hw = have.split(" ");
        const shared = hw.filter(w => wantWords.has(w)).length;
        score = shared ? (10 * shared) / Math.max(hw.length, wantWords.size) : 0;
      }
      return { p, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return { error: `There's no plug called ${name}.`, choices: plugs.map(p => p.name) };
  if (scored.length > 1 && scored[1].score === scored[0].score) {
    return { error: `More than one plug matches ${name}.`, choices: scored.filter(x => x.score === scored[0].score).map(x => x.p.name) };
  }
  return { plug: scored[0].p };
};

// The real Wyze client, created on first use. wyze-node keeps its login in a
// "scratch" folder relative to the current directory when it's loaded, so it
// is loaded from data/wyze (never synced between Mac and Pi).
const realClient = dataDir => {
  const dir = path.join(dataDir, "wyze");
  fs.mkdirSync(dir, { recursive: true });
  const cwd = process.cwd();
  let Wyze;
  try {
    process.chdir(dir);
    Wyze = require("wyze-node");
  } finally {
    process.chdir(cwd);
  }
  return new Wyze({
    username: process.env.WYZE_EMAIL.trim(),
    password: process.env.WYZE_PASSWORD.trim(),
    keyId: process.env.WYZE_KEY_ID.trim(),
    apiKey: process.env.WYZE_API_KEY.trim()
  });
};

// Wyze reports plug state as switch_state (older devices: power_switch).
const stateOf = d => {
  const p = d.device_params || {};
  const v = p.switch_state ?? p.power_switch;
  return v === undefined ? null : Number(v) === 1;
};

const makeTools = (config, { client: injected } = {}) => {
  if (!injected && !hasCreds()) return [];
  const cfg = config.wyze || {};
  const isProtected = name => (cfg.protected || []).some(p => norm(p) === norm(name));
  const isNeverOff = name => (cfg.neverOff || []).some(p => norm(p) === norm(name));
  // Why this plug (or group) can't be turned off, or null if it can.
  const offError = plug => {
    const bad = (plug.group ? plug.members : [plug]).find(p => isNeverOff(p.name));
    return bad ? { error: `Harry may turn ${bad.name} on, but he is never allowed to turn it off.` } : null;
  };
  const isAllowed = name => !(cfg.allowed || []).length || cfg.allowed.some(p => norm(p) === norm(name));
  const cacheMs = (cfg.cacheSeconds ?? 300) * 1000;

  let client = injected || null;
  const wyze = () => (client = client || realClient(config.dataDir));
  let cache = null;

  // All plugs Harry may control (protected ones are left out completely).
  const plugs = async (fresh = false) => {
    if (!fresh && cache && Date.now() - cache.at < cacheMs) return cache.list;
    const devices = await wyze().getDeviceList();
    const list = (devices || [])
      .filter(d => /plug/i.test(d.product_type || ""))
      // An outdoor plug's base unit (WLPPO) is listed besides its two outlets
      // (WLPPO-SUB); only the outlets are switched.
      .filter(d => d.product_model !== "WLPPO")
      .filter(d => !isProtected(d.nickname) && isAllowed(d.nickname))
      .map(d => ({
        name: d.nickname,
        on: stateOf(d),
        online: d.conn_state !== 0,
        device: d
      }));
    // Groups from config: one name for several plugs, switched together.
    for (const [name, members] of Object.entries(cfg.groups || {})) {
      if (name.startsWith("_")) continue;
      const parts = members.map(m => list.find(p => !p.group && norm(p.name) === norm(m)));
      if (parts.some(p => !p)) {
        log("wyze", `group ${name}: can't find ${members.filter((m, i) => !parts[i]).join(", ")}`);
        continue;
      }
      list.push({
        name,
        group: true,
        members: parts,
        on: parts.every(p => p.on === true) ? true : parts.every(p => p.on === false) ? false : null,
        online: parts.every(p => p.online)
      });
    }
    cache = { at: Date.now(), list };
    return list;
  };

  // Switch a plug; if Wyze says no (often an expired login, which wyze-node
  // doesn't retry correctly), log in again and try once more.
  const switchPlug = async (device, on) => {
    if (!on && isNeverOff(device.nickname)) throw new Error(`${device.nickname} must never be turned off`);
    const act = () => (on ? wyze().turnOn(device) : wyze().turnOff(device));
    let res = await act();
    if (!res || String(res.code) !== "1") {
      log("wyze", `switch failed (${res && (res.msg || res.code)}), logging in again`);
      await wyze().setTokens("", "");
      res = await act();
    }
    if (!res || String(res.code) !== "1") throw new Error(`Wyze said: ${(res && (res.msg || res.code)) || "no answer"}`);
  };

  const failure = err => {
    log("wyze", "error", err.message);
    return { error: `Couldn't reach Wyze: ${err.message}` };
  };

  return [
    {
      name: "list_plugs",
      description: "List the Wyze smart plugs Harry can control, with whether each is on. Some entries are groups of plugs switched together.",
      parameters: { type: "object", properties: {} },
      run: async () => {
        try {
          const list = await plugs(true);
          return {
            plugs: list.map(p => ({
              name: p.name,
              on: p.on, // null for a group that is partly on
              online: p.online,
              ...(offError(p) ? { can_turn_off: false } : {}),
              ...(p.group ? { group_of: p.members.map(x => x.name) } : {})
            }))
          };
        } catch (err) {
          return failure(err);
        }
      }
    },
    {
      name: "set_plug",
      description: "Turn a Wyze smart plug, or a group of plugs, on or off. name is the plug's name as the user said it (e.g. 'porch light', 'holiday lights').",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "The plug's name." },
          on: { type: "boolean", description: "true to turn on, false to turn off." }
        },
        required: ["name", "on"]
      },
      // Finds a plug or group by name without switching it (for scheduling).
      resolve: async (name, on) => {
        if (isProtected(name)) return { error: "That plug is protected. Harry isn't allowed to switch it." };
        try {
          const m = matchPlug(name, await plugs());
          if (m.error) return { error: m.error, plugs: m.choices };
          return (!on && offError(m.plug)) || { name: m.plug.name };
        } catch (err) {
          return failure(err);
        }
      },
      run: async ({ name, on }) => {
        if (isProtected(name)) return { error: "That plug is protected. Harry isn't allowed to switch it." };
        try {
          const list = await plugs();
          const m = matchPlug(name, list);
          if (m.error) return { error: m.error, plugs: m.choices };
          const { plug } = m;
          if (!on && offError(plug)) return offError(plug);
          if (!plug.online) {
            const off = plug.group ? plug.members.filter(x => !x.online).map(x => x.name).join(", ") : plug.name;
            return { error: `${off} is offline.` };
          }
          for (const part of plug.group ? plug.members : [plug]) {
            await switchPlug(part.device, Boolean(on));
            part.on = Boolean(on);
          }
          plug.on = Boolean(on);
          log("wyze", `${plug.name} ${on ? "on" : "off"}`);
          return { ok: true, plug: plug.name, on: Boolean(on) };
        } catch (err) {
          return failure(err);
        }
      }
    }
  ];
};

module.exports = { makeTools, matchPlug, hasCreds };
