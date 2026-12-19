// Try Harry's Wyze plug control without the rest of Harry (works on the Mac).
//   node tools/wyze-test.js                   list the plugs Harry can control
//   node tools/wyze-test.js on "porch light"  turn a plug on
//   node tools/wyze-test.js off fan           turn a plug off
// Needs WYZE_EMAIL, WYZE_PASSWORD, WYZE_KEY_ID and WYZE_API_KEY in .env.
const config = require("../src/config");
const { makeTools, hasCreds } = require("../src/tools/wyze");

(async () => {
  if (!hasCreds()) {
    console.log("Fill in WYZE_EMAIL, WYZE_PASSWORD, WYZE_KEY_ID and WYZE_API_KEY in .env first.");
    process.exit(1);
  }
  const [listPlugs, setPlug] = makeTools(config);
  const [action, ...rest] = process.argv.slice(2);
  if (action === "on" || action === "off") {
    console.log(await setPlug.run({ name: rest.join(" "), on: action === "on" }));
  } else {
    const r = await listPlugs.run();
    if (r.error) return console.log(r.error);
    console.log(`Plugs Harry can control (protected, never touched: ${(config.wyze.protected || []).join(", ") || "none"}):`);
    for (const p of r.plugs) console.log(`  ${p.name.padEnd(24)} ${p.online ? (p.on ? "on" : "off") : "OFFLINE"}`);
    if (!r.plugs.length) console.log("  (none found)");
  }
})().catch(err => {
  console.error(err.message);
  process.exit(1);
});
