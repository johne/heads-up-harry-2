// Loads config.json, your own config.local.json (if there is one) and .env once.
// Paths in config are relative to the project root.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(ROOT, ".env"), quiet: true });

const readJson = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

// Lay "over" on top of "base": objects are merged, anything else is replaced.
const merge = (base, over) => {
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(v) && isObject(out[k]) ? merge(out[k], v) : v;
  return out;
};

// Personal settings (town, plug names) live in config.local.json, which git
// ignores. A broken file stops Harry from starting: it holds the plugs he must
// never switch off, so running without it would be worse.
const hasLocal = fs.existsSync(path.join(ROOT, "config.local.json"));
const config = merge(readJson("config.json"), hasLocal ? readJson("config.local.json") : {});

config.root = ROOT;
config.resolve = p => (path.isAbsolute(p) ? p : path.join(ROOT, p));
config.dataDir = path.join(ROOT, "data");
config.isPi = process.platform === "linux" && process.arch === "arm64";

Object.defineProperty(config, "merge", { value: merge }); // for the tests

module.exports = config;
