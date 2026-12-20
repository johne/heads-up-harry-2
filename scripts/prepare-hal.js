// Makes the HAL 9000 Piper voice usable by sherpa-onnx. Run by get-models.sh.
//   node scripts/prepare-hal.js <downloaded .onnx> <voice folder>
// The folder must already hold hal.onnx.json. This writes tokens.txt (the
// voice's list of sounds) and hal.onnx: the download with the model details
// sherpa-onnx looks for added at the end, as ONNX metadata_props.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SHA256 = "0e08c82dc027bc72b8b839324801709e205e8c201ccae171b92e37a664d94361";

const [source, dir] = process.argv.slice(2);
if (!source || !dir) {
  console.error("usage: node scripts/prepare-hal.js <downloaded .onnx> <voice folder>");
  process.exit(2);
}

const model = fs.readFileSync(source);
if (crypto.createHash("sha256").update(model).digest("hex") !== SHA256) {
  console.error(`${source} isn't the HAL voice file this script knows. Delete it and try again.`);
  process.exit(1);
}

const voice = JSON.parse(fs.readFileSync(path.join(dir, "hal.onnx.json"), "utf8"));
const tokens = Object.entries(voice.phoneme_id_map).sort((a, b) => a[1][0] - b[1][0]);
fs.writeFileSync(path.join(dir, "tokens.txt"), tokens.map(([symbol, ids]) => `${symbol} ${ids[0]}\n`).join(""));

// Protobuf: a length-delimited field is a tag, the length, then the bytes.
const varint = n => (n < 0x80 ? [n] : [(n & 0x7f) | 0x80, ...varint(n >>> 7)]);
const field = (number, bytes) => Buffer.concat([Buffer.from([(number << 3) | 2, ...varint(bytes.length)]), bytes]);
const METADATA_PROPS = 14;
const details = {
  model_type: "vits",
  comment: "piper",
  language: "English",
  voice: voice.espeak.voice,
  has_espeak: "1",
  n_speakers: String(voice.num_speakers),
  sample_rate: String(voice.audio.sample_rate)
};
const added = Object.entries(details).map(([key, value]) =>
  field(METADATA_PROPS, Buffer.concat([field(1, Buffer.from(key)), field(2, Buffer.from(value))]))
);
const out = path.join(dir, "hal.onnx");
fs.writeFileSync(`${out}.part`, Buffer.concat([model, ...added]));
fs.renameSync(`${out}.part`, out);
console.log("HAL voice ready");
