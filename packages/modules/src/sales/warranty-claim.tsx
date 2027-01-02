// "Klaim garansi" on a sale in Riwayat, the same on the phone and the PC: pick the faulty item, how
// many and what is wrong; the same item is swapped at once, the faulty piece goes to Rusak, and no
// money moves. Whoever sells may do it; the server judges the warranty days and the pieces the
// customer still holds (rules.ts, `warrantyClaimedRule`), and every swap shows in Perlu dicek.
import { formatDayInText } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, useDoneNote, type ActionRunner } from '../screen-kit/index.js';

import type { RusakCause } from '../inventory/constants.js';
import { ti } from '../inventory/i18n.js';

import { MAX_DISCOUNT_REASON, SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import type { SaleClaimRow, SaleRow } from './queries.js';
import { warrantyEnds, withinReturnDays } from './returns.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import { saleAllows, saleStage } from './machine.js';

/** One item of the sale as the claim sees it. */
export interface ClaimLine {
  readonly itemId: string;
  readonly name: string;
  /** Pieces the customer still holds: sold, less returned. */
  readonly held: number;
  readonly warrantyDays: number;
  /** When its warranty ends; null when it has none. */
  readonly ends: number | null;
  /** Still under warranty, with pieces to swap. */
  readonly open: boolean;
}

export interface WarrantyClaim {
  /** Whether "Klaim garansi" shows: someone who sells, on a sale with an item still covered. */
  readonly available: boolean;
  readonly lines: readonly ClaimLine[];
  readonly itemId: string | null;
  readonly pick: (itemId: string) => void;
  readonly qty: number;
  readonly setQty: (qty: number) => void;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Why the faulty piece broke: it lands in Rusak, and only a supplier's fault is claimed back. */
  readonly cause: RusakCause | null;
  readonly setCause: (cause: RusakCause) => void;
  /** Something was picked or typed. */
  readonly dirty: boolean;
  /** Back to an empty form. */
  readonly clear: () => void;
  readonly ready: boolean;
  readonly runner: ActionRunner;
  readonly run: (onDone?: () => void) => void;
  /** The swaps already made, oldest first. */
  readonly done: readonly SaleClaimRow[];
}

export function claimLines(
  sale: Pick<SaleRow, 'soldAt' | 'lines'>,
  now: number,
): readonly ClaimLine[] {
  return sale.lines.map((line) => {
    const held = Math.max(0, line.qty - line.returned);
    return {
      itemId: line.itemId,
      name: line.name,
      held,
      warrantyDays: line.warrantyDays,
      ends: line.warrantyDays === 0 ? null : warrantyEnds(sale.soldAt, line.warrantyDays),
      open:
        !line.service &&
        line.warrantyDays > 0 &&
        held > 0 &&
        withinReturnDays(sale.soldAt, now, line.warrantyDays),
    };
  });
}

/** A line's warranty as the claim shows it: until when, ended, or none. */
export function claimTerm(line: ClaimLine): string {
  if (line.ends === null) return tsales('sales.claim.noWarranty');
  return tsales(line.open ? 'sales.claim.until' : 'sales.claim.ended', {
    date: formatDayInText(line.ends),
  });
}

export function useWarrantyClaim(saleId: string, now: number): WarrantyClaim {
  const sales = useSalesRuntime();
  const runner = useActionRunner();
  const [picked, setPicked] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState('');
  const [cause, setCause] = useState<RusakCause | null>(null);
  const read = useSalesQuery(
    async (rt) => (await rt.query('sale', { saleId })).rows[0] ?? null,
    `saleToClaim:${saleId}`,
  );
  const sale: SaleRow | null = read.status === 'ready' ? read.data : null;
  const lines = sale === null ? [] : claimLines(sale, now);
  const open = lines.filter((line) => line.open);
  const available =
    sale !== null &&
    saleAllows(
      saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }),
      'claimWarranty',
    ) &&
    open.length > 0 &&
    sales.hasPermission(SALES_PERMISSION.sell);
  const chosen = open.find((line) => line.itemId === picked) ?? open[0] ?? null;
  const pieces = chosen === null ? 0 : Math.min(Math.max(1, qty), chosen.held);
  const ready = chosen !== null && pieces > 0 && reason.trim() !== '' && cause !== null;
  const { say } = useDoneNote();
  const clear = (): void => {
    setPicked(null);
    setQty(1);
    setReason('');
    setCause(null);
  };
  return {
    available,
    lines,
    itemId: chosen?.itemId ?? null,
    pick: (itemId) => {
      setPicked(itemId);
      setQty(1);
    },
    qty: pieces,
    setQty: (next) => setQty(Math.max(1, Math.floor(next))),
    reason,
    setReason: (next) => setReason(next.slice(0, MAX_DISCOUNT_REASON)),
    cause,
    setCause,
    dirty:
      reason !== '' ||
      cause !== null ||
      pieces > 1 ||
      (chosen !== null && chosen.itemId !== open[0]?.itemId),
    clear,
    ready,
    runner,
    done: sale?.claims ?? [],
    run: (onDone) => {
      if (sale === null || chosen === null || !ready || cause === null) return;
      void runner.run(async () => {
        await sales.run('claimWarranty', {
          saleId: sale.id,
          itemId: chosen.itemId,
          qty: pieces,
          reason: reason.trim(),
          cause,
        });
        clear();
        onDone?.();
        say(tsales('sales.claim.done'), undefined, [sale.id]);
      });
    },
  };
}

/** The part of the swap still to fill in, top to bottom: the item, whose fault, what is wrong. */
export function claimAsks(
  claim: Pick<WarrantyClaim, 'itemId' | 'reason' | 'cause'>,
): 'item' | 'cause' | 'reason' | null {
  if (claim.itemId === null) return 'item';
  if (claim.cause === null) return 'cause';
  return claim.reason.trim() === '' ? 'reason' : null;
}

/** What the claim still needs before the item is swapped: only the next part missing. */
export function claimHint(claim: Pick<WarrantyClaim, 'itemId' | 'reason' | 'cause'>): string {
  const asks = claimAsks(claim);
  if (asks === 'cause') return ti('inventory.rusak.causeHint');
  return tsales(asks === 'item' ? 'sales.claim.pickHint' : 'sales.claim.reasonHint');
}
