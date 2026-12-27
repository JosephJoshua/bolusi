// Supplier returns in the preview app: the same reads and commands as the real module, held in
// memory, so the Retur screens can be walked through without a database. The seeded returns are from
// before the made-up shelf was counted, so only what is done in the preview moves its stock.
import { DomainError, tablePage } from '@bolusi/core';

import type { StockPlace } from '../../inventory/constants.js';
import { demoSynonyms } from '../../shared/demo-search-words.js';
import {
  RETURN_OUTCOMES,
  bringsStock,
  type ReturnOutcome,
  type StockOutcome,
} from '../constants.js';
import { PURCHASING_REFUSALS } from '../rules.js';
import type { PaymentPart } from '../payments/balances.js';
import {
  RETURN_TABLE,
  listReturnsInput,
  type ReturnCreditRow,
  type ReturnDetailRow,
  type ReturnRow,
  type ReturnSettlementRow,
  type UndoneAnswerRow,
} from './queries.js';
import { requireStandingAnswer, requireUnanswered } from './rules.js';
import { answeredPieces, answerStock, type ReturnLineState } from './state.js';

type Input = Record<string, unknown>;

interface Person {
  readonly userId: string;
  readonly name: string;
}

interface DemoReturn {
  readonly id: string;
  readonly returnNumber: string;
  readonly supplierId: string;
  readonly orderId: string | null;
  readonly reason: string;
  readonly sentBy: Person;
  readonly sentAt: number;
  readonly lines: { itemId: string; name: string; qty: number; place: StockPlace }[];
}

interface DemoSettlement {
  readonly id: string;
  readonly returnId: string;
  readonly outcome: ReturnOutcome;
  readonly by: Person;
  readonly at: number;
  readonly note: string | null;
  readonly lines: { itemId: string; qty: number }[];
}

interface DemoCredit {
  readonly id: string;
  readonly returnId: string;
  readonly supplierId: string;
  readonly billId: string | null;
  readonly amount: number;
  readonly reference: string | null;
  readonly by: Person;
  readonly createdAt: number;
  voidedAt: number | null;
  voidedBy: Person | null;
  voidReason: string | null;
}

export interface DemoReturnsOptions {
  readonly clock: () => number;
  readonly newId: (prefix: string) => string;
  readonly actor: () => Person;
  readonly supplierName: (supplierId: string) => string;
  readonly orderNumber: (orderId: string) => string | null;
  readonly billNumber: (billId: string) => string | null;
  readonly itemName: (itemId: string) => Promise<string>;
  /** Refuses a return to a supplier the made-up store does not have. */
  readonly requireSupplier: (supplierId: string) => void;
  /** Refuses a credit note for a bill that is not this supplier's, or is void. */
  readonly requireBill: (billId: string, supplierId: string) => void;
  /** What the supplier still holds of the store's credit. */
  readonly creditWith: (supplierId: string) => number;
  /** Moves the made-up shelf: parts sent for a return, or come back from it. */
  readonly moveStock: (
    direction: 'out' | StockOutcome,
    line: { readonly itemId: string; readonly qty: number; readonly place: StockPlace },
    of: { readonly id: string; readonly label: string },
  ) => void;
  /** Takes what an answer brought in back off the made-up shelf, refused once some moved on. */
  readonly undoStock: (
    outcome: StockOutcome,
    lines: readonly StockLine[],
    of: { readonly id: string; readonly label: string },
  ) => void;
  readonly reversible: (
    sourceId: string,
    lines: readonly {
      readonly itemId: string;
      readonly qty: number;
      readonly place?: StockPlace | undefined;
    }[],
  ) => boolean;
}

type StockLine = ReturnType<typeof answerStock>[number];

