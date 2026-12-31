/** The lessons of Latihan on the phone, as steps over the controls of the real screens. */
import { AUTH_PERMISSION, PLATFORM_PERMISSION } from '@bolusi/core';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { CASH_ACCOUNT, MONEY_PERMISSION } from '../money/constants.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';
import { REPAIR_PERMISSION } from './constants.js';
import { opensAttention } from './flows.js';
import type { RepairKey } from './i18n.js';
import {
  forOwnPhone,
  inOrder,
  LESSON_READ,
  type Lesson,
  type LessonScreen,
  type LessonStage,
  type LessonStep,
} from './lesson.js';
import { PRACTICE_CHAT_WITH } from './practice-chat.js';
import type { PracticeStart, StartTask } from './start.js';

const INTAKE = 'repair.intake';
const NEXT = `${INTAKE}.primary`;

/** One thing to press that leads to the next screen. */
const press = (target: string, say: RepairKey): LessonScreen => ({
  on: target,
  steps: [{ target, say }],
});

/** A slip printed, and then what is done with it and the phone, on the servisan just saved. */
const slip = (
  print: RepairKey,
  given: { readonly phone: readonly LessonStep[]; readonly desk: readonly LessonStep[] },
): readonly LessonStage[] => [
  {
    command: 'recordSlipPrinted',
    screens: [press('repair.print.primary', print)],
    desk: [press('repair.desk.print.submit', print)],
  },
  {
    command: null,
    screens: [{ on: 'repair.ticket.who', steps: given.phone }],
    desk: [{ on: 'repair.desk.ticket.customer', steps: given.desk }],
  },
];

/** Whether a saved list has a line that holds these answers. */
function has(lines: unknown, answers: Readonly<Record<string, unknown>>): boolean {
  return (lines as readonly Readonly<Record<string, unknown>>[]).some((line) =>
    Object.entries(answers).every(([name, value]) => line[name] === value),
  );
}

const receive: Lesson = {
  id: 'receive',
  done: {
    command: 'openTicket',
    when: ({ grades }) => (grades as Readonly<Record<string, string>>)['screen'] === 'original',
  },
  scene: 'receive',
  as: 'counter',
  title: 'repair.start.receive',
  hint: 'repair.start.receiveHint',
  asks: 'repair.lesson.receive.asks',
  intro: 'repair.lesson.receive.intro',
  able: 'repair.lesson.receive.able',
  result: [
    ({ device }) => {
      const { brand, model } = device as { readonly brand: string; readonly model: string };
      return `${brand} ${model}`;
    },
    ({ customer }) => (customer as { readonly name: string }).name,
    'repair.lesson.receive.resultWork',
  ],
  missed: 'repair.lesson.receive.missed',
  then: slip('repair.lesson.receive.print', {
    phone: [
      { target: 'repair.ticket.who', look: true, say: 'repair.lesson.receive.slip' },
      { target: 'repair.ticket.title', look: true, say: 'repair.lesson.receive.shelf' },
    ],
    desk: [
      { target: 'repair.desk.ticket.customer', look: true, say: 'repair.lesson.receive.slip' },
      { target: 'repair.desk.ticket.number', look: true, say: 'repair.lesson.receive.shelf' },
    ],
  }),
  screens: [
    {
      on: 'repair.start.receive',
      steps: [{ target: 'repair.start.receive', say: 'repair.lesson.receive.open' }],
    },
    {
      on: `${INTAKE}.customer.name`,
      steps: [
        { target: `${INTAKE}.customer.name`, say: 'repair.lesson.receive.name' },
        { target: `${INTAKE}.customer.phone`, say: 'repair.lesson.receive.phone' },
        { target: NEXT, say: 'repair.lesson.receive.next' },
      ],
    },
    {
      on: `${INTAKE}.device.model`,
      steps: [
        { target: `${INTAKE}.device.model`, say: 'repair.lesson.receive.model' },
        { target: `${INTAKE}.device.model.*`, say: 'repair.lesson.receive.pickModel' },
        { target: `${INTAKE}.device.brand`, say: 'repair.lesson.receive.brand' },
        { target: NEXT, say: 'repair.lesson.receive.next' },
      ],
    },
    {
      on: `${INTAKE}.condition.complaint`,
      steps: [
        { target: `${INTAKE}.condition.complaint`, say: 'repair.lesson.receive.complaint' },
        {
          // Suggested from past servisan, or picked from the store's own list.
          target: [`${INTAKE}.condition.hint.*`, `${INTAKE}.condition.repairType.*`],
          say: 'repair.lesson.receive.repair',
        },
        {
          target: `${INTAKE}.condition.grade.screen.pick.original`,
          say: 'repair.lesson.receive.grade',
        },
        { target: NEXT, say: 'repair.lesson.receive.next' },
      ],
    },
    {
      on: `${INTAKE}.photos.slot.*`,
      steps: [
        { target: `${INTAKE}.photos.slot.*`, each: true, say: 'repair.lesson.receive.photo' },
        { target: NEXT, say: 'repair.lesson.receive.photosDone' },
      ],
    },
    {
      on: `${INTAKE}.price.downPaymentInput`,
      steps: [
        { target: `${INTAKE}.price.description.0`, say: 'repair.lesson.receive.what' },
        { target: `${INTAKE}.price.amount.0`, say: 'repair.lesson.receive.price' },
        { target: `${INTAKE}.price.toPay`, look: true, say: 'repair.lesson.receive.tellPrice' },
        { target: `${INTAKE}.price.ready.*`, look: true, say: 'repair.lesson.receive.ready' },
        { target: NEXT, say: 'repair.lesson.receive.next' },
      ],
    },
    {
      on: `${INTAKE}.review.edit.*`,
      steps: [
        { target: `${INTAKE}.review.phone`, look: true, say: 'repair.lesson.receive.checkPhone' },
        { target: `${INTAKE}.review.toPay`, look: true, say: 'repair.lesson.receive.checkPrice' },
        { target: NEXT, say: 'repair.lesson.receive.save' },
      ],
    },
  ],
};

/** Paying cash, from picking Tunai to the change, on any page that takes money. */
const cash = (
  pay: string,
  say: {
    readonly is: string;
    readonly pick: RepairKey;
    readonly given: RepairKey;
    readonly change: RepairKey;
  },
): readonly LessonStep[] => [
  { target: `${pay}.line0.method.cash`, say: say.pick },
  { target: `${pay}.line0.tendered`, is: say.is, say: say.given },
  { target: `${pay}.line0.changeRow`, look: true, say: say.change },
];

