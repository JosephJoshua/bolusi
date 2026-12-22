// The card of a store cost Tanya AI filled in, over a ledger that changes under it: a cost corrected,
// saved earlier, refused by the server or by the owner is said as it stands, never offered twice.
import { initI18n } from '@bolusi/i18n';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import {
  CostDraftCard,
  MoneyRuntimeProvider,
  registerMoneyCatalog,
  type MoneyRuntime,
} from '@bolusi/modules/money/desktop';
import type { MediaRef } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const FIRST = '01920000-0000-7000-8000-00000000e001';
const SECOND = '01920000-0000-7000-8000-00000000e002';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
});
afterEach(cleanup);

/** A ledger holding only what each test puts in it. */
function ledger() {
  const entries = new Map<string, { amount: number; voidedBy: string | null }>();
  const requests: { entryId: string; status: string }[] = [];
  const listeners = new Set<() => void>();
  let failing = false;
  const runtime = {
    newId: () => 'own',
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasPermission: () => true,
    query: (name: string, input: { ids?: readonly string[] }) => {
      if (failing) return Promise.reject(new Error('unreadable'));
      if (name !== 'moneyEntries') return Promise.resolve({ rows: [] });
      return Promise.resolve({
        rows: (input.ids ?? []).flatMap((id) => {
          const entry = entries.get(id);
          return entry === undefined
            ? []
            : [{ id, reason: 'Token listrik', category: 'utilities', ...entry }];
        }),
      });
    },
    drawerChoice: {
      current: () => null,
      choose: () => Promise.resolve(),
      subscribe: () => () => undefined,
    },
    approvals: {
      hasPermission: () => true,
      query: () =>
        Promise.resolve({
          rows: requests.map(({ entryId, status }) => ({
            kind: 'money.cashOut',
            status,
            input: { entryId, kind: 'expense', amount: 350_000, reason: 'Token listrik' },
          })),
        }),
    },
  } as unknown as MoneyRuntime;
  return {
    runtime,
    entries,
    requests,
    fail: () => {
      failing = true;
    },
    /** What a pull or a refusal does: the ledger changes, and everything on screen reads again. */
    changed: () => act(() => listeners.forEach((listener) => listener())),
  };
}

function show(
  runtime: MoneyRuntime,
  draft: Partial<Parameters<typeof CostDraftCard>[0]['draft']> = {},
) {
  return render(
    <TooltipProvider>
      <MoneyRuntimeProvider runtime={runtime}>
        <CostDraftCard
          draft={{
            amountRp: 350_000,
            reason: 'Token listrik',
            categoryId: 'utilities',
            turnId: FIRST,
            store: { id: 'here', name: 'Toko Sorong Kota' },
            ...draft,
          }}
          onOpenKas={() => undefined}
        />
      </MoneyRuntimeProvider>
    </TooltipProvider>,
  );
}

const card = () => screen.findByTestId('money.desk.draft');
const primary = () => screen.queryByTestId('money.desk.draft.primary');

