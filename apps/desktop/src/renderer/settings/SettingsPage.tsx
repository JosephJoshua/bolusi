// The PC's Settings, the phone's Settings in a desktop layout: the pages down the left, the chosen
// one beside them. Each page shows only for someone allowed to use it (the core and the server
// still decide every change), so a cashier sees their account and this computer, an owner the
// store's people, repair and payment settings too. A page with unsaved changes asks before it is
// left.
import { localeNameKey, localeOptions } from '@bolusi/device/models/settings/model';
import { getLocale, t, type Locale } from '@bolusi/i18n';
import {
  MoneyCategoriesSettings,
  RecurringCostsSettings,
  PaymentMethodsSettings,
  managesCategories,
  managesPaymentMethods,
  tm,
  useMoneyRuntime,
} from '@bolusi/modules/money/desktop';
import {
  CancelFeesSettings,
  DiscardChangesDialog,
  INTAKE_LIST_KEY,
  INTAKE_OPTION_LISTS,
  IntakeListSettings,
  PrintSettings,
  repairAbilities,
  repairSettingsAccess,
  salesRuntimeOf,
  SkillsSettings,
  SlipSettings,
  MessagesSettings,
  MissedRepairsSettings,
  deskDocumentPrinter,
  WhatsAppNumberSettings,
  StoreHoursSettings,
  UncollectedSettings,
  tn,
  useRepairRuntime,
  type IntakeOptionList,
  type StorePlaces,
} from '@bolusi/modules/repair/desktop';
import { InventoryRuntimeProvider } from '@bolusi/modules/inventory/desktop';
import {
  managesPriceCategories,
  managesWarranties,
  managesCashRounding,
  managesPakets,
  CashRoundingSettings,
  PaketsSettings,
  PriceCategoriesSettings,
  WarrantiesSettings,
  ReceiptPrintSettings,
  SalesRuntimeProvider,
  tsales,
  type SalesRuntime,
} from '@bolusi/modules/sales/desktop';
import { managesSearchWords } from '@bolusi/modules/search-words';
import { SearchWordsSettings } from '@bolusi/modules/search-words/desktop';
import {
  Button,
  Card,
  ChoiceList,
  Fact,
  FactGrid,
  PageHeader,
  SearchField,
  Section,
  SectionNav,
  SettingsPanel,
  Tooltip,
  type SectionNavGroup,
  SettingsActionsPlace,
  SettingsTitleShown,
  Tabs,
} from '@bolusi/ui-web';
import { Compass } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { CounterPerson } from '../Counter.js';
import { useToastScope } from '@bolusi/modules/screen-kit';
import { MediaSettings } from '../media-choice.js';
import { ChatSoundSwitch } from '../chat-sound.js';
import { StartWithWindows } from '../startup.js';
import { useAppVersion } from '../updates.js';
import { BrowserAlertsSettings } from '../browser-push.js';
import { BrowserInstallSettings, useBrowserInstall } from '../browser-install.js';
import type { SettingsAccess } from './access.js';
import { ApprovalPinCard } from '../approval-pin.js';
import { AccountPanel } from './AccountPanel.js';
import { DevicesPanel } from './DevicesPanel.js';
import { AiLimitsPanel } from './AiLimitsPanel.js';
import { IdleLockPanel } from './IdleLockPanel.js';
import { LimitsPanel } from './LimitsPanel.js';
import { DEVICE_WORDS, RenameDeviceDialog, type DeviceWords } from './RenameDevice.js';
import { RolesPanel } from './RolesPanel.js';
import { SettingsFound, type FoundGroup } from './SettingsFound.js';
import { ShortcutsCard } from './ShortcutsCard.js';
import { StoresPanel } from './StoresPanel.js';
import { StaffPanel } from './StaffPanel.js';
import { StaffPinsPanel } from './StaffPinsPanel.js';

