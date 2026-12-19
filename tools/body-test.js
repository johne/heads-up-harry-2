// Moves each part of Harry one at a time, announcing each step out loud, so
// you can watch him. Run on the Pi with Harry's main program stopped:
//   pm2 stop harry && node tools/body-test.js ; pm2 start harry
// Run just some steps: node tools/body-test.js eyes mouth
const config = require("../src/config");
const Body = require("../src/body/harry");
const Voice = require("../src/speech/voice");
const { createTts } = require("../src/speech/engine");
const { sleep } = require("../src/util");

const only = process.argv.slice(2);
const body = new Body(config);

const steps = [
  ["eyes", "Eyes on for three seconds.", async () => {
    await body.eyes(true);
    await sleep(3000);
    await body.eyes(false);
  }],
  ["blink", "Blinking my eyes.", async () => {
    for (let i = 0; i < 3; i++) await body.blinkEyes(500);
  }],
  ["mouth", "Flapping my mouth without talking.", async () => {
    body.talk(3000);
    await sleep(3000);
    await body.stopTalking();
  }],
  ["head", "Head up.", async () => {
    await body.headUp();
    await sleep(1000);
  }],
  ["head", "Head down.", async () => {
    await body.headDown();
  }],
  ["leds", "Lights: listening, thinking, then off.", async () => {
    body.light("listening");
    await sleep(2000);
    body.light("thinking");
    await sleep(2000);
    body.light("off");
  }]
];

(async () => {
  await body.init();
  await body.allOff();
  let voice = null;
  try {
    voice = new Voice(config, await createTts(config), { talk: () => {}, stopTalking: async () => {} });
  } catch (err) {
    console.log("(no voice:", err.message + ")");
  }
  for (const [name, says, run] of steps) {
    if (only.length && !only.includes(name)) continue;
    console.log(`\n== ${name}: ${says}`);
    if (voice) await voice.say(says);
    const t = Date.now();
    await run();
    console.log(`   done in ${Date.now() - t} ms`);
    await sleep(1000);
  }
  if (voice) await voice.say("Test complete.");
  await body.allOff();
  body.close();
  process.exit(0);
})().catch(async err => {
  console.error(err);
  await body.allOff();
  process.exit(1);
});