export function demoReturns(options: DemoReturnsOptions) {
  const returns: DemoReturn[] = [];
  const settlements: DemoSettlement[] = [];
  const credits: DemoCredit[] = [];
  const undone: { answer: DemoSettlement; by: Person; at: number; reason: string }[] = [];
  let counter = 0;
  const person = (): Person => ({ userId: options.actor().userId, name: options.actor().name });

  const linesOf = (ret: DemoReturn): ReturnLineState[] =>
    ret.lines.map((line) => {
      const count = (outcome: ReturnOutcome) =>
        settlements
          .filter((s) => s.returnId === ret.id && s.outcome === outcome)
          .flatMap((s) => s.lines)
          .filter((l) => l.itemId === line.itemId)
          .reduce((sum, l) => sum + l.qty, 0);
      const counts = Object.fromEntries(
        RETURN_OUTCOMES.map((outcome) => [outcome, count(outcome)]),
      ) as Record<ReturnOutcome, number>;
      return {
        itemId: line.itemId,
        name: line.name,
        place: line.place,
        sent: line.qty,
        ...counts,
        open: line.qty - answeredPieces(counts),
      };
    });
  /** As `sentBackOf`: pieces of an order's part away at the supplier or credited. */
  const sentBack = (orderId: string, itemId: string): number =>
    returns
      .filter((ret) => ret.orderId === orderId)
      .flatMap(linesOf)
      .filter((line) => line.itemId === itemId)
      .reduce((sum, line) => sum + line.sent - line.replaced - line.refused - line.cancelled, 0);
  const row = (ret: DemoReturn): ReturnRow => {
    const lines = linesOf(ret);
    return {
      id: ret.id,
      returnNumber: ret.returnNumber,
      supplierId: ret.supplierId,
      supplierName: options.supplierName(ret.supplierId),
      orderId: ret.orderId,
      orderNumber: ret.orderId === null ? null : options.orderNumber(ret.orderId),
      reason: ret.reason,
      sentAt: ret.sentAt,
      sent: lines.reduce((sum, line) => sum + line.sent, 0),
      open: lines.reduce((sum, line) => sum + line.open, 0),
      cancelled: lines.some((line) => line.cancelled > 0),
    };
  };
  const answerOf = (ret: DemoReturn, s: DemoSettlement) => ({
    id: s.id,
    outcome: s.outcome,
    at: s.at,
    userName: s.by.name,
    note: s.note,
    lines: s.lines.map((l) => ({
      ...l,
      name: ret.lines.find((line) => line.itemId === l.itemId)?.name ?? '',
    })),
  });
  const detail = (ret: DemoReturn): ReturnDetailRow => ({
    ...row(ret),
    sentBy: ret.sentBy.userId,
    sentByName: ret.sentBy.name,
    lines: linesOf(ret),
    settlements: settlements
      .filter((s) => s.returnId === ret.id)
      .sort((a, b) => b.at - a.at)
      .map((s): ReturnSettlementRow => ({
        ...answerOf(ret, s),
        reversible:
          s.outcome === 'unbilled' ||
          (bringsStock(s.outcome) &&
            s.outcome !== 'cancelled' &&
            options.reversible(s.id, answerStock(s.outcome, s.lines, ret.lines))),
      })),
    undone: undone
      .filter(({ answer }) => answer.returnId === ret.id)
      .sort((a, b) => b.at - a.at)
      .map(({ answer, by, at, reason }): UndoneAnswerRow => ({
        ...answerOf(ret, answer),
        undoneAt: at,
        undoneByName: by.name,
        reason,
      })),
  });
  const find = (returnId: unknown): DemoReturn => {
    const found = returns.find((ret) => ret.id === returnId);
    if (found === undefined)
      throw new DomainError('ENTITY_NOT_FOUND', { entityId: String(returnId) });
    return found;
  };

  const send = async (
    input: Input,
    at: number = options.clock(),
    by: Person = person(),
  ): Promise<{ returnId: string; returnNumber: string }> => {
    const lines = (input['lines'] as { itemId: string; qty: number; place?: StockPlace }[]).filter(
      (line) => line.qty > 0,
    );
    if (lines.length === 0) throw new DomainError('VALIDATION_FAILED', { field: 'lines' });
    const ret: DemoReturn = {
      id: options.newId('rt'),
      returnNumber: `RT-W4M-${String((counter += 1)).padStart(4, '0')}`,
      supplierId: String(input['supplierId']),
      orderId: (input['orderId'] as string | null | undefined) ?? null,
      reason: String(input['reason']).trim(),
      sentBy: by,
      sentAt: at,
      lines: await Promise.all(
        lines.map(async (line) => ({
          itemId: line.itemId,
          name: await options.itemName(line.itemId),
          qty: line.qty,
          place: line.place ?? 'rusak',
        })),
      ),
    };
    returns.push(ret);
    return { returnId: ret.id, returnNumber: ret.returnNumber };
  };

  const settle = (
    input: Input,
    at: number = options.clock(),
    by: Person = person(),
  ): { settlementId: string } => {
    const ret = find(input['returnId']);
    const open = linesOf(ret);
    const lines = (input['lines'] as { itemId: string; qty: number }[]).filter((l) => l.qty > 0);
    for (const line of lines) {
      const out = open.find((l) => l.itemId === line.itemId);
      if (out === undefined || line.qty > out.open) {
        throw new DomainError('VALIDATION_FAILED', { field: 'lines' });
      }
    }
    const outcome = input['outcome'] as ReturnOutcome;
    const id = options.newId('rs');
    settlements.push({
      id,
      returnId: ret.id,
      outcome,
      by,
      at,
      note: (input['note'] as string | null | undefined) ?? null,
      lines,
    });
    const credit = input['credit'] as
      { amount: number; billId?: string | null; reference?: string | null } | null | undefined;
    if (outcome === 'credited' && credit != null) {
      credits.push({
        id,
        returnId: ret.id,
        supplierId: ret.supplierId,
        billId: credit.billId ?? null,
        amount: credit.amount,
        reference: credit.reference ?? null,
        by,
        createdAt: at,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      });
    }
    return { settlementId: id };
  };

  /** Settles, and moves what the outcome brings back onto the made-up shelf. */
  const settleAndMove = (ret: DemoReturn, input: Input): { settlementId: string } => {
    const done = settle(input);
    const outcome = input['outcome'] as ReturnOutcome;
    if (bringsStock(outcome)) {
      for (const { itemId, qty } of settlements.find((s) => s.id === done.settlementId)!.lines) {
        const { place } = ret.lines.find((line) => line.itemId === itemId)!;
        options.moveStock(
          outcome,
          { itemId, qty, place },
          { id: done.settlementId, label: ret.returnNumber },
        );
      }
    }
    return done;
  };

  return {
    sentBack,
    /** Credit notes, which lower what the store owes the supplier like a payment does. */
    creditParts: (): readonly PaymentPart[] => credits.filter((credit) => credit.voidedAt === null),
    queries: {
      nextReturnNumber: () =>
        Promise.resolve({
          rows: [{ returnNumber: `RT-W4M-${String(counter + 1).padStart(4, '0')}` }],
          nextCursor: null,
        }),
      listReturns: (input: Input) => {
        const query = listReturnsInput.parse(input);
        const rows = [...returns]
          .filter(
            (ret) =>
              (query.supplierIds.length === 0 || query.supplierIds.includes(ret.supplierId)) &&
              (query.sentFrom === null || ret.sentAt >= query.sentFrom) &&
              (query.sentBefore === null || ret.sentAt < query.sentBefore),
          )
          .sort((a, b) => b.sentAt - a.sentAt)
          .map(row)
          .filter((r) => query.filter === 'all' || r.open > 0);
        return Promise.resolve(tablePage(rows, query, RETURN_TABLE, demoSynonyms()));
      },
      getReturn: (input: Input) => {
        const found = returns.find((ret) => ret.id === input['returnId']);
        return Promise.resolve({
          rows: found === undefined ? [] : [detail(found)],
          nextCursor: null,
        });
      },
      answeredReturn: (input: Input) => {
        const answer = [...settlements, ...undone.map((one) => one.answer)].find(
          (one) => one.id === input['answerId'],
        );
        return Promise.resolve({
          rows: answer === undefined ? [] : [{ returnId: answer.returnId }],
          nextCursor: null,
        });
      },
      returnCredits: (input: Input) =>
        Promise.resolve({
          rows: credits
            .filter((credit) => credit.returnId === input['returnId'])
            .map((credit): ReturnCreditRow => ({
              id: credit.id,
              amount: credit.amount,
              billId: credit.billId,
              billNumber: credit.billId === null ? null : options.billNumber(credit.billId),
              reference: credit.reference,
              voidedAt: credit.voidedAt,
              voidReason: credit.voidReason,
              voidedByName: credit.voidedBy?.name ?? null,
              createdByName: credit.by.name,
              createdAt: credit.createdAt,
            })),
          nextCursor: null,
        }),
    },
    commands: {
      sendReturn: async (input: Input) => {
        options.requireSupplier(String(input['supplierId']));
        const sent = await send(input);
        for (const line of find(sent.returnId).lines) {
          options.moveStock('out', line, { id: sent.returnId, label: sent.returnNumber });
        }
        return sent;
      },
      settleReturn: (input: Input) => {
        const ret = find(input['returnId']);
        const credit = input['credit'] as { billId?: string | null } | null | undefined;
        if (credit?.billId != null) options.requireBill(credit.billId, ret.supplierId);
        return Promise.resolve(settleAndMove(ret, input));
      },
      cancelReturn: (input: Input) => {
        const ret = find(input['returnId']);
        const lines = linesOf(ret);
        requireUnanswered(ret.id, lines);
        return Promise.resolve(
          settleAndMove(ret, {
            returnId: ret.id,
            outcome: 'cancelled',
            note: String(input['reason'] ?? '').trim(),
            lines: lines.map((line) => ({ itemId: line.itemId, qty: line.sent })),
          }),
        );
      },
      undoReturnAnswer: (input: Input) => {
        const ret = find(input['returnId']);
        const id = String(input['settlementId']);
        const answer = settlements.find((s) => s.id === id);
        requireStandingAnswer(
          id,
          answer,
          undone.some((one) => one.answer.id === id),
        );
        if (bringsStock(answer.outcome)) {
          options.undoStock(answer.outcome, answerStock(answer.outcome, answer.lines, ret.lines), {
            id: answer.id,
            label: ret.returnNumber,
          });
        }
        settlements.splice(settlements.indexOf(answer), 1);
        undone.push({
          answer,
          by: person(),
          at: options.clock(),
          reason: String(input['reason'] ?? '').trim(),
        });
        return Promise.resolve({ settlementId: answer.id });
      },
      // The credit and the settlement it closed parts with go together: the parts are out again.
      voidSupplierCredit: (input: Input) => {
        const credit = credits.find((c) => c.id === input['creditId']);
        if (credit === undefined) {
          const settled = settlements.some((s) => s.id === input['creditId']);
          throw settled
            ? PURCHASING_REFUSALS.refuse('settlementNotCredit', { code: 'VALIDATION_FAILED' })
            : PURCHASING_REFUSALS.refuse('creditNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        if (credit.voidedAt !== null) {
          throw PURCHASING_REFUSALS.refuse('creditVoided', { code: 'VALIDATION_FAILED' });
        }
        credit.voidedAt = options.clock();
        // Voiding a credit the supplier gave back in money would leave their credit below nothing.
        if (options.creditWith(credit.supplierId) < 0) {
          credit.voidedAt = null;
          throw PURCHASING_REFUSALS.refuse('creditRefunded', { code: 'VALIDATION_FAILED' });
        }
        credit.voidedBy = person();
        credit.voidReason = String(input['reason'] ?? '');
        const at = settlements.findIndex((s) => s.id === credit.id);
        if (at !== -1) settlements.splice(at, 1);
        return Promise.resolve({ creditId: credit.id });
      },
    },
    /** The supplier a return went to; null when there is no such return. */
    supplierOf: (returnId: string): string | null =>
      returns.find((ret) => ret.id === returnId)?.supplierId ?? null,
    /**
     * One return still with the supplier, one the supplier refused, and one sent over two weeks ago
     * with no answer yet (whose id comes back), for the preview.
     */
    seed: async (
      parts: readonly { readonly id: string }[],
      supplierIds: readonly [string, string],
      daysAgo: (days: number) => number,
      by: Person,
    ): Promise<string | null> => {
      if (parts.length < 3) return null;
      const waiting = await send(
        {
          supplierId: supplierIds[1],
          reason: 'Klaim garansi',
          lines: [{ itemId: parts[3 % parts.length]!.id, qty: 2, place: 'rusak' }],
        },
        daysAgo(16),
        by,
      );
      await send(
        {
          supplierId: supplierIds[1],
          reason: 'Layar tidak menyala setelah dipasang',
          lines: [{ itemId: parts[2]!.id, qty: 1, place: 'stock' }],
        },
        daysAgo(9),
        by,
      );
      settle(
        {
          returnId: returns[1]!.id,
          outcome: 'refused',
          note: 'Kerusakan karena pemasangan',
          lines: [{ itemId: parts[2]!.id, qty: 1 }],
        },
        daysAgo(6),
        by,
      );
      const open = await send(
        {
          supplierId: supplierIds[0],
          reason: 'Layar bergaris dari pabrik',
          lines: [
            { itemId: parts[1]!.id, qty: 1, place: 'rusak' },
            { itemId: parts[0]!.id, qty: 2, place: 'stock' },
          ],
        },
        daysAgo(2),
        by,
      );
      settle(
        {
          returnId: open.returnId,
          outcome: 'replaced',
          note: null,
          lines: [{ itemId: parts[0]!.id, qty: 1 }],
        },
        daysAgo(1),
        by,
      );
      return waiting.returnId;
    },
  };
}