export type SettingsPageKey =
  | 'account'
  | 'staff'
  | 'staffPins'
  | 'devices'
  | 'limits'
  | 'aiLimits'
  | 'idleLock'
  | 'missedRepairs'
  | 'roles'
  | 'stores'
  | 'fees'
  | 'uncollected'
  | 'storeHours'
  | 'messages'
  | 'whatsAppNumber'
  | 'skills'
  | 'slip'
  | 'paymentMethods'
  | 'moneyCategories'
  | 'moneyRecurring'
  | 'priceCategories'
  | 'warranties'
  | 'cashRounding'
  | 'pakets'
  | 'searchWords'
  | `options.${IntakeOptionList}`
  | 'computer';

/** Asks the page being left whether it may go; `proceed` runs once it may. */
export type LeaveGuard = (proceed: () => void) => void;

/** From this many pages on, the list of settings has a search above it. */
const SEARCHED_PAGES = 12;

/** What each page is for, in the words of its row on the phone: a page is found by these too. */
function aboutPage(page: SettingsPageKey, access: SettingsAccess): string {
  switch (page) {
    case 'account':
      return [
        ...(access.changePin === undefined ? [] : [t('auth.pin.change.title')]),
        ...(access.changePassword === undefined ? [] : [t('auth.password.cardTitle')]),
        ...(access.approvalPin === undefined ? [] : [t('auth.approval.title')]),
      ].join(', ');
    // Each person's page gives them a new PIN, which an owner looks for by name.
    case 'staff':
      return `${t('auth.staff.settingsSummary')}. ${t('auth.pin.staff.title')}`;
    case 'staffPins':
      return t('core.settings.staffPinsSummary');
    case 'computer':
      return [
        t('core.settings.printing'),
        tsales('sales.receipt.printer'),
        t('core.settings.language'),
        t('core.settings.notifications'),
        t('auth.pc.shortcuts.title'),
      ].join(', ');
    case 'stores':
      return t('auth.stores.settingsSummary');
    case 'storeHours':
      return tn('repair.storeHours.summary');
    case 'devices':
      return t('auth.devices.settingsSummary');
    case 'idleLock':
      return t('auth.idleLock.settingsSummary');
    case 'aiLimits':
      return t('auth.aiLimits.settingsSummary');
    case 'searchWords':
      return t('platform.searchWords.summary');
    case 'fees':
      return tn('repair.fees.summary');
    case 'uncollected':
      return tn('repair.uncollected.summary');
    case 'messages':
      return tn('repair.messages.summary');
    case 'whatsAppNumber':
      return tn('repair.number.summary');
    case 'skills':
      return tn('repair.skills.summary');
    case 'slip':
      return tn('repair.printSettings.summary');
    case 'missedRepairs':
      return tn('repair.missed.summary');
    case 'paymentMethods':
      return tm('money.methods.summary');
    case 'moneyCategories':
      return tm('money.categories.summary');
    case 'moneyRecurring':
      return tm('money.recurring.summary');
    case 'priceCategories':
      return tsales('sales.categories.summary');
    case 'warranties':
      return tsales('sales.warranty.summary');
    case 'pakets':
      return tsales('sales.pakets.summary');
    case 'cashRounding':
      return tsales('sales.rounding.summary');
    case 'limits':
      return t('auth.limits.settingsSummary');
    default:
      return '';
  }
}

/** The pages whose name, whose group's name or what they are for holds every word typed. */
function findPages(
  groups: readonly SectionNavGroup<SettingsPageKey>[],
  typed: string,
  access: SettingsAccess,
): readonly FoundGroup<SettingsPageKey>[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return groups
    .map((group) => ({
      key: group.key,
      title: group.title,
      items: group.items
        .map(({ value, label }) => ({ value, label, about: aboutPage(value, access) }))
        .filter((item) => {
          const name = `${group.title ?? ''} ${item.label} ${item.about}`.toLowerCase();
          return words.every((word) => name.includes(word));
        }),
    }))
    .filter((group) => group.items.length > 0);
}

/** The pages of Tim's Karyawan section: the store's people, their PINs, jabatan and limits. */
const STAFF_PAGES: ReadonlySet<SettingsPageKey> = new Set([
  'staff',
  'staffPins',
  'limits',
  'roles',
]);

