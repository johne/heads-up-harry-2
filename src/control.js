// A private command channel into the running Harry, for tools/tell.js:
//   say <text>  head up, say exactly this, head down
//   ask <text>  like saying "Hey Harry, <text>" out loud
//   missed      save the last 45 s his mic heard (he ignored someone)
// It's a Unix socket file (data/harry.sock) that only the Pi user can open;
// nothing listens on the network. Use it from another computer with ssh.
//
// Protocol: one JSON line in ({ cmd, text }), one JSON line out
// ({ ok: true, text? } or { ok: false, error }).
const fs = require("node:fs");
const net = require("node:net");
const { log } = require("./log");

const startControl = (socketPath, handlers) => {
  // A socket file left behind by a crash or power cut would block listen().
  try {
    fs.unlinkSync(socketPath);
  } catch {}
  const server = net.createServer(conn => {
    let buf = "";
    conn.setEncoding("utf8");
    conn.on("error", () => {});
    conn.on("data", async chunk => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      const line = buf.slice(0, nl);
      buf = "";
      let reply;
      try {
        const { cmd, text } = JSON.parse(line);
        const handler = handlers[cmd];
        if (!handler) throw new Error(`unknown command "${cmd}" (use say or ask)`);
        if (cmd !== "missed" && !String(text || "").trim()) throw new Error("nothing to say");
        log("control", text ? `${cmd}: "${text}"` : cmd);
        reply = { ok: true, ...(await handler(String(text || "").trim())) };
      } catch (err) {
        reply = { ok: false, error: err.message };
      }
      if (!conn.destroyed) conn.end(JSON.stringify(reply) + "\n");
    });
  });
  server.listen(socketPath, () => {
    try {
      fs.chmodSync(socketPath, 0o600); // only this user
    } catch {}
    log("control", `listening on ${socketPath}`);
  });
  server.on("error", err => log("control", `error: ${err.message}`));
  return {
    close: () => {
      server.close();
      try {
        fs.unlinkSync(socketPath);
      } catch {}
    }
  };
};

// Client side (tools/tell.js). Resolves with the reply object.
const sendControl = (socketPath, cmd, text, timeoutMs = 120000) =>
  new Promise((resolve, reject) => {
    const conn = net.createConnection(socketPath);
    let buf = "";
    const timer = setTimeout(() => {
      conn.destroy();
      reject(new Error("Harry didn't answer in time."));
    }, timeoutMs);
    conn.setEncoding("utf8");
    conn.on("connect", () => conn.write(JSON.stringify({ cmd, text }) + "\n"));
    conn.on("data", d => (buf += d));
    conn.on("end", () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(buf.trim()));
      } catch {
        reject(new Error("Harry sent back something unreadable."));
      }
    });
    conn.on("error", err => {
      clearTimeout(timer);
      reject(
        ["ENOENT", "ECONNREFUSED"].includes(err.code)
          ? new Error("Harry isn't running (no command channel). On the Pi: pm2 status")
          : err
      );
    });
  });

module.exports = { startControl, sendControl };