const handover: Lesson = {
  id: 'handover',
  done: { command: 'returnDevice' },
  scene: 'handover',
  as: 'counter',
  title: 'repair.start.handover',
  hint: 'repair.start.handoverHint',
  asks: 'repair.lesson.handover.asks',
  intro: 'repair.lesson.handover.intro',
  able: 'repair.lesson.handover.able',
  result: [
    'repair.lesson.handover.resultPhone',
    'repair.lesson.handover.resultWho',
    'repair.lesson.handover.resultWork',
  ],
  missed: 'repair.practice.missedHint',
  then: slip('repair.lesson.handover.print', {
    phone: [{ target: 'repair.ticket.who', look: true, say: 'repair.lesson.handover.slip' }],
    desk: [
      { target: 'repair.desk.ticket.customer', look: true, say: 'repair.lesson.handover.slip' },
    ],
  }),
  screens: [
    {
      on: 'repair.start.handover',
      steps: [{ target: 'repair.start.handover', say: 'repair.lesson.handover.open' }],
    },
    {
      on: 'repair.board.row.*',
      // Markus Yikwa's phone in the made-up store.
      steps: [
        { target: 'repair.board.search', is: '0006', say: 'repair.lesson.handover.number' },
        { target: 'repair.board.row.t-7', say: 'repair.lesson.handover.pick' },
      ],
    },
    {
      on: 'repair.ticket.action.handover',
      steps: [{ target: 'repair.ticket.action.handover', say: 'repair.lesson.handover.start' }],
    },
    {
      on: 'repair.handover.check.*',
      steps: [
        {
          target: 'repair.handover.check.check.customerTried',
          say: 'repair.lesson.handover.tried',
        },
        { target: 'repair.handover.check.check.repairWorks', say: 'repair.lesson.handover.works' },
        {
          target: 'repair.handover.check.accessory.charger',
          say: 'repair.lesson.handover.charger',
        },
        { target: 'repair.handover.check.accessory.case', say: 'repair.lesson.handover.case' },
        ...cash('repair.handover.pay', {
          is: '250.000',
          pick: 'repair.lesson.handover.cash',
          given: 'repair.lesson.handover.given',
          change: 'repair.lesson.handover.change',
        }),
        { target: 'repair.handover.photo', say: 'repair.lesson.handover.photo' },
        { target: 'repair.handover.signature', say: 'repair.lesson.handover.sign' },
        { target: 'repair.handover.primary', say: 'repair.lesson.handover.give' },
      ],
    },
  ],
};

const sell: Lesson = {
  id: 'sell',
  done: {
    command: 'recordSale',
    when: ({ lines, payments }) =>
      (lines as readonly unknown[]).length === 1 &&
      has(lines, { itemId: 'item-demo-titip-kabel', qty: 1 }) &&
      has(payments, { tendered: 50_000 }),
  },
  scene: 'sell',
  as: 'counter',
  title: 'repair.start.sell',
  hint: 'repair.start.sellHint',
  asks: 'repair.lesson.sell.asks',
  intro: 'repair.lesson.sell.intro',
  able: 'repair.lesson.sell.able',
  result: [
    'repair.lesson.sell.resultItem',
    'repair.lesson.sell.resultPaid',
    'repair.lesson.sell.resultChange',
  ],
  missed: 'repair.lesson.sell.missed',
  then: [
    {
      command: 'print',
      screens: [press('sales.sell.done.print', 'repair.lesson.sell.print')],
      desk: [press('sales.desk.sell.cart.print', 'repair.lesson.sell.print')],
    },
    {
      command: null,
      screens: [
        {
          on: 'sales.sell.done.print',
          steps: [
            { target: 'sales.sell.done.print', look: true, say: 'repair.lesson.sell.receipt' },
          ],
        },
      ],
      desk: [
        {
          on: 'sales.desk.sell.cart.print',
          steps: [
            { target: 'sales.desk.sell.cart.print', look: true, say: 'repair.lesson.sell.receipt' },
          ],
        },
      ],
    },
  ],
  screens: [
    {
      on: 'repair.start.sell',
      steps: [{ target: 'repair.start.sell', say: 'repair.lesson.sell.open' }],
    },
    {
      on: 'sales.sell.search',
      steps: [
        { target: 'sales.sell.search', say: 'repair.lesson.sell.search' },
        { target: 'sales.sell.row.item-demo-titip-kabel', say: 'repair.lesson.sell.add' },
        { target: 'sales.sell.cart.pay', say: 'repair.lesson.sell.pay' },
      ],
    },
    {
      on: 'sales.sell.checkout.pay.line0.method.*',
      steps: [
        ...cash('sales.sell.checkout.pay', {
          is: '50.000',
          pick: 'repair.lesson.sell.cash',
          given: 'repair.lesson.sell.given',
          change: 'repair.lesson.sell.change',
        }),
        { target: 'sales.sell.checkout.primary', say: 'repair.lesson.sell.save' },
      ],
    },
  ],
};

const closeKas: Lesson = {
  id: 'closeKas',
  // The first check is saved too; one that is off is counted again, or saved off with its reason.
  done: {
    command: 'countCash',
    retry: ({ note }) => note === '',
    when: ({ counted, expectedSeen }) => counted === expectedSeen,
  },
  scene: 'count',
  as: 'counter',
  title: 'repair.start.closeKas',
  hint: 'repair.start.closeKasHint',
  asks: 'repair.lesson.closeKas.asks',
  intro: 'repair.lesson.closeKas.intro',
  able: 'repair.lesson.closeKas.able',
  result: ['repair.lesson.closeKas.resultSum', 'repair.lesson.closeKas.resultOutcome'],
  missed: 'repair.lesson.closeKas.missed',
  screens: [
    {
      on: 'repair.start.closeKas',
      steps: [{ target: 'repair.start.closeKas', say: 'repair.lesson.closeKas.open' }],
    },
    {
      on: 'money.count.counted',
      steps: [
        { target: 'money.count.counted', say: 'repair.lesson.closeKas.count' },
        { target: 'money.count.primary', say: 'repair.lesson.closeKas.check' },
      ],
    },
    {
      on: 'money.count.checked',
      steps: [
        { target: 'money.count.recount', say: 'repair.lesson.closeKas.recount' },
        { target: 'money.count.primary', say: 'repair.lesson.closeKas.save' },
      ],
    },
  ],
};

const take: Lesson = {
  id: 'take',
  done: { command: 'startWork' },
  scene: 'photograph',
  as: 'technician',
  title: 'repair.lesson.take.title',
  hint: 'repair.lesson.take.hint',
  asks: 'repair.lesson.take.asks',
  intro: 'repair.lesson.take.intro',
  able: 'repair.lesson.take.able',
  result: ['repair.lesson.take.resultPhone', 'repair.lesson.take.resultState'],
  missed: 'repair.practice.missedHint',
  screens: [
    {
      on: 'repair.start.take',
      steps: [{ target: 'repair.start.take', say: 'repair.lesson.take.open' }],
    },
    {
      on: 'repair.ticket.action.start',
      steps: [
        { target: 'repair.ticket.complaint', look: true, say: 'repair.lesson.take.read' },
        { target: 'repair.ticket.action.start', say: 'repair.lesson.take.start' },
      ],
    },
    {
      on: 'repair.work.before.take',
      steps: [
        // One photo is enough, and with it the button wakes.
        { target: 'repair.work.before.primary', say: 'repair.lesson.take.begin' },
        { target: 'repair.work.before.take', say: 'repair.lesson.take.photo' },
      ],
    },
  ],
};

/** The servisan being worked on, opened from Mulai. */
const OPEN_WORK: LessonScreen = {
  on: 'repair.start.now.open',
  steps: [{ target: 'repair.start.now.open', say: 'repair.lesson.finish.open' }],
};

