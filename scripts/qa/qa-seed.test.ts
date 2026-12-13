// @vitest-environment node
// QA only, not part of any test run. Seeds the running lane server (http://127.0.0.1:3000) from a second
// device: a real offline core in a worker thread, enrolled as the owner. Copy into
// apps/desktop/test/ and run from apps/desktop:
//   QA_STEP=staff  QA_NAME="Yosep Rumbiak" QA_ROLE=technician QA_PIN=246813  pnpm exec vitest run test/qa-seed.test.ts
//   QA_STEP=ready  QA_NAME="Maria Kambu,Ester Yikwa" QA_AMOUNT=250000         (open + claim + start + repaired, per name)
//   QA_STEP=open   QA_NAME="Petrus Rumbiak"                                    (opened only, no technician)
//   QA_STEP=cancel QA_NAME="Petrus"                                            (owner cancels the first match)
//   QA_STEP=po     QA_PART="LCD Samsung A15" QA_SUPPLIER="Toko Sinar" QA_QTY=3 (order placed and received)
//   QA_STEP=started QA_NAME="Maria Kambu"                                     (open + claim + start: "Dikerjakan")
//   QA_STEP=po ... QA_UNIT_COST=350000                                         (received with a buy price; default none; QA_RECEIVE=0 = placed only)
//   QA_STEP=xfer-send QA_STORE="Toko Abepura" QA_TO="Toko Utama" QA_PART="LCD Oppo A16" QA_QTY=2
//                                                                              (stock the part here, send it to QA_TO)
//   QA_STEP=xfer-recv QA_STORE="Toko Abepura" QA_XFER=<transfer number> QA_QTY=1 (record what arrived here)
//   QA_STEP=bill   QA_SUPPLIER="Toko Sinar" QA_PART="LCD Samsung A15" QA_REF="INV/2026/11/0042"
//                  QA_QTY=1 QA_PRICE=350000 QA_BILLED=-3 QA_DUE=11          (a supplier bill without an order;
//                                                                              QA_BILLED/QA_DUE are days from today, no QA_DUE = no tempo)
//   QA_STEP=ready ... QA_BRAND=Samsung QA_MODEL="Galaxy A14 5G"             (the phone on open/ready/started)
//   QA_STEP=noop                                                              (nothing; proves a serving device is ready)
//   QA_STEP=device                                                            (just register a second device)
//   QA_STEP=serve QA_TIMEOUT=14400000 (stay enrolled; run steps queued as JSON files in ~/qa-seed-queue)
//   QA_STEP=block  QA_DEVICE="HP Kasir 1"                                     (owner blocks that device by name)
// Owner credentials are the lane defaults; override with QA_LOGIN / QA_PASSWORD / QA_OWNER_PIN.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import { storeDayBounds } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import type { CoreState } from '../src/core/api.js';
import { connect } from '../src/main/rpc.js';

const BASE = process.env.QA_BASE ?? 'http://127.0.0.1:3000';
const LOGIN = process.env.QA_LOGIN ?? 'gudang-selatan';
const PASSWORD = process.env.QA_PASSWORD ?? 'harness-otp-password-201b';
const OWNER_PIN = process.env.QA_OWNER_PIN ?? '314159';
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCKiiiuM+LP/9k=',
  'base64',
);

