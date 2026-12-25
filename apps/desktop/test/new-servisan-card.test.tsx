// The card a new servisan Tanya AI filled in stands on in the chat (repair NewServisanCard): it opens
// the intake form once, says what it became, and never offers a second servisan for one told.
// @vitest-environment jsdom
import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import {
  NewServisanCard,
  registerRepairCatalog,
  RepairRuntimeProvider,
  type RepairRuntime,
} from '@bolusi/modules/repair/desktop';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json' with { type: 'json' };
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FIRST = '01920000-0000-7000-8000-0000000e0001';
const SECOND = '01920000-0000-7000-8000-0000000e0002';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
});
afterEach(cleanup);

function show(
  tickets: Readonly<Record<string, { readonly outcome: string }>>,
  draft: Partial<Parameters<typeof NewServisanCard>[0]['draft']> = {},
) {
  const runtime = {
    subscribe: () => () => undefined,
    newId: () => 'own',
    hasPermission: () => true,
    searchWords: { subscribe: () => () => undefined, words: () => Promise.resolve([]) },
    query: (name: string, input: { ticketId?: string }) => {
      if (name === 'getTicket') {
        const ticket = tickets[input.ticketId!];
        // As the device's own query has it: one that is not there is refused.
        return ticket === undefined
          ? Promise.reject(new DomainError('ENTITY_NOT_FOUND'))
          : Promise.resolve({
              rows: [
                {
                  id: input.ticketId,
                  ticketNumber: 'K7Q-0031',
                  location: 'in_store',
                  unrepairableReason: null,
                  outAt: null,
                  ...ticket,
                },
              ],
            });
      }
      if (name === 'intakeOptionSettings') {
        const none = new Proxy({}, { get: () => [] });
        return Promise.resolve({ rows: [{ lists: none, hidden: none }] });
      }
      return Promise.resolve({ rows: [] });
    },
  } as unknown as RepairRuntime;
  const onOpenForm = vi.fn();
  const onOpenTicket = vi.fn();
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={runtime}>
        <NewServisanCard
          draft={{
            customerName: 'Yohana',
            customerPhone: '',
            brand: 'Samsung',
            model: 'Galaxy A14',
            color: '',
            complaint: 'Layar retak',
            repairs: [],
            priceRp: null,
            downPaymentRp: null,
            turnId: SECOND,
            store: { id: 'here', name: 'Toko Sorong Kota' },
            ...draft,
          }}
          onOpenForm={onOpenForm}
          onOpenTicket={onOpenTicket}
        />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
  return { onOpenForm, onOpenTicket };
}

const card = async () => (await screen.findByTestId('repair.desk.newServisan')).textContent;
const primary = () => screen.queryByTestId('repair.desk.newServisan.primary');
const open = () => screen.getByTestId('repair.desk.newServisan.open');

describe('a new servisan filled in by Tanya AI', () => {
  it('opens the intake form under the id of its answer', async () => {
    const { onOpenForm } = show({});
    expect(await card()).toContain('belum disimpan');
    fireEvent.click(primary()!);
    expect(onOpenForm).toHaveBeenCalledWith(
      expect.objectContaining({ ticketId: SECOND, aiTurnId: SECOND, complaint: 'Layar retak' }),
    );
  });

  it('once saved, only leads to its servisan', async () => {
    const { onOpenTicket } = show({ [SECOND]: { outcome: 'received' } });
    expect(await card()).toContain('Tersimpan, K7Q-0031');
    expect(primary()).toBeNull();
    fireEvent.click(open());
    expect(onOpenTicket).toHaveBeenCalledWith(SECOND);
  });

  it('that corrects one already saved leads to that servisan, until it is cancelled', async () => {
    const { onOpenTicket } = show({ [FIRST]: { outcome: 'received' } }, { replaces: [FIRST] });
    expect(await card()).toContain('Servisan K7Q-0031 sudah disimpan');
    expect(primary()).toBeNull();
    fireEvent.click(open());
    expect(onOpenTicket).toHaveBeenCalledWith(FIRST);
    cleanup();
    show({ [FIRST]: { outcome: 'cancelled' } }, { replaces: [FIRST] });
    await card();
    expect(primary()).not.toBeNull();
  });

  it('corrected later, or told for another store, has nothing to press', async () => {
    show({}, { corrected: 'corrected' });
    expect(await card()).toContain('Sudah diganti dengan servisan di bawah');
    expect(primary()).toBeNull();
    cleanup();
    show({}, { elsewhere: true });
    expect(await card()).toContain('Disiapkan untuk Toko Sorong Kota');
    expect(primary()).toBeNull();
  });
});
