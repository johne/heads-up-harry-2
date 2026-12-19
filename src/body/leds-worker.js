// Runs as root (the NeoPixel driver needs /dev/mem), started by leds.js with
// `sudo -n`. Reads one JSON command per line on stdin: {"color":"#rrggbb"}.
// When the main program exits, stdin closes and this turns the strip off.
const readline = require("node:readline");
const ws281x = require("rpi-ws281x-native");

const count = Number(process.argv[2] || 150);
const gpio = Number(process.argv[3] || 18);
const channel = ws281x(count, { gpio, stripType: "ws2812" });

const fill = rgb => {
  channel.array.fill(rgb);
  ws281x.render();
};

const shutdown = () => {
  try {
    ws281x.reset();
    ws281x.finalize();
  } catch {}
  process.exit(0);
};

readline.createInterface({ input: process.stdin }).on("line", line => {
  try {
    const { color } = JSON.parse(line);
    fill(parseInt(String(color).replace("#", ""), 16) || 0);
  } catch (err) {
    console.error("leds-worker: bad command", line, err.message);
  }
});
process.stdin.on("end", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
