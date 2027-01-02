// "Gabungkan pelanggan yang sama" on Pelanggan: an owner or Manajer picks the other record of the same person,
// and it is read under this one from then on, until separated. Each app only draws it.
import { useMemo, useState } from 'react';

import type { Synonyms } from '@bolusi/core';
import { formatMoney, formatPhone, joinFactsWhole } from '@bolusi/i18n';

import { REPAIR_PERMISSION } from '../repair/constants.js';
import { normalizePhone } from '../repair/contact.js';
import type { JoinedRecord } from '../repair/queries.js';
import { useRepairRuntime } from '../repair/runtime.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { useShopSynonyms } from '../screen-kit/shop-words.js';

import { customerRowFacts, customersFound, useCustomers } from './customer-page.js';
import type { CustomerListRow, CustomerRow } from './customers.js';
import { tsales } from './i18n.js';
import type { PriceCategoryRow } from './queries.js';

/** How many records the picker lists; typing narrows them. */
const CANDIDATES_MAX = 30;

const words = (name: string): string[] =>
  name
    .toLocaleLowerCase('id')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 && !TITLES.has(word));
/** How a person is addressed says nothing about who they are. */
const TITLES: ReadonlySet<string> = new Set(['pak', 'bapak', 'ibu', 'kak', 'mas', 'mbak', 'bang']);

/**
 * The records that may be this customer again. Nothing typed: those with the same number, then those
 * sharing the name. Typed: whoever the customer list finds by it.
 */