/** Whether this person looks after colleagues here, so Tim has a Karyawan section for them. */
export function managesStaff(access: SettingsAccess | undefined): boolean {
  return (
    access?.staff !== undefined ||
    access?.staffPins?.canUnlock === true ||
    access?.staffPins?.canReset === true
  );
}

export function SettingsPage({
  person,
  access,
  places,
  scope = 'settings',
  trail,
  initialPage,
  onOpenInTeam,
  onOpenSetup,
  onRegisterLeaveGuard,
  inBrowser = false,
}: {
  readonly person: CounterPerson;
  /**
   * Pengaturan, or Tim's Karyawan: the same pages down the left, the colleagues' ones in Tim and
   * every other one in Pengaturan.
   */
  readonly scope?: 'settings' | 'staff';
  /** The place the page sits in, for its crumb (Tim). */
  readonly trail?: readonly { readonly key: string; readonly label: string }[] | undefined;
  readonly access: SettingsAccess;
  /** What this store keeps: a Gudang has no servisan settings. */
  readonly places: StorePlaces;
  /** The page to open on, such as "Komputer ini" from the printer reminder. */
  readonly initialPage?: SettingsPageKey | undefined;
  /** Opens a colleagues' page the search found: those are in Tim › Karyawan. */
  readonly onOpenInTeam?: ((page: SettingsPageKey) => void) | undefined;
  /** Opens this PC's setup guide again. */
  readonly onOpenSetup?: (() => void) | undefined;
  /** Lets the app's own navigation ask before leaving Settings with unsaved changes. */
  readonly onRegisterLeaveGuard?: ((guard: LeaveGuard | null) => void) | undefined;
  /** The web app: "Komputer ini" is "Browser ini". */
  readonly inBrowser?: boolean;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const repair = useMemo(
    () => repairSettingsAccess(repairAbilities(runtime.hasPermission), places),
    [runtime, places],
  );
  const money = useMoneyRuntime();
  const methods = useMemo(() => managesPaymentMethods(money), [money]);
  const categories = useMemo(() => managesCategories(money), [money]);
  const words = useMemo(() => managesSearchWords(runtime.searchWords), [runtime]);
  const sales = useMemo(() => salesRuntimeOf(runtime), [runtime]);
  const priceCategories = sales !== null && managesPriceCategories(sales);
  const warranties = sales !== null && managesWarranties(sales);
  const cashRounding = sales !== null && managesCashRounding(sales);
  const pakets = sales !== null && managesPakets(sales) && runtime.inventory !== undefined;
  const { staff, staffPins, devices, aiLimits } = access;
  const deviceWords = DEVICE_WORDS[inBrowser ? 'browser' : 'pc'];
  // Every label below follows a switch of this PC's language.
  const locale = getLocale();
  const { groups, teamGroups } = useMemo(() => {
    const all: readonly SectionNavGroup<SettingsPageKey>[] = [
      {
        key: 'you',
        part: t('core.settings.you'),
        title: null,
        items: [{ value: 'account', label: t('auth.pc.settings.account') }],
      },
      {
        key: 'team',
        title: t('core.settings.team'),
        items: [
          ...(staff === undefined
            ? []
            : [{ value: 'staff' as const, label: t('auth.staff.title') }]),
          ...(staffPins === undefined || (!staffPins.canUnlock && !staffPins.canReset)
            ? []
            : [
                {
                  value: 'staffPins' as const,
                  label: t('auth.pin.staff.title'),
                  badge:
                    staffPins.lockedCount > 0
                      ? t('auth.pc.settings.lockedCount', { count: staffPins.lockedCount })
                      : undefined,
                },
              ]),
          ...(staff?.canSetLimits === true
            ? [{ value: 'limits' as const, label: t('auth.limits.title') }]
            : []),
          // The role editor is the main owner's alone.
          ...(staff?.tenantAdmin === true
            ? [{ value: 'roles' as const, label: t('auth.roles.title') }]
            : []),
        ],
      },
      {
        key: 'business',
        part: t('core.settings.business'),
        title: t('core.settings.storesAndDevices'),
        items: [
          // Adding a store or a Gudang is the main owner's alone too.
          ...(staff?.tenantAdmin === true
            ? [{ value: 'stores' as const, label: t('auth.stores.title') }]
            : []),
          ...(repair.storeHours
            ? [{ value: 'storeHours' as const, label: tn('repair.storeHours.title') }]
            : []),
          ...(devices === undefined
            ? []
            : [{ value: 'devices' as const, label: t('auth.devices.title') }]),
          ...(staff?.tenantAdmin === true
            ? [{ value: 'idleLock' as const, label: t('auth.idleLock.title') }]
            : []),
        ],
      },
      {
        key: 'repair',
        part: t('core.settings.business'),
        title: tn('repair.board.title'),
        items: [
          ...(repair.cancelFees
            ? [{ value: 'fees' as const, label: tn('repair.fees.title') }]
            : []),
          ...(repair.uncollected
            ? [{ value: 'uncollected' as const, label: tn('repair.uncollected.title') }]
            : []),
          ...(repair.whatsAppNumber
            ? [{ value: 'whatsAppNumber' as const, label: tn('repair.number.title') }]
            : []),
          ...(repair.messages
            ? [{ value: 'messages' as const, label: tn('repair.messages.title') }]
            : []),
          ...(repair.skills
            ? [{ value: 'skills' as const, label: tn('repair.skills.title') }]
            : []),
          ...(repair.printSettings
            ? [{ value: 'slip' as const, label: tn('repair.printSettings.title') }]
            : []),
          ...(staff?.tenantAdmin === true
            ? [{ value: 'missedRepairs' as const, label: tn('repair.missed.title') }]
            : []),
        ],
      },
      {
        key: 'intake',
        part: t('core.settings.business'),
        title: tn('repair.options.title'),
        items: repair.intakeOptions
          ? INTAKE_OPTION_LISTS.map((list) => ({
              value: `options.${list}` as const,
              label: tn(INTAKE_LIST_KEY[list]),
            }))
          : [],
      },
      {
        key: 'money',
        part: t('core.settings.business'),
        title: tm('money.kas.title'),
        items: [
          ...(methods
            ? [{ value: 'paymentMethods' as const, label: tm('money.methods.title') }]
            : []),
          ...(categories
            ? [{ value: 'moneyCategories' as const, label: tm('money.categories.title') }]
            : []),
          ...(methods
            ? [{ value: 'moneyRecurring' as const, label: tm('money.recurring.title') }]
            : []),
        ],
      },
      {
        key: 'sales',
        part: t('core.settings.business'),
        title: tsales('sales.settings.section'),
        items: [
          ...(priceCategories
            ? [{ value: 'priceCategories' as const, label: tsales('sales.categories.title') }]
            : []),
          ...(warranties
            ? [{ value: 'warranties' as const, label: tsales('sales.warranty.title') }]
            : []),
          ...(pakets ? [{ value: 'pakets' as const, label: tsales('sales.pakets.title') }] : []),
          ...(cashRounding
            ? [{ value: 'cashRounding' as const, label: tsales('sales.rounding.title') }]
            : []),
        ],
      },
      {
        key: 'other',
        part: t('core.settings.business'),
        title: t('core.settings.other'),
        items: [
          ...(words
            ? [{ value: 'searchWords' as const, label: t('platform.searchWords.title') }]
            : []),
          ...(aiLimits === undefined
            ? []
            : [{ value: 'aiLimits' as const, label: t('auth.aiLimits.title') }]),
        ],
      },
      {
        key: 'computer',
        part: t(deviceWords.title),
        title: null,
        items: [{ value: 'computer', label: t('auth.pc.settings.thisPcHolds') }],
      },
    ];
    // Tim's Karyawan holds the colleagues' pages, under no heading of their own; Pengaturan the rest.
    const held = (inTeam: boolean): readonly SectionNavGroup<SettingsPageKey>[] =>
      all
        .map((group) => ({
          ...group,
          title: inTeam ? null : group.title,
          part: inTeam ? undefined : group.part,
          items: group.items.filter((item) => STAFF_PAGES.has(item.value) === inTeam),
        }))
        .filter((group) => group.items.length > 0);
    return { groups: held(scope === 'staff'), teamGroups: scope === 'staff' ? [] : held(true) };
  }, [
    scope,
    deviceWords,
    staff,
    staffPins,
    devices,
    aiLimits,
    repair,
    methods,
    categories,
    priceCategories,
    warranties,
    cashRounding,
    pakets,
    words,
    locale,
  ]);

  const [page, setPage] = useState<SettingsPageKey>(
    initialPage ?? (scope === 'staff' ? (groups[0]?.items[0]?.value ?? 'staff') : 'account'),
  );
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [dirty, setDirty] = useState(false);

  const guard: LeaveGuard = (proceed) => {
    if (!dirty) proceed();
    else setPending(() => proceed);
  };
  const latestGuard = useRef(guard);
  latestGuard.current = guard;
  useEffect(() => {
    onRegisterLeaveGuard?.((proceed) => latestGuard.current(proceed));
    return () => onRegisterLeaveGuard?.(null);
  }, [onRegisterLeaveGuard]);

  // A page someone lost access to (their grants changed) falls back to their account.
  const offered = groups.some((group) => group.items.some((item) => item.value === page));
  const current: SettingsPageKey = offered
    ? page
    : scope === 'staff'
      ? (groups[0]?.items[0]?.value ?? 'staff')
      : 'account';

  const open = (next: SettingsPageKey): void => {
    if (next !== current) guard(() => setPage(next));
  };
  // Karyawan has few pages, so they are tabs like any other place's.
  const staffTabs =
    scope === 'staff'
      ? groups.flatMap((group) =>
          group.items.map(({ value, label, badge }) => ({
            value,
            label: badge === undefined ? label : `${label} · ${badge}`,
          })),
        )
      : [];
  const pagesCount = groups.reduce((count, group) => count + group.items.length, 0);
  const [find, setFind] = useState('');
  const searching = find.trim() !== '';
  const found = searching ? findPages(groups, find, access) : [];
  // A colleague's PIN, limits or jabatan is looked for here too: the search opens it in Tim.
  const inTeam =
    searching && onOpenInTeam !== undefined
      ? findPages(teamGroups, find, access).map((group) => ({
          ...group,
          title: `${t('core.nav.team')} › ${t('auth.staff.title')}`,
        }))
      : [];
  const [actionsPlace, setActionsPlace] = useState<HTMLElement | null>(null);

  // Each section is a screen of its own: a note saved in Batas biaya AI goes when Toko opens.
  useToastScope(current);

  return (
    <>
      <PageHeader
        title={scope === 'staff' ? t('auth.staff.title') : t('core.settings.title')}
        trail={trail}
        trailLabel={trail === undefined ? undefined : t('core.nav.trail')}
        actions={
          scope === 'staff' ? (
            <div ref={setActionsPlace} className="flex items-center gap-2" />
          ) : undefined
        }
      />
      {scope === 'staff' && staffTabs.length > 1 ? (
        <div className="px-6">
          <Tabs
            items={staffTabs}
            value={current}
            onChange={open}
            label={t('auth.staff.title')}
            testId="desktop.settings.nav"
          />
        </div>
      ) : null}
      <div
        className={
          scope === 'staff' ? 'flex min-h-0 flex-1' : 'flex min-h-0 flex-1 border-t border-border'
        }
        data-testid="desktop.settings"
        // The window's close guard asks before typed changes are lost.
        data-unsaved={dirty || undefined}
      >
        {scope === 'staff' ? null : (
          <div className="w-56 shrink-0 overflow-y-auto border-r border-border px-3 pb-4 xl:w-64">
            {/* A long list: a few letters of a setting leave only it and its like. */}
            {pagesCount < SEARCHED_PAGES ? null : (
              <div className="sticky top-0 z-10 bg-surface pt-4">
                <SearchField
                  value={find}
                  onChange={setFind}
                  placeholder={t('core.settings.find')}
                  label={t('core.settings.find')}
                  clearLabel={t('core.table.clearSearch')}
                  className="w-full"
                  testId="desktop.settings.find"
                />
              </div>
            )}
            <div className="pt-4">
              {!searching ? (
                <SectionNav
                  groups={groups}
                  value={current}
                  onChange={open}
                  label={t('core.settings.title')}
                  testId="desktop.settings.nav"
                />
              ) : found.length === 0 && inTeam.length === 0 ? (
                <p className="px-3 text-body text-text-muted" data-testid="desktop.settings.none">
                  {t('core.settings.noneFound')}
                </p>
              ) : (
                <div className="flex flex-col gap-5">
                  {found.length === 0 ? null : (
                    <SettingsFound
                      groups={found}
                      value={current}
                      onOpen={open}
                      label={t('core.settings.title')}
                      testId="desktop.settings.nav"
                    />
                  )}
                  {inTeam.length === 0 || onOpenInTeam === undefined ? null : (
                    <SettingsFound
                      groups={inTeam}
                      value={null}
                      onOpen={onOpenInTeam}
                      label={t('auth.staff.title')}
                      testId="desktop.settings.inTeam"
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        <div className="min-w-0 flex-1 scroll-pane-6 pt-6" data-testid="desktop.settings.page">
          <div
            key={`${current}.${locale}`}
            className={`flex min-h-full w-full ${scope === 'staff' ? '' : 'max-w-5xl '}flex-col`}
          >
            <SettingsTitleShown.Provider value={scope === 'staff'}>
              <SettingsActionsPlace.Provider value={actionsPlace}>
                <Page
                  page={current}
                  person={person}
                  access={access}
                  sales={sales}
                  onDirtyChange={setDirty}
                  // The setup guide sets up a counter PC: its printer, camera and start with Windows.
                  onOpenSetup={inBrowser ? undefined : onOpenSetup}
                  deviceWords={deviceWords}
                  onLinkNumber={
                    groups.some((group) =>
                      group.items.some((item) => item.value === 'whatsAppNumber'),
                    )
                      ? () => setPage('whatsAppNumber')
                      : undefined
                  }
                  onOpenMessages={
                    groups.some((group) => group.items.some((item) => item.value === 'messages'))
                      ? () => setPage('messages')
                      : undefined
                  }
                />
              </SettingsActionsPlace.Provider>
            </SettingsTitleShown.Provider>
          </div>
        </div>
      </div>
      <DiscardChangesDialog
        open={pending !== null}
        onDiscard={() => {
          const proceed = pending;
          setPending(null);
          setDirty(false);
          proceed?.();
        }}
        onKeep={() => setPending(null)}
      />
    </>
  );
}

function Page({
  page,
  person,
  access,
  sales,
  onDirtyChange,
  onOpenSetup,
  deviceWords,
  onLinkNumber,
  onOpenMessages,
}: {
  readonly page: SettingsPageKey;
  readonly onLinkNumber: (() => void) | undefined;
  readonly onOpenMessages: (() => void) | undefined;
  readonly person: CounterPerson;
  readonly access: SettingsAccess;
  readonly sales: SalesRuntime | null;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onOpenSetup: (() => void) | undefined;
  readonly deviceWords: DeviceWords;
}): React.JSX.Element | null {
  const runtime = useRepairRuntime();
  switch (page) {
    case 'account':
      return (
        <AccountPanel
          person={person}
          changePin={access.changePin}
          changePassword={access.changePassword}
          approvalPin={
            access.approvalPin === undefined ? undefined : (
              <ApprovalPinCard person={person} {...access.approvalPin} />
            )
          }
        />
      );
    case 'staff':
      return (
        <StaffPanel
          controls={access.staff!}
          actorUserId={person.userId}
          resetPin={access.staffPins?.canReset === true ? access.staffPins.resetPin : undefined}
        />
      );
    case 'staffPins':
      return <StaffPinsPanel access={access.staffPins!} actorUserId={person.userId} />;
    case 'limits':
      return (
        <LimitsPanel
          controls={access.staff!}
          actorUserId={person.userId}
          onDirtyChange={onDirtyChange}
        />
      );
    case 'roles':
      return <RolesPanel controls={access.staff!} onDirtyChange={onDirtyChange} />;
    case 'stores':
      return <StoresPanel controls={access.staff!} />;
    case 'devices':
      return <DevicesPanel controls={access.devices!} />;
    case 'idleLock':
      return <IdleLockPanel controls={access.staff!.idleLock} />;
    case 'missedRepairs':
      return (
        <MissedRepairsSettings
          controls={access.staff!.missedRepairs}
          printer={deskDocumentPrinter(runtime)}
        />
      );
    case 'aiLimits':
      return <AiLimitsPanel controls={access.aiLimits!} />;
    case 'fees':
      return <CancelFeesSettings onDirtyChange={onDirtyChange} />;
    case 'uncollected':
      return <UncollectedSettings onDirtyChange={onDirtyChange} />;
    case 'storeHours':
      return <StoreHoursSettings onDirtyChange={onDirtyChange} />;
    case 'messages':
      return <MessagesSettings onDirtyChange={onDirtyChange} onLinkNumber={onLinkNumber} />;
    case 'whatsAppNumber':
      return <WhatsAppNumberSettings onOpenMessages={onOpenMessages} />;
    case 'skills':
      return <SkillsSettings onDirtyChange={onDirtyChange} />;
    case 'slip':
      return <SlipSettings onDirtyChange={onDirtyChange} />;
    case 'paymentMethods':
      return <PaymentMethodsSettings />;
    case 'moneyCategories':
      return <MoneyCategoriesSettings />;
    case 'moneyRecurring':
      return <RecurringCostsSettings />;
    case 'priceCategories':
      return (
        <SalesRuntimeProvider runtime={sales}>
          <PriceCategoriesSettings onDirtyChange={onDirtyChange} />
        </SalesRuntimeProvider>
      );
    case 'pakets':
      return runtime.inventory === undefined ? null : (
        <InventoryRuntimeProvider runtime={runtime.inventory}>
          <SalesRuntimeProvider runtime={sales}>
            <PaketsSettings onDirtyChange={onDirtyChange} />
          </SalesRuntimeProvider>
        </InventoryRuntimeProvider>
      );
    case 'cashRounding':
      return (
        <SalesRuntimeProvider runtime={sales}>
          <CashRoundingSettings onDirtyChange={onDirtyChange} />
        </SalesRuntimeProvider>
      );
    case 'warranties':
      return (
        <SalesRuntimeProvider runtime={sales}>
          <WarrantiesSettings onDirtyChange={onDirtyChange} />
        </SalesRuntimeProvider>
      );
    case 'searchWords':
      return <SearchWordsSettings onDirtyChange={onDirtyChange} />;
    case 'computer':
      return (
        <ComputerPanel
          device={access.device ?? null}
          alerts={access.browserAlerts}
          onRename={access.renameDevice}
          onChooseLocale={access.chooseLocale}
          onOpenSetup={onOpenSetup}
          words={deviceWords}
        />
      );
    default:
      return (
        <IntakeListSettings
          list={page.slice('options.'.length) as IntakeOptionList}
          onDirtyChange={onDirtyChange}
        />
      );
  }
}

/** This PC: the printer and paper its slips use, its language, and what it is registered as. */
function ComputerPanel({
  device,
  alerts,
  onRename,
  onChooseLocale,
  onOpenSetup,
  words,
}: {
  readonly device: SettingsAccess['device'];
  readonly alerts: SettingsAccess['browserAlerts'];
  readonly onRename: SettingsAccess['renameDevice'];
  readonly onChooseLocale: SettingsAccess['chooseLocale'];
  readonly onOpenSetup: (() => void) | undefined;
  readonly words: DeviceWords;
}): React.JSX.Element {
  const version = useAppVersion();
  const install = useBrowserInstall();
  const [renaming, setRenaming] = useState(false);
  return (
    <SettingsPanel
      title={t(words.title)}
      actions={
        onOpenSetup === undefined ? undefined : (
          <Button
            label={t('auth.pc.setup.reopen')}
            icon={Compass}
            size="sm"
            onClick={onOpenSetup}
            data-testid="desktop.settings.setup"
          />
        )
      }
      testId="desktop.settings.computer"
    >
      <PrintSettings />
      <ReceiptPrintSettings />
      <MediaSettings />
      {alerts === undefined ||
      alerts.status === 'checking' ||
      alerts.status === 'unavailable' ? null : (
        <Card testId="desktop.settings.alerts">
          <BrowserAlertsSettings alerts={alerts} />
        </Card>
      )}
      {install.status === 'none' ? null : (
        <Card>
          <BrowserInstallSettings install={install} />
        </Card>
      )}
      <ChatSoundSwitch />
      <StartWithWindows />
      {onChooseLocale === undefined ? null : <LanguageSettings onChoose={onChooseLocale} />}
      <Card testId="desktop.settings.device">
        <FactGrid>
          {device === null || device === undefined ? null : (
            <>
              <Fact
                label={t(words.name)}
                value={<span data-testid="desktop.device.name">{device.deviceName}</span>}
                action={
                  onRename === undefined ? undefined : (
                    <Tooltip label={t(words.rename)}>
                      <Button
                        label={t('core.action.edit')}
                        aria-label={t(words.rename)}
                        variant="text"
                        size="sm"
                        className="-my-1"
                        onClick={() => setRenaming(true)}
                        data-testid="desktop.device.rename"
                      />
                    </Tooltip>
                  )
                }
              />
              <Fact label={t('core.settings.store')} value={device.storeName} />
              <Fact label={t('core.settings.business')} value={device.tenantName} />
            </>
          )}
          {version === null ? null : (
            <Fact
              label={t('core.settings.appVersion')}
              value={<span data-testid="desktop.version">{version}</span>}
            />
          )}
          {device === null || device === undefined ? null : (
            <Fact label={t('core.settings.deviceId')} value={device.deviceId} />
          )}
        </FactGrid>
      </Card>
      {/* Only read, and the longest: last. */}
      <ShortcutsCard inBrowser={words === DEVICE_WORDS.browser} />
      {renaming && onRename !== undefined && device !== null && device !== undefined ? (
        <RenameDeviceDialog
          current={device.deviceName}
          words={words}
          onRename={onRename}
          onClose={() => setRenaming(false)}
        />
      ) : null}
    </SettingsPanel>
  );
}

/**
 * The language this PC shows, as on the phone: each language in its own name, the same in every
 * language, with the chosen one marked, so someone who picked one they cannot read finds their way
 * back. It is the PC's, so it says it is for everyone here.
 */
function LanguageSettings({
  onChoose,
}: {
  readonly onChoose: (locale: Locale) => Promise<void>;
}): React.JSX.Element {
  const current = getLocale();
  // Marked at once; the words follow when the PC has saved it, and the mark goes back if it could not.
  const [picked, setPicked] = useState<Locale | null>(null);
  return (
    <Card testId="desktop.settings.language">
      <Section title={t('core.settings.language')}>
        <ChoiceList
          options={localeOptions.map((locale) => ({
            value: locale,
            label: t(localeNameKey(locale) as 'core.language.id'),
          }))}
          value={picked ?? current}
          onChange={(next) => {
            if (next === current) return;
            setPicked(next);
            onChoose(next).then(
              () => setPicked(null),
              () => setPicked(null),
            );
          }}
          label={t('core.settings.language')}
          testId="desktop.settings.language.choice"
        />
      </Section>
    </Card>
  );
}
