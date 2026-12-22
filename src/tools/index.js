// All the tools the brain can use. Each tool: { name, description,
// parameters (JSON schema), run(args) -> result object }.
const time = require("./time");
const weather = require("./weather");
const reminderTools = require("./reminders");
const scripts = require("./scripts");
const volume = require("./volume");
const wyze = require("./wyze");
const sports = require("./sports");
const wikipedia = require("./wikipedia");
const { makeOutfitTool } = require("../season");
const { log } = require("../log");

const makeTools = ({ config, reminders, onSleep, wyzeClient }) => {
  const plugTools = wyze.makeTools(config, wyzeClient ? { client: wyzeClient } : {});
  const setPlug = plugTools.find(t => t.name === "set_plug");
  const tools = [
    time,
    weather.makeTool(config),
    config.sports ? sports.makeTool(config) : null,
    config.wikipedia ? wikipedia.makeTool(config) : null,
    ...reminderTools.makeTools(reminders),
    setPlug ? reminderTools.makeScheduleTool(reminders, setPlug) : null,
    scripts.makeTool(config),
    ...volume.makeTools(config),
    config.dataDir ? makeOutfitTool(config) : null,
    ...plugTools,
    {
      name: "go_to_sleep",
      description: "Stop listening and go back to sleep, when the user says goodbye, go to sleep, never mind, stop, or that's all.",
      parameters: { type: "object", properties: {} },
      run: () => {
        onSleep();
        return { ok: true };
      }
    }
  ].filter(Boolean);

  // Scheduled actions (e.g. "turn off the lights in an hour") run here, quietly;
  // if one fails, reminders emits "action-failed" so Harry can say so.
  reminders.on("action", r => runAction(tools, reminders, r));
  return tools;
};

const runAction = async (tools, reminders, r) => {
  const result = await runTool(tools, r.action.tool, r.action.args);
  if (result && result.error) {
    log("reminders", `scheduled "${r.text}" failed: ${result.error}`);
    reminders.emit("action-failed", r, result.error);
  } else {
    log("reminders", `scheduled "${r.text}" done`);
  }
  return result;
};

// Scheduled actions missed while Harry was unplugged: ones up to `graceMin`
// late are still done (turning lights off late beats never); older ones are
// skipped. Returns { done, failed, skipped } lists of reminder texts.
const runMissedActions = async (tools, reminders, missed, graceMin = 120, now = Date.now()) => {
  const out = { done: [], failed: [], skipped: [] };
  for (const r of missed.filter(x => x.action)) {
    if (now - r.at > graceMin * 60000) {
      out.skipped.push(r.text);
      continue;
    }
    const result = await runTool(tools, r.action.tool, r.action.args);
    (result && result.error ? out.failed : out.done).push(r.text);
  }
  return out;
};

// Runs a tool by name, never throwing: errors become { error } for the brain.
const runTool = async (tools, name, args) => {
  const tool = tools.find(t => t.name === name);
  if (!tool) return { error: `unknown tool ${name}` };
  try {
    return await tool.run(args || {});
  } catch (err) {
    return { error: err.message };
  }
};

module.exports = { makeTools, runTool, runMissedActions };
