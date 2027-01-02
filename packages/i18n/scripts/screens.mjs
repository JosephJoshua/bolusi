// The labels of every screen of the phone and the PC, read out of the screens' own source, for Tanya
// AI to say where something is and what to tap (docs/ai.md, "Help with Bolusi"). Rewritten by
// `i18n:gen` and compared by `i18n:check`, so what it says is what the screens say.
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { format, resolveConfig } from 'prettier';

import { loadModuleCatalogs, loadReservedCatalogs, REPO_ROOT } from './catalog.mjs';
import { flattenSource } from './gates.mjs';

export const SCREENS_PATH = join(
  REPO_ROOT,
  'apps',
  'server',
  'src',
  'ai',
  'generated',
  'screen-labels.ts',
);

const MODULES = 'packages/modules/src';
const PHONE = 'apps/mobile/src/screens';
const PC = 'apps/desktop/src/renderer';

/** The files that draw each screen (`AppScreen`): the phone's, then the PC's. */
const SCREEN_FILES = {
  start: [
    [
      `${MODULES}/repair/screens/StartScreen.tsx`,
      `${MODULES}/purchasing/screens/ArrivalsScreen.tsx`,
    ],
    [`${MODULES}/repair/desktop/Start.tsx`, `${MODULES}/purchasing/desktop/ArrivalsPage.tsx`],
  ],
  attention: [
    [
      `${MODULES}/repair/screens/AttentionList.tsx`,
      `${MODULES}/approvals/screens/ApprovalViews.tsx`,
    ],
    [`${MODULES}/repair/desktop/Attention.tsx`, `${MODULES}/approvals/desktop/ApprovalViews.tsx`],
  ],
  summary: [
    [`${PHONE}/assistant/BerandaScreen.tsx`, `${MODULES}/repair/screens/missed-card.tsx`],
    [`${PC}/assistant/BerandaPage.tsx`],
  ],
  ahead: [[`${PHONE}/assistant/AheadScreen.tsx`], [`${PC}/assistant/AheadPage.tsx`]],
  reports: [
    [`${PHONE}/assistant/ReportsScreen.tsx`, `${MODULES}/money/screens/TaxPayments.tsx`],
    [`${PC}/assistant/ReportsPage.tsx`, `${MODULES}/money/desktop/TaxPayments.tsx`],
  ],
  sale: [[`${MODULES}/sales/screens/Sale.tsx`], [`${MODULES}/sales/desktop/SalePage.tsx`]],
  quotes: [[`${MODULES}/sales/screens/Quotes.tsx`], [`${MODULES}/sales/desktop/QuotesPage.tsx`]],
  priceCheck: [
    [`${MODULES}/inventory/screens/PriceCheck.tsx`],
    [`${MODULES}/inventory/desktop/PriceCheckPage.tsx`],
  ],
  salesHistory: [
    [`${MODULES}/sales/screens/SalesHistory.tsx`],
    [`${MODULES}/sales/desktop/SalesHistoryPage.tsx`],
  ],
  customers: [
    [`${MODULES}/sales/screens/Customers.tsx`, `${MODULES}/repair/screens/ComingBookings.tsx`],
    [`${MODULES}/sales/desktop/CustomersPage.tsx`, `${MODULES}/repair/desktop/ComingBookings.tsx`],
  ],
  board: [
    [
      `${MODULES}/repair/screens/RepairBoard.tsx`,
      `${MODULES}/repair/screens/TicketDetail.tsx`,
      `${MODULES}/repair/screens/Handover.tsx`,
      `${MODULES}/repair/screens/PhoneCheck.tsx`,
      `${MODULES}/inventory/screens/FromPhone.tsx`,
      `${MODULES}/inventory/screens/UsedParts.tsx`,
    ],
    [
      `${MODULES}/repair/desktop/Board.tsx`,
      `${MODULES}/repair/desktop/TicketPane.tsx`,
      `${MODULES}/repair/desktop/PhoneCheck.tsx`,
      `${MODULES}/inventory/desktop/FromPhone.tsx`,
      `${MODULES}/inventory/desktop/UsedParts.tsx`,
    ],
  ],
  intake: [
    [`${MODULES}/repair/screens/IntakeWizard.tsx`],
    [`${MODULES}/repair/desktop/Intake.tsx`],
  ],
  bookings: [
    [`${MODULES}/repair/screens/Bookings.tsx`],
    [`${MODULES}/repair/desktop/BookingsPage.tsx`],
  ],
  repairPrices: [
    [`${MODULES}/repair/screens/PricesSurface.tsx`],
    [`${MODULES}/repair/desktop/PricesPage.tsx`],
  ],
  kas: [
    [
      `${MODULES}/money/screens/Kas.tsx`,
      `${MODULES}/money/screens/KasSteps.tsx`,
      `${MODULES}/money/screens/OpenFirst.tsx`,
      `${MODULES}/money/screens/KasHistory.tsx`,
      `${MODULES}/money/screens/PaymentChecks.tsx`,
      `${MODULES}/money/screens/StatementCheck.tsx`,
      `${MODULES}/money/screens/CardPayments.tsx`,
      `${MODULES}/money/screens/CardSettlement.tsx`,
      `${MODULES}/money/screens/Books.tsx`,
      `${MODULES}/repair/screens/OpeningKit.tsx`,
    ],
    [
      `${MODULES}/money/desktop/Kas.tsx`,
      `${MODULES}/money/desktop/OpenFirst.tsx`,
      `${MODULES}/repair/desktop/OpeningKit.tsx`,
    ],
  ],
  stock: [
    [`${MODULES}/inventory/screens/PartsSurface.tsx`],
    [`${MODULES}/inventory/desktop/PartsPage.tsx`, `${MODULES}/inventory/desktop/PartsSection.tsx`],
  ],
  orders: [
    [`${MODULES}/purchasing/screens/PurchasingSurface.tsx`],
    [`${MODULES}/purchasing/desktop/OrdersPage.tsx`],
  ],
  supplierBills: [
    [
      `${MODULES}/purchasing/screens/BillDetail.tsx`,
      `${MODULES}/purchasing/screens/BillForm.tsx`,
      `${MODULES}/purchasing/screens/PayStep.tsx`,
      `${MODULES}/purchasing/screens/RefundStep.tsx`,
    ],
    [`${MODULES}/purchasing/desktop/bills.tsx`, `${MODULES}/purchasing/desktop/payments.tsx`],
  ],
  supplierReturns: [
    [
      `${MODULES}/purchasing/screens/ReturnScreens.tsx`,
      `${MODULES}/purchasing/screens/ClaimScreens.tsx`,
    ],
    [`${MODULES}/purchasing/desktop/returns.tsx`, `${MODULES}/purchasing/desktop/claims.tsx`],
  ],
  suppliers: [
    [
      `${MODULES}/purchasing/screens/SupplierPage.tsx`,
      `${MODULES}/purchasing/screens/SupplierScreens.tsx`,
      `${MODULES}/purchasing/screens/ConsignmentScreens.tsx`,
      `${MODULES}/purchasing/screens/GudangAccount.tsx`,
    ],
    [
      `${MODULES}/purchasing/desktop/supplier.tsx`,
      `${MODULES}/purchasing/desktop/consignment.tsx`,
      `${MODULES}/purchasing/desktop/gudang.tsx`,
    ],
  ],
  transfers: [
    [`${MODULES}/inventory/screens/transfers/TransfersSurface.tsx`],
    [`${MODULES}/inventory/desktop/TransfersPage.tsx`],
  ],
  opname: [
    [`${MODULES}/inventory/screens/opname/OpnameSurface.tsx`],
    [`${MODULES}/inventory/desktop/OpnamePage.tsx`],
  ],
  attendance: [
    [`${MODULES}/pay/screens/Attendance.tsx`],
    [`${MODULES}/pay/desktop/AttendancePage.tsx`],
  ],
  schedule: [[`${MODULES}/pay/screens/Week.tsx`], [`${MODULES}/pay/desktop/WeekPage.tsx`]],
  payroll: [[`${MODULES}/pay/screens/PaySurface.tsx`], [`${MODULES}/pay/desktop/GajiPage.tsx`]],
  staff: [
    [`${PHONE}/staff/StaffScreen.tsx`, `${PHONE}/staff/StaffPages.tsx`],
    [`${PC}/settings/StaffPanel.tsx`],
  ],
  staffPins: [[`${PHONE}/pin/StaffPinScreen.tsx`], [`${PC}/settings/StaffPinsPanel.tsx`]],
  limits: [
    [`${PHONE}/staff/LimitsScreen.tsx`, `${MODULES}/money/screens/CostLimit.tsx`],
    [`${PC}/settings/LimitsPanel.tsx`, `${MODULES}/money/desktop/CostLimit.tsx`],
  ],
  roles: [[`${PHONE}/staff/RolesScreen.tsx`], [`${PC}/settings/RolesPanel.tsx`]],
  audit: [[`${MODULES}/audit/screens/AuditLog.tsx`], [`${MODULES}/audit/desktop/AuditPage.tsx`]],
  chat: [
    [`${PHONE}/chat/ChatHome.tsx`, `${PHONE}/chat/ShareInSheet.tsx`],
    [`${PC}/chat/ChatPage.tsx`],
  ],
  clock: [
    [`${MODULES}/pay/screens/Attendance.tsx#ClockScreen`],
    [`${MODULES}/pay/desktop/AttendancePage.tsx#ClockDialog`],
  ],
  ownPay: [
    [`${MODULES}/pay/screens/PayScreens.tsx#OwnPay`],
    [`${MODULES}/pay/desktop/GajiPage.tsx#OwnPayDialog`],
  ],
  practice: [
    [
      `${MODULES}/repair/screens/Lessons.tsx`,
      `${MODULES}/repair/screens/PracticeOffer.tsx`,
      `${MODULES}/repair/screens/LearnHere.tsx`,
      `${MODULES}/repair/screens/PracticeBar.tsx`,
    ],
    [
      `${MODULES}/repair/desktop/Lessons.tsx`,
      `${MODULES}/repair/desktop/PracticeOffer.tsx`,
      `${MODULES}/repair/desktop/LearnHere.tsx`,
      `${MODULES}/repair/desktop/PracticeBar.tsx`,
      `${MODULES}/repair/desktop/LessonCoach.tsx`,
    ],
  ],
  account: [
    [
      `${PHONE}/settings/SettingsScreen.tsx`,
      `${PHONE}/pin/ChangePinScreen.tsx`,
      `${PHONE}/pin/ApprovalPinScreen.tsx`,
      `${PHONE}/settings/ChangePasswordScreen.tsx`,
      `${PHONE}/PersonPhotoSheet.tsx`,
    ],
    [`${PC}/settings/AccountPanel.tsx`, `${PC}/approval-pin.tsx`, `${PC}/PersonPhotoDialog.tsx`],
  ],
  intakeOptions: [
    [`${MODULES}/repair/screens/IntakeOptionsScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#IntakeListSettings`],
  ],
  cancelFees: [
    [`${MODULES}/repair/screens/CancelFeesScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#CancelFeesSettings`],
  ],
  storeHours: [
    [`${MODULES}/repair/screens/StoreHoursScreen.tsx`],
    [`${MODULES}/repair/desktop/StoreHours.tsx`],
  ],
  uncollected: [
    [`${MODULES}/repair/screens/UncollectedDaysScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#UncollectedSettings`],
  ],
  messages: [
    [`${MODULES}/repair/screens/MessagesScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#MessagesSettings`],
  ],
  whatsAppNumber: [
    [`${MODULES}/repair/screens/WhatsAppNumberScreen.tsx`],
    [`${MODULES}/repair/desktop/WhatsAppNumber.tsx`],
  ],
  skills: [
    [`${MODULES}/repair/screens/TechnicianSkillsScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#SkillsSettings`],
  ],
  slip: [
    [`${MODULES}/repair/screens/PrintSettingsScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#SlipSettings`],
  ],
  paymentMethods: [
    [`${MODULES}/money/screens/PaymentMethods.tsx`],
    [`${MODULES}/money/desktop/PaymentMethods.tsx`],
  ],
  moneyCategories: [
    [`${MODULES}/money/screens/MoneyCategories.tsx`],
    [`${MODULES}/money/desktop/MoneyCategories.tsx`],
  ],
  moneyRecurring: [
    [`${MODULES}/money/screens/RecurringCosts.tsx`],
    [`${MODULES}/money/desktop/RecurringCosts.tsx`],
  ],
  priceCategories: [
    [`${MODULES}/sales/screens/PriceCategories.tsx`],
    [`${MODULES}/sales/desktop/PriceCategories.tsx`],
  ],
  warranties: [
    [`${MODULES}/sales/screens/Warranties.tsx`],
    [`${MODULES}/sales/desktop/Warranties.tsx`],
  ],
  pakets: [[`${MODULES}/sales/screens/Pakets.tsx`], [`${MODULES}/sales/desktop/Pakets.tsx`]],
  cashRounding: [
    [`${MODULES}/sales/screens/CashRounding.tsx`],
    [`${MODULES}/sales/desktop/CashRounding.tsx`],
  ],
  stores: [
    [`${PHONE}/staff/StoresScreen.tsx`, `${PHONE}/staff/CloseStorePage.tsx`],
    [`${PC}/settings/StoresPanel.tsx`, `${PC}/settings/CloseStoreDialog.tsx`],
  ],
  devices: [[`${PHONE}/settings/DevicesScreen.tsx`], [`${PC}/settings/DevicesPanel.tsx`]],
  searchWords: [
    [`${MODULES}/search-words/screens/SearchWordsScreen.tsx`],
    [`${MODULES}/search-words/desktop/index.tsx`],
  ],
  aiLimits: [[`${PHONE}/settings/AiLimitsScreen.tsx`], [`${PC}/settings/AiLimitsPanel.tsx`]],
  idleLock: [[`${PHONE}/settings/IdleLockScreen.tsx`], [`${PC}/settings/IdleLockPanel.tsx`]],
  missedRepairs: [
    [`${MODULES}/repair/screens/MissedRepairsScreen.tsx`],
    [`${MODULES}/repair/desktop/MissedRepairs.tsx`],
  ],
  device: [
    [
      `${PHONE}/settings/SettingsScreen.tsx`,
      `${PHONE}/settings/RenameDeviceScreen.tsx`,
      `${PHONE}/setup/DeviceSetupScreen.tsx`,
      `${PHONE}/sync-status/SyncStatusScreen.tsx`,
      `${MODULES}/repair/screens/PaperScreen.tsx`,
      `${MODULES}/sales/screens/ReceiptPrinter.tsx`,
    ],
    [
      `${PC}/settings/SettingsPage.tsx#ComputerPanel`,
      `${PC}/settings/ShortcutsCard.tsx`,
      `${PC}/setup/DeviceSetupPage.tsx`,
      `${PC}/SyncStatus.tsx`,
      `${PC}/browser-push.tsx`,
      `${MODULES}/repair/desktop/PrintSettings.tsx`,
      `${MODULES}/sales/desktop/ReceiptPrintSettings.tsx`,
    ],
  ],
};

