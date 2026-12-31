/**
 * Settings (07-i18n §1.2; api/04-push §3/§5). Renders `model.ts`; the reasoning is there.
 *
 * The language rows are the reason this screen is not a list of switches: picking a language you
 * cannot read is the one setting change a tech-inadept user cannot undo by reading the screen. So
 * the options render as ENDONYMS ("Bahasa Indonesia", "English") — identical in every locale, by
 * design (07-i18n §10.1) — and the active one is marked with a check, not merely with a colour. Both
 * choices mean a user who lands in the wrong language can still see which row is theirs and tap back.
 */
import { getLocale, t } from '@bolusi/i18n';
import type { Locale } from '@bolusi/i18n';
import { tn } from '@bolusi/modules/repair/screens';
import {
  AppShell,
  AvatarButton,
  Fact,
  FactGrid,
  Icon,
  ListRow,
  Rows,
  Sheet,
  SyncChip,
  TextButton,
  Banner,
  SwitchRow,
  color,
  radius,
  size,
  space,
  type,
  type IconName,
  type SyncChipState,
  Text,
} from '@bolusi/ui';
import { CHAT_TONES, type ChatTone } from '@bolusi/schemas';
import { Fragment, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useBrowserHost, type BrowserHost } from '../../browser/host.js';
import type { ChatToneChoice } from '../../push/use-notices.js';
import { syncChipAccessibilityLabels } from '../sync-status/chip-a11y.js';
import { initialsOf } from '@bolusi/device/models/switcher/model';
import { roleLabel } from '../switcher/UserRow.js';

import {
  localeNameKey,
  localeOptions,
  MUTABLE_PUSH_CATEGORIES,
  type DeviceInfo,
  type MutablePushCategory,
} from '@bolusi/device/models/settings/model';

/** A module's section in Settings, its copy resolved by the caller. */
export interface SettingsModuleSection {
  readonly section: string;
  /** Drawn beside the section where it is one row that opens (`FOLDED_FROM`). */
  readonly icon: IconName;
  readonly testID: string;
  /** The part of Settings it sits in: the business's setup unless it is one's own or this phone's. */
  readonly part?: SettingsPart | undefined;
  readonly rows: readonly SettingsModuleRow[];
}

export type SettingsPart = 'you' | 'business' | 'device';

export interface SettingsModuleRow {
  readonly icon: IconName;
  readonly title: string;
  readonly summary: string;
  readonly onOpen: () => void;
  readonly testID: string;
}

/** A business section of this many rows is one row here, which opens them on a page of their own. */
const FOLDED_FROM = 3;

/** The notification kinds, a page of their own beside the modules' sections. */
const NOTIFICATIONS = 'settings-notifications';

export interface SettingsScreenProps {
  /** The section open on a page of its own, by its testID; null on Settings itself. */
  readonly section: string | null;
  readonly onSection: (testID: string | null) => void;
  readonly locale: Locale;
  readonly onSelectLocale: (locale: Locale) => void;
  /**
   * Open the OS notification settings for a category (api/04-push §5; D18 §1). v0 muting is the OS's,
   * not the app's — the row deep-links, it does not toggle a mute flag.
   */
  /** Opens the phone's settings for one kind of notification, or for all of the app's (null). */
  readonly onOpenNotificationSettings: (category: MutablePushCategory | null) => void;
  /** The notification rows this person has a use for; every category when absent. */
  readonly notificationCategories?: readonly MutablePushCategory[] | undefined;
  /** The tone of a chat message here; choosing one plays it. Absent where nothing notifies. */
  readonly chatTone?: ChatToneChoice | undefined;
  readonly device: DeviceInfo;
  readonly currentUser: {
    readonly id: string;
    readonly name: string;
    readonly roleKeys: readonly string[];
  };
  readonly onBack: () => void;
  readonly onOpenSwitcher: () => void;
  /** Open the Change-PIN screen (api/02-auth §6.6; task 186a). Self-service, every role. */
  readonly onOpenChangePin: () => void;
  /** Their approval PIN, for someone who makes owner's or manager's decisions here. */
  readonly onOpenApprovalPin?: (() => void) | undefined;
  /** The account password, for the main owner, who registers devices with it. */
  readonly onOpenChangePassword?: (() => void) | undefined;
  /** Rename this phone, for someone who may register devices here; absent for everyone else. */
  readonly onRenameDevice?: (() => void) | undefined;
  /** Open this phone's setup guide again (permissions, paper); absent where there is none. */
  readonly onOpenSetup?: (() => void) | undefined;
  /** The main owner's "Toko & Gudang": add a store or rename one. */
  readonly onOpenStores?: (() => void) | undefined;
  /** The main owner's "Kunci layar otomatis". */
  readonly onOpenIdleLock?: (() => void) | undefined;
  /** The main owner's "Servisan tanpa nota". */
  readonly onOpenMissedRepairs?: (() => void) | undefined;
  /** "Perangkat": the store's devices, and blocking a lost one; absent for anyone who may not block. */
  readonly onOpenDevices?: (() => void) | undefined;
  /**
   * The modules' settings (repair's intake lists and fees, money's payment methods) — each row present
   * ONLY for someone who may change it at this store, and a section absent when it has no rows; core
   * still enforces them. The caller supplies the modules' copy, so this screen never imports their
   * screens (whose lists would nest a FlatList in this scrolling shell).
   */
  readonly modules?: readonly SettingsModuleSection[] | undefined;
  readonly syncChip: SyncChipState;
  /** Count of unsent `local` ops — the `pending` chip shows it and its a11y label announces it. */
  readonly pendingCount: number;
  readonly onOpenSync: () => void;
}

