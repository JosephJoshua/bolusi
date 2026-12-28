// A question asked under an id of the device's own: it goes on without its connection, and is
// followed again or stopped by that id, by its person alone.
import { AskEvent, type AskRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { AiAbortedError, type AiGateway } from '../../../src/ai/gateway.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { asPerson, makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import { askShop, conversations, NOV30, scriptedAi, type ScriptedAi } from './asking.js';

let h: IdentityHarness;
let model: ScriptedAi;
/** The model answers once let through; stopping stops it. */
let letThrough: () => void;

beforeEach(async () => {
  model = scriptedAi();
  const waiting = new Promise<void>((resolve) => (letThrough = resolve));
  const ai: AiGateway = {
    ...model.ai,
    async run(caller, feature, request, options) {
      await new Promise<void>((resolve, reject) => {
        const stop = () => reject(new AiAbortedError());
        if (options?.signal?.aborted === true) stop();
        options?.signal?.addEventListener('abort', stop);
        void waiting.then(resolve);
      });
      return model.ai.run(caller, feature, request, options);
    },
  };
  h = await makeIdentityHarness({ deps: () => ({ ai }) });
  h.clock.set(NOV30);
});
afterEach(async () => {
  await h.close();
});

const call = async (
  token: string,
  userId: string,
  method: string,
  path: string,
  {
    body,
    signal,
    streamed = true,
  }: { body?: unknown; signal?: AbortSignal; streamed?: boolean } = {},
) =>
  h.app.request(`http://srv.test/v1/ai/ask${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(streamed ? { Accept: 'text/event-stream' } : {}),
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(signal === undefined ? {} : { signal }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const eventsOf = async (res: Response) =>
  (await res.text())
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => AskEvent.parse(JSON.parse(line.slice(5))));

const doneOf = async (res: Response): Promise<AskRes | null> => {
  const last = (await eventsOf(res)).at(-1);
  return last?.type === 'done' ? last.res : null;
};

test('goes on when its connection is lost, and is followed again, then read as it was kept', async () => {
  const { device, owner, manager } = await askShop(h);
  const askId = uuidv7();
  const lost = new AbortController();
  const first = await call(device.token, owner, 'POST', '', {
    body: { question: 'Berapa kas?', askId },
    signal: lost.signal,
  });
  const reader = first.body!.getReader();
  await reader.read();
  lost.abort();
  await reader.cancel();

  // The same question sent once more is the same question.
  const again = await call(device.token, owner, 'GET', `/${askId}`);
  const twice = await call(device.token, owner, 'POST', '', {
    body: { question: 'Berapa kas?', askId },
  });
  // Nobody else finds it, asked or kept.
  expect((await call(device.token, manager, 'GET', `/${askId}`)).status).toBe(404);
  letThrough();
  const answered = await doneOf(again);
  expect(answered).toMatchObject({ answer: 'Jawaban.', turnId: askId });
  expect(await doneOf(twice)).toEqual(answered);
  expect(model.calls).toHaveLength(1);

  const kept = await call(device.token, owner, 'GET', `/${askId}`);
  expect(kept.headers.get('Content-Type')).toContain('application/json');
  expect(await kept.json()).toEqual(answered);
  const asked = await call(device.token, owner, 'POST', '', {
    body: { question: 'Berapa kas?', askId },
  });
  expect(await asked.json()).toEqual(answered);
  expect(model.calls).toHaveLength(1);
  expect((await call(device.token, manager, 'GET', `/${askId}`)).status).toBe(404);
  expect((await call(device.token, owner, 'GET', '/bukan-id')).status).toBe(404);
});

test('stopped by its id it is never kept, also when the stop comes first', async () => {
  const { device, owner, manager } = await askShop(h);
  const askId = uuidv7();
  const res = await call(device.token, owner, 'POST', '', { body: { question: 'q', askId } });
  // Somebody else's stop does nothing to it.
  await call(device.token, manager, 'DELETE', `/${askId}`);
  const other = uuidv7();
  expect((await call(device.token, owner, 'DELETE', `/${askId}`)).status).toBe(204);
  expect((await eventsOf(res)).map((event) => event.type)).not.toContain('done');
  expect((await call(device.token, owner, 'GET', `/${askId}`)).status).toBe(404);

  await call(device.token, owner, 'DELETE', `/${other}`);
  const late = await call(device.token, owner, 'POST', '', {
    body: { question: 'q', askId: other },
  });
  expect((await eventsOf(late)).map((event) => event.type)).not.toContain('done');
  expect(model.calls).toHaveLength(0);
  const { body } = await conversations(h, device.token, owner);
  expect((body as { conversations: unknown[] }).conversations).toEqual([]);
});

test('a question that cannot be read lets go of its id', async () => {
  const { device, owner } = await askShop(h);
  const askId = uuidv7();
  const body = { question: 'q', askId, conversationId: uuidv7() };
  expect((await call(device.token, owner, 'POST', '', { body })).status).toBe(404);
  letThrough();
  const fine = await call(device.token, owner, 'POST', '', {
    body: { question: 'q', askId },
    streamed: false,
  });
  expect(await fine.json()).toMatchObject({ answer: 'Jawaban.', turnId: askId });
});

test('a person has a few questions answered at once, and no more', async () => {
  const { device, owner, manager } = await askShop(h);
  const askNew = (userId: string) =>
    call(device.token, userId, 'POST', '', { body: { question: 'q', askId: uuidv7() } });
  const running = await Promise.all([askNew(owner), askNew(owner), askNew(owner)]);
  expect(running.map((one) => one.status)).toEqual([200, 200, 200]);
  expect((await askNew(owner)).status).toBe(429);
  const other = await askNew(manager);
  letThrough();
  expect(await doneOf(other)).toMatchObject({ answer: 'Jawaban.' });
  for (const one of running) expect(await doneOf(one)).toMatchObject({ answer: 'Jawaban.' });
  expect(await doneOf(await askNew(owner))).toMatchObject({ answer: 'Jawaban.' });
});

test('sent twice at once it is answered once', async () => {
  const { device, owner } = await askShop(h);
  const body = { question: 'q', askId: uuidv7() };
  letThrough();
  const both = await Promise.all([1, 2].map(() => call(device.token, owner, 'POST', '', { body })));
  const [one, two] = await Promise.all(both.map(doneOf));
  expect(one).toMatchObject({ answer: 'Jawaban.', turnId: body.askId });
  expect(two).toEqual(one);
  expect(model.calls).toHaveLength(1);
});
