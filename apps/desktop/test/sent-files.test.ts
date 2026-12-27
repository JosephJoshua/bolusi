// Files sent in the chat reach this PC only as the kinds the chat sends, under a name without a
// folder of its own, and the opened copies are deleted.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createSentFiles, sentFileName } from '../src/main/sent-files.js';

const BYTES = new Uint8Array([1, 2, 3]);

function files(over: Partial<Parameters<typeof createSentFiles>[0]> = {}) {
  const at = mkdtempSync(path.join(tmpdir(), 'bolusi-sent-'));
  const openPath = vi.fn<(path: string) => Promise<string>>(() => Promise.resolve(''));
  const askPath = vi.fn((name: string): Promise<string | null> =>
    Promise.resolve(path.join(at, name)),
  );
  const folder = path.join(at, 'opened');
  return {
    at,
    folder,
    openPath,
    askPath,
    sent: createSentFiles({ folder, windows: false, openPath, askPath, ...over }),
  };
}

describe('a sent file on this PC', () => {
  it.each([
    ['Nota.pdf', 'Nota.pdf'],
    ['STOK.XLSX', 'STOK.XLSX'],
    ['..\\..\\Startup\\Nota.pdf', 'Nota.pdf'],
    ['../../etc/nota.pdf', 'nota.pdf'],
    ['a:b.pdf', 'a-b.pdf'],
    ['hadiah.exe', null],
    ['nota.pdf.exe', null],
    ['nota.exe ', null],
    ['nota.xlsm', null],
    ['nota.html', null],
    ['nota', null],
    [7, null],
  ])('%s is written as %s', (name, kept) => {
    expect(sentFileName(name)).toBe(kept);
  });

  it('is opened from a copy with its own name, which goes when the person locks or leaves', async () => {
    const { sent, openPath, folder } = files();
    expect(await sent.open('Nota.pdf', BYTES)).toBe('opened');
    const copy = openPath.mock.calls[0]![0];
    expect(path.basename(copy)).toBe('Nota.pdf');
    expect([...readFileSync(copy)]).toEqual([1, 2, 3]);
    await sent.clear();
    expect(readdirSync(folder)).toEqual([]);
  });

  it('that its program still holds goes once it is closed, and no newer copy with it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const remove = vi.fn((gone: string) => rm(gone, { recursive: true }));
      const { sent, openPath } = files({ remove });
      await sent.open('Harga.xlsx', BYTES);
      const held = openPath.mock.calls[0]![0];
      remove.mockRejectedValueOnce(new Error('EBUSY'));
      await sent.clear();
      expect(existsSync(held)).toBe(true);
      await sent.open('Nota.pdf', BYTES);
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(existsSync(held)).toBe(false));
      expect(existsSync(openPath.mock.calls[1]![0])).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes no name Windows keeps for a device', () => {
    expect(['CON.pdf', 'aux.txt', 'Lpt1.csv', 'Contoh.pdf'].map(sentFileName)).toEqual([
      '_CON.pdf',
      '_aux.txt',
      '_Lpt1.csv',
      'Contoh.pdf',
    ]);
  });

  it('is marked on Windows as from the internet, opened or saved', async () => {
    const mark = '[ZoneTransfer]\r\nZoneId=3\r\n';
    const { sent, openPath, at } = files({ windows: true });
    openPath.mockImplementation((copy) => {
      expect(readFileSync(`${copy}:Zone.Identifier`, 'utf8')).toBe(mark);
      return Promise.resolve('');
    });
    expect(await sent.open('Harga.xlsx', BYTES)).toBe('opened');
    expect(openPath).toHaveBeenCalledTimes(1);
    expect(await sent.saveAs('Harga.xlsx', BYTES)).toBe('saved');
    expect(readFileSync(path.join(at, 'Harga.xlsx:Zone.Identifier'), 'utf8')).toBe(mark);
  });

  it('that cannot be marked is not opened, and is still saved', async () => {
    const { sent, openPath, folder, at } = files({ windows: true });
    // The disk takes this name, but not with the mark's behind it.
    const long = `${'é'.repeat(120)}.xlsx`;
    expect(await sent.open(long, BYTES)).toBe('failed');
    expect(openPath).not.toHaveBeenCalled();
    expect(readdirSync(folder)).toEqual([]);
    expect(await sent.saveAs(long, BYTES)).toBe('saved');
    expect(existsSync(path.join(at, long))).toBe(true);
  });

  it('that is still on its way as the person leaves is neither opened nor saved', async () => {
    const { sent, openPath, folder, askPath, at } = files();
    const asked = sent.open('Nota.pdf', BYTES);
    await sent.clear();
    expect(await asked).toBe('cancelled');
    expect(openPath).not.toHaveBeenCalled();
    expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
    askPath.mockImplementationOnce(async (name) => {
      await sent.clear();
      return path.join(at, name);
    });
    expect(await sent.saveAs('Nota.pdf', BYTES)).toBe('cancelled');
    expect(existsSync(path.join(at, 'Nota.pdf'))).toBe(false);
    // Whoever is in next opens theirs.
    expect(await sent.open('Nota.pdf', BYTES)).toBe('opened');
  });

  it('that no program opens, or that is no file of the chat, says so', async () => {
    const { sent } = files({ openPath: () => Promise.resolve('no program') });
    expect(await sent.open('Nota.pdf', BYTES)).toBe('noApp');
    const other = files();
    expect(await other.sent.open('hadiah.exe', BYTES)).toBe('failed');
    expect(await other.sent.saveAs('Nota.pdf', 'text')).toBe('failed');
    expect([other.openPath.mock.calls, other.askPath.mock.calls]).toEqual([[], []]);
  });

  it('is saved where the person says, always as its own kind', async () => {
    const { sent, at } = files();
    expect(await sent.saveAs('Nota.pdf', BYTES)).toBe('saved');
    expect(existsSync(path.join(at, 'Nota.pdf'))).toBe(true);
    const renamed = files({ askPath: () => Promise.resolve(path.join(at, 'jalan.exe')) });
    expect(await renamed.sent.saveAs('Nota.pdf', BYTES)).toBe('saved');
    expect(existsSync(path.join(at, 'jalan.exe'))).toBe(false);
    expect(existsSync(path.join(at, 'jalan.exe.pdf'))).toBe(true);
    // A file the person was not asked about is never replaced.
    writeFileSync(path.join(at, 'lama.pdf'), 'lama');
    const over = files({ askPath: () => Promise.resolve(path.join(at, 'lama')) });
    expect(await over.sent.saveAs('Nota.pdf', BYTES)).toBe('failed');
    expect(readFileSync(path.join(at, 'lama.pdf'), 'utf8')).toBe('lama');
    const left = files({ askPath: () => Promise.resolve(null) });
    expect(await left.sent.saveAs('Nota.pdf', BYTES)).toBe('cancelled');
  });
});