export function SettingsScreen({
  section,
  onSection,
  locale,
  onSelectLocale,
  onOpenNotificationSettings,
  notificationCategories,
  chatTone,
  device,
  currentUser,
  onBack,
  onOpenSwitcher,
  onOpenChangePin,
  onOpenApprovalPin,
  onOpenChangePassword,
  onRenameDevice,
  onOpenSetup,
  onOpenStores,
  onOpenIdleLock,
  onOpenMissedRepairs,
  onOpenDevices,
  modules = [],
  syncChip,
  pendingCount,
  onOpenSync,
}: SettingsScreenProps): React.JSX.Element {
  const moduleSections = (part: SettingsPart): React.JSX.Element[] =>
    modules
      .filter((module) => (module.part ?? 'business') === part && module.rows.length > 0)
      .map((module) => (
        <Section key={module.testID} title={module.section} testID={module.testID}>
          {module.rows.map(moduleRow)}
        </Section>
      ));
  const business = modules.filter(
    (module) => (module.part ?? 'business') === 'business' && module.rows.length > 0,
  );
  const role = roleLabel(currentUser.roleKeys);
  const browser = useBrowserHost();
  const [picksTone, setPicksTone] = useState(false);
  // A section taken away while it is open (a grant changed) falls back to Settings itself.
  const opened = business.find((module) => module.testID === section);
  const page =
    section === NOTIFICATIONS
      ? {
          title: t('core.settings.notifications'),
          rows: (
            <>
              {/* Muting is the phone's own, so this opens the app's notification settings there; each
                  row opens its own kind's. */}
              <View style={styles.link}>
                <TextButton
                  label={t('core.settings.notificationsSummary')}
                  onPress={() => onOpenNotificationSettings(null)}
                  edge="start"
                  testID="settings-notifications-open"
                />
              </View>
              <Rows style={styles.rows} inset>
                {(notificationCategories ?? MUTABLE_PUSH_CATEGORIES).map((category) => (
                  // A row that OPENS the OS notification settings, not a mute switch (api/04-push §5; D18 §1):
                  // Android forbids changing a channel's importance after creation and iOS has no channels,
                  // so muting is the user's, in the phone's own settings.
                  <Fragment key={category}>
                    <ListRow
                      leading={<RowIcon name="notifications" />}
                      primaryText={t(NOTIFICATION_KEY[category])}
                      onPress={() => onOpenNotificationSettings(category)}
                      showChevron
                      testID={`settings-notifications-${category}`}
                    />
                    {category !== 'chat' || chatTone === undefined ? null : (
                      // The one choice made here and not in the phone's settings, under what it belongs to.
                      <ListRow
                        leading={<RowIcon name="chat" />}
                        primaryText={t('core.settings.chatTone')}
                        secondaryText={t(TONE_KEY[chatTone.tone])}
                        onPress={() => setPicksTone(true)}
                        showChevron
                        testID="settings-chat-tone"
                      />
                    )}
                  </Fragment>
                ))}
              </Rows>
            </>
          ),
        }
      : opened === undefined
        ? null
        : {
            title: opened.section,
            rows: (
              <Rows style={styles.rows} inset>
                {opened.rows.map(moduleRow)}
              </Rows>
            ),
          };
  return (
    <AppShell
      // Plain views (no FlatList): a dozen rows plus the device facts overflow a small screen or a
      // raised font scale, so the content scrolls (task 206).
      scrollable
      title={page?.title ?? t('core.settings.title')}
      // Each opens at its top, and Settings again where it was left.
      scrollKey={page?.title}
      titleVariant="detail"
      onBack={page === null ? onBack : () => onSection(null)}
      backLabel={t('core.action.back')}
      syncChip={
        <SyncChip
          state={syncChip}
          pendingCount={pendingCount}
          accessibilityLabels={syncChipAccessibilityLabels({ pendingCount })}
          onPress={onOpenSync}
        />
      }
      avatar={
        <AvatarButton
          userId={currentUser.id}
          initials={initialsOf(currentUser.name)}
          accessibilityLabel={t('auth.switcher.title')}
          onPress={onOpenSwitcher}
        />
      }
      overlay={
        chatTone === undefined || !picksTone ? null : (
          // It stays open, to hear one after the other.
          <Sheet
            title={t('core.settings.chatTone')}
            subtitle={t('core.settings.chatToneHint')}
            closeLabel={t('core.action.close')}
            onClose={() => {
              setPicksTone(false);
              chatTone.done();
            }}
            testID="settings-chat-tones"
          >
            <Rows style={styles.rows}>
              {CHAT_TONES.map((tone) => (
                <ListRow
                  key={tone}
                  primaryText={t(TONE_KEY[tone])}
                  secondaryText={toneNote(tone, device.platform)}
                  selected={tone === chatTone.tone}
                  onPress={() => chatTone.choose(tone)}
                  testID={`settings-chat-tone-${tone}`}
                />
              ))}
            </Rows>
          </Sheet>
        )
      }
      testID="settings-screen"
    >
      {page !== null ? (
        page.rows
      ) : (
        <>
          <Part title={t('core.settings.you')} first testID="settings-part-you" />
          {/* Who these settings are for: the PIN rows below are this person's. */}
          <View style={styles.who} testID="settings-who">
            <Text style={styles.whoName}>{currentUser.name}</Text>
            {/* The store is in "HP ini" below, so only the role here. */}
            {role === '' ? null : <Text style={styles.whoMeta}>{role}</Text>}
          </View>

          <Section title={t('core.settings.security')} testID="settings-section-security">
            <ListRow
              leading={<RowIcon name="pin" />}
              primaryText={t('auth.pin.change.title')}
              onPress={onOpenChangePin}
              testID="settings-change-pin"
            />
            {onOpenApprovalPin === undefined ? null : (
              <ListRow
                leading={<RowIcon name="lock" />}
                primaryText={t('auth.approval.title')}
                secondaryText={t('auth.approval.summary')}
                onPress={onOpenApprovalPin}
                testID="settings-approval-pin"
              />
            )}
            {onOpenChangePassword === undefined ? null : (
              <ListRow
                leading={<RowIcon name="key" />}
                primaryText={t('auth.password.cardTitle')}
                onPress={onOpenChangePassword}
                testID="settings-change-password"
              />
            )}
          </Section>

          {moduleSections('you')}
          {/*
        The testID carries the locale `t()` is actually resolving in (read from the i18next instance,
        not the prop), so a device test can tell when the copy and the state disagree. It wraps a
        visible child: Maestro drops zero-size nodes from the hierarchy it queries.
      */}
          <View testID={`settings-rendered-locale-${getLocale()}`}>
            <Section title={t('core.settings.language')} testID="settings-section-language">
              {localeOptions.map((option) => (
                // ENDONYMS, identical in every locale (07-i18n §10.1), and the active one is checked, not
                // merely coloured: someone stranded in a language they cannot read can still find theirs.
                <ListRow
                  key={option}
                  leading={<RowIcon name="language" />}
                  primaryText={t(localeNameKey(option) as 'core.language.id')}
                  selected={option === locale}
                  onPress={() => onSelectLocale(option)}
                  testID={`settings-locale-${option}`}
                />
              ))}
            </Section>
          </View>

          {/* The business's setup, for whoever may change some of it: staff see only Saya and this phone. */}
          {onOpenStores === undefined &&
          onOpenDevices === undefined &&
          business.length === 0 ? null : (
            <>
              <Part title={t('core.settings.business')} testID="settings-part-business" />
              <Rows style={[styles.rows, styles.first]} inset>
                {business.flatMap((module) =>
                  module.rows.length < FOLDED_FROM
                    ? module.rows.map(moduleRow)
                    : [
                        <ListRow
                          key={module.testID}
                          leading={<RowIcon name={module.icon} />}
                          primaryText={module.section}
                          secondaryText={namesOf(module.rows)}
                          onPress={() => onSection(module.testID)}
                          testID={module.testID}
                        />,
                      ],
                )}
                {/* The business's stores and devices; its people are in Tim. */}
                {onOpenStores === undefined ? null : (
                  <ListRow
                    leading={<RowIcon name="store" />}
                    primaryText={t('auth.stores.title')}
                    secondaryText={t('auth.stores.settingsSummary')}
                    onPress={onOpenStores}
                    testID="settings-stores"
                  />
                )}
                {onOpenDevices === undefined ? null : (
                  <ListRow
                    leading={<RowIcon name="phoneDevice" />}
                    primaryText={t('auth.devices.title')}
                    secondaryText={t('auth.devices.settingsSummary')}
                    onPress={onOpenDevices}
                    testID="settings-devices"
                  />
                )}
                {onOpenIdleLock === undefined ? null : (
                  <ListRow
                    leading={<RowIcon name="clock" />}
                    primaryText={t('auth.idleLock.title')}
                    secondaryText={t('auth.idleLock.settingsSummary')}
                    onPress={onOpenIdleLock}
                    testID="settings-idle-lock"
                  />
                )}
                {onOpenMissedRepairs === undefined ? null : (
                  <ListRow
                    leading={<RowIcon name="bill" />}
                    primaryText={tn('repair.missed.title')}
                    secondaryText={tn('repair.missed.summary')}
                    onPress={onOpenMissedRepairs}
                    testID="settings-missed-repairs"
                  />
                )}
              </Rows>
            </>
          )}

          <Part
            title={t(browser === null ? 'core.settings.thisDevice' : 'auth.web.thisBrowser')}
            testID="settings-part-device"
          />
          {moduleSections('device')}
          {browser !== null ? (
            <BrowserNotifications browser={browser} />
          ) : (
            <Rows style={[styles.rows, styles.first]} inset>
              <ListRow
                leading={<RowIcon name="notifications" />}
                primaryText={t('core.settings.notifications')}
                secondaryText={t(
                  chatTone === undefined
                    ? 'core.settings.notificationsHint'
                    : 'core.settings.notificationsToneHint',
                )}
                onPress={() => onSection(NOTIFICATIONS)}
                testID={NOTIFICATIONS}
              />
            </Rows>
          )}

          <Section
            title={t(browser === null ? 'core.settings.device' : 'core.settings.about')}
            rows={false}
            above={
              onOpenSetup === undefined || browser !== null ? null : (
                <ListRow
                  leading={<RowIcon name="phoneDevice" />}
                  primaryText={t('auth.setup.reopen')}
                  secondaryText={t('auth.setup.reopenSummary')}
                  onPress={onOpenSetup}
                  testID="settings-setup"
                />
              )
            }
            testID="settings-section-device"
          >
            <View style={styles.facts} testID="settings-device-info">
              <FactGrid>
                <Fact
                  label={t(
                    browser === null ? 'core.settings.deviceName' : 'auth.web.deviceNameField',
                  )}
                  value={device.deviceName}
                  // With the action, the name takes the row, so "Ubah" sits at the end of its label.
                  wide={onRenameDevice !== undefined}
                  action={
                    onRenameDevice === undefined ? undefined : (
                      <TextButton
                        label={t('core.action.edit')}
                        accessibilityLabel={t(
                          browser === null ? 'auth.rename.titlePhone' : 'auth.web.renameTitle',
                        )}
                        onPress={onRenameDevice}
                        testID="settings-device-rename"
                      />
                    )
                  }
                  testID="settings-device-name"
                />
                <Fact
                  label={t('core.settings.store')}
                  value={device.storeName}
                  wide
                  testID="settings-device-store"
                />
                <Fact
                  label={t('core.settings.business')}
                  value={device.tenantName}
                  wide
                  testID="settings-device-tenant"
                />
                <Fact
                  label={t('core.settings.appVersion')}
                  wide
                  value={[device.appVersion, PLATFORM_NAME[device.platform]]
                    .filter((part) => part !== '')
                    .join(' · ')}
                  testID="settings-device-platform"
                />
                <Fact
                  label={t('core.settings.deviceId')}
                  value={device.deviceId}
                  wide
                  testID="settings-device-id"
                />
              </FactGrid>
            </View>
          </Section>
        </>
      )}
    </AppShell>
  );
}

