/** The same lessons on the PC: the controls of its own screens, with the phone's words where they hold. */
import { CASH_ACCOUNT } from '../money/constants.js';
import type { RepairKey } from './i18n.js';
import type { LessonId, LessonScreen, LessonStep } from './lesson.js';
import { PRACTICE_CHAT_WITH } from './practice-chat.js';

/** One thing to press that leads to the next screen. */
const press = (target: string, say: RepairKey): LessonScreen => ({
  on: target,
  steps: [{ target, say }],
});

const cash = (
  pay: string,
  is: string,
  say: { readonly pick: RepairKey; readonly given: RepairKey; readonly change: RepairKey },
): readonly LessonStep[] => [
  { target: `${pay}.line0.methods.cash`, say: say.pick },
  { target: `${pay}.line0.tendered`, is, say: say.given },
  { target: `${pay}.line0.change`, look: true, say: say.change },
];

const INTAKE = 'repair.desk.intake';
const HANDOVER = 'repair.desk.handover';
const CART = 'sales.desk.sell.cart';
const ITEM = 'item-demo-titip-kabel';
const COUNT = 'money.desk.count';
const MOVE = 'money.desk.move';
const RECEIVE = 'purchasing.desk.receive';
const FORM = 'purchasing.desk.form';
const TAKE = 'inventory.desk.take';
const WAIT = 'repair.desk.waitForParts';
const PRICE = 'repair.desk.price.propose';
const SEND = 'inventory.desk.send';
const UNPACK = 'inventory.desk.receiveTransfer';
const LEAVE = 'pay.attendance.desk.leaveForm';
const KASBON = 'pay.desk.kasbon';
const PAYOUT = 'pay.desk.payout';

