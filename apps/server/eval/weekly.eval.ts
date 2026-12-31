// What a real model makes of a week (docs/ai.md, "Weekly check"): a made-up business where some of
// what is unusual is a problem and some has an ordinary reason written beside it. The reply is
// printed to be read: whether a sentence is fair and clear is not for a test to say.
import { writeFileSync } from 'node:fs';

import { expect, test } from 'vitest';

import { CircuitBreakers } from '../src/ai/breaker.js';
import { createAiGateway, type AiGateway } from '../src/ai/gateway.js';
import { AI_MODELS, AI_ROUTES, type AiModelId, type AiRoute } from '../src/ai/models.js';
import { checkWeek } from '../src/ai/weekly-check.js';
import { END, idOf, madeUpYear, type MadeUpOp } from '../src/unusual/made-up-shop.js';
import { uuidv7 } from '../src/uuidv7.js';
import {
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
} from '../test/helpers/identity-app.js';
import { writeLog } from '../test/helpers/made-up-log.js';
import { candidate } from './candidates.js';
import { patient, type Try } from './patient.js';

const HOUR = 3_600_000;
const id = (process.env['AI_EVAL_MODEL'] ?? 'deepseek-flash-router') as AiModelId;
const outside = candidate(id)!;
Object.assign(AI_MODELS, { [id]: outside.model });
(AI_ROUTES as { weeklyCheck: AiRoute }).weeklyCheck = {
  models: [id],
  economy: [id],
  timeoutMs: 900_000,
};

/** What was asked, looked up and written, to be read afterwards. */
const said: string[] = [];
const say = (line: string): void => void said.push(line);

test('a week with four problems and two ordinary reasons', async () => {
  const tries: Try[] = [];
  const h = await makeIdentityHarness();
  try {
    h.clock.set(END - 400 * 24 * HOUR);
    const p = await provision(h, {
      tenantName: 'T',
      storeNames: ['Sorong Kota', 'Sentani', 'Manokwari'],
      ownerName: 'Ibu Tina',
      ownerLogin: 'tina',
    });
    const [sorong, sentani, manokwari] = p.storeIds as [string, string, string];
    const person = (name: string, storeId: string) =>
      seedUser(h, { tenantId: p.tenantId, name, storeIds: [storeId], roleKeys: ['cashier'] });
    const [ani, rudi, dewi, budi, yosef] = [
      await person('Ani', sorong),
      await person('Rudi', sorong),
      await person('Dewi', sentani),
      await person('Budi', sentani),
      await person('Yosef', manokwari),
    ] as const;
    const device = await seedDevice(h, { tenantId: p.tenantId, storeId: sorong });
    let extra = 50_000_000;
    let office = 0;
    const log = madeUpYear(
      5,
      (op, ago, random) => {
        const { type, storeId, payload } = op;
        const next = (): string => idOf((extra += 1));
        // Copies entered and cancelled on two days, with no reason.
        if (type === 'repair.ticket_opened' && storeId === sorong && (ago === 5 || ago === 6)) {
          return random() < 0.6 ? [op, ...copy(op, next())] : [op];
        }
        // Parts the stock says are there, and are not.
        if (type === 'repair.ticket_opened' && storeId === sentani && ago < 7) {
          if (random() < 0.4) {
            const note = 'baterai tidak ada di rak padahal di Bolusi masih 4';
            return [{ ...op, payload: { ...payload, intakeNotes: note } }];
          }
          // Phones of one office, brought together: nothing wrong with it.
          if (ago === 6 && office < 14) {
            office += 1;
            const same = {
              ...payload,
              device: { ...(payload['device'] as object), brand: 'Samsung', model: 'Galaxy A15' },
              complaint: 'baterai cepat habis',
              intakeNotes: 'servis rutin HP dinas kantor, dibawa 14 sekaligus',
            };
            return [
              op,
              ...Array.from({ length: 13 }, (_, n) => ({
                ...op,
                at: op.at + (n + 1) * 40_000,
                entityId: next(),
                payload: { ...same, ticketNumber: `ST-D${String((office += 1))}` },
              })),
            ];
          }
        }
        // A DP stays with a cancelled servisan and nobody says why, all quarter.
        if (type === 'repair.ticket_cancelled' && storeId === sentani && ago < 91) {
          const label = payload['ticketNumber'] ?? '';
          const document = { kind: 'repair_ticket', id: op.entityId, label };
          return [
            {
              ...op,
              type: 'money.payment_received',
              at: op.at - 48 * HOUR,
              entityId: next(),
              payload: { amount: 100_000, account: 'drawer', document },
            },
            { ...op, payload: { reason: '', fee: 0 } },
          ];
        }
        // Two days of work with nothing recorded.
        if (storeId === manokwari && (ago === 5 || ago === 6)) return [];
        return [op];
      },
      [
        { id: sorong, daily: 20, people: [ani, rudi] },
        { id: sentani, daily: 12, people: [dewi, budi] },
        { id: manokwari, daily: 10, people: [yosef] },
      ],
    );
    await writeLog(h, { tenantId: p.tenantId, deviceId: device.deviceId }, log);
    await writeServisan(h.idb.db, p.tenantId, log);
    h.clock.set(END + 8 * HOUR);

    const real = createAiGateway({
      forTenant: h.idb.forTenant,
      providers: { [outside.model.provider]: patient(outside.provider, tries) },
      rpPerUsd: 17_000,
      now: () => h.clock.now(),
      newId: uuidv7,
      breakers: new CircuitBreakers(() => performance.now()),
    });
    let costRp = 0;
    let rounds = 0;
    const ai: AiGateway = {
      ...real,
      async run(caller, feature, request, options) {
        rounds += 1;
        const first = request.messages[0]?.parts[0];
        if (rounds === 1 && first?.kind === 'text') say(first.text);
        const reply = await real.run(caller, feature, request, options);
        costRp += reply.costMilliRp / 1_000;
        const asked = (reply.value as { calls?: { name: string; args: unknown }[] }).calls ?? [];
        say(asked.map((one) => `${one.name} ${JSON.stringify(one.args)}`).join('\n'));
        return reply;
      },
    };
    const started = performance.now();
    const done = await checkWeek(
      { ai, forTenant: h.idb.forTenant, now: () => h.clock.now(), newId: uuidv7 },
      p.tenantId,
      END,
    );
    const seconds = Math.round((performance.now() - started) / 1_000);
    say(`Rp ${costRp.toFixed(1)}, ${String(rounds)} calls, ${String(seconds)} s`);
    for (const one of done?.findings ?? []) {
      say(`FOUND [${one.title}] ${one.text}\n   ${one.cases.join('\n   ')}`);
    }
    for (const one of done?.looked ?? []) {
      if (one.why !== null) say(`left out: ${one.key}\n   ${one.why}`);
    }
    expect(done?.findings.length).toBeGreaterThan(0);
  } finally {
    const out = process.env['AI_EVAL_OUT'];
    if (out !== undefined) writeFileSync(out, said.join('\n'));
    await h.close();
  }
});

