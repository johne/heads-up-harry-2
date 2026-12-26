// Lets other projects on the home network make Harry talk, over a web socket
// (off unless network.enabled is true in config):
//   ws://harry.local:8181
//   send     {"id": 1, "cmd": "say", "text": "Time to baste."}
//   receive  {"id": 1, "ok": true}   once he has said it (he may be busy first)
//            {"id": 1, "ok": false, "error": "why not"}
// "id" is optional and comes back as sent, to match replies to messages.
//
// Safety: only addresses on Harry's own network may connect; web pages may not
// (browsers send an Origin header), or any site open on a computer at home
// could make him talk; and "say" is the only command, because "ask" can reach
// smart plugs. There is no password: anyone on the Wi-Fi can make him speak.
const net = require("node:net");
const os = require("node:os");
const { WebSocketServer } = require("ws");
const { log } = require("./log");

// Is this address on one of our own networks (or this machine itself)?
const isLocal = (address, interfaces = os.networkInterfaces()) => {
  const ip = String(address || "").replace(/^::ffff:/i, "");
  if (!net.isIPv4(ip)) return false;
  const ours = new net.BlockList();
  for (const { family, cidr } of Object.values(interfaces).flat()) {
    if (family !== "IPv4" || !cidr) continue;
    const [base, bits] = cidr.split("/");
    ours.addSubnet(base, Number(bits));
  }
  return ours.check(ip);
};

// say(text) resolves when it has been said. Returns { ready, close }.
const startNetwork = (options, say, { local = isLocal, now = Date.now, host = "0.0.0.0" } = {}) => {
  const { port = 8181, maxChars = 300, maxPerMinute = 6 } = options;
  let recent = []; // when the last messages came in, from everyone together

  const handle = async raw => {
    let id;
    try {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {}
      if (!msg || typeof msg !== "object") throw new Error('send JSON like {"cmd":"say","text":"Boo."}');
      id = msg.id;
      if (msg.cmd !== "say") throw new Error('the only command is "say"');
      if (typeof msg.text !== "string") throw new Error("text must be a string");
      const text = msg.text.replace(/[\s\p{Cc}]+/gu, " ").trim();
      if (!text) throw new Error("nothing to say");
      if (text.length > maxChars) throw new Error(`too long: at most ${maxChars} characters`);
      recent = recent.filter(t => now() - t < 60000);
      if (recent.length >= maxPerMinute) throw new Error(`too many: at most ${maxPerMinute} a minute`);
      recent.push(now());
      log("network", `say: "${text}"`);
      await say(text);
      return { id, ok: true };
    } catch (err) {
      return { id, ok: false, error: err.message };
    }
  };

  const server = new WebSocketServer({
    host,
    port,
    maxPayload: 4096,
    perMessageDeflate: false,
    verifyClient: ({ req }, done) => {
      const from = req.socket.remoteAddress;
      const why = !local(from) ? "not on this network" : req.headers.origin !== undefined ? "a web page" : null;
      if (why) log("network", `refused ${from}: ${why}`);
      done(!why, 403, "Forbidden");
    }
  });
  server.on("connection", (ws, req) => {
    log("network", `${req.socket.remoteAddress} connected`);
    ws.alive = true;
    ws.on("pong", () => (ws.alive = true));
    ws.on("error", () => {}); // "close" always follows
    ws.on("message", async raw => {
      const reply = await handle(raw.toString());
      if (!reply.ok) log("network", `refused a message: ${reply.error}`);
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(reply));
    });
  });
  // Harry works without this, so a problem here (port in use) is only logged.
  server.on("error", err => log("network", `error: ${err.message}`));
  const ready = new Promise(resolve =>
    server.once("listening", () => {
      log("network", `listening on port ${server.address().port}`);
      resolve(server.address().port);
    })
  );
  // Drop connections whose other end vanished (unplugged, out of range).
  const heartbeat = setInterval(() => {
    for (const ws of server.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 30000);
  heartbeat.unref();

  return {
    ready,
    close: () => {
      clearInterval(heartbeat);
      for (const ws of server.clients) ws.terminate();
      server.close();
    }
  };
};

module.exports = { startNetwork, isLocal };