const finish: Lesson = {
  id: 'finish',
  done: { command: 'markRepaired' },
  scene: 'mended',
  as: 'technician',
  title: 'repair.lesson.finish.title',
  hint: 'repair.lesson.finish.hint',
  asks: 'repair.lesson.finish.asks',
  intro: 'repair.lesson.finish.intro',
  able: 'repair.lesson.finish.able',
  result: ['repair.lesson.finish.resultPhone', 'repair.lesson.finish.resultState'],
  missed: 'repair.practice.missedHint',
  then: [
    {
      command: null,
      screens: [
        {
          on: 'repair.ticket.who',
          steps: [{ target: 'repair.ticket.title', look: true, say: 'repair.lesson.finish.shelf' }],
        },
      ],
      desk: [
        {
          on: 'repair.desk.ticket.customer',
          steps: [
            { target: 'repair.desk.ticket.number', look: true, say: 'repair.lesson.finish.shelf' },
          ],
        },
      ],
    },
  ],
  screens: [
    OPEN_WORK,
    {
      on: 'repair.ticket.action.markRepaired',
      steps: [
        { target: 'repair.ticket.complaint', look: true, say: 'repair.lesson.finish.tryIt' },
        { target: 'repair.ticket.action.markRepaired', say: 'repair.lesson.finish.finish' },
      ],
    },
    {
      on: 'repair.work.after.take',
      steps: [
        { target: 'repair.work.after.primary', say: 'repair.lesson.finish.done' },
        { target: 'repair.work.after.take', say: 'repair.lesson.finish.photo' },
      ],
    },
  ],
};

const decide: Lesson = {
  id: 'decide',
  done: { command: ['approveRequest', 'rejectRequest'] },
  scene: 'approve',
  as: 'manager',
  title: 'repair.lesson.decide.title',
  hint: 'repair.lesson.decide.hint',
  asks: 'repair.lesson.decide.asks',
  intro: 'repair.lesson.decide.intro',
  able: 'repair.lesson.decide.able',
  result: ['repair.lesson.decide.resultWhat', 'repair.lesson.decide.resultDone'],
  missed: 'repair.practice.missedHint',
  screens: [
    {
      on: 'attention.request.ap-1',
      steps: [{ target: 'attention.request.ap-1', say: 'repair.lesson.decide.open' }],
    },
    {
      on: 'repair.ticket.approval.primary',
      steps: [
        { target: 'repair.ticket.approval.why', look: true, say: 'repair.lesson.decide.reason' },
        {
          target: 'repair.ticket.approval.primary',
          or: 'repair.ticket.approval.reject',
          say: 'repair.lesson.decide.choose',
        },
      ],
    },
  ],
};

const cost: Lesson = {
  id: 'cost',
  done: {
    command: 'moveCash',
    // Another kind or sum is on the books too, and the right one can still be written.
    retry: () => true,
    when: ({ kind, amount, receipt }) =>
      kind === 'expense' && amount === 50_000 && receipt !== null,
  },
  scene: 'spend',
  as: 'counter',
  title: 'repair.lesson.cost.title',
  hint: 'repair.lesson.cost.hint',
  asks: 'repair.lesson.cost.asks',
  intro: 'repair.lesson.cost.intro',
  able: 'repair.lesson.cost.able',
  result: [
    'repair.lesson.cost.resultSum',
    'repair.lesson.cost.resultWhat',
    'repair.lesson.cost.resultNota',
  ],
  missed: 'repair.practice.missedHint',
  screens: [
    { on: 'shell-tabs.kas', steps: [{ target: 'shell-tabs.kas', say: 'repair.lesson.cost.tab' }] },
    { on: 'money.kas.move', steps: [{ target: 'money.kas.move', say: 'repair.lesson.cost.open' }] },
    {
      on: 'money.move.amount',
      steps: [
        { target: 'money.move.amount', is: '50.000', say: 'repair.lesson.cost.amount' },
        { target: 'money.move.reason', say: 'repair.lesson.cost.reason' },
        { target: 'money.move.kind.expense', say: 'repair.lesson.cost.kind' },
        { target: 'money.move.category.utilities', say: 'repair.lesson.cost.category' },
        { target: 'money.move.receipt', say: 'repair.lesson.cost.nota' },
        { target: 'money.move.primary', say: 'repair.lesson.cost.save' },
      ],
    },
  ],
};

const arrive: Lesson = {
  id: 'arrive',
  done: {
    command: 'receiveOrder',
    when: ({ lines }) => has(lines, { itemId: 'item-40', qty: 1, unitCost: 90_000 }),
  },
  scene: 'delivery',
  as: 'owner',
  title: 'repair.lesson.arrive.title',
  hint: 'repair.lesson.arrive.hint',
  asks: 'repair.lesson.arrive.asks',
  intro: 'repair.lesson.arrive.intro',
  able: 'repair.lesson.arrive.able',
  result: [
    'repair.lesson.arrive.resultItem',
    'repair.lesson.arrive.resultStock',
    'repair.lesson.arrive.resultRest',
  ],
  missed: 'repair.lesson.arrive.missed',
  screens: [
    {
      on: 'shell-tabs.items',
      steps: [{ target: 'shell-tabs.items', say: 'repair.lesson.arrive.tab' }],
    },
    {
      on: 'items.sections.orders',
      steps: [{ target: 'items.sections.orders', say: 'repair.lesson.arrive.orders' }],
    },
    {
      on: 'purchasing.orders.row.*',
      steps: [{ target: 'purchasing.orders.row.po-5', say: 'repair.lesson.arrive.pick' }],
    },
    {
      on: 'purchasing.order.receive',
      steps: [{ target: 'purchasing.order.receive', say: 'repair.lesson.arrive.open' }],
    },
    {
      on: 'purchasing.receive.primary',
      steps: [
        {
          target: 'purchasing.receive.line.item-40.qty.decrease',
          atMost: 1,
          say: 'repair.lesson.arrive.fewer',
        },
        {
          target: 'purchasing.receive.line.item-40.qty.increase',
          atLeast: 1,
          say: 'repair.lesson.arrive.more',
        },
        {
          target: 'purchasing.receive.line.item-40.price',
          is: '90.000',
          say: 'repair.lesson.arrive.price',
        },
        { target: 'purchasing.receive.primary', say: 'repair.lesson.arrive.save' },
      ],
    },
  ],
};

/** For whoever counts a delivery in without its prices: only who buys is asked what a piece cost. */
const arriveUnpriced: Lesson = {
  ...arrive,
  done: { ...arrive.done, when: ({ lines }) => has(lines, { itemId: 'item-40', qty: 1 }) },
};

