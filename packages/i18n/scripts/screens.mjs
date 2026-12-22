// The labels of every screen of the phone and the PC, read out of the screens' own source, for Tanya
// AI to say where something is and what to tap (docs/ai.md, "Help with Bolusi"). Rewritten by
// `i18n:gen` and compared by `i18n:check`, so what it says is what the screens say.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { format, resolveConfig } from 'prettier';

import { REPO_ROOT } from './catalog.mjs';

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
  start: [[`${MODULES}/repair/screens/StartScreen.tsx`], [`${MODULES}/repair/desktop/Start.tsx`]],
  attention: [
    [
      `${MODULES}/repair/screens/AttentionList.tsx`,
      `${MODULES}/approvals/screens/ApprovalViews.tsx`,
    ],
    [`${MODULES}/repair/desktop/Attention.tsx`, `${MODULES}/approvals/desktop/ApprovalViews.tsx`],
  ],
  summary: [[`${PHONE}/assistant/BerandaScreen.tsx`], [`${PC}/assistant/BerandaPage.tsx`]],
  reports: [[`${PHONE}/assistant/ReportsScreen.tsx`], [`${PC}/assistant/ReportsPage.tsx`]],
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
    [`${MODULES}/sales/screens/Customers.tsx`],
    [`${MODULES}/sales/desktop/CustomersPage.tsx`],
  ],
  board: [
    [`${MODULES}/repair/screens/RepairBoard.tsx`, `${MODULES}/repair/screens/TicketDetail.tsx`],
    [`${MODULES}/repair/desktop/Board.tsx`, `${MODULES}/repair/desktop/TicketPane.tsx`],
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
      `${MODULES}/money/screens/KasHistory.tsx`,
    ],
    [`${MODULES}/money/desktop/Kas.tsx`],
  ],
  stock: [
    [`${MODULES}/inventory/screens/PartsSurface.tsx`],
    [`${MODULES}/inventory/desktop/PartsPage.tsx`],
  ],
  orders: [
    [`${MODULES}/purchasing/screens/PurchasingSurface.tsx`],
    [`${MODULES}/purchasing/desktop/OrdersPage.tsx`],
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
  payroll: [[`${MODULES}/pay/screens/PaySurface.tsx`], [`${MODULES}/pay/desktop/GajiPage.tsx`]],
  staff: [
    [`${PHONE}/staff/StaffScreen.tsx`, `${PHONE}/staff/StaffPages.tsx`],
    [`${PC}/settings/StaffPanel.tsx`],
  ],
  staffPins: [[`${PHONE}/pin/StaffPinScreen.tsx`], [`${PC}/settings/StaffPinsPanel.tsx`]],
  limits: [[`${PHONE}/staff/LimitsScreen.tsx`], [`${PC}/settings/LimitsPanel.tsx`]],
  roles: [[`${PHONE}/staff/RolesScreen.tsx`], [`${PC}/settings/RolesPanel.tsx`]],
  audit: [[`${MODULES}/audit/screens/AuditLog.tsx`], [`${MODULES}/audit/desktop/AuditPage.tsx`]],
  chat: [[`${PHONE}/chat/ChatHome.tsx`], [`${PC}/chat/ChatPage.tsx`]],
  clock: [[`${MODULES}/pay/screens/ClockAsk.tsx`], [`${MODULES}/pay/desktop/ClockAsk.tsx`]],
  ownPay: [
    [`${MODULES}/pay/screens/PayScreens.tsx#OwnPay`],
    [`${MODULES}/pay/desktop/GajiPage.tsx#OwnPayDialog`],
  ],
  account: [
    [
      `${PHONE}/settings/SettingsScreen.tsx`,
      `${PHONE}/pin/ChangePinScreen.tsx`,
      `${PHONE}/pin/ApprovalPinScreen.tsx`,
      `${PHONE}/settings/ChangePasswordScreen.tsx`,
    ],
    [`${PC}/settings/AccountPanel.tsx`, `${PC}/approval-pin.tsx`],
  ],
  intakeOptions: [
    [`${MODULES}/repair/screens/IntakeOptionsScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#IntakeListSettings`],
  ],
  cancelFees: [
    [`${MODULES}/repair/screens/CancelFeesScreen.tsx`],
    [`${MODULES}/repair/desktop/Settings.tsx#CancelFeesSettings`],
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
  stores: [[`${PHONE}/staff/StoresScreen.tsx`], [`${PC}/settings/StoresPanel.tsx`]],
  devices: [[`${PHONE}/settings/DevicesScreen.tsx`], [`${PC}/settings/DevicesPanel.tsx`]],
  searchWords: [
    [`${MODULES}/search-words/screens/SearchWordsScreen.tsx`],
    [`${MODULES}/search-words/desktop/index.tsx`],
  ],
  aiLimits: [[`${PHONE}/settings/AiLimitsScreen.tsx`], [`${PC}/settings/AiLimitsPanel.tsx`]],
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
      `${PC}/setup/DeviceSetupPage.tsx`,
      `${PC}/SyncStatus.tsx`,
    ],
  ],
};

