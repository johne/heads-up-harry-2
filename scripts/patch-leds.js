// rpi-ws281x-native 1.0.4 bundles a copy of the rpi_ws281x C library that only
// knows Pi 4 boards up to v1.4; Harry is a Pi 4 v1.5, so the LED driver says
// "Hardware revision is not supported". This adds the v1.5 revision codes
// and rebuilds the driver. Runs after `npm install`; does nothing off the Pi.
const fs = require("node:fs");
const path = require("node:path");
const { execSync } = require("node:child_process");

if (!(process.platform === "linux" && process.arch === "arm64")) process.exit(0);

const dir = path.join(__dirname, "..", "node_modules", "rpi-ws281x-native");
const file = path.join(dir, "src", "rpi_ws281x", "rpihw.c");
if (!fs.existsSync(file)) process.exit(0);

let src = fs.readFileSync(file, "utf8");
if (src.includes("0xc03115")) process.exit(0); // already patched

const entry = (hwver, desc) => `    {
        .hwver = ${hwver},
        .type = RPI_HWVER_TYPE_PI4,
        .periph_base = PERIPH_BASE_RPI4,
        .videocore_base = VIDEOCORE_BASE_RPI2,
        .desc = "${desc}"
    },
`;
const added =
  entry("0xa03115", "Pi 4 Model B - 1GB v1.5") +
  entry("0xb03115", "Pi 4 Model B - 2GB v1.5") +
  entry("0xc03115", "Pi 4 Model B - 4GB v1.5") +
  entry("0xd03115", "Pi 4 Model B - 8GB v1.5");

// Insert right before the existing 4GB v1.4 entry.
const anchor = src.lastIndexOf("{", src.indexOf(".hwver = 0xc03114"));
if (anchor < 0) {
  console.error("patch-leds: couldn't find where to add the Pi 4 v1.5 entries");
  process.exit(0);
}
src = src.slice(0, anchor) + added.trimStart().replace(/^/, "") + "    " + src.slice(anchor);
fs.writeFileSync(file, src);
console.log("patch-leds: added Pi 4 v1.5 to the LED driver, rebuilding...");
try {
  execSync("npm rebuild rpi-ws281x-native", { cwd: path.join(__dirname, ".."), stdio: "inherit" });
} catch (err) {
  console.error("patch-leds: rebuild failed; LEDs will stay off", err.message);
}
