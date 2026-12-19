// Type to Harry's brain without any hardware (works on the Mac).
//   node tools/chat.js            text only
//   node tools/chat.js --speak    also say the answers in Harry's voice
//   node tools/chat.js --offline  use only the offline brain
const readline = require("node:readline");
const config = require("../src/config");
const Brain = require("../src/brain");
const Reminders = require("../src/reminders");
const { makeTools } = require("../src/tools");

const speak = process.argv.includes("--speak");
if (process.argv.includes("--offline")) delete process.env.GEMINI_API_KEY;

(async () => {
  const reminders = new Reminders(config.dataDir);
  let sleepy = false;
  const tools = makeTools({ config, reminders, onSleep: () => (sleepy = true) });
  const brain = new Brain(config, tools);
  let voice = null;
  if (speak) {
    const { createTts } = require("../src/speech/engine");
    const Voice = require("../src/speech/voice");
    const fakeBody = { talk: () => {}, stopTalking: async () => {} };
    voice = new Voice(config, await createTts(config), fakeBody);
  }
  reminders.on("due", r => console.log(`\n[REMINDER] ${r.text}\n> `));
  reminders.on("action-failed", (r, err) => console.log(`\n[SCHEDULED ACTION FAILED] ${r.text}: ${err}\n> `));
  reminders.start();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  console.log('Talk to Harry. Empty line or "quit" to exit.');
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (!text || text === "quit") break;
    const t = Date.now();
    const answer = await brain.ask(text);
    console.log(`Harry (${answer.model}, ${Date.now() - t} ms): ${answer.text}`);
    if (voice) await voice.say(answer.text);
    if (sleepy) {
      console.log("(Harry went to sleep; conversation history cleared)");
      brain.reset();
      sleepy = false;
    }
    rl.prompt();
  }
  reminders.stop();
  process.exit(0);
})();