export function joinCandidates<T extends Pick<CustomerListRow, 'id' | 'name' | 'phone' | 'joined'>>(
  rows: readonly T[],
  customer: Pick<CustomerRow, 'id' | 'name' | 'phone'>,
  text: string,
  synonyms: Synonyms,
): readonly T[] {
  const others = rows.filter((row) => row.id !== customer.id);
  if (text.trim() !== '') return customersFound(others, text, synonyms, CANDIDATES_MAX);
  const phone = customer.phone === null ? null : normalizePhone(customer.phone);
  const samePhone = (row: T): boolean =>
    phone !== null && row.phone !== null && normalizePhone(row.phone) === phone;
  const mine = new Set(words(customer.name));
  // A family name alone is shared by many people, so one word in common counts only when it is the
  // whole of one of the two names ("Yohanis" and "Yohanis Wenda").
  const alike = (row: T): number => {
    if (samePhone(row)) return Infinity;
    const theirs = new Set(words(row.name));
    const shared = [...theirs].filter((word) => mine.has(word)).length;
    return shared > 1 || shared === Math.min(mine.size, theirs.size) ? shared : 0;
  };
  return others
    .map((row) => ({ row, score: alike(row) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => (a.score === b.score ? 0 : b.score - a.score))
    .map(({ row }) => row)
    .slice(0, CANDIDATES_MAX);
}

export interface JoinCustomers {
  /** Whether this person may join records and separate them (owners and Manajer). */
  readonly canJoin: boolean;
  readonly runner: ActionRunner;
  readonly join: (other: string, into: string, onDone: () => void) => void;
  readonly separate: (customerId: string, onDone: () => void) => void;
}

export function useJoinCustomers(): JoinCustomers {
  const repair = useRepairRuntime();
  const runner = useActionRunner();
  const run = (action: () => Promise<unknown>, onDone: () => void): void => {
    void runner
      .run(async () => {
        await action();
        return true;
      })
      .then((done) => {
        if (done === true) onDone();
      });
  };
  return {
    canJoin: repair.hasPermission(REPAIR_PERMISSION.editCustomer),
    runner,
    join: (customerId, into, onDone) =>
      run(() => repair.run('joinCustomers', { customerId, into }), onDone),
    separate: (customerId, onDone) =>
      run(() => repair.run('separateCustomer', { customerId }), onDone),
  };
}

export interface JoinPicker {
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly found: QueryState<readonly CustomerListRow[]>;
  /** The customer's own row, to set beside the one picked. */
  readonly mine: CustomerListRow | null;
  /** Said over the list while the app is guessing: these may be the same person, or not. */
  readonly heading: string | null;
  /** What an empty list says: no likely record, or nobody by what was typed. */
  readonly none: string;
  readonly retry: () => void;
}

/** `find`: what to open the search on, when the other record is already known. */
export function useJoinPicker(
  customer: Pick<CustomerRow, 'id' | 'name' | 'phone'>,
  find = '',
): JoinPicker {
  const [text, setText] = useState(find);
  const [tries, setTries] = useState(0);
  const query = useCustomers(tries);
  const synonyms = useShopSynonyms();
  const { id, name, phone } = customer;
  const found = useMemo(
    (): QueryState<readonly CustomerListRow[]> =>
      query.status === 'ready'
        ? { ...query, data: joinCandidates(query.data, { id, name, phone }, text, synonyms) }
        : query,
    [query, id, name, phone, text, synonyms],
  );
  return {
    text,
    setText,
    found,
    mine: query.status === 'ready' ? (query.data.find((one) => one.id === id) ?? null) : null,
    heading:
      text.trim() === '' && found.status === 'ready' && found.data.length > 0
        ? tsales('sales.join.likely')
        : null,
    retry: () => setTries((n) => n + 1),
    none: tsales(text.trim() === '' ? 'sales.join.noneLikely' : 'sales.join.noneFound'),
  };
}

/** What a customer owes, else what they left with the store. */
const moneyFacts = (row: CustomerListRow): string[] =>
  row.owed > 0
    ? [tsales('sales.customerList.owedShort', { amount: formatMoney(row.owed) })]
    : row.deposit > 0
      ? [tsales('sales.customerList.depositShort', { amount: formatMoney(row.deposit) })]
      : [];

/** A record in the picker: how it was recorded, and the money that would move along. */
export function joinOptionFacts(
  row: CustomerListRow,
  categories: readonly PriceCategoryRow[],
): string {
  return joinFactsWhole([...customerRowFacts(row, categories), ...moneyFacts(row)]);
}

/** The bon limit that holds once joined; nothing when neither had one. */
function limitAsk(mine: CustomerListRow): string[] {
  return mine.bonLimit > 0
    ? [tsales('sales.join.askLimit', { name: mine.name, amount: formatMoney(mine.bonLimit) })]
    : [];
}

/**
 * What is asked before two records are joined: both people by number and money, so a namesake
 * shows, then what happens, each fact on its own line, with the bon limit that holds.
 */
export function joinAsk(
  mine: CustomerListRow,
  other: CustomerListRow,
): {
  readonly title: string;
  readonly people: string;
  readonly kept: string;
  readonly effect: string;
  /** They may have no bon once joined, which the other could: to be seen before it is done. */
  readonly losesBon: string | null;
} {
  const person = (row: CustomerListRow, label: 'moved' | 'kept'): string =>
    [
      tsales(`sales.join.${label}`, { name: row.name }),
      joinFactsWhole([...(row.phone === null ? [] : [formatPhone(row.phone)]), ...moneyFacts(row)]),
    ]
      .filter(Boolean)
      .join('\n');
  return {
    title: tsales('sales.join.askTitle', { other: other.name, name: mine.name }),
    people: `${person(other, 'moved')}\n\n${person(mine, 'kept')}`,
    /** The one kept alone, where the other stands in a list above. */
    kept: person(mine, 'kept'),
    effect: [
      tsales('sales.join.askHint', { name: mine.name }),
      ...limitAsk(mine),
      tsales('sales.join.askUndo'),
    ].join('\n'),
    losesBon:
      mine.bonLimit === 0 && other.bonLimit > 0
        ? tsales('sales.join.askNoLimit', { name: mine.name })
        : null,
  };
}

/** A joined record in one line: "Pak Yohanis · 0852-9876-5432". */
export function joinedLine(record: JoinedRecord): string {
  return joinFactsWhole([
    record.name,
    ...(record.phone === null ? [] : [formatPhone(record.phone)]),
  ]);
}