const count: Lesson = {
  id: 'count',
  done: {
    command: 'countOpname',
    when: ({ counts }) => has(counts, { itemId: 'item-16', counted: 2 }),
  },
  scene: 'shelf',
  as: 'manager',
  title: 'repair.lesson.count.title',
  hint: 'repair.lesson.count.hint',
  asks: 'repair.lesson.count.asks',
  intro: 'repair.lesson.count.intro',
  able: 'repair.lesson.count.able',
  result: ['repair.lesson.count.resultItem', 'repair.lesson.count.resultQty'],
  missed: 'repair.lesson.count.missed',
  screens: [
    {
      on: 'shell-tabs.items',
      steps: [{ target: 'shell-tabs.items', say: 'repair.lesson.count.tab' }],
    },
    {
      on: 'items.sections.opname',
      steps: [{ target: 'items.sections.opname', say: 'repair.lesson.count.opname' }],
    },
    {
      on: 'inventory.opname.row.*',
      steps: [{ target: 'inventory.opname.row.opname-open', say: 'repair.lesson.count.pick' }],
    },
    {
      on: 'inventory.opname.detail.count',
      steps: [{ target: 'inventory.opname.detail.count', say: 'repair.lesson.count.sheet' }],
    },
    {
      on: 'inventory.opname.count.line.*',
      steps: [{ target: 'inventory.opname.count.line.item-16', say: 'repair.lesson.count.item' }],
    },
    {
      on: 'inventory.opname.countPart.qty',
      steps: [
        {
          target: 'inventory.opname.countPart.qty.increase',
          atLeast: 2,
          say: 'repair.lesson.count.qty',
        },
        {
          target: 'inventory.opname.countPart.qty.decrease',
          atMost: 2,
          say: 'repair.lesson.count.fewer',
        },
        { target: 'inventory.opname.countPart.primary', say: 'repair.lesson.count.save' },
      ],
    },
  ],
};

const order: Lesson = {
  id: 'order',
  // Ordered only once the supplier has the message.
  done: { command: 'message' },
  scene: 'request',
  as: 'owner',
  title: 'repair.lesson.order.title',
  hint: 'repair.lesson.order.hint',
  asks: 'repair.lesson.order.asks',
  intro: 'repair.lesson.order.intro',
  able: 'repair.lesson.order.able',
  result: [
    'repair.lesson.order.resultItem',
    'repair.lesson.order.resultFrom',
    'repair.lesson.order.resultSent',
  ],
  missed: 'repair.practice.missedHint',
  screens: [
    {
      on: 'shell-tabs.items',
      steps: [{ target: 'shell-tabs.items', say: 'repair.lesson.order.tab' }],
    },
    {
      on: 'items.sections.orders',
      steps: [{ target: 'items.sections.orders', say: 'repair.lesson.order.orders' }],
    },
    {
      on: 'purchasing.orders.new',
      steps: [{ target: 'purchasing.orders.new', say: 'repair.lesson.order.open' }],
    },
    {
      on: 'purchasing.form.addPart',
      steps: [
        { target: 'purchasing.form.supplier.open', say: 'repair.lesson.order.supplier' },
        {
          target: 'purchasing.form.line.item-42.qty.increase',
          atLeast: 5,
          say: 'repair.lesson.order.qty',
        },
        {
          target: 'purchasing.form.line.item-42.qty.decrease',
          atMost: 5,
          say: 'repair.lesson.order.fewer',
        },
        { target: 'purchasing.form.primary', say: 'repair.lesson.order.place' },
        { target: 'purchasing.form.addPart', say: 'repair.lesson.order.add' },
      ],
    },
    {
      on: 'purchasing.supplierPick.*',
      steps: [{ target: 'purchasing.supplierPick.sup-1', say: 'repair.lesson.order.pickSupplier' }],
    },
    {
      on: 'purchasing.pick.search',
      steps: [
        { target: 'purchasing.pick.search', say: 'repair.lesson.order.search' },
        { target: 'purchasing.pick.choice.item-42', say: 'repair.lesson.order.pickItem' },
      ],
    },
    {
      on: 'purchasing.order.sendPrimary',
      steps: [{ target: 'purchasing.order.sendPrimary', say: 'repair.lesson.order.send' }],
    },
  ],
};

const part: Lesson = {
  id: 'part',
  done: {
    command: 'takePart',
    when: ({ itemId, qty }) => itemId === 'item-20' && qty === 1,
  },
  scene: 'shelf',
  as: 'technician',
  title: 'repair.lesson.part.title',
  hint: 'repair.lesson.part.hint',
  asks: 'repair.lesson.part.asks',
  intro: 'repair.lesson.part.intro',
  able: 'repair.lesson.part.able',
  result: ['repair.lesson.part.resultItem', 'repair.lesson.part.resultStock'],
  missed: 'repair.lesson.part.missed',
  screens: [
    OPEN_WORK,
    {
      on: 'repair.ticket.parts.take',
      steps: [{ target: 'repair.ticket.parts.take', say: 'repair.lesson.part.take' }],
    },
    {
      on: 'inventory.take.primary',
      steps: [
        { target: 'inventory.take.choice.item-20', say: 'repair.lesson.part.pick' },
        { target: 'inventory.take.qty.decrease', atMost: 1, say: 'repair.lesson.part.fewer' },
        { target: 'inventory.take.primary', say: 'repair.lesson.part.save' },
      ],
    },
  ],
};

const wait: Lesson = {
  id: 'wait',
  done: {
    command: 'markWaitingForParts',
    when: ({ part: awaited }) =>
      (awaited as { readonly itemId: string } | null)?.itemId === 'item-demo-baterai-a57',
  },
  scene: 'request',
  as: 'technician',
  title: 'repair.lesson.wait.title',
  hint: 'repair.lesson.wait.hint',
  asks: 'repair.lesson.wait.asks',
  intro: 'repair.lesson.wait.intro',
  able: 'repair.lesson.wait.able',
  result: ['repair.lesson.wait.resultPhone', 'repair.lesson.wait.resultState'],
  missed: 'repair.lesson.wait.missed',
  screens: [
    OPEN_WORK,
    {
      on: 'repair.ticket.more.open',
      steps: [{ target: 'repair.ticket.more.open', say: 'repair.lesson.wait.more' }],
    },
    {
      on: 'repair.ticket.action.waitForParts',
      steps: [{ target: 'repair.ticket.action.waitForParts', say: 'repair.lesson.wait.open' }],
    },
    {
      on: 'repair.note.waitForParts.primary',
      steps: [
        { target: 'repair.note.waitForParts.part.pick', say: 'repair.lesson.wait.pick' },
        { target: 'repair.note.waitForParts.primary', say: 'repair.lesson.wait.open' },
      ],
    },
    press('repair.note.waitForParts.pick.choice.item-demo-baterai-a57', 'repair.lesson.wait.part'),
  ],
};

const price: Lesson = {
  id: 'price',
  done: { command: 'proposeQuoteChange', when: ({ amount }) => amount === 75_000 },
  scene: 'request',
  as: 'technician',
  title: 'repair.lesson.price.title',
  hint: 'repair.lesson.price.hint',
  asks: 'repair.lesson.price.asks',
  intro: 'repair.lesson.price.intro',
  able: 'repair.lesson.price.able',
  result: ['repair.lesson.price.resultWhat', 'repair.lesson.price.resultState'],
  missed: 'repair.lesson.price.missed',
  screens: [
    OPEN_WORK,
    {
      on: 'repair.ticket.action.proposePrice',
      steps: [{ target: 'repair.ticket.action.proposePrice', say: 'repair.lesson.price.open' }],
    },
    {
      on: 'repair.price.propose.primary',
      steps: [
        { target: 'repair.price.propose.description', say: 'repair.lesson.price.what' },
        { target: 'repair.price.propose.amount', is: '75.000', say: 'repair.lesson.price.amount' },
        { target: 'repair.price.propose.reason', say: 'repair.lesson.price.reason' },
        { target: 'repair.price.propose.primary', say: 'repair.lesson.price.open' },
      ],
    },
  ],
};

