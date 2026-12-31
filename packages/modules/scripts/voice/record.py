#!/usr/bin/env python3
"""Records what Latihan says aloud (assets/lesson-voice), only the sentences without a recording.

Run after changing a lesson's Indonesian words, from packages/modules, with a paid OpenRouter key in
OPENROUTER_API_KEY:

    pip install faster-whisper numpy
    npx tsx scripts/voice/lines.ts > /tmp/lines.json
    python3 scripts/voice/record.py /tmp/lines.json [most US dollars to spend, 0.5 when left out]

The voices are ElevenLabs v4: one for the colleague who guides, one each for women and men who are
customers. A voice says many sentences in one go, with long pauses to cut at: said one by one, short
sentences come out with English letters ("Baca" as "Baka"). Each is heard back by Whisper; one it
hears wrong is made again, and what stays wrong is printed, to be listened to and spelled another
way in SOUNDS. A sentence costs about $0.004.
"""
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel

OUT = Path(__file__).parent.parent.parent / "assets" / "lesson-voice"
TRIES = 3
TOGETHER = 16
PAUSE = " [long pause] "

MODEL = "elevenlabs/eleven-v4"
USD_PER_CHARACTER = 0.00008
RATE = 24_000
VOICES = {
    "helper": ("laura", "[warm, conversational]"),
    "woman": ("matilda", "[conversational]"),
    "man": ("brian", "[conversational]"),
}

# Words the voices read the English way, as they have to be written.
SOUNDS = {"Catat": "Tchatat", "Chat": "Chet"}
# Names Whisper spells in its own way.
NAMES = {"yohana": "johana", "johanna": "johana", "markus": "marcus", "yikwa": "yikua", "stock": "stok", "manager": "manajer", "chat": "cet"}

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
    text = text.replace(" & ", " dan ").replace("/", " atau ").replace("LCD", "el se de").replace("HP", "hape")
    text = re.sub(r"\b0\d{3} \d{4} \d{4}\b", lambda m: ", ".join(" ".join(UNITS[int(d)] for d in part) for part in m[0].split()), text)
    text = re.sub(r"Rp ([\d.]*\d)", lambda m: f"{in_words(int(m[1].replace('.', '')))} rupiah", text)
    text = re.sub(r"\b([A-Z])(\d+)\b", lambda m: f"{m[1]} {in_words(int(m[2]))}", text)
    # A servisan's number is read digit by digit.
    text = re.sub(r"\b0\d+\b", lambda m: " ".join(UNITS[int(d)] for d in m[0]), text)
    text = re.sub(r"\d+", lambda m: in_words(int(m[0])), text)
    return text if text[-1] in ".?!" else f"{text}."


def plain(text: str) -> str:
    """As compared: Whisper writes numbers as digits, and spells some words the English way."""
    text = re.sub(r"(\d)[.\s-](?=\d)", r"\1", text)
    text = re.sub(r"Rp\s?(\d+)", r"\1 rupiah", text)
    text = re.sub(r"\d+", lambda m: " ".join(UNITS[int(d)] for d in m[0]) if m[0][0] == "0" else in_words(int(m[0])), text)
    text = text.lower().replace("hape", "hp").replace("el se de", "lcd")
    text = re.sub(r"[^a-z]+", "", text)
    for name, heard in NAMES.items():
        text = text.replace(name, heard)
    return text


def script(batch: list[dict]) -> str:
    said = PAUSE.join(spoken(line["text"]) for line in batch)
    for word, sound in SOUNDS.items():
        said = re.sub(rf"\b{word}\b", sound, said)
    return f"{VOICES[batch[0]['speaker']][1]} {said}"


def made(batch: list[dict]) -> bytes:
    said = {"model": MODEL, "voice": VOICES[batch[0]["speaker"]][0], "input": script(batch), "response_format": "mp3"}
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/audio/speech",
        json.dumps(said).encode(),
        {"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=170) as answer:
        return answer.read()


def cut(audio: np.ndarray, count: int) -> list[np.ndarray] | None:
    """The sentences of one recording, parted at its longest pauses; None when those are unclear."""
    step = RATE // 50
    loud = np.sqrt(np.mean(audio[: len(audio) // step * step].reshape(-1, step) ** 2, axis=1))
    voiced = np.flatnonzero(loud > loud.max() * 0.02)
    gaps = sorted(zip(np.diff(voiced), voiced[:-1], voiced[1:]), reverse=True)
    if len(gaps) < count or (count > 1 and gaps[count - 2][0] < 1.15 * gaps[count - 1][0]):
        return None
    middles = sorted((int(a) + int(b)) // 2 * step for _, a, b in gaps[: count - 1])
    return np.split(audio, middles)


def samples(audio: bytes, rate: int) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "-", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-"],
        input=audio, capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def keep(line: dict, audio: np.ndarray) -> bytes:
    """Writes the recording, without silence round it and as loud as the others."""
    quiet = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05"
    file = OUT / f"{line['file']}.mp3"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-af",
         f"{quiet},areverse,{quiet},areverse,loudnorm=I=-17:TP=-1.5",
         "-ar", str(RATE), "-ac", "1", "-b:a", "40k", "-map_metadata", "-1", str(file)],
        input=audio.astype(np.float32).tobytes(),
        check=True,
    )
    return file.read_bytes()


def main() -> None:
    left = float(sys.argv[2]) if len(sys.argv) > 2 else 0.5
    waiting = [line for line in json.loads(Path(sys.argv[1]).read_text()) if not (OUT / f"{line['file']}.mp3").exists()]
    ear = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8")
    heard: dict[str, str] = {}
    for _ in range(TRIES):
        wrong = []
        for speaker in VOICES:
            theirs = [line for line in waiting if line["speaker"] == speaker]
            for at in range(0, len(theirs), TOGETHER):
                batch = theirs[at : at + TOGETHER]
                price = len(script(batch)) * USD_PER_CHARACTER
                if price > left:
                    wrong += batch
                    continue
                left -= price
                parts = cut(samples(made(batch), RATE), len(batch))
                if parts is None:
                    wrong += batch
                    continue
                for line, part in zip(batch, parts):
                    listened = ear.transcribe(samples(keep(line, part), 16_000), language="id", beam_size=1)[0]
                    heard[line["file"]] = " ".join(piece.text for piece in listened).strip()
                    if plain(spoken(line["text"])) != plain(heard[line["file"]]):
                        wrong.append(line)
        waiting = wrong
    for line in waiting:
        print("HEARD WRONG" if line["file"] in heard else "NOT RECORDED", line["text"], "|", heard.get(line["file"], ""))
    print(f"${left:.2f} of the limit left")


main()
