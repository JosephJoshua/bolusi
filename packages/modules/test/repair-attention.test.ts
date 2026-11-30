/**
 * Perlu dicek's read: every request this person may answer comes with its servisan, however many
 * there are, and the servisan ids are read a page at a time; and when each row says it happened.
 */
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../repair/i18n/id.json' with { type: 'json' };
import { APPROVAL_PERMISSION } from '../src/approvals/constants.js';
import { APPROVALS_VIEW_MAX } from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { attentionTime, readAttention } from '../src/repair/attention.js';
import type { RepairRuntime } from '../src/repair/runtime.js';

const COUNT = APPROVALS_VIEW_MAX * 2 + 5;

function runtime(): { readonly rt: RepairRuntime; readonly pages: number[] } {
  const pages: number[] = [];
  const requests = Array.from({ length: COUNT }, (_, n) => ({
    id: `req-${String(n)}`,
    targetId: `t-${String(n)}`,
    canDecide: true,
    requestedAt: n,
  }));
  const rt = {
    userId: 'u-owner',
    hasPermission: () => false,
    approvals: {
      hasPermission: (id: string) => id === APPROVAL_PERMISSION.use,
      query: async () => ({ rows: requests }),
    },
    query: async (name: string, input: { filter: { ids: readonly string[] }; limit: number }) => {
      expect(name).toBe('listTickets');
      expect(input.filter.ids.length).toBeLessThanOrEqual(input.limit);
      pages.push(input.filter.ids.length);
      return { rows: input.filter.ids.map((id) => ({ id, ticketNumber: id })) };
    },
  } as unknown as RepairRuntime;
  return { rt, pages };
}

describe('Perlu dicek', () => {
  test('reads the servisan of every request, a page of ids at a time', async () => {
    const { rt, pages } = runtime();
    const attention = await readAttention(rt, 0);
    expect(attention.requests).toHaveLength(COUNT);
    expect(attention.requests.every((row) => row.ticket !== null)).toBe(true);
    expect(pages).toEqual([APPROVALS_VIEW_MAX, APPROVALS_VIEW_MAX, 5]);
  });
});

describe('attentionTime', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
  });
  // Local times, so the day boundaries are the device's, as the screen reads them.
  const now = new Date(2026, 10, 28, 15, 0).getTime();

  test('names today and yesterday, then the date without its year, then with it', () => {
    expect(attentionTime(new Date(2026, 10, 28, 9, 5).getTime(), now)).toBe('Hari ini 09.05');
    expect(attentionTime(new Date(2026, 10, 27, 20, 31).getTime(), now)).toBe('Kemarin 20.31');
    expect(attentionTime(new Date(2026, 10, 18, 0, 30).getTime(), now)).toBe('18/11 00.30');
    // Another year's date keeps its year; at a large font it may break between date and time.
    expect(attentionTime(new Date(2025, 11, 31, 23, 0).getTime(), now).replace(/\u2060/g, '')).toBe(
      '31/12/2025 23.00',
    );
  });
});