/** One setting of a module. */
const moduleRow = (row: SettingsModuleRow): React.JSX.Element => (
  <ListRow
    key={row.testID}
    leading={<RowIcon name={row.icon} />}
    primaryText={row.title}
    secondaryText={row.summary}
    onPress={row.onOpen}
    testID={row.testID}
  />
);

/** What a folded section holds: all of three, or the first two and how many more. */
function namesOf(rows: readonly SettingsModuleRow[]): string {
  const names = rows.map(({ title }) => title);
  return names.length === FOLDED_FROM
    ? names.join(', ')
    : t('core.settings.namesAndMore', {
        names: names.slice(0, 2).join(', '),
        count: names.length - 2,
      });
}

/**
 * A browser's notifications, all kinds with one switch as its site permission is one, and the sound
 * of a new chat message while Bolusi is open.
 */
function BrowserNotifications({ browser }: { readonly browser: BrowserHost }): React.JSX.Element {
  const { alerts, chatSound, install } = browser;
  return (
    <>
      <Section title={t('core.settings.notifications')} testID="settings-section-notifications">
        {alerts === undefined ? null : alerts.status === 'on' || alerts.status === 'off' ? (
          <View style={styles.inset}>
            <SwitchRow
              label={t('auth.web.push.title')}
              caption={t(alerts.status === 'on' ? 'auth.web.push.on' : 'auth.web.push.off')}
              value={alerts.status === 'on'}
              onValueChange={(on) => {
                if (alerts.busy) return;
                if (on) alerts.turnOn();
                else alerts.turnOff();
              }}
              testID="settings-browser-notifications"
            />
            {alerts.problem === null ? null : (
              <Banner
                variant="danger"
                message={t(
                  alerts.problem === 'offline' ? 'auth.web.push.offline' : 'auth.web.push.failed',
                )}
                testID="settings-browser-notifications-problem"
              />
            )}
          </View>
        ) : (
          <View style={styles.inset}>
            <Text style={styles.note} testID="settings-browser-notifications-note">
              {t(
                alerts.status === 'blocked' ? 'auth.web.push.blocked' : 'auth.web.push.unsupported',
              )}
            </Text>
          </View>
        )}
        <View style={styles.inset}>
          <SwitchRow
            label={t('core.settings.chatSound')}
            value={chatSound.on}
            onValueChange={chatSound.set}
            testID="settings-chat-sound"
          />
        </View>
      </Section>
      {install.status === 'none' ? null : (
        <Section title={t('auth.web.install.title')} testID="settings-section-install">
          {install.status === 'ready' ? (
            <ListRow
              leading={<RowIcon name="download" />}
              primaryText={t('auth.web.install.onPhone')}
              onPress={install.install}
              testID="settings-install"
            />
          ) : (
            <View style={styles.inset}>
              <Text style={styles.note} testID="settings-install-note">
                {t('auth.web.install.byHand')}
              </Text>
            </View>
          )}
        </Section>
      )}
    </>
  );
}

