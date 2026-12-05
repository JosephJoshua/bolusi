// A question asked out loud, written down (docs/ai.md, "Questions by voice"): the recording goes to a
// model that hears, which writes what was said and nothing else. The person reads it, may fix it,
// and asks it as typed. Nothing is kept: neither the recording nor the words.
import type { TranscribeReq } from '@bolusi/schemas';

import type { AiRequest } from './gateway.js';

const SYSTEM = [
  'You write down a question that the owner of a phone-repair business in Papua, Indonesia, asked',
  'out loud about their business figures. Write exactly what was said, in Indonesian, as a person',
  'would type it: proper spelling, punctuation and capitals, numbers as digits, amounts in rupiah',
  'as "Rp 150.000", shop words as written ("servisan", "sparepart", "LCD", "iPhone 11").',
  'Do not answer the question, add anything, or translate. If no words can be heard, return an',
  'empty text.',
].join(' ');

const SCHEMA = {
  type: 'object',
  properties: { text: { type: 'string' } },
  required: ['text'],
  additionalProperties: false,
} as const;

/** The longest written question kept from a reply; the question field takes no more. */
const TEXT_MAX = 500;

export function transcribeRequest(audio: TranscribeReq): AiRequest<string> {
  return {
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        parts: [{ kind: 'audio', mimeType: audio.mimeType, base64: audio.audio }],
      },
    ],
    jsonSchema: SCHEMA,
    maxOutputTokens: 400,
    parse: (text) => {
      const json = JSON.parse(text) as { text?: unknown };
      if (typeof json.text !== 'string') throw new Error('no text');
      return json.text.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
    },
  };
}