/** What draws labels and is no screen of its own: Tanya AI, the frame, log-in, and shared parts. */
const NO_SCREEN = [
  /\/screen-kit\//,
  // The app has no Catatan in its menus.
  /\/notes\//,
  /DraftCard\.tsx$/,
  /\/(?:NewServisanCard|ClockAsk|ClockReminder|PaymentMethodField|NothingHere|EverywhereButton)\.tsx$/,
  /screens\/(?:assistant\/(?!Beranda|Reports)|switcher|stores|enrollment)/,
  /screens\/(?:team|sales|repair|money|inventory)\/\w*(?:Home|Staff)\.tsx$/,
  /screens\/pin\/(?:Forgotten)?Pin(?:Setup)?Screen\.tsx$/,
  /renderer\/(?:auth\/|assistant\/(?!Beranda|Reports)|setup\/PrinterReminder)/,
  /renderer\/(?!browser-push)[\w-]+\.tsx$/,
];
const DRAWN = [`${MODULES}/*/{screens,desktop}/**/*.tsx`, `${PHONE}/**/*.tsx`, `${PC}/**/*.tsx`];

const DECLARATION = /^(?:export )?(?:async )?(?:function|const|class) (\w+)/;
const IMPORT = /^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm;
const REEXPORT = /^export\s+\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm;
/** A key wherever it is written: in a translator's call, a choice between two, or a table of them. */
const KEY = /'([a-zA-Z]\w*(?:\.\w+)+)'/g;
/** A key made of parts, for one of each kind: "auth.reports.tab." and the report. */
const KEYS = /`([a-zA-Z]\w*(?:\.\w+)*\.\w*)\$\{[^}`]*\}((?:\.?\w+)*)`/g;
const CATALOG = [
  ...new Set(
    [...loadReservedCatalogs(), ...loadModuleCatalogs()].flatMap((source) =>
      flattenSource(source).map(({ key }) => key),
    ),
  ),
];
const IN_CATALOG = new Set(CATALOG);

/** The keys a piece of source names, with where. */
function* keysIn(text) {
  for (const { 1: key, index } of text.matchAll(KEY)) if (IN_CATALOG.has(key)) yield { key, index };
  for (const { 1: start, 2: end, index } of text.matchAll(KEYS)) {
    for (const key of CATALOG) {
      const part = key.slice(start.length, key.length - end.length);
      if (key.startsWith(start) && key.endsWith(end) && /^\w+$/.test(part)) yield { key, index };
    }
  }
}
/** What is pressed, and what is filled in, by the name of the part that draws it. */
const PRESSED = /(?:Button|Link|ListRow|MenuRow|Fab|Action)$/;
const FILLED = /(?:Field|Input|Picker|Select|Toggle|Switch|Stepper|Choice|ChoiceList|Checkbox)$/;

/** The words of a form's or dialog's own button, handed to the part that draws it. */
const PRESSED_LABEL = /^(?:confirm|action|primary|submit|save|add)Label$/;

/** Those of them that save or send what a form holds. */
const OWN_BUTTON = /^(?:primary|submit|save)Label$/;

/** The attribute or field a key is written in. */
const attributeAt = (text, at) =>
  /(\w+)\s*(?:=\s*\{|:)[^{}<>]*$/.exec(text.slice(0, at))?.[1] ?? '';

/** What a label is: `!` pressed, `=` filled in, `#` a heading, or nothing known. */
function kindAt(text, at) {
  const before = text.slice(0, at);
  const attribute = attributeAt(text, at);
  if (/^(?:title|heading|header)$/.test(attribute)) return '#';
  if (/^(?:hint|summary|message|secondaryText|placeholder|empty\w*)$/.test(attribute)) return '';
  const part = [...before.matchAll(/<([A-Z]\w*)/g)].at(-1)?.[1] ?? '';
  if (PRESSED_LABEL.test(attribute)) return '!';
  if (/Label$/.test(attribute)) return '';
  if (PRESSED.test(part)) return '!';
  if (FILLED.test(part)) return '=';
  // An entry of a menu, or an action handed to the part that draws it.
  return attribute === 'label' && /^[^{}]*\bon(?:Press|Select|Click)\b/.test(text.slice(at))
    ? '!'
    : '';
}

