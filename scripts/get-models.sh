#!/bin/sh
# Downloads the speech models Harry needs into ./models (git-ignored).
# Usage:
#   scripts/get-models.sh            core models (wake word, speech-to-text, VAD, default voice)
#   scripts/get-models.sh voices     extra voices to audition with tools/voice-test.js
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
    fetch_tar asr-models/sherpa-onnx-moonshine-tiny-en-int8.tar.bz2 sherpa-onnx-moonshine-tiny-en-int8
    fetch_file $REL/asr-models/silero_vad.onnx silero_vad.onnx
    # Harry's voice: Mimic3 vctk_low (same files hoh used). Copy them from the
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
    # Piper voices are fast enough for a Pi 4 at "medium" quality.
    for v in libritts_r-medium hfc_male-medium joe-medium kusal-medium arctic-medium ryan-medium glados; do
      fetch_tar tts-models/vits-piper-en_US-$v.tar.bz2 vits-piper-en_US-$v
    done
    ;;
  brain)
    fetch_file https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf qwen2.5-1.5b-instruct-q4_k_m.gguf
    ;;
  *)
    echo "usage: $0 [core|voices|brain]"; exit 1 ;;
esac
echo done
