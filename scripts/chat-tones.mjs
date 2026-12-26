// Writes the tones Chat plays (apps/mobile/assets/sounds, the web and PC app's chat sound):
// `pnpm tones:make`. Each is a few decaying sine waves worked out here, so they are ours alone.
// The names are packages/schemas/src/push.ts `chatToneFile`; Android allows only a-z, 0-9 and _.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RATE = 22_050;

/** One struck note: `at` and `lasts` in seconds, `falls` how fast it fades, `slide` its end pitch. */
const TONES = {
  // Two bright notes, a fifth apart.
  ting: [
    { hz: 1318.5, at: 0, lasts: 0.45, falls: 9 },
    { hz: 1975.5, at: 0.09, lasts: 0.5, falls: 8 },
  ],
  // A drop of water: one note that rises quickly, twice.
  tetes: [
    { hz: 620, slide: 1240, at: 0, lasts: 0.14, falls: 18 },
    { hz: 780, slide: 1560, at: 0.15, lasts: 0.18, falls: 16 },
  ],
  // Three soft bells going down.
  denting: [
    { hz: 1046.5, at: 0, lasts: 0.5, falls: 7 },
    { hz: 880, at: 0.14, lasts: 0.5, falls: 7 },
    { hz: 698.5, at: 0.28, lasts: 0.6, falls: 6 },
  ],
  // Two knocks on wood.
  ketuk: [
    { hz: 420, slide: 300, at: 0, lasts: 0.1, falls: 38 },
    { hz: 420, slide: 300, at: 0.13, lasts: 0.12, falls: 34 },
  ],
};

function samples(notes) {
  const seconds = Math.max(...notes.map((note) => note.at + note.lasts));
  const out = new Float64Array(Math.ceil(seconds * RATE));
  for (const { hz, slide = hz, at, lasts, falls } of notes) {
    let phase = 0;
    const length = Math.floor(lasts * RATE);
    for (let i = 0; i < length; i += 1) {
      const t = i / RATE;
      phase += (2 * Math.PI * (hz + (slide - hz) * (t / lasts))) / RATE;
      // Eased in over 3 ms and out over the last 10 ms, so it never clicks.
      const ease = Math.min(1, t / 0.003) * Math.min(1, (lasts - t) / 0.01);
      const wave = Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase);
      out[Math.floor(at * RATE) + i] += wave * Math.exp(-falls * t) * ease;
    }
  }
  const loudest = out.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  return out.map((value) => (value / loudest) * 0.8);
}

function wav(values) {
  const data = Buffer.alloc(values.length * 2);
  values.forEach((value, i) => data.writeInt16LE(Math.round(value * 32_767), i * 2));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const folder = new URL('../apps/mobile/assets/sounds/', import.meta.url);
mkdirSync(folder, { recursive: true });
for (const [name, notes] of Object.entries(TONES)) {
  const file = new URL(`chat_${name}.wav`, folder);
  writeFileSync(file, wav(samples(notes)));
  console.log(fileURLToPath(file));
}