/** What went wrong or is still missing, and what a screen reader is told, is not what to tap. */
const NOT_A_LABEL =
  /(?:^|\.)(?:needs[A-Z]\w*|errors?|rejection|failed|failure|problems?|a11y|loading)\b|(?:Failed|Error|Problem|Aria|A11y)$/;
/** An owner reading the store's chats is not told to the staff, on a screen or in an answer. */
const NOT_TOLD = /^auth\.chat\.(?:oversee|all)/;

/** A screen another one leads to keeps its labels to itself. */
const ENTRIES = new Set(
  Object.values(SCREEN_FILES)
    .flat(2)
    .filter((entry) => !entry.includes('#')),
);

const cache = new Map();

/** A file's top-level declarations, and where the names it uses come from. */
function parsed(path) {
  if (cache.has(path)) return cache.get(path);
  const source = readFileSync(join(REPO_ROOT, path), 'utf8');
  const parts = new Map();
  let name = '';
  for (const line of source.split('\n')) {
    name = DECLARATION.exec(line)?.[1] ?? name;
    if (name !== '') parts.set(name, `${parts.get(name) ?? ''}${line}\n`);
  }
  const from = new Map();
  for (const pattern of [IMPORT, REEXPORT]) {
    for (const [, names, target] of source.matchAll(pattern)) {
      const file = resolved(path, target);
      if (file === null) continue;
      for (const one of names.split(',')) {
        if (/^\s*type\s/.test(one)) continue;
        const [was, as = was] = one.trim().split(/\s+as\s+/);
        if (was) from.set(as, { file, name: was });
      }
    }
  }
  const file = { parts, from };
  cache.set(path, file);
  return file;
}

