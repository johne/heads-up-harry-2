// Runs pre-configured local scripts. Only scripts listed in config.json →
// scripts can run, with the arguments written there; the brain only picks a
// name. Runs with execFile (no shell) and a timeout.
const { execFile } = require("node:child_process");
const { log } = require("../log");

const listScripts = config =>
  Object.entries(config.scripts || {}).filter(([name, s]) => !name.startsWith("_") && s && s.command);

const makeTool = config => {
  const scripts = listScripts(config);
  if (!scripts.length) return null;
  return {
    name: "run_script",
    description:
      "Run one of the owner's pre-configured scripts. Available scripts: " +
      scripts.map(([name, s]) => `"${name}" (${s.description || "no description"})`).join("; "),
    parameters: {
      type: "object",
      properties: { name: { type: "string", enum: scripts.map(([name]) => name) } },
      required: ["name"]
    },
    run: ({ name }) =>
      new Promise(resolve => {
        const entry = scripts.find(([n]) => n === name);
        if (!entry) return resolve({ error: `no script called ${name}` });
        const [, s] = entry;
        log("scripts", `running ${name}: ${s.command} ${(s.args || []).join(" ")}`);
        execFile(s.command, s.args || [], { timeout: (s.timeoutSec || 60) * 1000, maxBuffer: 64 * 1024 }, (err, stdout, stderr) => {
          if (err) {
            log("scripts", `${name} failed`, err.message);
            return resolve({ ok: false, error: err.killed ? "it took too long and was stopped" : err.message.slice(0, 300) });
          }
          resolve({ ok: true, output: String(stdout).trim().slice(-500) });
        });
      })
  };
};

module.exports = { makeTool, listScripts };