const DECLARATION = /^(?:export )?(?:async )?(?:function|const|class) (\w+)/;
const IMPORT = /^import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm;
const REEXPORT = /^export\s+\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm;
/** Every translator of the app: `t`, and each module's own (`tn`, `tm`, `tsales`). */
const LABEL = /\b(?:t|t[a-z]{1,6})\(\s*'([a-zA-Z]\w*(?:\.\w+)+)'/g;
/** What is pressed, and what is filled in, by the name of the part that draws it. */
const PRESSED = /(?:Button|Link|ListRow|MenuRow|Fab|Action)$/;
const FILLED = /(?:Field|Input|Picker|Select|Toggle|Switch|Stepper|Choice|ChoiceList|Checkbox)$/;

/** What a label is: `!` pressed, `=` filled in, `#` a heading, or nothing known. */
function kindAt(text, at) {
  const before = text.slice(0, at);
  const attribute = /(\w+)\s*(?:=\s*\{|:)[^{}<>]*$/.exec(before)?.[1] ?? '';
  if (/^(?:title|heading|header)$/.test(attribute)) return '#';
  if (/^(?:hint|summary|message|secondaryText|placeholder|empty\w*)$/.test(attribute)) return '';
  const part = [...before.matchAll(/<([A-Z]\w*)/g)].at(-1)?.[1] ?? '';
  if (/Label$/.test(attribute) && attribute !== 'confirmLabel' && attribute !== 'actionLabel') {
    return '';
  }
  if (/^(?:confirmLabel|actionLabel)$/.test(attribute) || PRESSED.test(part)) return '!';
  if (FILLED.test(part)) return '=';
  // An entry of a menu, or an action handed to the part that draws it.
  return attribute === 'label' && /^[^{}]*\bon(?:Press|Select|Click)\b/.test(text.slice(at))
    ? '!'
    : '';
}

/** What went wrong, and what a screen reader is told, is not what to tap. */
const NOT_A_LABEL =
  /(?:^|\.)(?:errors?|rejection|failed|a11y|loading)\b|(?:Failed|Error|Aria|A11y)$/;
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

/** The keys of the labels an entry draws, file by file, in the order the screen reaches them. */
function labelsOf(entries) {
  const own = new Set(entries.map((entry) => entry.split('#')[0]));
  const elsewhere = (file) => ENTRIES.has(file) && !own.has(file);
  const seen = new Set();
  const labels = new Map();
  for (const entry of entries) {
    const [path, only] = entry.split('#');
    const home = homeOf(path);
    const start = only === undefined ? [...parsed(path).parts.keys()] : [only];
    if (start.some((name) => !parsed(path).parts.has(name))) throw new Error(`no ${entry}`);
    const queue = start.map((name) => ({ file: path, name }));
    for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
      const id = `${at.file}#${at.name}`;
      if (seen.has(id) || homeOf(at.file) !== home || elsewhere(at.file)) continue;
      seen.add(id);
      const { parts, from } = parsed(at.file);
      const text = parts.get(at.name);
      if (text === undefined) {
        if (from.has(at.name)) queue.push(from.get(at.name));
        continue;
      }
      const keys = labels.get(at.file) ?? new Map();
      for (const match of text.matchAll(LABEL)) {
        const [, key] = match;
        if (NOT_A_LABEL.test(key) || NOT_TOLD.test(key)) continue;
        const kind = kindAt(text, match.index);
        if (kind !== '' || !keys.has(key)) keys.set(key, kind);
      }
      labels.set(at.file, keys);
      for (const [name] of text.matchAll(/[A-Za-z_]\w*/g)) {
        if (parts.has(name)) queue.push({ file: at.file, name });
        else if (from.has(name)) queue.push(from.get(name));
      }
    }
  }
  if ([...labels.values()].every((keys) => keys.size === 0))
    throw new Error(`no labels: ${entries}`);
  return [...labels.values()]
    .filter((keys) => keys.size > 0)
    .map((keys) => [...keys].map(([key, kind]) => `${kind}${key}`).join(' '));
}

export async function renderScreens() {
  const screens = Object.fromEntries(
    Object.entries(SCREEN_FILES).map(([screen, [phone, pc]]) => [
      screen,
      { phone: labelsOf(phone), pc: labelsOf(pc) },
    ]),
  );
  const output = `// AUTO-GENERATED from the screens' source; change a screen, then run:
// pnpm --filter @bolusi/i18n i18n:gen
import type { AppScreen } from '@bolusi/schemas';

/**
 * The labels of each screen, as catalog keys: one line for each part of it. A key after "!" is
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