export const DESK_SCREENS: Readonly<Record<LessonId, readonly LessonScreen[]>> = {
  receive: [
    press('repair.desk.start.receive', 'repair.lesson.receive.open'),
    {
      on: `${INTAKE}.name`,
      steps: [
        { target: `${INTAKE}.name`, say: 'repair.lesson.receive.name' },
        { target: `${INTAKE}.phone`, say: 'repair.lesson.receive.phone' },
        { target: `${INTAKE}.model`, say: 'repair.lesson.receive.model' },
        { target: `${INTAKE}.models.*`, say: 'repair.lesson.receive.pickModel' },
        { target: `${INTAKE}.brand`, say: 'repair.lesson.receive.brand' },
        { target: `${INTAKE}.complaint`, say: 'repair.lesson.receive.complaint' },
        { target: `${INTAKE}.hint.*`, say: 'repair.lesson.receive.repair' },
        { target: `${INTAKE}.grade.screen.grade.original`, say: 'repair.lesson.receive.grade' },
        // Gone once they are taken; then any one it left out.
        { target: `${INTAKE}.photo.all`, say: 'repair.lesson.receive.photoAll' },
        { target: `${INTAKE}.photo.*`, each: true, say: 'repair.lesson.receive.photo' },
        { target: `${INTAKE}.line.0.description`, say: 'repair.lesson.receive.what' },
        { target: `${INTAKE}.line.0.amount`, say: 'repair.lesson.receive.price' },
        { target: `${INTAKE}.total`, look: true, say: 'repair.lesson.receive.tellPrice' },
        { target: `${INTAKE}.ready.*`, look: true, say: 'repair.lesson.receive.ready' },
        { target: `${INTAKE}.save`, say: 'repair.lesson.receive.save' },
      ],
    },
  ],
  handover: [
    press('repair.desk.start.handover', 'repair.lesson.handover.open'),
    {
      on: 'repair.desk.board.table.row.*',
      steps: [
        { target: 'repair.desk.board.search', is: '0006', say: 'repair.lesson.handover.number' },
        { target: 'repair.desk.board.table.row.t-7', say: 'repair.lesson.handover.pick' },
      ],
    },
    press('repair.desk.ticket.action.handover', 'repair.lesson.handover.start'),
    {
      on: HANDOVER,
      steps: [
        { target: `${HANDOVER}.check.check.customerTried`, say: 'repair.lesson.handover.tried' },
        { target: `${HANDOVER}.check.check.repairWorks`, say: 'repair.lesson.handover.works' },
        { target: `${HANDOVER}.check.accessory.charger`, say: 'repair.lesson.handover.charger' },
        { target: `${HANDOVER}.check.accessory.case`, say: 'repair.lesson.handover.case' },
        ...cash(`${HANDOVER}.pay`, '250.000', {
          pick: 'repair.lesson.handover.cash',
          given: 'repair.lesson.handover.given',
          change: 'repair.lesson.handover.change',
        }),
        { target: `${HANDOVER}.photo`, say: 'repair.lesson.handover.photo' },
        { target: `${HANDOVER}.signature`, say: 'repair.lesson.handover.sign' },
        { target: `${HANDOVER}.submit`, say: 'repair.lesson.handover.give' },
      ],
    },
  ],
  sell: [
    press('repair.desk.start.sell', 'repair.lesson.sell.open'),
    {
      on: 'sales.desk.sell.search',
      steps: [
        { target: 'sales.desk.sell.search', say: 'repair.lesson.sell.search' },
        {
          // In the cart it is answered, however it came there.
          target: [`sales.desk.sell.row.${ITEM}.add`, `${CART}.line.${ITEM}.qty`],
          say: 'repair.lesson.sell.add',
        },
        ...cash(`${CART}.pay`, '50.000', {
          pick: 'repair.lesson.sell.cash',
          given: 'repair.lesson.sell.given',
          change: 'repair.lesson.sell.change',
        }),
        { target: `${CART}.save`, say: 'repair.lesson.sell.save' },
      ],
    },
  ],
  closeKas: [
    press('repair.desk.start.closeKas', 'repair.lesson.closeKas.open'),
    {
      on: `${COUNT}.counted`,
      steps: [
        { target: `${COUNT}.counted`, say: 'repair.lesson.closeKas.count' },
        { target: `${COUNT}.submit`, say: 'repair.lesson.closeKas.check' },
      ],
    },
    {
      on: `${COUNT}.outcome`,
      steps: [
        { target: `${COUNT}.recount`, say: 'repair.lesson.closeKas.recount' },
        { target: `${COUNT}.submit`, say: 'repair.lesson.closeKas.save' },
      ],
    },
  ],
  tell: [
    press('nav.repair', 'repair.lesson.tell.tab'),
    press('repair.desk.board.views.pickup', 'repair.lesson.tell.ready'),
    press('repair.desk.board.table.row.t-4', 'repair.lesson.tell.pick'),
    press('repair.desk.ticket.action.message', 'repair.lesson.tell.send'),
  ],
  ask: [
    press('nav.repair', 'repair.lesson.tell.tab'),
    press('repair.desk.board.table.row.t-12', 'repair.lesson.ask.pick'),
    press('repair.desk.ticket.action.decidePrice', 'repair.lesson.ask.open'),
    {
      on: 'repair.desk.proposal.agree',
      steps: [
        { target: 'repair.desk.proposal.price', look: true, say: 'repair.lesson.ask.call' },
        { target: 'repair.desk.proposal.agree', say: 'repair.lesson.ask.agree' },
      ],
    },
  ],
  claim: [
    press('nav.repair', 'repair.lesson.tell.tab'),
    {
      on: 'repair.desk.board.search',
      steps: [
        { target: 'repair.desk.board.search', is: '0005', say: 'repair.lesson.claim.number' },
        { target: 'repair.desk.board.table.row.t-8', say: 'repair.lesson.claim.pick' },
      ],
    },
    {
      on: 'repair.desk.ticket.action.warrantyClaim',
      steps: [
        { target: 'repair.desk.ticket.repairTypes', look: true, say: 'repair.lesson.claim.valid' },
        { target: 'repair.desk.ticket.action.warrantyClaim', say: 'repair.lesson.claim.start' },
      ],
    },
    {
      on: `${INTAKE}.complaint`,
      steps: [
        { target: `${INTAKE}.complaint`, say: 'repair.lesson.claim.complaint' },
        { target: `${INTAKE}.check.screen.issue`, say: 'repair.lesson.claim.broken' },
        { target: `${INTAKE}.photo.all`, say: 'repair.lesson.receive.photoAll' },
        { target: `${INTAKE}.photo.*`, each: true, say: 'repair.lesson.receive.photo' },
        { target: `${INTAKE}.total`, look: true, say: 'repair.lesson.claim.free' },
        { target: `${INTAKE}.save`, say: 'repair.lesson.receive.save' },
      ],
    },
  ],
  check: [
    press('nav.repair', 'repair.lesson.tell.tab'),
    press('repair.desk.board.views.more', 'repair.lesson.tell.more'),
    press('repair.desk.board.views.inStore', 'repair.lesson.check.view'),
    press('repair.desk.board.check.start', 'repair.lesson.check.start'),
    {
      on: 'repair.desk.check.tick.*',
      steps: [
        { target: 'repair.desk.check.tick.*', each: true, say: 'repair.lesson.check.tick' },
        { target: 'repair.desk.check.save', say: 'repair.lesson.check.save' },
      ],
    },
  ],
  deposit: [
    press('nav.kas', 'repair.lesson.cost.tab'),
    press('money.desk.kas.move', 'repair.lesson.cost.open'),
    {
      on: `${MOVE}.amount`,
      steps: [
        { target: `${MOVE}.amount`, is: '1.000.000', say: 'repair.lesson.deposit.amount' },
        { target: `${MOVE}.reason`, say: 'repair.lesson.deposit.reason' },
        { target: `${MOVE}.kind.deposit`, say: 'repair.lesson.deposit.kind' },
        { target: `${MOVE}.submit`, say: 'repair.lesson.cost.save' },
      ],
    },
  ],
  take: [
    press('repair.desk.start.take', 'repair.lesson.take.open'),
    {
      on: 'repair.desk.ticket.action.start',
      steps: [
        { target: 'repair.desk.ticket.complaint', look: true, say: 'repair.lesson.take.read' },
        { target: 'repair.desk.ticket.action.start', say: 'repair.lesson.take.start' },
      ],
    },
    {
      on: 'repair.desk.work.before.take',
      steps: [
        // One photo is enough, and with it the button wakes.
        { target: 'repair.desk.work.before.submit', say: 'repair.lesson.take.begin' },
        { target: 'repair.desk.work.before.take', say: 'repair.lesson.take.photo' },
      ],
    },
  ],
  finish: [
    press('repair.desk.start.now.open', 'repair.lesson.finish.open'),
    {
      on: 'repair.desk.ticket.action.markRepaired',
      steps: [
        { target: 'repair.desk.ticket.complaint', look: true, say: 'repair.lesson.finish.tryIt' },
        { target: 'repair.desk.ticket.action.markRepaired', say: 'repair.lesson.finish.finish' },
      ],
    },
    {
      on: 'repair.desk.work.after.take',
      steps: [
        { target: 'repair.desk.work.after.submit', say: 'repair.lesson.finish.done' },
        { target: 'repair.desk.work.after.take', say: 'repair.lesson.finish.photo' },
      ],
    },
  ],
  decide: [
    press('repair.desk.attention.requests.what.ap-1', 'repair.lesson.decide.open'),
    {
      on: 'repair.desk.approval.approve',
      steps: [
        { target: 'repair.desk.approval.reason', look: true, say: 'repair.lesson.decide.reason' },
        {
          target: 'repair.desk.approval.approve',
          or: 'repair.desk.approval.reject',
          say: 'repair.lesson.decide.choose',
        },
      ],
    },
  ],
  cost: [
    press('nav.kas', 'repair.lesson.cost.tab'),
    press('money.desk.kas.move', 'repair.lesson.cost.open'),
    {
      on: `${MOVE}.amount`,
      steps: [
        { target: `${MOVE}.amount`, is: '50.000', say: 'repair.lesson.cost.amount' },
        { target: `${MOVE}.reason`, say: 'repair.lesson.cost.reason' },
        { target: `${MOVE}.kind.expense`, say: 'repair.lesson.cost.kind' },
        { target: `${MOVE}.category.utilities`, say: 'repair.lesson.cost.category' },
        { target: `${MOVE}.receipt`, say: 'repair.lesson.cost.nota' },
        { target: `${MOVE}.submit`, say: 'repair.lesson.cost.save' },
      ],
    },
  ],
  arrive: [
    press('nav.parts', 'repair.lesson.arrive.tab'),
    press('nav.purchasing', 'repair.lesson.arrive.orders'),
    press('purchasing.desk.table.row.po-5', 'repair.lesson.arrive.pick'),
    press('purchasing.desk.order.receive', 'repair.lesson.arrive.open'),
    {
      on: RECEIVE,
      steps: [
        {
          target: `${RECEIVE}.line.item-40.decrease`,
          atMost: 1,
          say: 'repair.lesson.arrive.fewer',
        },
        {
          target: `${RECEIVE}.line.item-40.increase`,
          atLeast: 1,
          say: 'repair.lesson.arrive.more',
        },
        {
          target: `${RECEIVE}.line.item-40.price`,
          is: '90.000',
          say: 'repair.lesson.arrive.price',
        },
        { target: `${RECEIVE}.submit`, say: 'repair.lesson.arrive.save' },
      ],
    },
  ],
  count: [
    press('nav.parts', 'repair.lesson.count.tab'),
    press('nav.opname', 'repair.lesson.count.opname'),
    {
      on: 'inventory.desk.opname.work.sheet.line.item-16.count',
      steps: [
        {
          target: 'inventory.desk.opname.work.sheet.line.item-16.count',
          sent: true,
          say: 'repair.lesson.count.write',
        },
      ],
    },
  ],
  order: [
    press('nav.parts', 'repair.lesson.order.tab'),
    press('nav.purchasing', 'repair.lesson.order.orders'),
    press('purchasing.desk.new', 'repair.lesson.order.open'),
    press('purchasing.desk.order.send', 'repair.lesson.order.send'),
    {
      on: FORM,
      steps: [
        // The open list's row, else the field that opens it, which is gone once one is picked.
        { target: `${FORM}.supplier.sup-1`, say: 'repair.lesson.order.pickSupplier' },
        { target: `${FORM}.supplier.open`, say: 'repair.lesson.order.pickSupplier' },
        {
          target: `${FORM}.line.item-42.qty.increase`,
          atLeast: 5,
          say: 'repair.lesson.order.qty',
        },
        {
          target: `${FORM}.line.item-42.qty.decrease`,
          atMost: 5,
          say: 'repair.lesson.order.fewer',
        },
        { target: `${FORM}.submit`, say: 'repair.lesson.order.place' },
        { target: `${FORM}.part.search`, say: 'repair.lesson.order.search' },
        { target: `${FORM}.part.choice.item-42`, say: 'repair.lesson.order.pickItem' },
      ],
    },
  ],
  part: [
    press('repair.desk.start.now.open', 'repair.lesson.finish.open'),
    press('repair.desk.ticket.parts.take', 'repair.lesson.part.take'),
    {
      on: TAKE,
      steps: [
        { target: `${TAKE}.choice.item-20`, say: 'repair.lesson.part.pick' },
        { target: `${TAKE}.qty.decrease`, atMost: 1, say: 'repair.lesson.part.fewer' },
        { target: `${TAKE}.submit`, say: 'repair.lesson.part.save' },
      ],
    },
  ],
  wait: [
    press('repair.desk.start.now.open', 'repair.lesson.finish.open'),
    press('repair.desk.ticket.action.waitForParts', 'repair.lesson.wait.open'),
    {
      on: WAIT,
      steps: [
        { target: `${WAIT}.pick.choice.item-demo-baterai-a57`, say: 'repair.lesson.wait.part' },
        { target: `${WAIT}.part.pick`, say: 'repair.lesson.wait.pick' },
        { target: `${WAIT}.submit`, say: 'repair.lesson.wait.open' },
      ],
    },
  ],
  price: [
    press('repair.desk.start.now.open', 'repair.lesson.finish.open'),
    press('repair.desk.ticket.action.proposePrice', 'repair.lesson.price.open'),
    {
      on: PRICE,
      steps: [
        { target: `${PRICE}.description`, say: 'repair.lesson.price.what' },
        { target: `${PRICE}.amount`, is: '75.000', say: 'repair.lesson.price.amount' },
        { target: `${PRICE}.reason`, say: 'repair.lesson.price.reason' },
        { target: `${PRICE}.submit`, say: 'repair.lesson.price.open' },
      ],
    },
  ],
  send: [
    press('nav.parts', 'repair.lesson.arrive.tab'),
    press('nav.transfers', 'repair.lesson.send.transfers'),
    press('inventory.desk.transfers.new', 'repair.lesson.send.open'),
    {
      on: SEND,
      steps: [
        { target: `${SEND}.store.store-jayapura`, say: 'repair.lesson.send.store' },
        {
          target: `${SEND}.line.item-42.qty.increase`,
          atLeast: 3,
          say: 'repair.lesson.send.qty',
        },
        {
          target: `${SEND}.line.item-42.qty.decrease`,
          atMost: 3,
          say: 'repair.lesson.send.fewer',
        },
        { target: `${SEND}.submit`, say: 'repair.lesson.send.save' },
        { target: `${SEND}.part.search`, say: 'repair.lesson.order.search' },
        { target: `${SEND}.part.choice.item-42`, say: 'repair.lesson.order.pickItem' },
      ],
    },
  ],
  unpack: [
    press('nav.parts', 'repair.lesson.arrive.tab'),
    press('nav.transfers', 'repair.lesson.send.transfers'),
    press('inventory.desk.transfers.table.row.tr-incoming', 'repair.lesson.unpack.pick'),
    press('inventory.desk.transfer.receive', 'repair.lesson.arrive.open'),
    {
      on: UNPACK,
      steps: [
        { target: `${UNPACK}.line.item-1`, look: true, say: 'repair.lesson.unpack.first' },
        {
          target: `${UNPACK}.line.item-22.decrease`,
          atMost: 4,
          say: 'repair.lesson.unpack.fewer',
        },
        {
          target: `${UNPACK}.line.item-22.increase`,
          atLeast: 4,
          say: 'repair.lesson.unpack.more',
        },
        { target: `${UNPACK}.submit`, say: 'repair.lesson.unpack.save' },
      ],
    },
  ],
  clock: [
    press('desktop.person', 'repair.lesson.clock.person'),
    press('desktop.person.clock', 'repair.lesson.clock.open'),
    press('pay.desk.clock.submit', 'repair.lesson.clock.save'),
  ],
  chat: [
    press('nav.chat', 'repair.lesson.chat.tab'),
    press(`desktop.chat.row.${PRACTICE_CHAT_WITH}`, 'repair.lesson.chat.pick'),
    {
      on: 'desktop.chat.composer.field',
      steps: [
        { target: 'desktop.chat.composer.field', say: 'repair.lesson.chat.write' },
        { target: 'desktop.chat.composer.send', say: 'repair.lesson.chat.send' },
      ],
    },
  ],
  leave: [
    press('nav.attendance', 'repair.lesson.leave.team'),
    press('pay.attendance.desk.leave', 'repair.lesson.leave.open'),
    {
      on: LEAVE,
      steps: [
        { target: `${LEAVE}.person.u-budi`, say: 'repair.lesson.leave.person' },
        { target: `${LEAVE}.kind.sakit`, say: 'repair.lesson.leave.kind' },
        { target: `${LEAVE}.days`, look: true, say: 'repair.lesson.leave.days' },
        { target: `${LEAVE}.submit`, say: 'repair.lesson.leave.save' },
      ],
    },
  ],
  kasbon: [
    press('nav.attendance', 'repair.lesson.leave.team'),
    press('nav.pay', 'repair.lesson.kasbon.pay'),
    press('pay.desk.giveKasbon', 'repair.lesson.kasbon.open'),
    {
      on: KASBON,
      steps: [
        { target: `${KASBON}.person.u-budi`, say: 'repair.lesson.leave.person' },
        { target: `${KASBON}.amount`, is: '200.000', say: 'repair.lesson.kasbon.amount' },
        { target: `${KASBON}.installment`, is: '100.000', say: 'repair.lesson.kasbon.installment' },
        {
          target: `${KASBON}.accounts.choice.${CASH_ACCOUNT}`,
          look: true,
          say: 'repair.lesson.kasbon.from',
        },
        { target: `${KASBON}.reason`, say: 'repair.lesson.kasbon.reason' },
        { target: `${KASBON}.submit`, say: 'repair.lesson.kasbon.save' },
      ],
    },
  ],
  salary: [
    press('nav.attendance', 'repair.lesson.leave.team'),
    press('nav.pay', 'repair.lesson.kasbon.pay'),
    press('pay.desk.table.row.u-maria', 'repair.lesson.salary.person'),
    {
      on: 'pay.desk.person.pay',
      steps: [
        { target: 'pay.desk.person.total', look: true, say: 'repair.lesson.salary.check' },
        { target: 'pay.desk.person.pay', say: 'repair.lesson.salary.open' },
      ],
    },
    {
      on: PAYOUT,
      steps: [
        { target: `${PAYOUT}.accounts.choice.account:*`, say: 'repair.lesson.salary.account' },
        { target: `${PAYOUT}.submit`, say: 'repair.lesson.salary.save' },
      ],
    },
  ],
  hire: [
    press('nav.attendance', 'repair.lesson.leave.team'),
    press('nav.team', 'repair.lesson.hire.staff'),
    press('desktop.settings.staff.add', 'repair.lesson.hire.open'),
    {
      on: 'desktop.staff.add.save',
      steps: [
        { target: 'desktop.staff.add.name', say: 'repair.lesson.hire.name' },
        { target: 'desktop.staff.add.role.cashier', say: 'repair.lesson.hire.role' },
        { target: 'desktop.staff.add.save', say: 'repair.lesson.hire.save' },
      ],
    },
  ],
  limits: [
    press('nav.attendance', 'repair.lesson.leave.team'),
    press('nav.team', 'repair.lesson.hire.staff'),
    press('desktop.settings.nav.limits', 'repair.lesson.limits.open'),
    {
      on: 'desktop.settings.limits.manager.perRecord',
      steps: [
        {
          target: 'desktop.settings.limits.manager.perRecord',
          is: '100.000',
          say: 'repair.lesson.limits.amount',
        },
        { target: 'desktop.settings.limits.save', say: 'repair.lesson.limits.save' },
      ],
    },
  ],
  figures: [
    press('nav.beranda', 'repair.lesson.figures.open'),
    {
      on: 'desktop.beranda.card.payments.total',
      steps: [
        { target: 'desktop.beranda.period.month', say: 'repair.lesson.figures.month' },
        {
          target: 'desktop.beranda.card.payments.total',
          look: true,
          say: 'repair.lesson.figures.payments',
        },
        { target: 'nav.reports', say: 'repair.lesson.figures.reports' },
      ],
    },
    press('desktop.reports.tabs.profit', 'repair.lesson.figures.report'),
    {
      on: 'desktop.reports.headline.profit',
      steps: [
        {
          target: 'desktop.reports.headline.profit',
          look: true,
          say: 'repair.lesson.figures.profit',
        },
      ],
    },
  ],
};
