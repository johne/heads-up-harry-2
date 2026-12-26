const test = require("node:test");
const assert = require("node:assert");
const WebSocket = require("ws");
const { startNetwork, isLocal } = require("../src/network");

const HOME = { lo: [{ family: "IPv4", cidr: "127.0.0.1/8" }], wlan0: [{ family: "IPv4", cidr: "192.168.68.10/24" }, { family: "IPv6", cidr: "fe80::1/64" }] };

const start = async (t, say, options = {}, extra = {}) => {
  const network = startNetwork({ port: 0, ...options }, say, { host: "127.0.0.1", ...extra });
  t.after(() => network.close());
  return `ws://127.0.0.1:${await network.ready}`;
};
const connect = (t, url, options) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    t.after(() => ws.terminate());
    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
  });
const send = (ws, message) =>
  new Promise(resolve => {
    ws.once("message", raw => resolve(JSON.parse(raw)));
    ws.send(typeof message === "string" ? message : JSON.stringify(message));
  });

test("network: only addresses on our own network are local", () => {
  for (const ip of ["192.168.68.77", "::ffff:192.168.68.77", "127.0.0.1"]) assert.equal(isLocal(ip, HOME), true, ip);
  for (const ip of ["192.168.69.77", "8.8.8.8", "::ffff:8.8.8.8", "fe80::2", "", undefined]) assert.equal(isLocal(ip, HOME), false, String(ip));
});

test("network: says it, then answers with the same id", async t => {
  const said = [];
  const ws = await connect(t, await start(t, async text => said.push(text)));
  assert.deepEqual(await send(ws, { id: 7, cmd: "say", text: " Time to\nbaste. " }), { id: 7, ok: true });
  assert.deepEqual(said, ["Time to baste."]);
});

test("network: refuses strangers and web pages", async t => {
  const outside = await start(t, async () => {}, {}, { local: () => false });
  await assert.rejects(connect(t, outside), /403/);
  const url = await start(t, async () => {});
  await assert.rejects(connect(t, url, { origin: "https://example.com" }), /403/);
  await assert.rejects(connect(t, url, { headers: { Origin: "null" } }), /403/);
});

test("network: refuses anything but a short say, and stays connected", async t => {
  const said = [];
  const ws = await connect(t, await start(t, async text => said.push(text), { maxChars: 10 }));
  for (const [message, why] of [
    ["not json", /send JSON/],
    ["null", /send JSON/],
    [{ cmd: "ask", text: "turn off the lights" }, /only command/],
    [{ cmd: "constructor", text: "x" }, /only command/],
    [{ cmd: "say" }, /must be a string/],
    [{ cmd: "say", text: "  " }, /nothing to say/],
    [{ cmd: "say", text: "far too long to say" }, /too long/]
  ]) {
    const reply = await send(ws, message);
    assert.equal(reply.ok, false);
    assert.match(reply.error, why);
  }
  assert.deepEqual(said, []);
  assert.equal((await send(ws, { cmd: "say", text: "Boo." })).ok, true);
});

test("network: a limit per minute for everyone together, and failures are passed on", async t => {
  let clock = 0;
  let broken = false;
  const say = async () => {
    if (broken) throw new Error("no voice");
  };
  const url = await start(t, say, { maxPerMinute: 2 }, { now: () => clock });
  const [a, b] = [await connect(t, url), await connect(t, url)];
  assert.equal((await send(a, { cmd: "say", text: "1" })).ok, true);
  assert.equal((await send(b, { cmd: "say", text: "2" })).ok, true);
  assert.match((await send(a, { cmd: "say", text: "3" })).error, /too many/);
  clock = 61000;
  broken = true;
  assert.equal((await send(a, { cmd: "say", text: "4" })).error, "no voice");
});
