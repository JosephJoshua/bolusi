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
import { DraftDropContext, useDraftEnds, type DraftDrop } from '@bolusi/modules/screen-kit';
import type { MediaRef } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  drop: DraftDrop | null = null,
) {
  return render(
    <TooltipProvider>
      <MoneyRuntimeProvider runtime={runtime}>
        <DraftDropContext.Provider value={drop}>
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
        </DraftDropContext.Provider>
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
    show(ledger().runtime, { corrected: 'corrected' });
    expect((await card()).textContent).toContain('Sudah diganti catatan di bawah');
    expect(primary()).toBeNull();
  });

  it('can be let go of until it is saved, and then has nothing to press', async () => {
    const ask = vi.fn();
    const drop: DraftDrop = { ask, failure: null };
    show(ledger().runtime, {}, drop);
    await card();
    fireEvent.click(screen.getByText('Tidak jadi'));
    expect(ask).toHaveBeenCalledOnce();
    cleanup();
    show(ledger().runtime, { corrected: 'dropped' }, drop);
    expect((await card()).textContent).toContain('Tidak jadi digunakan');
    expect(primary()).toBeNull();
    expect(screen.queryByText('Tidak jadi')).toBeNull();
  });

  it('let go of asks first, and opens again with why when the server was not told', async () => {
    let answer: (how: 'dropped' | 'offline') => void = () => undefined;
    const save = vi.fn(() => new Promise<'dropped' | 'offline'>((done) => (answer = done)));
    const kas = ledger().runtime;
    const none = new Map();
    function Talk(): React.JSX.Element {
      const { dropOf, endOf, asked, drop } = useDraftEnds(none, save);
      return (
        <TooltipProvider>
          <MoneyRuntimeProvider runtime={kas}>
            <DraftDropContext.Provider value={dropOf(FIRST)}>
              <CostDraftCard
                draft={{
                  amountRp: 350_000,
                  reason: 'Token listrik',
                  categoryId: 'utilities',
                  turnId: FIRST,
                  store: { id: 'here', name: 'Toko Sorong Kota' },
                  corrected: endOf(FIRST),
                }}
                onOpenKas={() => undefined}
              />
            </DraftDropContext.Provider>
            {asked === null ? null : <button onClick={drop}>Ya</button>}
          </MoneyRuntimeProvider>
        </TooltipProvider>
      );
    }
    render(<Talk />);
    await card();
    const letGo = async (how: 'dropped' | 'offline'): Promise<void> => {
      fireEvent.click(screen.getByText('Tidak jadi'));
      expect(primary()).not.toBeNull();
      fireEvent.click(screen.getByText('Ya'));
      await waitFor(() => expect(primary()).toBeNull());
      await act(async () => answer(how));
    };
    await letGo('offline');
    expect(primary()).not.toBeNull();
    expect((await card()).textContent).toContain('Tidak ada internet. Ini belum dibatalkan.');
    await letGo('dropped');
    expect(primary()).toBeNull();
    expect((await card()).textContent).toContain('Tidak jadi digunakan');
  });

  it('that corrects a cost already in Kas opens once that one is cancelled', async () => {
    const kas = ledger();
    kas.entries.set(FIRST, { amount: 350_000, voidedBy: null });
    show(kas.runtime, { amountRp: 400_000, turnId: SECOND, replaces: [FIRST] });
    expect((await card()).textContent!.replace(/\s/g, ' ')).toContain(
      'Catatan Rp 350.000 sebelumnya sudah di Kas',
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
      expect(screen.getByTestId('money.desk.draft').textContent).toContain('Batal disimpan'),
    );
    expect(primary()!.textContent).toBe('Foto nota');
  });

  it('turned down by the owner says so and may be tried again', async () => {
    const kas = ledger();
    kas.requests.push({ entryId: FIRST, status: 'rejected' });
    show(kas.runtime);
    expect((await card()).textContent).toContain('Ditolak pemilik');
  });

  it('is not offered from another store, or where Kas cannot be read', async () => {
    show(ledger().runtime, { elsewhere: true });
    expect((await card()).textContent).toContain('Simpan di perangkat toko itu');
    expect(primary()).toBeNull();
    cleanup();
    const kas = ledger();
    kas.fail();
    show(kas.runtime);
    expect((await card()).textContent).toContain('Gagal dimuat');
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