/** A part of Settings (Saya, Usaha, Perangkat ini): a heading over its sections. */
function Part({
  title,
  first = false,
  testID,
}: {
  readonly title: string;
  /** Right under the header: no rule above it. */
  readonly first?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Text
      style={[styles.part, first ? styles.partFirst : null]}
      accessibilityRole="header"
      testID={testID}
    >
      {title}
    </Text>
  );
}

/** A titled group of rows. Rows run edge to edge; the title lines up with the screen gutter. */
function Section({
  title,
  children,
  rows = true,
  above,
  testID,
}: {
  readonly title: string;
  readonly children: ReactNode;
  /** False for content that is not a list of rows (the device facts). */
  readonly rows?: boolean;
  /** Rows above content that is not rows (the setup guide over the device facts). */
  readonly above?: ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header" testID={testID}>
        {title}
      </Text>
      {above === undefined || above === null ? null : (
        <Rows style={styles.rows} inset>
          {above}
        </Rows>
      )}
      {rows ? (
        <Rows style={styles.rows} inset>
          {children}
        </Rows>
      ) : (
        <View style={styles.plain}>{children}</View>
      )}
    </View>
  );
}

/** A settings row's mark: the icon in a soft circle, for rows like these elsewhere (Tim). */
export function RowIcon({ name }: { readonly name: IconName }): React.JSX.Element {
  return (
    <View style={styles.rowIcon}>
      <Icon name={name} size={size.iconInline} color={color.textMuted} />
    </View>
  );
}

