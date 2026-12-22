// Tell the running Harry to say or answer something, from a terminal instead
// of by voice. Harry must be running (pm2 or node harry.js).
//
//   node tools/tell.js say "Welcome to the crypt, mortals."
//       head up, says exactly that, head down (waits its turn if he's busy)
//   node tools/tell.js ask "What's the weather tomorrow?"
//       like saying "Hey Harry, ..." out loud; prints his answer too
//   node tools/tell.js missed
//       right after he ignored you: saves the last 45 seconds his mic heard to
//       data/missed.wav on the Pi, to find out why
//
// From another computer:
//   ssh pi@harry.local 'cd hoh2 && node tools/tell.js say "Happy birthday."'
const path = require("node:path");
const config = require("../src/config");
const { sendControl } = require("../src/control");

const [cmd, ...words] = process.argv.slice(2);
const text = words.join(" ").trim();
if (cmd !== "missed" && (!["say", "ask"].includes(cmd) || !text)) {
  console.log('Usage:\n  node tools/tell.js say "words for Harry to say"\n  node tools/tell.js ask "a question for Harry"\n  node tools/tell.js missed');
  process.exit(2);
}

sendControl(path.join(config.dataDir, "harry.sock"), cmd, text)
  .then(reply => {
    if (!reply.ok) {
      console.error(`Harry: ${reply.error}`);
      process.exit(1);
    }
    console.log(cmd === "ask" ? `Harry: ${reply.text}` : reply.text || "Said it.");
  })
  .catch(err => {
    console.error(err.message);
    process.exit(1);
  });