const send: Lesson = {
  id: 'send',
  done: {
    command: 'sendTransfer',
    when: ({ toStoreId, lines }) =>
      toStoreId === 'store-jayapura' &&
      (lines as readonly unknown[]).length === 1 &&
      has(lines, { itemId: 'item-42', qty: 3 }),
  },
  scene: 'delivery',
  as: 'owner',
  title: 'repair.lesson.send.title',
  hint: 'repair.lesson.send.hint',
  asks: 'repair.lesson.send.asks',
  intro: 'repair.lesson.send.intro',
  able: 'repair.lesson.send.able',
  result: ['repair.lesson.send.resultItem', 'repair.lesson.send.resultWhere'],
  missed: 'repair.lesson.send.missed',
  screens: [
    {
      on: 'shell-tabs.items',
      steps: [{ target: 'shell-tabs.items', say: 'repair.lesson.arrive.tab' }],
    },
    {
      on: 'items.sections.transfers',
      steps: [{ target: 'items.sections.transfers', say: 'repair.lesson.send.transfers' }],
    },
    {
      on: 'inventory.transfers.new',
      steps: [{ target: 'inventory.transfers.new', say: 'repair.lesson.send.open' }],
    },
    {
      on: 'inventory.send.addPart',
      steps: [
        { target: 'inventory.send.store.store-jayapura', say: 'repair.lesson.send.store' },
        {
          target: 'inventory.send.line.item-42.qty.increase',
          atLeast: 3,
          say: 'repair.lesson.send.qty',
        },
        {
          target: 'inventory.send.line.item-42.qty.decrease',
          atMost: 3,
          say: 'repair.lesson.send.fewer',
        },
        { target: 'inventory.send.primary', say: 'repair.lesson.send.save' },
        { target: 'inventory.send.addPart', say: 'repair.lesson.order.add' },
      ],
    },
    {
      on: 'inventory.send.pick.search',
      steps: [
        { target: 'inventory.send.pick.search', say: 'repair.lesson.order.search' },
        { target: 'inventory.send.pick.choice.item-42', say: 'repair.lesson.order.pickItem' },
      ],
    },
  ],
};

const unpack: Lesson = {
  id: 'unpack',
  done: {
    command: 'receiveTransfer',
    when: ({ lines }) =>
      has(lines, { itemId: 'item-1', qty: 2 }) && has(lines, { itemId: 'item-22', qty: 4 }),
  },
  scene: 'delivery',
  as: 'owner',
  title: 'repair.lesson.unpack.title',
  hint: 'repair.lesson.unpack.hint',
  asks: 'repair.lesson.unpack.asks',
  intro: 'repair.lesson.arrive.intro',
  able: 'repair.lesson.unpack.able',
  result: [
    'repair.lesson.unpack.resultScreens',
    'repair.lesson.unpack.resultItem',
    'repair.lesson.unpack.resultRest',
  ],
  missed: 'repair.lesson.unpack.missed',
  screens: [
    {
      on: 'shell-tabs.items',
      steps: [{ target: 'shell-tabs.items', say: 'repair.lesson.arrive.tab' }],
    },
    {
      on: 'items.sections.transfers',
      steps: [{ target: 'items.sections.transfers', say: 'repair.lesson.send.transfers' }],
    },
    {
      on: 'inventory.transfers.row.*',
      steps: [{ target: 'inventory.transfers.row.tr-incoming', say: 'repair.lesson.unpack.pick' }],
    },
    {
      on: 'inventory.transfer.receive',
      steps: [{ target: 'inventory.transfer.receive', say: 'repair.lesson.arrive.open' }],
    },
    {
      on: 'inventory.receiveTransfer.primary',
      steps: [
        {
          target: 'inventory.receiveTransfer.line.item-1.qty',
          look: true,
          say: 'repair.lesson.unpack.first',
        },
        {
          target: 'inventory.receiveTransfer.line.item-22.qty.decrease',
          atMost: 4,
          say: 'repair.lesson.unpack.fewer',
        },
        {
          target: 'inventory.receiveTransfer.line.item-22.qty.increase',
          atLeast: 4,
          say: 'repair.lesson.unpack.more',
        },
        { target: 'inventory.receiveTransfer.primary', say: 'repair.lesson.unpack.save' },
      ],
    },
  ],
};

/** Tim, from the face at the top. */
const OPEN_TEAM: readonly LessonScreen[] = [
  press('ui.avatarButton', 'repair.lesson.clock.menu'),
  press('account-menu-team', 'repair.lesson.leave.team'),
];

/** Tim's Karyawan section, with the colleagues' pages. */
const OPEN_STAFF: readonly LessonScreen[] = [
  press('team.sections.staff', 'repair.lesson.hire.staff'),
];

const clock: Lesson = {
  id: 'clock',
  done: { command: 'clock', when: ({ kind }) => kind === 'in' },
  scene: 'clock',
  as: 'counter',
  title: 'repair.lesson.clock.title',
  hint: 'repair.lesson.clock.hint',
  asks: 'repair.lesson.clock.asks',
  intro: 'repair.lesson.clock.intro',
  able: 'repair.lesson.clock.able',
  result: ['repair.lesson.clock.resultWhat', 'repair.lesson.clock.resultState'],
  missed: 'repair.lesson.clock.missed',
  screens: [
    press('ui.avatarButton', 'repair.lesson.clock.menu'),
    press('account-menu-clock', 'repair.lesson.clock.open'),
    press('pay.clock.primary', 'repair.lesson.clock.save'),
  ],
};

/** Any answer is right: what matters is finding Maria's message and answering her. */
const chat: Lesson = {
  id: 'chat',
  done: {
    command: 'sendChat',
    when: ({ conversationId }) => conversationId === PRACTICE_CHAT_WITH,
  },
  scene: 'message',
  as: 'counter',
  title: 'repair.lesson.chat.title',
  hint: 'repair.lesson.chat.hint',
  asks: 'repair.lesson.chat.asks',
  intro: 'repair.lesson.chat.intro',
  able: 'repair.lesson.chat.able',
  result: ['repair.lesson.chat.resultWho', 'repair.lesson.chat.resultWhat'],
  missed: 'repair.practice.missedHint',
  screens: [
    press('shell-tabs.chat', 'repair.lesson.chat.tab'),
    press(`chat-row-${PRACTICE_CHAT_WITH}`, 'repair.lesson.chat.pick'),
    {
      on: 'chat-composer.field',
      steps: [
        { target: 'chat-composer.field', say: 'repair.lesson.chat.write' },
        { target: 'chat-composer.send', say: 'repair.lesson.chat.send' },
      ],
    },
  ],
};