/** The notification categories in the words of what they are about, not the push titles. */
const NOTIFICATION_KEY = {
  conflict: 'core.settings.notifyConflict',
  device: 'core.settings.notifyDevice',
  summary: 'core.settings.notifySummary',
  approval: 'core.settings.notifyApproval',
  part: 'core.settings.notifyPart',
  price: 'core.settings.notifyPrice',
  work: 'core.settings.notifyWork',
  order: 'core.settings.notifyOrder',
  booking: 'core.settings.notifyBooking',
  reorder: 'core.settings.notifyReorder',
  ahead: 'core.settings.notifyAhead',
  messages: 'core.settings.notifyMessages',
  chat: 'core.settings.notifyChat',
  reminder: 'core.settings.notifyReminder',
} as const satisfies Record<MutablePushCategory, string>;

const TONE_KEY = {
  phone: 'core.settings.tone.phone',
  ting: 'core.settings.tone.ting',
  tetes: 'core.settings.tone.tetes',
  denting: 'core.settings.tone.denting',
  ketuk: 'core.settings.tone.ketuk',
  silent: 'core.settings.tone.silent',
} as const satisfies Record<ChatTone, string>;

/** What a tap on a tone does not let the person hear. */
function toneNote(tone: ChatTone, platform: DeviceInfo['platform']): string | undefined {
  if (tone === 'phone') return t('core.settings.tone.phoneNote');
  // An iPhone neither sounds nor vibrates for a notification without a sound.
  return tone === 'silent' && platform === 'android'
    ? t('core.settings.tone.silentNote')
    : undefined;
}

