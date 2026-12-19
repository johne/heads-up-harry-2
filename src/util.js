const fs = require("node:fs");
const path = require("node:path");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Write a file so a power cut can never leave it half-written: write a temp
// file, flush it to disk, then rename over the old one (rename is atomic).
const writeFileAtomic = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
};

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

module.exports = { sleep, writeFileAtomic, readJson };
