import { describe, expect, it } from 'vitest';

import {
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_GROUP,
  DEMO_CHAT_ME,
  DEMO_CHAT_STORE,
  demoChatState,
} from './demo.js';
import { findsOf, heldFinds, markedParts } from './search.js';
import type { ChatNames } from './words.js';

const NOW = Date.UTC(2026, 11, 16, 3);
const state = demoChatState(NOW);
const names: ChatNames = {
  person: (userId) => state.people.get(userId)?.name ?? null,
  store: (storeId) => state.stores.get(storeId) ?? null,
};

const bodies = (ask: Parameters<typeof heldFinds>[1]) =>
  heldFinds(state, ask).map((message) => message.body);

describe('the search of what the device holds', () => {
  it('finds a word typed with a slip, a part of a word, and every word asked', () => {
    expect(bodies({ text: 'samsng' })).toEqual([
      'Baterai Samsung A12 habis. @Budi Santoso tolong masuk daftar belanja.',
    ]);
    expect(bodies({ text: 'konek' })).toEqual([
      'Ada yang pernah ganti konektor cas Redmi Note 12? Jalurnya putus.',
    ]);
    expect(bodies({ text: 'lcd sorong' })).toEqual([
      'Kiriman LCD untuk Sorong berangkat besok pagi.',
    ]);
  });

  it('comes newest first and never shows a deleted message or a notice', () => {
    const found = heldFinds(state, { text: 'iphone' });
    expect(found.length).toBeGreaterThan(1);
    expect(found.map((message) => message.seq)).toEqual(
      [...found.map((message) => message.seq)].sort((a, b) => b - a),
    );
    expect(bodies({ text: 'salah kirim' })).toEqual([]);
    expect(heldFinds(state, { kinds: ['image'] }).every((m) => m.event === null)).toBe(true);
  });

  it('finds by what a message carries, with or without words', () => {
    const files = heldFinds(state, { kinds: ['file'] });
    expect(files).toHaveLength(2);
    expect(files.every((m) => m.media[0]?.kind === 'file')).toBe(true);
    // A sent place is found by the word for one, though nobody wrote it.
    expect(heldFinds(state, { text: 'lokasi' }).some((m) => m.location !== null)).toBe(true);
    expect(heldFinds(state, { kinds: ['card'] }).every((m) => m.card !== null)).toBe(true);
    expect(heldFinds(state, { kinds: ['card'] }).length).toBeGreaterThan(1);
    expect(heldFinds(state, { kinds: ['image', 'audio'] }).length).toBeGreaterThan(1);
    expect(bodies({ text: 'jalurnya', kinds: ['image'] })).toEqual(['Ini jalurnya.']);
  });

  it('stays inside one conversation when asked, and finds nothing for an empty ask', () => {
    expect(
      heldFinds(state, { text: 'iphone', conversationId: DEMO_CHAT_STORE }).every(
        (message) => message.conversationId === DEMO_CHAT_STORE,
      ),
    ).toBe(true);
    expect(heldFinds(state, { text: '  ' })).toEqual([]);
  });
});

describe('a find in words', () => {
  it('names the conversation, and the writer only where the conversation does not', () => {
    const inGroup = findsOf(heldFinds(state, { text: 'konektor' }), state, names, 'Anda', NOW)[0];
    expect(inGroup).toMatchObject({
      conversationId: DEMO_CHAT_GROUP,
      title: 'Teknisi Papua Barat',
      author: 'Eko Prasetyo',
      carries: null,
    });
    const direct = findsOf(
      heldFinds(state, { text: 'qris', conversationId: DEMO_CHAT_DIRECT }),
      state,
      names,
      'Anda',
      NOW,
    )[0];
    expect(direct).toMatchObject({ title: 'Ani Wijayanti', author: null });
    const mine = findsOf(heldFinds(state, { text: 'silakan' }), state, names, 'Anda', NOW)[0];
    expect(mine?.author).toBe('Anda');
    expect(state.userId).toBe(DEMO_CHAT_ME);
  });

  it('says what a message carries, and drops a find from a conversation no longer held', () => {
    const file = findsOf(heldFinds(state, { kinds: ['file'] }), state, names, 'Anda', NOW)[0];
    expect(file?.carries).toBe('file');
    expect(file?.said).not.toBe('');
    const left = { ...state, conversations: new Map() };
    expect(findsOf(heldFinds(state, { text: 'iphone' }), left, names, 'Anda', NOW)).toEqual([]);
  });
});

describe('the words a find is marked at', () => {
  const hits = (text: string, typed: string) =>
    markedParts(text, typed)
      .filter((part) => part.hit)
      .map((part) => part.text);

  it('are the ones that hold what was typed, in either spelling or with one slip', () => {
    expect(hits('Speakernya berbunyi seperti ini.', 'spekernya')).toEqual(['Speakernya']);
    expect(hits('Masih dua. Satu sudah dipesan pelanggan.', 'masih dua')).toEqual(['Masih', 'dua']);
    expect(hits('Servisan K7Q\u20110012', '0012')).toEqual(['0012']);
    expect(hits('Tolong hubungi Djoko.', 'joko')).toEqual(['Djoko']);
    expect(markedParts('Baik, terima kasih.', '')).toEqual([
      { text: 'Baik, terima kasih.', hit: false },
    ]);
  });

  it('put together read as the line, which starts near a word found far in', () => {
    const line = 'Ada yang pernah ganti konektor cas Redmi Note 12? Jalurnya putus.';
    expect(
      markedParts(line, 'konektor')
        .map((part) => part.text)
        .join(''),
    ).toBe(line);
    const far = markedParts(line, 'jalurnya');
    expect(far[0]?.text.startsWith('…')).toBe(true);
    expect(far[0]?.text.length).toBeLessThan(30);
    expect(far[1]).toEqual({ text: 'Jalurnya', hit: true });
  });
});