const leave: Lesson = {
  id: 'leave',
  done: {
    command: 'recordLeave',
    when: ({ userId, kind, days }) => userId === 'u-budi' && kind === 'sakit' && days === 1,
  },
  scene: 'calendar',
  as: 'manager',
  title: 'repair.lesson.leave.title',
  hint: 'repair.lesson.leave.hint',
  asks: 'repair.lesson.leave.asks',
  intro: 'repair.lesson.leave.intro',
  able: 'repair.lesson.leave.able',
  result: ['repair.lesson.leave.resultWho', 'repair.lesson.leave.resultWhat'],
  missed: 'repair.lesson.leave.missed',
  screens: [
    ...OPEN_TEAM,
    press('pay.attendance.leave', 'repair.lesson.leave.open'),
    {
      on: 'pay.leave.primary',
      steps: [
        { target: 'pay.leave.person.u-budi', say: 'repair.lesson.leave.person' },
        { target: 'pay.leave.kind.sakit', say: 'repair.lesson.leave.kind' },
        { target: 'pay.leave.days.decrease', atMost: 1, say: 'repair.lesson.leave.fewer' },
        { target: 'pay.leave.days', look: true, say: 'repair.lesson.leave.days' },
        { target: 'pay.leave.primary', say: 'repair.lesson.leave.save' },
      ],
    },
  ],
};

const kasbon: Lesson = {
  id: 'kasbon',
  done: {
    command: 'giveAdvance',
    when: ({ userId, amount, installment }) =>
      userId === 'u-budi' && amount === 200_000 && installment === 100_000,
  },
  scene: 'spend',
  as: 'owner',
  title: 'repair.lesson.kasbon.title',
  hint: 'repair.lesson.kasbon.hint',
  asks: 'repair.lesson.kasbon.asks',
  intro: 'repair.lesson.kasbon.intro',
  able: 'repair.lesson.kasbon.able',
  result: [
    'repair.lesson.kasbon.resultWho',
    'repair.lesson.kasbon.resultWhat',
    'repair.lesson.kasbon.resultHow',
  ],
  missed: 'repair.lesson.kasbon.missed',
  screens: [
    ...OPEN_TEAM,
    press('team.sections.pay', 'repair.lesson.kasbon.pay'),
    press('pay.list.giveKasbon', 'repair.lesson.kasbon.open'),
    {
      on: 'pay.kasbon.primary',
      steps: [
        { target: 'pay.kasbon.person.u-budi', say: 'repair.lesson.leave.person' },
        { target: 'pay.kasbon.amount', is: '200.000', say: 'repair.lesson.kasbon.amount' },
        {
          target: 'pay.kasbon.installment',
          is: '100.000',
          say: 'repair.lesson.kasbon.installment',
        },
        {
          target: `pay.kasbon.accounts.${CASH_ACCOUNT}`,
          look: true,
          say: 'repair.lesson.kasbon.from',
        },
        { target: 'pay.kasbon.reason', say: 'repair.lesson.kasbon.reason' },
        { target: 'pay.kasbon.primary', say: 'repair.lesson.kasbon.save' },
      ],
    },
  ],
};

const salary: Lesson = {
  id: 'salary',
  done: {
    command: 'payMonth',
    when: ({ userId, account }) => userId === 'u-maria' && account !== CASH_ACCOUNT,
  },
  scene: 'pay',
  as: 'owner',
  title: 'repair.lesson.salary.title',
  hint: 'repair.lesson.salary.hint',
  asks: 'repair.lesson.salary.asks',
  intro: 'repair.lesson.salary.intro',
  able: 'repair.lesson.salary.able',
  result: [
    'repair.lesson.salary.resultWho',
    'repair.lesson.salary.resultSum',
    'repair.lesson.salary.resultHow',
  ],
  missed: 'repair.lesson.salary.missed',
  screens: [
    ...OPEN_TEAM,
    press('team.sections.pay', 'repair.lesson.kasbon.pay'),
    press('pay.list.row.u-maria', 'repair.lesson.salary.person'),
    {
      on: 'pay.person.pay',
      steps: [
        { target: 'pay.person.total', look: true, say: 'repair.lesson.salary.check' },
        { target: 'pay.person.pay', say: 'repair.lesson.salary.open' },
      ],
    },
    {
      on: 'pay.payout.primary',
      steps: [
        { target: 'pay.payout.accounts.account:*', say: 'repair.lesson.salary.account' },
        { target: 'pay.payout.primary', say: 'repair.lesson.salary.save' },
      ],
    },
  ],
};

const hire: Lesson = {
  id: 'hire',
  done: {
    command: 'addStaff',
    when: ({ roleIds }) => Array.isArray(roleIds) && roleIds.join() === 'r-cashier',
  },
  scene: 'badge',
  as: 'owner',
  title: 'repair.lesson.hire.title',
  hint: 'repair.lesson.hire.hint',
  asks: 'repair.lesson.hire.asks',
  intro: 'repair.lesson.hire.intro',
  able: 'repair.lesson.hire.able',
  result: [({ name }) => String(name), 'repair.lesson.hire.resultRole'],
  missed: 'repair.lesson.hire.missed',
  screens: [
    ...OPEN_TEAM,
    ...OPEN_STAFF,
    press('team.staff.people', 'repair.lesson.hire.people'),
    press('staff-add', 'repair.lesson.hire.open'),
    {
      on: 'staff-add-form-save',
      steps: [
        { target: 'staff-add-form-name', say: 'repair.lesson.hire.name' },
        { target: 'staff-add-form-role-cashier', say: 'repair.lesson.hire.role' },
        { target: 'staff-add-form-save', say: 'repair.lesson.hire.save' },
      ],
    },
  ],
};

const limits: Lesson = {
  id: 'limits',
  done: {
    command: 'setLimits',
    when: ({ perRecord }) => perRecord === 100_000,
    retry: () => true,
  },
  scene: 'approve',
  as: 'owner',
  title: 'repair.lesson.limits.title',
  hint: 'repair.lesson.limits.hint',
  asks: 'repair.lesson.limits.asks',
  intro: 'repair.lesson.limits.intro',
  able: 'repair.lesson.limits.able',
  result: ['repair.lesson.limits.resultWho', 'repair.lesson.limits.resultWhat'],
  missed: 'repair.lesson.limits.missed',
  screens: [
    ...OPEN_TEAM,
    ...OPEN_STAFF,
    press('team.staff.limits', 'repair.lesson.limits.open'),
    press('limits-role-manager', 'repair.lesson.limits.role'),
    {
      on: 'limits-save',
      steps: [
        { target: 'limits-perRecord', is: '100.000', say: 'repair.lesson.limits.amount' },
        { target: 'limits-save', say: 'repair.lesson.limits.save' },
      ],
    },
  ],
};