describe('a drafted store cost', () => {
  it('offers its next step and names its store', async () => {
    show(ledger().runtime);
    expect((await card()).textContent).toContain('Toko Sorong Kota');
    expect(primary()!.textContent).toBe('Foto nota');
  });

  it('has the photo of its question, asked for again once this device may have cleared it', async () => {
    const receipt = (capturedAt: number): MediaRef => ({
      mediaId: '01920000-0000-7000-8000-00000000f001',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 10,
      capturedAt,
      location: null,
      userId: 'u',
      deviceId: 'd',
    });
    const runs: string[] = [];
    const kas = ledger().runtime;
    const runtime = {
      ...kas,
      query: (name: string, input: never) =>
        name === 'cashDrawer'
          ? Promise.resolve({ rows: [{ expected: 500_000, counts: [] }] })
          : kas.query(name as 'moneyEntries', input),
      loadThumbnail: () => Promise.resolve({ kind: 'unavailable' }),
      run: (name: string) => {
        runs.push(name);
        return new Promise(() => undefined);
      },
    } as unknown as MoneyRuntime;
    const save = async (): Promise<void> => {
      await waitFor(() => {
        expect(primary()!.textContent).toBe('Simpan');
        expect((primary() as HTMLButtonElement).disabled).toBe(false);
      });
      fireEvent.click(primary()!);
    };
    show(runtime, { receipt: receipt(Date.now() - 25 * 3_600_000) });
    await save();
    await waitFor(() => expect(primary()!.textContent).toBe('Foto nota'));
    expect(runs).toEqual([]);
    cleanup();
    show(runtime, { receipt: receipt(Date.now()) });
    await save();
    await waitFor(() => expect(runs).toEqual(['moveCash']));
  });

  it('corrected by a later answer, has nothing to press', async () => {
    show(ledger().runtime, { corrected: true });
    expect((await card()).textContent).toContain('Sudah diganti catatan di bawah');
    expect(primary()).toBeNull();
  });

  it('that corrects a cost already in Kas opens once that one is cancelled', async () => {
    const kas = ledger();
    kas.entries.set(FIRST, { amount: 350_000, voidedBy: null });
    show(kas.runtime, { amountRp: 400_000, turnId: SECOND, replaces: [FIRST] });
    expect((await card()).textContent!.replace(/\s/g, ' ')).toContain(
      'Catatan sebelumnya, Rp 350.000, sudah ada di Kas',
    );
    expect(primary()).toBeNull();
    expect(screen.getByTestId('money.desk.draft.open').textContent).toBe('Buka Kas');
    kas.entries.set(FIRST, { amount: 350_000, voidedBy: 'owner' });
    kas.changed();
    await waitFor(() => expect(primary()!.textContent).toBe('Foto nota'));
  });

  it('that corrects one waiting for the owner is not saved beside it', async () => {
    const kas = ledger();
    kas.requests.push({ entryId: FIRST, status: 'waiting' });
    show(kas.runtime, { amountRp: 400_000, turnId: SECOND, replaces: [FIRST] });
    await card();
    expect(primary()).toBeNull();
    expect(screen.getByTestId('money.desk.draft.open').textContent).toBe('Buka Kas');
  });

  it('refused after it was saved is no longer said to be in Kas', async () => {
    const kas = ledger();
    kas.entries.set(FIRST, { amount: 350_000, voidedBy: null });
    show(kas.runtime);
    expect((await card()).textContent).toContain('Tersimpan');
    kas.entries.delete(FIRST);
    kas.changed();
    await waitFor(() =>
      expect(screen.getByTestId('money.desk.draft').textContent).toContain('Tidak jadi tersimpan'),
    );
    expect(primary()!.textContent).toBe('Foto nota');
  });

  it('turned down by the owner says so and may be tried again', async () => {
    const kas = ledger();
    kas.requests.push({ entryId: FIRST, status: 'rejected' });
    show(kas.runtime);
    expect((await card()).textContent).toContain('Pemilik tidak menyetujui');
  });

  it('is not offered from another store, or where Kas cannot be read', async () => {
    show(ledger().runtime, { elsewhere: true });
    expect((await card()).textContent).toContain('Simpan di perangkat toko itu');
    expect(primary()).toBeNull();
    cleanup();
    const kas = ledger();
    kas.fail();
    show(kas.runtime);
    expect((await card()).textContent).toContain('Belum dapat dibaca');
    expect(primary()).toBeNull();
  });

  it('goes back from its fields with nothing changed', async () => {
    show(ledger().runtime);
    await card();
    fireEvent.click(screen.getByTestId('money.desk.draft.edit'));
    fireEvent.change(screen.getByTestId('money.desk.draft.amount'), { target: { value: '9000' } });
    fireEvent.click(screen.getByTestId('money.desk.draft.edit'));
    expect((await card()).textContent!.replace(/\s/g, ' ')).toContain('Rp 350.000');
  });
});