function resolved(path, target) {
  const base = join(dirname(path), target).replace(/\.js$/, '');
  return (
    ['.tsx', '.ts'].map((end) => `${base}${end}`).find((one) => existsSync(join(REPO_ROOT, one))) ??
    null
  );
}

/** The module or the app folder a file is in: a screen's labels are its own, not the shared kit's. */
const homeOf = (path) =>
  path.startsWith(MODULES) ? path.split('/').slice(0, 4).join('/') : dirname(path);

/** The files some screen's labels were read from. */
const reached = new Set();

/** A part that is a page, a form or a question of its own: a component other files may draw. */
const isPart = ({ text, name }) =>
  /^[A-Z]\w*[a-z]/.test(name) && new RegExp(`^export [^\\n]*\\b${name}\\b`).test(text);

/**
 * The keys of the labels an entry draws, a line for each part of it in the order the screen reaches
 * them: what a part draws through its own helpers is on its line, so no two forms are told as one.
 */
function labelsOf(entries) {
  const own = new Set(entries.map((entry) => entry.split('#')[0]));
  const lines = new Map();
  /** Where a name is declared, among the files that are this screen's own. */
  const declared = (at, home) => {
    const { parts, from } = parsed(at.file);
    if (homeOf(at.file) !== home || (ENTRIES.has(at.file) && !own.has(at.file))) return null;
    const text = parts.get(at.name);
    if (text !== undefined) return { ...at, text, id: `${at.file}#${at.name}` };
    return from.has(at.name) ? declared(from.get(at.name), home) : null;
  };
  for (const entry of entries) {
    const [path, only] = entry.split('#');
    const home = homeOf(path);
    const names = only === undefined ? [...parsed(path).parts.keys()] : [only];
    const start = names.map((name) => declared({ file: path, name }, home));
    if (start.includes(null)) throw new Error(`no ${entry}`);
    // What no part of the file draws is a line of its own, last.
    const waiting = [...start.filter(isPart), ...start.filter((one) => !isPart(one))];
    const drawn = new Set();
    for (let part = waiting.shift(); part !== undefined; part = waiting.shift()) {
      if (lines.has(part.id) || drawn.has(part.id)) continue;
      const keys = new Map();
      /** The part's own button: under its fields on the screen, wherever its source names it. */
      const ends = [];
      lines.set(part.id, keys);
      const inside = [part];
      const seen = new Set([part.id]);
      for (let at = inside.shift(); at !== undefined; at = inside.shift()) {
        drawn.add(at.id);
        reached.add(at.file);
        for (const { key, index } of keysIn(at.text)) {
          if (NOT_A_LABEL.test(key) || NOT_TOLD.test(key)) continue;
          const kind = kindAt(at.text, index);
          if (kind !== '' || !keys.has(key)) keys.set(key, kind);
          if (at === part && OWN_BUTTON.test(attributeAt(at.text, index))) ends.push(key);
        }
        const { parts, from } = parsed(at.file);
        for (const [name] of at.text.matchAll(/[A-Za-z_]\w*/g)) {
          if (!parts.has(name) && !from.has(name)) continue;
          const next = declared({ file: at.file, name }, home);
          if (next === null || seen.has(next.id)) continue;
          seen.add(next.id);
          (isPart(next) ? waiting : inside).push(next);
        }
      }
      for (const key of ends) {
        const kind = keys.get(key);
        keys.delete(key);
        keys.set(key, kind);
      }
    }
  }
  const told = [...lines.values()].filter((keys) => keys.size > 0);
  if (told.length === 0) throw new Error(`no labels: ${entries}`);
  return told.map((keys) => [...keys].map(([key, kind]) => `${kind}${key}`).join(' '));
}

