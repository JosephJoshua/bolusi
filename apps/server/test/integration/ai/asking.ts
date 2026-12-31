// What the Tanya AI tests share: a business with two stores, a model that replies as scripted, and
// asking over HTTP as a person of the business.
import type { AiFeature, AskRes } from '@bolusi/schemas';

import type { AiGateway, AiRequest } from '../../../src/ai/gateway.js';
import type { AiToolCall } from '../../../src/ai/providers.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

/** 30 Nov 2026, 10.00 WIT. */
export const NOV30 = Date.UTC(2026, 10, 30, 1);

/** What the model says when its script is used up. */
export const REPLY = 'Jawaban.\n---\n- Bagaimana dengan bulan lalu?';

/** One reply of the model: words, or the tools it asks for. */
export type Scripted = string | readonly (readonly [name: string, args: unknown])[];

export interface ScriptedAi {
  readonly ai: AiGateway;
  /** What the model was sent, call by call. */
  readonly calls: AiRequest<unknown>[];
  /** What it replies, in turn. */
  readonly script: Scripted[];
  /** Whether a model on a paid key can answer. */
  paid: boolean;
}

export function scriptedAi(scriptedFor: AiFeature = 'assistant'): ScriptedAi {
  const calls: AiRequest<unknown>[] = [];
  const script: Scripted[] = [];
  const next = (): readonly [text: string, asked: readonly AiToolCall[]] => {
    const reply = script.shift() ?? REPLY;
    if (typeof reply === 'string') return [reply, []];
    return ['', reply.map(([name, args], at) => ({ id: `c${String(at)}`, name, args }))];
  };
  const ai: AiGateway = {
    paidKeyFor: () => scripted.paid,
    run(_caller, feature, request, options) {
      if (feature !== scriptedFor) throw new Error(`not scripted: ${feature}`);
      if (request.paidOnly === true && !scripted.paid) throw new Error('no paid key');
      // The messages as they stood: the loop adds to them as it goes.
      calls.push({ ...request, messages: [...request.messages] } as AiRequest<unknown>);
      // A reply that cannot be used is asked for again, as the gateway does with its next model.
      for (let tries = 0; ; tries += 1) {
        const [text, asked] = next();
        for (let end = 4; end < text.length; end += 6) options?.onText?.(text.slice(0, end));
        if (text !== '') options?.onText?.(text);
        try {
          return Promise.resolve({
            value: request.parse(text, asked),
            model: 'deepseek-flash',
            costMilliRp: 500,
          });
        } catch (error) {
          if (tries === 2) return Promise.reject(error as Error);
        }
      }
    },
  };
  const scripted: ScriptedAi = { ai, calls, script, paid: true };
  return scripted;
}

/** What the tools answered the model, as it read them. */
export function toolResults(request: AiRequest<unknown>): unknown[] {
  return request.messages.flatMap((message) =>
    message.parts.flatMap((part) => (part.kind === 'toolResult' ? [part.result] : [])),
  );
}

export async function askShop(h: IdentityHarness) {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${String(Math.random())}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const person = (name: string, role: string) =>
    seedUser(h, { tenantId: p.tenantId, name, storeIds: [storeA], roleKeys: [role] });
  return {
    tenantId: p.tenantId,
    owner: p.ownerUserId,
    storeA,
    storeB,
    device,
    person,
    manager: await person('M', 'manager'),
    cashier: await person('K', 'cashier'),
  };
}

export async function askIn(
  h: IdentityHarness,
  token: string,
  userId: string,
  question: string,
  conversationId?: string,
  offered = false,
  photos?: readonly { readonly mimeType: string; readonly image: string }[],
  files?: readonly { readonly name: string; readonly data: string }[],
): Promise<{ status: number; body: AskRes }> {
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify({
      question,
      ...(conversationId === undefined ? {} : { conversationId }),
      ...(offered ? { offered } : {}),
      ...(photos === undefined ? {} : { photos }),
      ...(files === undefined ? {} : { files }),
    }),
  });
  return { status: res.status, body: (await res.json()) as AskRes };
}

export interface Conversation {
  readonly id: string;
  readonly title: string;
  readonly turns: readonly {
    readonly question: string;
    readonly answer: string | null;
    readonly sources: readonly unknown[];
    readonly drafts?: readonly unknown[];
    readonly hidden?: boolean;
    readonly photos?: readonly string[];
    readonly files?: readonly { readonly name: string; readonly kind: string }[];
  }[];
}

export async function conversations(
  h: IdentityHarness,
  token: string,
  userId: string,
  path = '',
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const res = await h.app.request(`http://srv.test/v1/ai/conversations${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as unknown) };
}

/** A servisan with its customer, as the server keeps them. */
export async function seedServisan(
  h: IdentityHarness,
  at: {
    readonly tenantId: string;
    readonly storeId: string;
    readonly by: string;
    readonly number: string;
    readonly customer: string;
    readonly phone?: string | null;
    readonly brand?: string;
    readonly createdAt?: number;
  },
): Promise<{ ticketId: string; customerId: string }> {
  const when = String(at.createdAt ?? NOV30);
  const customerId = uuidv7();
  const ticketId = uuidv7();
  await h.idb.db
    .insertInto('repairCustomers')
    .values({
      id: customerId,
      tenantId: at.tenantId,
      storeId: at.storeId,
      name: at.customer,
      phone: at.phone ?? null,
      createdAt: when,
      createdBy: at.by,
      updatedAt: when,
      updatedBy: at.by,
    })
    .execute();
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      id: ticketId,
      tenantId: at.tenantId,
      storeId: at.storeId,
      ticketNumber: at.number,
      customerId,
      deviceBrand: at.brand ?? 'Samsung',
      deviceModel: 'A55',
      deviceColor: 'Hitam',
      complaint: 'LCD',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      location: 'in_store',
      outcome: 'received',
      quoteTotal: '0',
      createdAt: when,
      createdBy: at.by,
      updatedAt: when,
    })
    .execute();
  return { ticketId, customerId };
}

/** An item of the business, delivered at these prices. */
export async function seedGoods(
  h: IdentityHarness,
  at: { readonly tenantId: string; readonly owner: string },
  name: string,
  deliveries: readonly {
    readonly storeId: string;
    /** Null while nobody recorded its price. */
    readonly rp: number | null;
    readonly daysAgo: number;
    readonly voided?: true;
    readonly useKind?: string;
  }[],
) {
  const { tenantId, owner: userId } = at;
  const itemId = uuidv7();
  const stamp = String(NOV30 - 90 * 86_400_000);
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId,
      name,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: stamp,
      createdBy: userId,
      updatedAt: stamp,
      updatedBy: userId,
    })
    .execute();
  for (const { storeId, rp, daysAgo, voided, useKind = 'purchase_receipt' } of deliveries) {
    const movementId = uuidv7();
    const useId = uuidv7();
    const when = String(NOV30 - daysAgo * 86_400_000);
    const moved = { tenantId, storeId, itemId, qty: 5, at: when, userId, useKind, useId };
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({ ...moved, id: movementId, kind: 'received' })
      .execute();
    if (rp !== null) {
      await h.idb.db
        .insertInto('inventoryCosts')
        .values({ movementId, tenantId, storeId, itemId, unitCost: String(rp), userId, at: when })
        .execute();
    }
    if (voided === true) {
      await h.idb.db
        .insertInto('inventoryMovements')
        .values({ ...moved, id: uuidv7(), kind: 'reversed', qty: -5 })
        .execute();
    }
  }
  return itemId;
}
