// What a guided lesson points at next (src/repair/lesson.ts).
import { describe, expect, test } from 'vitest';

import {
  inOrder,
  lessonAfter,
  outcomeOf,
  nextStep,
  type Lesson,
  type LessonControl,
  type LessonStep,
  type Saved,
} from '../src/repair/lesson.js';

const say = 'repair.practice.title' as const;
const lesson: Lesson = {
  id: 'receive',
  done: { command: 'openTicket' },
  scene: 'receive',
  as: 'counter',
  title: say,
  missed: say,
  hint: say,
  asks: say,
  intro: say,
  able: say,
  result: [],
  screens: [
    { on: 'start.receive', steps: [{ target: 'start.receive', say }] },
    {
      on: 'customer.name',
      steps: [
        { target: 'customer.name', say },
        { target: 'primary', say },
      ],
    },
    {
      on: 'condition.type.*',
      steps: [
        { target: 'condition.type.*', say },
        { target: 'primary', say },
      ],
    },
  ],
};
const control = (id: string, state: Partial<LessonControl> = {}): LessonControl => ({
  id,
  filled: false,
  ready: true,
  ...state,
});
const next = (...controls: LessonControl[]): string | undefined =>
  nextStep(lesson.screens, controls, new Set())?.control.id;
const oneScreen = (...steps: LessonStep[]): Lesson => ({
  ...lesson,
  screens: [{ on: 'primary', steps }],
});

describe('nextStep', () => {
  test('points at the first thing not answered, then at the button', () => {
    expect(next(control('customer.name'), control('primary'))).toBe('customer.name');
    expect(next(control('customer.name', { filled: true }), control('primary'))).toBe('primary');
  });

  test('follows the furthest screen shown while an earlier one stays mounted under it', () => {
    expect(next(control('start.receive'), control('customer.name'))).toBe('customer.name');
  });

  test('goes back with the person', () => {
    expect(next(control('customer.name'), control('primary'))).toBe('customer.name');
    expect(next(control('start.receive'))).toBe('start.receive');
  });

  test('takes any answer of a set, and points at the first while there is none', () => {
    const types = [control('condition.type.a'), control('condition.type.b')];
    expect(next(...types, control('primary'))).toBe('condition.type.a');
    expect(next(types[0]!, control('condition.type.b', { filled: true }), control('primary'))).toBe(
      'primary',
    );
  });

  test('points at nothing that cannot be pressed, nor off the lesson', () => {
    expect(
      next(control('customer.name', { filled: true }), control('primary', { ready: false })),
    ).toBe(undefined);
    expect(next(control('elsewhere'))).toBe(undefined);
  });

  test('asks for every one of a set that wants them all', () => {
    const photos = oneScreen({ target: 'slot.*', each: true, say }, { target: 'primary', say });
    const at = (...filled: boolean[]) =>
      nextStep(
        photos.screens,
        [...filled.map((one, i) => control(`slot.${i}`, { filled: one })), control('primary')],
        new Set(),
      )?.control.id;
    expect(at(true, false)).toBe('slot.1');
    expect(at(true, true)).toBe('primary');
  });

  test('stays on a step to read, at the answer picked, until it was read', () => {
    const look: LessonStep = { target: 'ready.*', look: true, say };
    const reading = oneScreen(look, { target: 'primary', say });
    const shown = [control('ready.a'), control('ready.b', { filled: true }), control('primary')];
    expect(nextStep(reading.screens, shown, new Set())?.control.id).toBe('ready.b');
    expect(nextStep(reading.screens, shown, new Set([look]))?.control.id).toBe('primary');
  });

  test('of several places to answer, points at the first there is and takes either', () => {
    const either = oneScreen({ target: ['hint', 'chip'], say }, { target: 'primary', say });
    const at = (...controls: LessonControl[]) =>
      nextStep(either.screens, [...controls, control('primary')], new Set())?.control.id;
    expect(at(control('chip'), control('hint'))).toBe('hint');
    expect(at(control('chip'))).toBe('chip');
    expect(at(control('chip', { filled: true }), control('hint'))).toBe('primary');
  });
});

test('an answer the step names is asked for until it is that one', () => {
  const exact: Lesson = {
    ...lesson,
    screens: [
      {
        on: 'qty',
        steps: [
          { target: 'qty', is: '5', say },
          { target: 'primary', say },
        ],
      },
    ],
  };
  const at = (value: string) =>
    nextStep(
      exact.screens,
      [control('qty', { filled: true, value }), control('primary')],
      new Set(),
    )?.step.target;
  expect(at('4')).toBe('qty');
  expect(at('5')).toBe('primary');
  // Some money fields show their "Rp" as part of the answer.
  expect(at('Rp\u00a05')).toBe('primary');
});

test('a save with another answer is not praised: it is done over, here or from the start', () => {
  const decide = { done: { command: ['approveRequest', 'rejectRequest'] } };
  expect(outcomeOf(decide, 'rejectRequest', {})).toBe('done');
  expect(outcomeOf(decide, 'openTicket', {})).toBeNull();
  const when = ({ qty }: Readonly<Record<string, unknown>>) => qty === 1;
  const once = { done: { command: 'receiveOrder', when } };
  expect(outcomeOf(once, 'receiveOrder', { qty: 1 })).toBe('done');
  expect(outcomeOf(once, 'receiveOrder', { qty: 2 })).toBe('missed');
  const again = { done: { command: 'moveCash', when, retry: ({ kept }: Saved) => kept !== true } };
  expect(outcomeOf(again, 'moveCash', { qty: 2 })).toBeNull();
  expect(outcomeOf(again, 'moveCash', { qty: 2, kept: true })).toBe('missed');
});

test('the way through goes part by part, each in the order of the work', () => {
  const ids = ['closeKas', 'handover', 'clock', 'receive', 'sell'] as const;
  const lessons = ids.map((id) => ({ ...lesson, id }));
  expect(inOrder(lessons, ['open', 'repair', 'sell']).map(({ id }) => id)).toEqual([
    'clock',
    'receive',
    'handover',
    'sell',
    'closeKas',
  ]);
});

test('after a lesson comes the first one not done, what was passed over too', () => {
  const [clock, receive, sell] = (['clock', 'receive', 'sell'] as const).map((id) => ({
    ...lesson,
    id,
  }));
  const lessons = [clock!, receive!, sell!];
  expect(lessonAfter(clock!, lessons, new Set(['clock']))).toBe(receive);
  expect(lessonAfter(clock!, lessons, new Set(['clock', 'receive']))).toBe(sell);
  expect(lessonAfter(sell!, lessons, new Set(['receive', 'sell']))).toBe(clock);
  expect(lessonAfter(sell!, lessons, new Set(['clock', 'receive', 'sell']))).toBeNull();
});
