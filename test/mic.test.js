const test = require("node:test");
const assert = require("node:assert");
const EventEmitter = require("node:events");
const Mic = require("../src/audio/mic");

const make = () => {
  const runs = [];
  const spawnImpl = (cmd, args) => {
    const child = Object.assign(new EventEmitter(), { cmd, args, stdout: new EventEmitter(), kill() { this.killed = true; } });
    runs.push(child);
    return child;
  };
  const mic = new Mic({ micDevice: "plughw:X", micSampleRate: 16000, micGain: 2 }, true, { spawnImpl, tickMs: 1e6 });
  const heard = [];
  mic.on("samples", s => heard.push(...s));
  mic.start();
  return { mic, runs, heard, ticks: n => { for (let i = 0; i < n; i++) mic._check(); } };
};
const pcm = (...v) => Buffer.from(Int16Array.from(v).buffer);

test("mic: raw sound (no 2 GB limit), boosted, with samples split across chunks", () => {
  const { mic, runs, heard } = make();
  assert.equal(runs[0].cmd, "arecord");
  assert.equal(runs[0].args[runs[0].args.indexOf("-t") + 1], "raw");
  const b = pcm(8192, -8192, 30000);
  runs[0].stdout.emit("data", b.subarray(0, 3));
  runs[0].stdout.emit("data", b.subarray(3));
  assert.deepEqual(heard, [0.5, -0.5, 1]);
  mic.stop();
});

test("mic: started again when its program stops or sends nothing", () => {
  const { mic, runs, heard, ticks } = make();
  runs[0].emit("exit", 0, null);
  ticks(3);
  assert.equal(runs.length, 2);
  runs[1].stdout.emit("data", pcm(8192));
  assert.deepEqual(heard, [0.5]);
  ticks(4);
  assert.equal(runs.length, 2, "a short gap is fine");
  ticks(1);
  assert.equal(runs.length, 3, "nothing for 5 seconds");
  assert.ok(runs[1].killed);
  runs[1].emit("exit", null, "SIGKILL"); // the old one ending changes nothing
  ticks(2);
  assert.equal(runs.length, 3);
  mic.stop();
});

test("mic: a silent room is still data, and stop() means stop", () => {
  const { mic, runs, ticks } = make();
  for (let i = 0; i < 20; i++) {
    ticks(1);
    runs[0].stdout.emit("data", pcm(0, 0));
  }
  assert.equal(runs.length, 1);
  mic.stop();
  runs[0].emit("exit", null, "SIGKILL");
  assert.ok(runs[0].killed);
  assert.equal(runs.length, 1);
});
