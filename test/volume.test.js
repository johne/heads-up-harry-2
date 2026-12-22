const test = require("node:test");
const assert = require("node:assert");
const { makeTools } = require("../src/tools/volume");

const card = () => {
  const ran = [];
  const state = { level: 80 };
  const exec = async (cmd, args) => {
    ran.push([cmd, ...args].join(" "));
    if (args.includes("sset")) state.level = parseInt(args[4], 10);
    return { stdout: `Front Left: Playback ${state.level} [${state.level}%] [-10.00dB] [on]` };
  };
  const [get, set] = makeTools({ audio: { volumeCard: "X", volumeControl: "Y" } }, { exec });
  return { ran, state, get, set };
};

test("volume: checking it changes nothing", async () => {
  const { get, ran } = card();
  assert.deepEqual(await get.run(), { volume: 80 });
  assert.deepEqual(ran, ["amixer -c X sget Y"]);
});

test("volume: set it, or turn it up and down", async () => {
  const { set, state } = card();
  assert.equal((await set.run({ level: 60 })).volume, 60);
  assert.equal((await set.run({ change: 10 })).volume, 70);
  assert.equal(state.level, 70);
});
