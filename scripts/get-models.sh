#!/bin/sh
# Downloads the speech models Harry needs into ./models (git-ignored).
# Usage:
#   scripts/get-models.sh            core models (wake word, speech-to-text, VAD, Obadiah and Spike)
#   scripts/get-models.sh deep-voice Harry's first voice (Mimic3); settings are in config.json, voice._voice
#   scripts/get-models.sh voices     the other voices that suit him: HAL 9000 and Alan
#   scripts/get-models.sh brain      offline fallback brain (~1 GB)
set -e
cd "$(dirname "$0")/.."
mkdir -p models
cd models

REL=https://github.com/k2-fsa/sherpa-onnx/releases/download

fetch_tar() { # $1 = release path, $2 = directory it unpacks to
  if [ -d "$2" ]; then echo "have $2"; return; fi
  echo "downloading $2 ..."
  curl -L --fail -# -o tmp.tar.bz2 "$REL/$1"
  tar xjf tmp.tar.bz2
  rm tmp.tar.bz2
}

fetch_file() { # $1 = url, $2 = file name
  if [ -f "$2" ]; then echo "have $2"; return; fi
  echo "downloading $2 ..."
  curl -L --fail -# -o "$2.part" "$1"
  mv "$2.part" "$2"
}

case "${1:-core}" in
  core)
    fetch_tar kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2 sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01
    # listen.model in config.json
    fetch_tar asr-models/sherpa-onnx-moonshine-base-en-quantized-2026-02-27.tar.bz2 sherpa-onnx-moonshine-base-en-quantized-2026-02-27
    fetch_file $REL/asr-models/silero_vad.onnx silero_vad.onnx
    # Harry's voice: Obadiah, one of the four SEMAINE characters (Spike is too).
    fetch_tar tts-models/vits-piper-en_GB-semaine-medium.tar.bz2 vits-piper-en_GB-semaine-medium
    ;;
  deep-voice)
    # Harry's first, deep voice: Mimic3 vctk_low (same files hoh used). Copy them from the
    # old hoh install if it's there, otherwise download them.
    mkdir -p mimic3-vctk_low
    OLD="$HOME/hoh/vosk-mimic3/voices/en_US/vctk_low"
    MV=https://huggingface.co/mukowaty/mimic3-voices/resolve/main/voices/en_US/vctk_low
    for f in generator.onnx phonemes.txt speakers.txt config.json LICENSE; do
      if [ -f "mimic3-vctk_low/$f" ]; then continue; fi
      if [ -f "$OLD/$f" ]; then cp "$OLD/$f" mimic3-vctk_low/
      else fetch_file "$MV/$f" "mimic3-vctk_low/$f"; fi
    done
    # Pronunciation dictionary for the voice (only lexicon.txt is kept).
    if [ ! -f vits-vctk/lexicon.txt ]; then
      fetch_tar tts-models/vits-vctk.tar.bz2 vits-vctk
      rm -f vits-vctk/*.onnx
    fi
    ;;
  voices)
    fetch_tar tts-models/vits-piper-en_GB-alan-medium.tar.bz2 vits-piper-en_GB-alan-medium
    # HAL 9000, a fan-made Piper voice. prepare-hal.js checks the
    # download and converts it for sherpa-onnx.
    H=vits-piper-hal-9000
    HF=https://huggingface.co/OccultAI/HAL-9000-Piper-TTS/resolve/22f9ba2c6229614a4c186a08578d9cc80e2c653b
    mkdir -p $H
    (cd $H && fetch_tar tts-models/espeak-ng-data.tar.bz2 espeak-ng-data)
    if [ ! -f $H/hal.onnx ]; then
      fetch_file $HF/hal.onnx.json $H/hal.onnx.json
      fetch_file $HF/hal.onnx $H/hal-download
      node ../scripts/prepare-hal.js $H/hal-download $H
      rm $H/hal-download
    fi
    ;;
  brain)
    fetch_file https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf qwen2.5-1.5b-instruct-q4_k_m.gguf
    ;;
  *)
    echo "usage: $0 [core|deep-voice|voices|brain]"; exit 1 ;;
esac
echo done