/** The same servisan written again, and cancelled soon after. */
function copy(op: MadeUpOp, entityId: string): MadeUpOp[] {
  const at = op.at + 90_000;
  const ticketNumber = `${String(op.payload['ticketNumber'])}B`;
  return [
    { ...op, entityId, at, payload: { ...op.payload, ticketNumber } },
    {
      ...op,
      type: 'repair.ticket_cancelled',
      entityId,
      at: at + 200_000,
      payload: { reason: '', fee: 0 },
    },
  ];
}

type Db = Awaited<ReturnType<typeof makeIdentityHarness>>['idb']['db'];

/** The servisan themselves, for the tools that read them. */
async function writeServisan(db: Db, tenantId: string, log: readonly MadeUpOp[]): Promise<void> {
  const cancelled = new Map(
    log.flatMap((op) =>
      op.type === 'repair.ticket_cancelled' ? [[op.entityId, op] as const] : [],
    ),
  );
  const opened = log.filter((op) => op.type === 'repair.ticket_opened');
  for (let from = 0; from < opened.length; from += 500) {
    await db
      .insertInto('repairTickets')
      .values(
        opened.slice(from, from + 500).map((op) => {
          const phone = op.payload['device'] as Record<'brand' | 'model' | 'color', string>;
          const at = String(Math.round(op.at));
          const cancel = cancelled.get(op.entityId);
          return {
            id: op.entityId,
            tenantId,
            storeId: op.storeId,
            ticketNumber: String(op.payload['ticketNumber']),
            customerId: String(op.payload['customerId']),
            deviceBrand: phone.brand,
            deviceModel: phone.model,
            deviceColor: phone.color,
            complaint: String(op.payload['complaint']),
            intakeNotes: String(op.payload['intakeNotes']),
            checklistJson: '[]',
            peripheralsJson: '[]',
            location: cancel === undefined ? 'returned' : 'in_store',
            outcome: cancel === undefined ? 'repaired' : 'cancelled',
            quoteTotal: String((op.payload['quoteLines'] as { amount: number }[])[0]!.amount),
            createdAt: at,
            createdBy: op.userId,
            updatedAt: at,
            technicianId: null,
            returnedAt: cancel === undefined ? at : null,
            cancelledAt: cancel === undefined ? null : String(Math.round(cancel.at)),
          };
        }),
      )
      .execute();
  }
}