export async function renderScreens() {
  const screens = Object.fromEntries(
    Object.entries(SCREEN_FILES).map(([screen, [phone, pc]]) => [
      screen,
      { phone: labelsOf(phone), pc: labelsOf(pc) },
    ]),
  );
  // A part drawn by no screen named here would be told of nowhere.
  const left = globSync(DRAWN, { cwd: REPO_ROOT }).filter(
    (path) =>
      !reached.has(path) &&
      !/\.test\.tsx$/.test(path) &&
      !NO_SCREEN.some((one) => one.test(path)) &&
      !keysIn(readFileSync(join(REPO_ROOT, path), 'utf8')).next().done,
  );
  if (left.length > 0) {
    throw new Error(`name the screen these are part of in SCREEN_FILES: ${left.join(', ')}`);
  }
  const output = `// AUTO-GENERATED from the screens' source; change a screen, then run:
// pnpm --filter @bolusi/i18n i18n:gen
import type { AppScreen } from '@bolusi/schemas';

/**
 * The labels of each screen, as catalog keys: one line for each page, form or question of it. A key after "!" is
 * pressed, after "=" filled in, after "#" a heading.
 */
export const SCREEN_LABELS: Readonly<
  Record<AppScreen, Readonly<Record<'phone' | 'pc', readonly string[]>>>
> = ${JSON.stringify(screens)};
`;
  return format(output, { ...(await resolveConfig(SCREENS_PATH)), filepath: SCREENS_PATH });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  mkdirSync(dirname(SCREENS_PATH), { recursive: true });
  writeFileSync(SCREENS_PATH, await renderScreens());
  console.log(`i18n:gen: wrote ${relative(REPO_ROOT, SCREENS_PATH)}`);
}