/** Brand names, the same in every language. */
const PLATFORM_NAME = { android: 'Android', ios: 'iOS', windows: 'Windows', web: 'Web' } as const;

const styles = StyleSheet.create({
  part: {
    ...type.title,
    color: color.text,
    marginTop: space['2xl'],
    paddingTop: space.lg,
    borderTopWidth: 1,
    borderTopColor: color.border,
  },
  partFirst: { marginTop: space.sm, paddingTop: 0, borderTopWidth: 0 },
  who: { paddingTop: space.sm },
  whoName: { ...type.body, color: color.text },
  whoMeta: { ...type.bodySm, color: color.textMuted },
  section: { marginTop: space.xl },
  first: { marginTop: space.md },
  sectionTitle: { ...type.bodyBold, color: color.text, marginBottom: space.xs },
  link: { alignItems: 'flex-start' },
  rows: { marginHorizontal: -space.lg },
  // Rows run edge to edge; what is not a ListRow keeps the gutter itself.
  inset: { paddingHorizontal: space.lg },
  note: { ...type.bodySm, color: color.textMuted, paddingVertical: space.md },
  plain: { marginTop: space.sm },
  rowIcon: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Read-only facts sit on a quiet tinted box, so they never look like tappable rows.
  facts: {
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    padding: space.lg,
    marginBottom: space.lg,
  },
});
