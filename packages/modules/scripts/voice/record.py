#!/usr/bin/env python3
"""Records what Latihan says aloud (assets/lesson-voice), only the sentences without a recording.

Run after changing a lesson's Indonesian words, from packages/modules, on a machine with 8 GB free:

    pip install "torch==2.9.*" "torchaudio==2.9.*" voxcpm faster-whisper
    npx tsx scripts/voice/lines.ts > /tmp/lines.json
    python3 scripts/voice/record.py /tmp/lines.json

The voice is VoxCPM2 (Apache-2.0), which also made the three voices in `voices/`. Each recording is
heard back by Whisper; one it does not understand is made again, and what stays unclear is printed.
"""
import difflib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio.functional as AF
from faster_whisper import WhisperModel
from voxcpm import VoxCPM

HERE = Path(__file__).parent
OUT = HERE.parent.parent / "assets" / "lesson-voice"
TRIES = 4
CLEAR = 0.93

UNITS = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"]


def in_words(n: int) -> str:
    if n < 10:
        return UNITS[n]
    if n == 10:
        return "sepuluh"
    if n == 11:
        return "sebelas"
    if n < 20:
        return f"{UNITS[n - 10]} belas"
    for size, name in ((1_000_000, "juta"), (1_000, "ribu"), (100, "ratus"), (10, "puluh")):
        if n >= size:
            many, rest = divmod(n, size)
            head = f"se{name}" if many == 1 and name in ("ribu", "ratus") else f"{in_words(many)} {name}"
            return head if rest == 0 else f"{head} {in_words(rest)}"
    raise ValueError(n)


def spoken(text: str) -> str:
    text = text.replace("\u00a0", " ").replace("−", "tanda kurang").replace("+", "tanda tambah")
    text = text.replace(" & ", " dan ").replace("/", " atau ").replace("LCD", "el se de")
    text = re.sub(r"\b0\d{3} \d{4} \d{4}\b", lambda m: ", ".join(" ".join(UNITS[int(d)] for d in part) for part in m[0].split()), text)
    text = re.sub(r"Rp ([\d.]*\d)", lambda m: f"{in_words(int(m[1].replace('.', '')))} rupiah", text)
    text = re.sub(r"\b([A-Z])(\d+)\b", lambda m: f"{m[1]} {in_words(int(m[2]))}", text)
    text = re.sub(r"\d+", lambda m: in_words(int(m[0])), text)
    return text if text[-1] in ".?!" else f"{text}."


def plain(text: str) -> str:
    """As compared: Whisper writes numbers as digits, and spells some words the English way."""
    text = re.sub(r"(\d)[.\s-](?=\d)", r"\1", text)
    text = re.sub(r"Rp\s?(\d+)", r"\1 rupiah", text)
    text = re.sub(r"\d+", lambda m: " ".join(UNITS[int(d)] for d in m[0]) if m[0][0] == "0" else in_words(int(m[0])), text)
    return re.sub(r"[^a-z]+", "", text.lower())


def main() -> None:
    lines = json.loads(Path(sys.argv[1]).read_text())
    waiting = [line for line in lines if not (OUT / f"{line['file']}.mp3").exists()]
    if not waiting:
        return
    voice = VoxCPM.from_pretrained("openbmb/VoxCPM2", load_denoiser=False, optimize=False)
    rate = voice.tts_model.sample_rate
    ear = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8")
    for line in waiting:
        said = spoken(line["text"])
        best = (-1.0, None, "")
        for attempt in range(TRIES):
            torch.manual_seed(attempt + 1)
            made = voice.generate(
                text=said,
                reference_wav_path=str(HERE / "voices" / f"{line['speaker']}.mp3"),
                cfg_value=2.0,
                inference_timesteps=10,
            )
            audio = AF.resample(torch.from_numpy(np.asarray(made, dtype="float32")), rate, 16_000).numpy()
            heard = " ".join(part.text for part in ear.transcribe(audio, language="id", beam_size=1)[0])
            score = difflib.SequenceMatcher(None, plain(said), plain(heard)).ratio()
            if score > best[0]:
                best = (score, made, heard)
            if score >= CLEAR:
                break
        score, made, heard = best
        with tempfile.NamedTemporaryFile(suffix=".wav") as wav:
            sf.write(wav.name, made, rate)
            quiet = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", wav.name, "-af",
                 f"{quiet},areverse,{quiet},areverse,loudnorm=I=-17:TP=-1.5",
                 "-ar", "24000", "-ac", "1", "-b:a", "40k", "-map_metadata", "-1",
                 str(OUT / f"{line['file']}.mp3")],
                check=True,
            )
        print(f"{'ok     ' if score >= CLEAR else 'UNCLEAR'} {score:.2f} {said} | {heard.strip()}", flush=True)


main()