const figures: Lesson = {
  id: 'figures',
  done: {
    command: LESSON_READ,
    when: ({ say }) => say === 'repair.lesson.figures.profit',
    retry: () => true,
  },
  scene: 'chart',
  as: 'owner',
  title: 'repair.lesson.figures.title',
  hint: 'repair.lesson.figures.hint',
  asks: 'repair.lesson.figures.asks',
  intro: 'repair.lesson.figures.intro',
  able: 'repair.lesson.figures.able',
  result: ['repair.lesson.figures.resultProfit', 'repair.lesson.figures.resultIn'],
  missed: 'repair.lesson.figures.missed',
  screens: [
    press('beranda-sections.summary', 'repair.lesson.figures.open'),
    {
      on: 'assistant-total-payments',
      steps: [
        { target: 'beranda-period.month', say: 'repair.lesson.figures.month' },
        { target: 'assistant-total-payments', look: true, say: 'repair.lesson.figures.payments' },
        { target: 'beranda-sections.more', say: 'repair.lesson.figures.reports' },
      ],
    },
    press('beranda-reports.profit', 'repair.lesson.figures.report'),
    {
      on: 'reports-headline-profit',
      steps: [
        { target: 'reports-headline-profit', look: true, say: 'repair.lesson.figures.profit' },
      ],
    },
  ],
};

const tell: Lesson = {
  id: 'tell',
  done: { command: 'message' },
  scene: 'mended',
  as: 'counter',
  title: 'repair.lesson.tell.title',
  hint: 'repair.lesson.tell.hint',
  asks: 'repair.lesson.tell.asks',
  intro: 'repair.lesson.tell.intro',
  able: 'repair.lesson.tell.able',
  result: ['repair.lesson.tell.resultWho', 'repair.lesson.tell.resultWhat'],
  missed: 'repair.practice.missedHint',
  // Pressing it opens WhatsApp with the message written; sending it there is up to the person.
  then: [
    {
      command: null,
      screens: [
        {
          on: 'repair.ticket.who',
          steps: [{ target: 'repair.ticket.who', look: true, say: 'repair.lesson.tell.whatsapp' }],
        },
      ],
      desk: [
        {
          on: 'repair.desk.ticket.customer',
          steps: [
            {
              target: 'repair.desk.ticket.customer',
              look: true,
              say: 'repair.lesson.tell.whatsapp',
            },
          ],
        },
      ],
    },
  ],
  screens: [
    press('shell-tabs.repair', 'repair.lesson.tell.tab'),
    press('repair.board.views.pickup', 'repair.lesson.tell.ready'),
    press('repair.board.row.t-4', 'repair.lesson.tell.pick'),
    press('repair.ticket.more.open', 'repair.lesson.tell.more'),
    press('repair.ticket.action.message', 'repair.lesson.tell.send'),
  ],
};

const ask: Lesson = {
  id: 'ask',
  // Markus says yes; without it the price does not count.
  done: {
    command: ['applyProposal', 'declineProposal'],
    when: ({ customerAgreed }) => customerAgreed === true,
  },
  scene: 'request',
  as: 'counter',
  title: 'repair.lesson.ask.title',
  hint: 'repair.lesson.ask.hint',
  asks: 'repair.lesson.ask.asks',
  intro: 'repair.lesson.ask.intro',
  able: 'repair.lesson.ask.able',
  result: [
    'repair.lesson.ask.resultWho',
    'repair.lesson.ask.resultWhat',
    'repair.lesson.ask.resultSum',
  ],
  missed: 'repair.lesson.ask.missed',
  screens: [
    press('shell-tabs.repair', 'repair.lesson.tell.tab'),
    press('repair.board.row.t-12', 'repair.lesson.ask.pick'),
    press('repair.ticket.action.decidePrice', 'repair.lesson.ask.open'),
    {
      on: 'repair.proposal.primary',
      steps: [
        { target: 'repair.proposal.price', look: true, say: 'repair.lesson.ask.call' },
        { target: 'repair.proposal.primary', say: 'repair.lesson.ask.agree' },
      ],
    },
  ],
};

const claim: Lesson = {
  id: 'claim',
  done: { command: 'openTicket', when: ({ claimOf }) => claimOf !== null && claimOf !== undefined },
  scene: 'claim',
  as: 'counter',
  title: 'repair.lesson.claim.title',
  hint: 'repair.lesson.claim.hint',
  asks: 'repair.lesson.claim.asks',
  intro: 'repair.lesson.claim.intro',
  able: 'repair.lesson.claim.able',
  result: [
    'repair.lesson.claim.resultPhone',
    'repair.lesson.claim.resultWho',
    'repair.lesson.claim.resultSum',
  ],
  missed: 'repair.practice.missedHint',
  then: slip('repair.lesson.receive.print', {
    phone: [
      { target: 'repair.ticket.who', look: true, say: 'repair.lesson.claim.slip' },
      { target: 'repair.ticket.title', look: true, say: 'repair.lesson.receive.shelf' },
    ],
    desk: [
      { target: 'repair.desk.ticket.customer', look: true, say: 'repair.lesson.claim.slip' },
      { target: 'repair.desk.ticket.number', look: true, say: 'repair.lesson.receive.shelf' },
    ],
  }),
  screens: [
    press('shell-tabs.repair', 'repair.lesson.tell.tab'),
    {
      on: 'repair.board.search',
      steps: [
        { target: 'repair.board.search', is: '0005', say: 'repair.lesson.claim.number' },
        { target: 'repair.board.row.t-8', say: 'repair.lesson.claim.pick' },
      ],
    },
    {
      on: 'repair.ticket.action.warrantyClaim',
      steps: [
        { target: 'repair.ticket.repairTypes', look: true, say: 'repair.lesson.claim.valid' },
        { target: 'repair.ticket.action.warrantyClaim', say: 'repair.lesson.claim.start' },
      ],
    },
    // Who and which phone come from the servisan that went home.
    press(NEXT, 'repair.lesson.claim.filled'),
    {
      on: `${INTAKE}.condition.complaint`,
      steps: [
        { target: `${INTAKE}.condition.complaint`, say: 'repair.lesson.claim.complaint' },
        { target: `${INTAKE}.condition.check.screen.issue`, say: 'repair.lesson.claim.broken' },
        { target: NEXT, say: 'repair.lesson.receive.next' },
      ],
    },
    {
      on: `${INTAKE}.photos.slot.*`,
      steps: [
        { target: `${INTAKE}.photos.slot.*`, each: true, say: 'repair.lesson.receive.photo' },
        { target: NEXT, say: 'repair.lesson.receive.photosDone' },
      ],
    },
    {
      on: `${INTAKE}.price.toPay`,
      steps: [
        { target: `${INTAKE}.price.toPay`, look: true, say: 'repair.lesson.claim.free' },
        { target: NEXT, say: 'repair.lesson.receive.next' },
      ],
    },
    {
      on: `${INTAKE}.review.phone`,
      steps: [{ target: NEXT, say: 'repair.lesson.receive.save' }],
    },
  ],
};

const check: Lesson = {
  id: 'check',
  done: { command: 'checkPhones' },
  scene: 'shelf',
  as: 'counter',
  title: 'repair.lesson.check.title',
  hint: 'repair.lesson.check.hint',
  asks: 'repair.lesson.check.asks',
  intro: 'repair.lesson.check.intro',
  able: 'repair.lesson.check.able',
  result: ['repair.lesson.check.resultWhat', 'repair.lesson.check.resultState'],
  missed: 'repair.practice.missedHint',
  screens: [
    press('shell-tabs.repair', 'repair.lesson.tell.tab'),
    press('repair.board.views.more', 'repair.lesson.tell.more'),
    press('repair.board.views.inStore', 'repair.lesson.check.view'),
    press('repair.board.check.start', 'repair.lesson.check.start'),
    {
      on: 'repair.check.row.*',
      steps: [
        { target: 'repair.check.row.*', each: true, say: 'repair.lesson.check.tick' },
        { target: 'repair.check.primary', say: 'repair.lesson.check.save' },
      ],
    },
  ],
};

