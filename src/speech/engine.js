// Creates the sherpa-onnx objects (wake word spotter, speech recognizer, TTS)
// from config. Everything runs in-process; model files live in ./models.
const fs = require("node:fs");
const path = require("node:path");
const sherpa = require("sherpa-onnx-node");
const { keywordsBuffer } = require("../wake/keywords");

const KWS_DIR = "models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01";

const need = file => {
  if (!fs.existsSync(file)) {
    throw new Error(`missing model file ${file}: run scripts/get-models.sh`);
  }
  return file;
};

const threads = () => 2;

const createKeywordSpotter = config => {
  const dir = config.resolve(KWS_DIR);
  const tokens = need(path.join(dir, "tokens.txt"));
  const buf = keywordsBuffer(config.wake.phrases, tokens, config.wake);
  const spotter = new sherpa.KeywordSpotter({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: need(path.join(dir, "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx")),
        decoder: need(path.join(dir, "decoder-epoch-12-avg-2-chunk-16-left-64.onnx")),
        joiner: need(path.join(dir, "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx"))
      },
      tokens,
      numThreads: 1,
      provider: "cpu",
      debug: 0
    },
    keywordsBuf: buf,
    keywordsBufSize: Buffer.byteLength(buf),
    keywordsThreshold: config.wake.threshold,
    keywordsScore: config.wake.boost
  });
  return spotter;
};

// Speech-to-text: Moonshine transcribes one whole request at a time. The model
// is listen.model in config.json; newer Moonshine downloads have two files,
// older ones (like tiny-en-int8) four.
const createRecognizer = config => {
  const dir = config.resolve(path.join("models", config.listen.model));
  const merged = path.join(dir, "decoder_model_merged.ort");
  const moonshine = fs.existsSync(merged)
    ? { encoder: need(path.join(dir, "encoder_model.ort")), mergedDecoder: merged }
    : {
        preprocessor: need(path.join(dir, "preprocess.onnx")),
        encoder: need(path.join(dir, "encode.int8.onnx")),
        uncachedDecoder: need(path.join(dir, "uncached_decode.int8.onnx")),
        cachedDecoder: need(path.join(dir, "cached_decode.int8.onnx"))
      };
  return sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      moonshine,
      tokens: need(path.join(dir, "tokens.txt")),
      numThreads: threads(),
      provider: "cpu",
      debug: 0
    }
  });
};

// Voice activity detection: finds where a spoken request starts and ends.
const VAD_WINDOW = 512;
const createVad = config =>
  new sherpa.Vad(
    {
      sileroVad: {
        model: need(config.resolve("models/silero_vad.onnx")),
        threshold: 0.5,
        minSilenceDuration: config.listen.endOfSpeechSilenceSec,
        minSpeechDuration: 0.25,
        maxSpeechDuration: config.listen.maxUtteranceSec,
        windowSize: VAD_WINDOW
      },
      sampleRate: 16000,
      numThreads: 1,
      provider: "cpu",
      debug: 0
    },
    config.listen.maxUtteranceSec + 5
  );

// Voice models are directories under ./models with a .onnx, tokens.txt and
// either a lexicon (vits-vctk) or espeak-ng-data (Piper voices).
const voiceFiles = (config, name) => {
  const dir = config.resolve(path.join("models", name));
  if (!fs.existsSync(dir)) throw new Error(`voice ${name} not found in models/: run scripts/get-models.sh voices`);
  const files = fs.readdirSync(dir);
  const onnx =
    files.find(f => f.endsWith(".int8.onnx")) || files.find(f => f.endsWith(".onnx"));
  const vits = {
    model: path.join(dir, onnx),
    tokens: path.join(dir, "tokens.txt")
  };
  if (files.includes("lexicon.txt")) vits.lexicon = path.join(dir, "lexicon.txt");
  if (files.includes("espeak-ng-data")) vits.dataDir = path.join(dir, "espeak-ng-data");
  return vits;
};

// Harry's voice. engine "mimic3" = his original voice (src/speech/mimic3.js);
// engine "sherpa" = a Piper/VITS voice from ./models.
const createTts = (config, voice = config.voice) => {
  if (voice.engine === "mimic3") return require("./mimic3").Mimic3.create(config, voice);
  const vits = voiceFiles(config, voice.model);
  return sherpa.OfflineTts.createAsync({
    model: {
      vits: {
        ...vits,
        lengthScale: voice.lengthScale,
        noiseScale: voice.noiseScale,
        noiseScaleW: voice.noiseScaleW
      },
      numThreads: threads(),
      provider: "cpu",
      debug: 0
    },
    maxNumSentences: 1
  });
};

module.exports = { createKeywordSpotter, createRecognizer, createVad, VAD_WINDOW, createTts, sherpa };