async function until<T>(
  read: () => Promise<T>,
  ok: (v: T) => boolean,
  what: string,
  ms = 60_000,
): Promise<T> {
  const end = Date.now() + ms;
  let last: T | undefined;
  while (Date.now() < end) {
    last = await read();
    if (ok(last)) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out: ${what}; last ${JSON.stringify(last)}`);
}

test('qa seed', { timeout: Number(process.env.QA_TIMEOUT ?? 300_000) }, async () => {
  const stepName = process.env.QA_STEP ?? 'device';
  const login = (await (
    await fetch(`${BASE}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ loginIdentifier: LOGIN, password: PASSWORD }),
    })
  ).json()) as { stores: { id: string; name: string }[] };
  // The lane's own store by default; with two stores, stores[0] is not always it.
  const store =
    login.stores.find((s) => s.name === (process.env.QA_STORE ?? 'Toko Utama')) ?? login.stores[0]!;
  const entry = JSON.stringify(new URL('./journey-device.ts', import.meta.url).href);
  const worker = new Worker(
    `import('tsx/esm/api').then(({ register }) => { register(); return import(${entry}); })`,
    {
      eval: true,
      workerData: { dataDir: mkdtempSync(join(tmpdir(), 'qa-seed-')), apiBaseUrl: BASE },
    },
  );
  const client = connect({
    send: (m) => worker.postMessage(m),
    listen(on) {
      worker.on('message', on);
      return () => worker.off('message', on);
    },
  });
  const call = <T>(m: string, ...a: unknown[]) => client.call<T>(m, ...a);
  try {
    await seed();
  } finally {
    await call('test.stop').catch(() => undefined);
    await worker.terminate();
  }

  async function seed(): Promise<void> {
    const state = () => call<CoreState>('test.state');
    await call('test.start');
    await call('enrollment.login', { loginIdentifier: LOGIN, password: PASSWORD });
    await call('enrollment.enroll', {
      storeId: store.id,
      deviceName: process.env.QA_DEVICE_NAME ?? 'QA Seeder',
    });
    await call('enrollment.finish');
    const users = await until(
      async () => (await state()).session?.users ?? [],
      (u) => u.length > 0,
      'people',
    );
    const me = users.find((u) => /Pemilik/.test(u.name))!.id;
    expect(await call('session.submitPin', me, OWNER_PIN)).toMatchObject({ kind: 'opened' });
    await until(
      async () => (await state()).session,
      (s) => s?.active?.userId === me && s.permissions.length > 0,
      'sign in',
    );
    const run = async (mod: string, name: string, input: unknown) => {
      const r = (await call(`${mod}.run`, me, name, input)) as Record<string, unknown>;
      console.log('QA_STEP', mod, name, JSON.stringify(r).slice(0, 200));
      return r;
    };
    const photo = async () =>
      (
        await call<{ mediaRef: unknown }>('media.importImage', me, {
          bytes: new Uint8Array(JPEG),
          mime: 'image/jpeg',
        })
      ).mediaRef;
    const settle = async () => {
      await call('test.requestSync');
      const s = await until(
        async () => (await state()).sync,
        (x) =>
          x !== null &&
          x.pendingOperationCount === 0 &&
          x.pendingMediaCount === 0 &&
          x.loopState === 'idle',
        'sync',
        120_000,
      );
      console.log('QA_SYNC rejected', JSON.stringify(s?.rejected ?? []).slice(0, 400));
    };

    // Parts and suppliers are the business's, shared by its stores: reuse one by name, else add it.
    // A freshly enrolled device has not pulled the business's parts and suppliers yet: without a sync
    // first, the lookup misses and adds a duplicate of a part the phone already has.
    const itemNamed = async (name: string) => {
      await settle();
      const found = (
        await call<{ rows: { id: string; name: string }[] }>('inventory.query', me, 'listItems', {
          text: name,
        })
      ).rows.find((r) => r.name === name);
      return (
        found?.id ?? ((await run('inventory', 'addItem', { name })) as { itemId: string }).itemId
      );
    };
    const supplierNamed = async (name: string) => {
      await settle();
      const found = (
        await call<{ rows: { id: string; name: string }[] }>(
          'purchasing.query',
          me,
          'listSuppliers',
          { text: name },
        )
      ).rows.find((r) => r.name === name);
      return (
        found?.id ??
        (
          (await run('purchasing', 'addSupplier', { name, phone: '', note: '' })) as {
            supplierId: string;
          }
        ).supplierId
      );
    };

    const doStep = async (stepName: string) => {
      if (stepName === 'staff') {
        const staff = await call<{ roles: { id: string; key: string }[] }>('staff.list', me);
        const role = staff.roles.find((r) => r.key === (process.env.QA_ROLE ?? 'technician'))!;
        const name = process.env.QA_NAME ?? 'Yosep Rumbiak';
        const existing = (await state()).session?.users?.find((u) => u.name === name);
        const userId =
          existing?.id ??
          (await call<{ userId: string }>('staff.create', me, { name, roleIds: [role.id] })).userId;
        // The new person must reach this device's directory before a PIN can be set for them.
        await call('test.requestSync');
        await until(
          async () => (await state()).session?.users ?? [],
          (u) => u.some((x) => x.id === userId),
          'new person synced',
        );
        await call('session.resetPin', me, userId, process.env.QA_PIN ?? '246813');
        console.log('QA_STAFF', process.env.QA_NAME, role.key, userId);
      } else if (stepName === 'ready' || stepName === 'open' || stepName === 'started') {
        for (const customer of (process.env.QA_NAME ?? 'Maria Kambu').split(',')) {
          const photos = [];
          for (const slot of ['front', 'back', 'left', 'right', 'top', 'bottom'])
            photos.push({ slot, label: null, ref: await photo() });
          const amount = Number(process.env.QA_AMOUNT ?? 250000);
          const ticket = {
            customer: { name: customer, phone: '0813-4455-6677' },
            device: {
              brand: process.env.QA_BRAND ?? 'Samsung',
              model: process.env.QA_MODEL ?? 'Galaxy A54',
              color: 'Hitam',
              imei: '356789104455660',
            },
            complaint: 'Layar bergaris',
            checklist: [],
            peripherals: [],
            quoteLines: [{ kind: 'labour', description: 'Ganti LCD', amount }],
            repairTypes: ['screen'],
            photos,
            downPayment: 0,
          };
          // Since #182 a screen repair needs a part grade; builds before it refuse the extra field.
          const opened = await run('repair', 'openTicket', {
            ...ticket,
            grades: { screen: process.env.QA_GRADE ?? 'original' },
          }).catch(() => run('repair', 'openTicket', ticket));
          const ticketId = opened['ticketId'] as string;
          if (stepName === 'open') continue;
          await run('repair', 'claimTicket', { ticketId });
          await run('repair', 'startWork', { ticketId, beforePhotos: [await photo()] });
          if (stepName === 'started') continue;
          await run('repair', 'markRepaired', { ticketId, afterPhotos: [await photo()] });
        }
      } else if (stepName === 'cancel') {
        // Cancel the first servisan matching QA_NAME (customer name or servisan number).
        const text = process.env.QA_NAME ?? 'Maria';
        const rows = await until(
          async () =>
            (
              await call<{ rows: Record<string, unknown>[] }>('repair.query', me, 'searchTickets', {
                text,
                limit: 5,
              })
            ).rows,
          (r) => r.length > 0,
          'ticket pulled',
        );
        await run('repair', 'cancelTicket', {
          ticketId: (rows[0]!['ticketId'] ?? rows[0]!['id']) as string,
          reason: 'Pelanggan batal (QA)',
        });
      } else if (stepName === 'po') {
        const part = process.env.QA_PART ?? 'LCD Samsung A15';
        const qty = Number(process.env.QA_QTY ?? 3);
        const itemId = await itemNamed(part);
        const supplierId = await supplierNamed(process.env.QA_SUPPLIER ?? 'Toko Sinar');
        const { orderId } = (await run('purchasing', 'draftOrder', {
          supplierId,
          note: '',
          lines: [{ itemId, qty }],
          place: true,
        })) as { orderId: string };
        const unitCost =
          process.env.QA_UNIT_COST === undefined ? null : Number(process.env.QA_UNIT_COST);
        if (process.env.QA_RECEIVE !== '0') {
          await run('purchasing', 'receiveOrder', {
            orderId,
            lines: [{ itemId, qty, unitCost }],
            note: '',
          });
        }
      } else if (stepName === 'noop') {
        // Nothing: seed-serve.sh queues it to learn when the serving device is ready.
      } else if (stepName === 'bill') {
        // One supplier bill (nota) bought without an order in the app, unpaid.
        // A bill's date is the start of a store day (WIT), as the bill form keeps it.
        const day = (offset: number) => storeDayBounds(Date.now()).start + offset * 86_400_000;
        const itemId = await itemNamed(process.env.QA_PART ?? 'LCD Samsung A15');
        const supplierId = await supplierNamed(process.env.QA_SUPPLIER ?? 'Toko Sinar');
        await run('purchasing', 'recordBill', {
          supplierId,
          orderId: null,
          supplierRef: process.env.QA_REF ?? '',
          billedOn: day(Number(process.env.QA_BILLED ?? 0)),
          dueOn: process.env.QA_DUE === undefined ? null : day(Number(process.env.QA_DUE)),
          charges: 0,
          note: '',
          lines: [
            {
              itemId,
              qty: Number(process.env.QA_QTY ?? 1),
              unitPrice: Number(process.env.QA_PRICE ?? 350_000),
            },
          ],
        });
      } else if (stepName === 'xfer-send') {
        // Stock QA_PART at this store (an order received in full), then send QA_QTY of it to QA_TO.
        const part = process.env.QA_PART ?? 'LCD Oppo A16';
        const qty = Number(process.env.QA_QTY ?? 2);
        const to =
          login.stores.find((s) => s.name === process.env.QA_TO) ??
          login.stores.find((s) => s.id !== store.id)!;
        const itemId = await itemNamed(part);
        const supplierId = await supplierNamed(process.env.QA_SUPPLIER ?? 'Toko Sinar');
        const { orderId } = (await run('purchasing', 'draftOrder', {
          supplierId,
          note: '',
          lines: [{ itemId, qty: qty + 2 }],
          place: true,
        })) as { orderId: string };
        await run('purchasing', 'receiveOrder', {
          orderId,
          lines: [{ itemId, qty: qty + 2, unitCost: 100000 }],
          note: '',
        });
        const sent = await run('inventory', 'sendTransfer', {
          toStoreId: to.id,
          note: '',
          lines: [{ itemId, qty }],
        });
        console.log('QA_XFER', sent['transferNumber'], 'to', to.name);
      } else if (stepName === 'xfer-recv') {
        // Record QA_QTY of the first part of transfer QA_XFER as arrived at this store.
        await call('test.requestSync');
        const rows = await until(
          async () =>
            (
              await call<{ rows: { id: string; transferNumber: string; direction: string }[] }>(
                'inventory.query',
                me,
                'listTransfers',
                { filter: 'all' },
              )
            ).rows,
          (r) => r.some((x) => x.transferNumber === process.env.QA_XFER && x.direction === 'in'),
          'transfer pulled',
          120_000,
        );
        const head = rows.find((x) => x.transferNumber === process.env.QA_XFER)!;
        const detail = (
          await call<{ rows: { lines: { itemId: string }[] }[] }>(
            'inventory.query',
            me,
            'getTransfer',
            { transferId: head.id },
          )
        ).rows[0]!;
        await run('inventory', 'receiveTransfer', {
          transferId: head.id,
          note: '',
          lines: [{ itemId: detail.lines[0]!.itemId, qty: Number(process.env.QA_QTY ?? 1) }],
        });
      } else if (stepName === 'block') {
        const name = process.env.QA_DEVICE ?? 'HP Kasir 1';
        const list = await call<unknown>('devices.list', me);
        console.log('QA_DEVICES', JSON.stringify(list).slice(0, 800));
        // Find the row by name wherever the list keeps it ({ active: [...] } today).
        const found: { id: string; name: string }[] = [];
        const walk = (v: unknown): void => {
          if (Array.isArray(v)) v.forEach(walk);
          else if (v !== null && typeof v === 'object') {
            const o = v as Record<string, unknown>;
            if (o['name'] === name && typeof o['id'] === 'string')
              found.push(o as { id: string; name: string });
            Object.values(o).forEach(walk);
          }
        };
        walk(list);
        console.log(
          'QA_BLOCK',
          found[0]!.id,
          String(JSON.stringify(await call('devices.block', me, found[0]!.id))).slice(0, 300),
        );
      }
      if (stepName !== 'block') await settle();
    };

    if (stepName === 'serve') {
      // Stay enrolled and run steps from a queue folder, so a run spends one enrolment (the lane allows
      // 20 a day per account and 30 logins an hour): drop <n>.json files like {"QA_STEP":"po",...};
      // each gets <n>.ok or <n>.err beside it. A file named "stop" ends the run.
      const dir = process.env.QA_QUEUE ?? join(homedir(), 'qa-seed-queue');
      mkdirSync(dir, { recursive: true });
      const base = { ...process.env };
      while (!existsSync(join(dir, 'stop'))) {
        const next = readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .sort()[0];
        if (next === undefined) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        const file = join(dir, next);
        const job = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
        rmSync(file);
        for (const key of Object.keys(process.env))
          if (key.startsWith('QA_') && !(key in base)) delete process.env[key];
        Object.assign(process.env, job);
        try {
          // A long-lived device locks after 15 idle minutes: open the owner's session again first.
          await call('session.submitPin', me, OWNER_PIN);
          await doStep(job['QA_STEP'] ?? '');
          writeFileSync(file.replace(/\.json$/, '.ok'), 'ok\n');
        } catch (error) {
          writeFileSync(file.replace(/\.json$/, '.err'), String(error) + '\n');
        }
      }
      rmSync(join(dir, 'stop'));
    } else {
      await doStep(stepName);
    }
  }
});