const deposit: Lesson = {
  id: 'deposit',
  done: {
    command: 'moveCash',
    retry: () => true,
    when: ({ kind, amount }) => kind === 'deposit' && amount === 1_000_000,
  },
  scene: 'count',
  as: 'counter',
  title: 'repair.lesson.deposit.title',
  hint: 'repair.lesson.deposit.hint',
  asks: 'repair.lesson.deposit.asks',
  intro: 'repair.lesson.deposit.intro',
  able: 'repair.lesson.deposit.able',
  result: ['repair.lesson.deposit.resultSum', 'repair.lesson.deposit.resultWhat'],
  missed: 'repair.practice.missedHint',
  screens: [
    press('shell-tabs.kas', 'repair.lesson.cost.tab'),
    press('money.kas.move', 'repair.lesson.cost.open'),
    {
      on: 'money.move.amount',
      steps: [
        { target: 'money.move.amount', is: '1.000.000', say: 'repair.lesson.deposit.amount' },
        { target: 'money.move.reason', say: 'repair.lesson.deposit.reason' },
        { target: 'money.move.kind.deposit', say: 'repair.lesson.deposit.kind' },
        { target: 'money.move.primary', say: 'repair.lesson.cost.save' },
      ],
    },
  ],
};

const LESSONS: Readonly<Record<StartTask, readonly Lesson[]>> = {
  work: [take, part, wait, price, finish],
  receive: [receive],
  handover: [handover],
  sell: [sell],
  // Its lessons stand with the rest of Barang, for whoever may do them (`MORE`).
  arrived: [],
  closeKas: [closeKas],
};

type May = (permission: string) => boolean;

/** The jobs that are not on Mulai, each for whoever may do it. */
const MORE: readonly { readonly lesson: Lesson; readonly may: (may: May) => boolean }[] = [
  // The request it answers asks for a discount.
  {
    lesson: decide,
    may: (may) => opensAttention({ hasPermission: may }) && may(REPAIR_PERMISSION.discount),
  },
  {
    lesson: arrive,
    may: (may) =>
      may(INVENTORY_PERMISSION.read) &&
      may(INVENTORY_PERMISSION.receive) &&
      may(PURCHASING_PERMISSION.buy),
  },
  {
    lesson: arriveUnpriced,
    may: (may) =>
      may(INVENTORY_PERMISSION.read) &&
      may(INVENTORY_PERMISSION.receive) &&
      !may(PURCHASING_PERMISSION.buy),
  },
  {
    lesson: unpack,
    may: (may) => may(INVENTORY_PERMISSION.read) && may(INVENTORY_PERMISSION.receive),
  },
  {
    lesson: send,
    may: (may) => may(INVENTORY_PERMISSION.read) && may(INVENTORY_PERMISSION.transfer),
  },
  { lesson: order, may: (may) => may(INVENTORY_PERMISSION.read) && may(PURCHASING_PERMISSION.buy) },
  {
    lesson: count,
    may: (may) => may(INVENTORY_PERMISSION.read) && may(INVENTORY_PERMISSION.count),
  },
  { lesson: cost, may: (may) => may(MONEY_PERMISSION.read) && may(MONEY_PERMISSION.moveCash) },
  { lesson: deposit, may: (may) => may(MONEY_PERMISSION.read) && may(MONEY_PERMISSION.moveCash) },
  { lesson: tell, may: (may) => may(REPAIR_PERMISSION.handover) },
  { lesson: ask, may: (may) => may(REPAIR_PERMISSION.quoteChange) },
  { lesson: claim, may: (may) => may(REPAIR_PERMISSION.intake) },
  { lesson: check, may: (may) => may(REPAIR_PERMISSION.handover) },
  { lesson: leave, may: (may) => may(PAY_PERMISSION.attendance) },
  // Only an owner gives one: a Manajer's form asks an owner instead.
  {
    lesson: kasbon,
    may: (may) => may(PAY_PERMISSION.advances) && may(AUTH_PERMISSION.limitManage),
  },
  { lesson: salary, may: (may) => may(PAY_PERMISSION.read) && may(PAY_PERMISSION.pay) },
  { lesson: figures, may: (may) => may(PLATFORM_PERMISSION.viewOverview) },
  { lesson: hire, may: (may) => may(AUTH_PERMISSION.userCreate) },
  {
    lesson: limits,
    may: (may) => may(AUTH_PERMISSION.userCreate) && may(AUTH_PERMISSION.limitManage),
  },
];

/** All of them, whoever each is for: what has to be recorded. */
export const EVERY_LESSON: readonly Lesson[] = [
  clock,
  chat,
  ...Object.values(LESSONS).flat(),
  ...MORE.map(({ lesson }) => lesson),
];

/** A shop day, from coming in to closing the kas, and then what is done now and then. */
const SHOP_DAY = ['open', 'repair', 'sell', 'stock', 'team', 'decide'] as const;
/** Whoever answers requests starts with the work only they do, as their own day does. */
const DECIDING_DAY = ['decide', 'open', 'stock', 'team', 'sell', 'repair'] as const;

/**
 * The lessons of this device's own work, which its way goes through first, and those after it: on
 * someone's own phone the store's work comes second, as it is done at the counter.
 */
export function lessonsHere(start: Omit<PracticeStart, 'limitOf'>): {
  readonly here: readonly Lesson[];
  readonly atStore: readonly Lesson[];
} {
  const lessons = lessonsFor(start);
  if (!start.ownPhone) return { here: lessons, atStore: [] };
  const here = lessons.filter(forOwnPhone);
  return { here, atStore: lessons.filter((lesson) => !here.includes(lesson)) };
}

/** The lessons for what this person may do, in the order to go through them. */
export function lessonsFor({
  tasks,
  hasPermission,
  chats,
}: Omit<PracticeStart, 'limitOf' | 'ownPhone'>): readonly Lesson[] {
  const parts =
    hasPermission(INVENTORY_PERMISSION.read) && hasPermission(INVENTORY_PERMISSION.useParts);
  // Whoever sets the rules of Absen does not clock in themselves.
  const clocks = hasPermission(PAY_PERMISSION.clock) && !hasPermission(PAY_PERMISSION.manage);
  const daily = [
    ...(clocks ? [clock] : []),
    ...(chats ? [chat] : []),
    ...tasks
      .flatMap((task) => LESSONS[task])
      .filter((lesson) => lesson !== part || parts)
      // The customer pays as the phone goes home.
      .filter((lesson) => lesson !== handover || hasPermission(MONEY_PERMISSION.receive)),
  ];
  const more = MORE.filter(({ may }) => may(hasPermission)).map(({ lesson }) => lesson);
  return inOrder([...daily, ...more], opensAttention({ hasPermission }) ? DECIDING_DAY : SHOP_DAY);
}
