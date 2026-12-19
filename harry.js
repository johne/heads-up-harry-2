// Heads Up Harry. pm2 runs this at boot (pm2 app name "harry").
const config = require("./src/config");
const Assistant = require("./src/assistant");
const { log } = require("./src/log");

const assistant = new Assistant(config);
let stopping = false;

// Whatever happens, leave the motors and lights off before exiting.
const stop = async (code, reason, err) => {
  if (stopping) return;
  stopping = true;
  log("harry", `stopping: ${reason}`, err ? err.stack || err : undefined);
  await assistant.shutdown();
  process.exit(code);
};

process.on("SIGINT", () => stop(0, "SIGINT"));
process.on("SIGTERM", () => stop(0, "SIGTERM"));
process.on("uncaughtException", err => stop(1, "crash", err));
process.on("unhandledRejection", err => stop(1, "unhandled promise rejection", err));

assistant.start().catch(err => stop(1, "start-up failed", err));
