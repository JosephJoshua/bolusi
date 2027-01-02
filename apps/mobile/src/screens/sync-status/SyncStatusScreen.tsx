/**
 * Sync Status (design-system §8.4) — the app's honesty surface.
 *
 * The distinction it exists to draw (offline-and-fine vs actually-broken) is argued in `model.ts`.
 * What this file contributes is the ORDER, which is where that argument becomes visible:
 *
 *   1. THE ANSWER — "is my work safe?" That is the only question anyone opens this screen with, so
 *      it is the first thing on it, in `type.display`. In every state but `attention` the answer is
 *      yes, and it is stated as a fact rather than implied by the absence of an error.
 *   2. FRESHNESS — "last connected …" under the answer. Not "are you online" (nobody cares) but
 *      "is what I am looking at current" (everybody does). This is the honest escalation.
 *   3. WHAT IS WAITING — changes and photos not sent yet, and ONLY when there are some: a box of
 *      zeros said nothing the headline had not already said.
 *   4. PROBLEMS — and ONLY when they exist. An empty problems list renders
 *      nothing at all: no "0 rejected", no green all-clear badge. A section that is usually empty
 *      trains people to skim past it, and this is the one section that must never be skimmed.
 *
 * The HEADLINE names the state the device is actually in (`SYNC_TITLE_KEY`, model.ts), in the
 * largest text on the screen, under a neutral header ("Status data"). A fixed headline cannot be
 * honest here — "Rejected Changes" over "everything is sent" is the screen contradicting itself.
 *
 * Offline appears exactly once, at tier 1, phrased as `sync.status.offline` — "Tidak ada koneksi.
 * Perubahan tersimpan di perangkat ini." It is a statement about the network AND a reassurance about
 * the data, in that order, in one sentence. It is never red.
 */
import {
  formatRelative,
  keepNumbersWhole,
  t,
  translateErrorCode,
  translateOpType,
  translateRejection,
  translateRejectionCode,
} from '@bolusi/i18n';
import {
  AppShell,
  AvatarButton,
  Button,
  Fact,
  FactGrid,
  Icon,
  ListRow,
  Sheet,
  SyncChip,
  TextButton,
  color,
  radius,
  size,
  space,
  type,
  type IconName,
  Text,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { UpdateCheckResult } from '../../bootstrap/app-updates.js';

import { syncChipAccessibilityLabels } from './chip-a11y.js';
import { useRefill } from '@bolusi/modules/screen-kit';
import {
  colleagueRefusalLine,
  firstSyncLines,
  firstSyncPercent,
  heldForOwner,
  lastContactLine,
  manualSync,
  manualSyncErrorShown,
  photosFailed,
  photosFailedLead,
  photosFailedWords,
  photosWaiting,
  problemWords,
  reassuranceMessage,
  refusedOpIds,
  refusedOps,
  relativeLabel,
  showsRejectedSection,
  soleProblem,
  syncTitle,
  syncChipState,
  syncLead,
  syncProblems,
  syncTitleState,
  type ColleagueRefusals,
  type RefillOf,
  type RejectedOpRow,
  type SyncProblem,
  type SyncStatusInput,
  type SyncTitleState,
} from '@bolusi/device/models/sync-status/model';

export interface SyncStatusScreenProps {
  readonly input: SyncStatusInput;
  readonly currentUser: { readonly id: string; readonly initials: string } | null;
  readonly onBack: () => void;
  readonly onSyncNow: () => void;
  /** Open (or close, when it is the open one) a refused change's detail sheet. */
  readonly onOpenRejected: (row: RejectedOpRow) => void;
  /** Re-sends every failed photo: the drain is one loop over all of them (06 §5.2 (e)). */
  readonly onRetryMedia: () => void;
  /** The person has dealt with the refused changes listed; they stop asking for attention. */
  readonly onMarkRejectedHandled?: ((opIds: readonly string[]) => void) | undefined;
  /** "Isi lagi" on a refused intake or sale this person may still record, else null. */
  readonly refillOf?: RefillOf | undefined;
  /** Opens the servisan a refused change was about; absent for someone without that place. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly onOpenSwitcher: () => void;
  /** Open device setup to register this phone again (offered only when the server forgot it). */
  readonly onReenroll: () => void;
  /**
   * Fetch and restart into a newer app version, offered while a change from a newer app holds the
   * pull. Absent in builds without over-the-air updates; the section then only explains.
   */
  readonly onCheckForUpdate?: (() => Promise<UpdateCheckResult>) | undefined;
  /**
   * The refused change whose detail sheet is open, or `null`. The row already says what happened and
   * what to do (`core.rejection.<CODE>`, 07-i18n §10.2); the sheet adds which change it was, when, and
   * the server's own words as collapsed technical detail (07-i18n §4.3).
   */
  readonly expandedRejectedOpId: string | null;
}

/** How many refused changes are listed at a time; "show more" adds this many again. */
export const REJECTED_SHOWN = 50;

export function SyncStatusScreen({
  input,
  currentUser,
  onBack,
  onSyncNow,
  onOpenRejected,
  onRetryMedia,
  onMarkRejectedHandled,
  refillOf,
  onOpenTicket,
  onOpenSwitcher,
  onReenroll,
  onCheckForUpdate,
  expandedRejectedOpId,
}: SyncStatusScreenProps): React.JSX.Element {
  const sync = manualSync(input);
  const problems = syncProblems(input);
  const manualError = manualSyncErrorShown(input);
  const updateNeeded = problems.some((problem) => problem.kind === 'appUpdateNeeded');
  // The one problem there is stands in the headline; several are each a part of the page.
  const sole = soleProblem(input);
  const syncing = syncTitleState(input) === 'syncing';
  // The header chip is the five-state, media-blind verdict (design-system §8.1). The headline is that
  // verdict PLUS the `photosPending` distinction the chip cannot carry (task 147).
  const chip = syncChipState(input);
  const titleState = syncTitleState(input);
  const setupPercent = input.firstSync === null ? null : firstSyncPercent(input.firstSync);
  const lastContact = lastContactLine(input);
  const failedPhotos = photosFailed(input);
  const failedLead = photosFailedLead(input);
  const waitingPhotos = photosWaiting(input);
  const hasWaiting = input.pendingOperationCount > 0 || waitingPhotos > 0;
  const openRejected = input.rejected.find((row) => row.opId === expandedRejectedOpId) ?? null;
  const openTicket =
    openRejected?.ticketId === undefined || onOpenTicket === undefined
      ? null
      : () => onOpenTicket(openRejected.ticketId!);
  const [rejectedShown, setRejectedShown] = useState(REJECTED_SHOWN);
  // Collapsed again for each refused change opened.
  const [technicalFor, setTechnicalFor] = useState<string | null>(null);
  const technicalShown = openRejected !== null && technicalFor === openRejected.opId;
  const [updateCheck, setUpdateCheck] = useState<'idle' | 'checking' | 'none' | 'failed'>('idle');
  /** The check is over and brought nothing. */
  const checkedInVain = updateCheck === 'none' || updateCheck === 'failed';
  const checkForUpdate = (): void => {
    if (onCheckForUpdate === undefined) return;
    setUpdateCheck('checking');
    onCheckForUpdate().then(
      (result) => setUpdateCheck(result === 'none' ? 'none' : 'checking'),
      () => setUpdateCheck('failed'),
    );
  };
  const refused = refusedOps(input);
  const [checkingFor, setCheckingFor] = useState<string | null>(null);
  const checking = input.colleagueRefusals.find(({ userId }) => userId === checkingFor);
  const shownRefused = refused.slice(0, rejectedShown);
  const refillable = shownRefused.find((row) => (refillOf?.(row) ?? null) !== null);
  const held = heldForOwner(input);
  const rejectedHidden = refused.length - rejectedShown;
  // One filled action (design guide §2): checking refused changes when there are some, sending when
  // work waits, and otherwise none. "Sinkronkan sekarang" then stays as a quiet link under the freshness
  // line, where pressing it to check the connection still makes sense.
  const wanted = syncLead(input, onMarkRejectedHandled !== undefined);
  const lead = wanted === 'update' && onCheckForUpdate === undefined ? 'none' : wanted;
  // Only refusals are checked off here: held work leaves the list by itself once the owner decides,
  // synced if taken in, refused if turned down.
  const markHandled = (): void => onMarkRejectedHandled?.(refusedOpIds(shownRefused));
  const { icon, tone } = HERO[titleState];

  return (
    <AppShell
      // Plain views: the refused list grows in pages (`REJECTED_SHOWN`), so the whole page scrolls.
      scrollable
      title={t('sync.status.screenTitle')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={
        <SyncChip
          state={chip}
          pendingCount={input.pendingOperationCount}
          progressPercent={setupPercent}
          accessibilityLabels={syncChipAccessibilityLabels({
            relative: relativeLabel(input),
            pendingCount: input.pendingOperationCount,
            firstSyncPercent: setupPercent,
          })}
          onPress={onBack}
        />
      }
      avatar={
        currentUser === null ? (
          <View testID="sync-no-avatar" />
        ) : (
          <AvatarButton
            userId={currentUser.id}
            initials={currentUser.initials}
            accessibilityLabel={t('core.account.switchUser')}
            onPress={onOpenSwitcher}
          />
        )
      }
      bottomAction={
        lead === 'reenroll' ? (
          <Button
            label={t('auth.unrecognised.action')}
            onPress={onReenroll}
            testID="sync-reenroll"
          />
        ) : lead === 'markHandled' ? (
          <Button
            label={t('sync.rejected.handled')}
            // What can still be filled in again comes before saying it was checked.
            variant={refillable === undefined ? 'primary' : 'secondary'}
            onPress={markHandled}
            testID="sync-rejected-handled"
          />
        ) : lead === 'update' ? (
          <UpdateCheck checking={updateCheck === 'checking'} onPress={checkForUpdate} />
        ) : lead === 'syncNow' ? (
          <View>
            {sync.kind === 'disabled' ? (
              // A disabled button with no reason is how a user decides the app is broken. The reason
              // comes from the MODEL's `reasonCode` (task 144 item 1).
              <Text style={styles.disabledReason} testID="sync-disabled-reason">
                {translateRejectionCode(sync.reasonCode)}
              </Text>
            ) : null}
            <Button
              label={t(failedLead ? 'sync.media.retry' : 'sync.action.syncNow')}
              onPress={() => {
                onSyncNow();
                // Photos go up by themselves, apart from the rest: the one button sends both.
                if (input.pendingMediaCount > 0) onRetryMedia();
              }}
              busy={sync.kind === 'busy'}
              disabled={sync.kind === 'disabled'}
              testID="sync-now"
            />
          </View>
        ) : undefined
      }
      overlay={
        checking?.toCheck != null ? (
          <LeaverRefusalsSheet
            refusals={checking}
            rows={checking.toCheck}
            now={input.now}
            onClose={() => setCheckingFor(null)}
            onMarkHandled={(opIds) => {
              // Closed first, so a second tap cannot clear the next ones unseen.
              setCheckingFor(null);
              onMarkRejectedHandled?.(opIds);
            }}
          />
        ) : openRejected === null ? null : (
          <Sheet
            title={translateOpType(openRejected.type)}
            subtitle={
              openRejected.subject === null
                ? formatRelative(input.now - openRejected.at)
                : `${keepNumbersWhole(openRejected.subject)} · ${formatRelative(input.now - openRejected.at)}`
            }
            closeLabel={t('core.action.close')}
            onClose={() => onOpenRejected(openRejected)}
            footer={
              openTicket === null ? undefined : (
                <Button
                  label={t('sync.rejected.openTicket')}
                  onPress={openTicket}
                  testID={`sync-rejected-ticket-${openRejected.opId}`}
                />
              )
            }
            testID={`sync-rejected-detail-${openRejected.opId}`}
          >
            <Text style={styles.sheetBody}>
              {translateRejection(openRejected.rejectionCode, openRejected.rejectionReason)}
            </Text>
            {/* The code and the server's own words are for whoever helps the shop, never read at the
                counter (design guide §8), so they wait behind a link (07-i18n §4.3). */}
            <View style={styles.technicalToggle}>
              <TextButton
                label={t(
                  technicalShown ? 'sync.rejected.technicalHide' : 'sync.rejected.technicalDetails',
                )}
                onPress={() => setTechnicalFor(technicalShown ? null : openRejected.opId)}
                testID={`sync-rejected-technical-${openRejected.opId}`}
              />
            </View>
            {technicalShown ? (
              <View style={styles.technical}>
                <Text
                  style={styles.technicalText}
                  selectable
                  testID={`sync-rejected-code-${openRejected.opId}`}
                >
                  {openRejected.rejectionCode}
                </Text>
                {/* The server's own words, and ONLY here (07-i18n §4.3). */}
                <Text
                  style={styles.technicalText}
                  selectable
                  testID={`sync-rejected-reason-${openRejected.opId}`}
                >
                  {openRejected.rejectionReason ?? t('sync.rejected.noReason')}
                </Text>
              </View>
            ) : null}
          </Sheet>
        )
      }
      testID="sync-status-screen"
    >
      {/* 1 — THE ANSWER, then 2 — how fresh it is. */}
      <View style={styles.hero} testID="sync-reassurance">
        <View style={[styles.heroDisc, { backgroundColor: TONE[tone].bg }]}>
          <Icon name={icon} size={size.iconInline + space.xs} color={TONE[tone].fg} />
        </View>
        <View style={styles.heroText}>
          <Text style={styles.headline} accessibilityRole="header" testID="sync-headline">
            {syncTitle(input, 'phone')}
          </Text>
          <Text style={styles.answer} testID="sync-reassurance-text">
            {reassuranceMessage(input, 'phone')}
          </Text>
          {lastContact === null ? null : (
            <Text style={[styles.meta, styles.lastSynced]} testID="sync-last-synced">
              {lastContact}
            </Text>
          )}
          {lead === 'syncNow' || lead === 'reenroll' || sole === 'appUpdateNeeded' ? null : (
            <View style={styles.sectionAction}>
              <TextButton
                label={t('sync.action.syncNow')}
                icon="retry"
                onPress={onSyncNow}
                disabled={sync.kind !== 'ready' || syncing}
                testID="sync-now"
              />
            </View>
          )}
        </View>
      </View>

      {input.firstSync !== null && setupPercent !== null ? (
        // A new device's first pull. Calm on purpose: it is setup, not a fault, and work can go on.
        <View style={styles.box} testID="sync-first-sync">
          <Text style={styles.boxTitle}>{`${String(setupPercent)}%`}</Text>
          <View style={styles.track}>
            <View style={[styles.filled, { width: `${setupPercent}%` }]} />
          </View>
          <Text style={styles.sectionText} testID="sync-first-sync-progress">
            {firstSyncLines(input.firstSync, 'phone').progress}
          </Text>
          <Text style={styles.meta}>{firstSyncLines(input.firstSync, 'phone').explain}</Text>
        </View>
      ) : null}

      {/* 3 — WHAT IS WAITING, only when something is. Neutral: held work is safe work. */}
      {hasWaiting ? (
        <View style={styles.box} testID="sync-counters">
          <FactGrid>
            {/* A zero says nothing the headline has not, so only what is waiting is listed. */}
            {input.pendingOperationCount > 0 ? (
              <Fact
                label={t('sync.status.changesLabel')}
                value={t('sync.status.waitingCount', { count: input.pendingOperationCount })}
                wide={waitingPhotos === 0}
                testID="sync-counter-ops"
              />
            ) : null}
            {waitingPhotos > 0 ? (
              <Fact
                label={t('sync.status.photosLabel')}
                value={t('sync.status.waitingCount', { count: waitingPhotos })}
                wide={input.pendingOperationCount === 0}
                testID="sync-counter-media"
              />
            ) : null}
          </FactGrid>
        </View>
      ) : null}

      {manualError !== null ? (
        // §8.4 item 3: inline, never modal — the backoff continues in the background regardless. The
        // raw code rides beneath the message so a shop owner has something to quote to support; a
        // plain connection problem has nothing to quote, so it shows the message alone.
        <View style={styles.inlineError} testID="sync-manual-error">
          <Text style={styles.inlineErrorText}>{translateErrorCode(manualError)}</Text>
          {manualError === 'NETWORK' ? null : (
            <Text style={styles.meta} testID="sync-manual-error-code">
              {manualError}
            </Text>
          )}
        </View>
      ) : null}

      {/* 4 — PROBLEMS, only when real. */}
      {problems.map(({ kind }) =>
        kind === sole || kind === 'rejected' || kind === 'appUpdateNeeded' ? null : (
          <ProblemPart key={kind} input={input} kind={kind} />
        ),
      )}

      {failedPhotos > 0 && !failedLead ? (
        <View style={styles.section} testID="sync-media-section">
          <Text style={styles.sectionTitle}>{photosFailedWords(input, 'phone').title}</Text>
          <Text style={styles.sectionText}>{photosFailedWords(input, 'phone').body}</Text>
          {lead === 'syncNow' ? null : (
            <View style={styles.sectionAction}>
              <TextButton
                label={t('sync.media.retry')}
                icon="retry"
                onPress={onRetryMedia}
                testID="sync-media-retry"
              />
            </View>
          )}
        </View>
      ) : null}

      {updateNeeded && (sole !== 'appUpdateNeeded' || checkedInVain) ? (
        <View style={styles.section} testID="sync-update-needed">
          {sole === 'appUpdateNeeded' ? null : (
            <>
              <Text style={styles.sectionTitle}>{t('sync.updateNeeded.title')}</Text>
              <Text style={styles.sectionText}>{t('sync.updateNeeded.body')}</Text>
            </>
          )}
          {onCheckForUpdate === undefined || lead === 'update' ? null : (
            <View style={styles.check}>
              <UpdateCheck checking={updateCheck === 'checking'} small onPress={checkForUpdate} />
            </View>
          )}
          {checkedInVain ? (
            <Text style={styles.sectionText} testID="sync-update-result">
              {t(updateCheck === 'none' ? 'sync.updateNeeded.none' : 'sync.updateNeeded.failed')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {showsRejectedSection(input) ? (
        <View style={styles.section} testID="sync-rejected-section">
          <Text style={styles.sectionTitle}>
            {t('sync.rejected.title', { count: refused.length })}
          </Text>
          <OpRows
            rows={shownRefused}
            now={input.now}
            held={false}
            onOpen={onOpenRejected}
            refillOf={refillOf}
            leads={refillable?.opId}
            testID="sync-rejected"
          />
          {rejectedHidden > 0 ? (
            <View style={styles.sectionAction}>
              <TextButton
                label={t('sync.rejected.more', {
                  count: Math.min(rejectedHidden, REJECTED_SHOWN),
                })}
                onPress={() => setRejectedShown((shown) => shown + REJECTED_SHOWN)}
                testID="sync-rejected-more"
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {held.length === 0 ? null : (
        // Held for the owner, not refused: the owner may still take it in from Perlu dicek.
        <View style={styles.section} testID="sync-held-section">
          <Text style={styles.sectionTitle}>{t('sync.held.title', { count: held.length })}</Text>
          <Text style={styles.sectionText}>{t('sync.held.explain')}</Text>
          <OpRows rows={held} now={input.now} held onOpen={onOpenRejected} testID="sync-held" />
        </View>
      )}

      {input.colleagueRefusals.length === 0 ? null : (
        // A colleague's refused work: who and how much. What it was only its maker reads, or an owner
        // once that person has left.
        <View style={styles.section} testID="sync-colleague-refusals">
          <Text style={styles.sectionTitle}>{t('sync.colleague.title')}</Text>
          <Rows style={styles.rows}>
            {input.colleagueRefusals.map((refusals) => (
              <ListRow
                key={refusals.userId}
                leading={
                  <View style={[styles.rowIcon, styles.rowIconColleague]}>
                    <Icon name="warning" size={size.iconInline} color={color.warning} />
                  </View>
                }
                primaryText={keepNumbersWhole(colleagueRefusalLine(refusals))}
                // Why one opens and the next does not.
                secondaryText={t(
                  refusals.toCheck === null ? 'sync.colleague.tell' : 'sync.colleague.left',
                )}
                onPress={
                  refusals.toCheck === null ? undefined : () => setCheckingFor(refusals.userId)
                }
                showChevron={refusals.toCheck !== null}
                testID={`sync-colleague-refusals-${refusals.userId}`}
              />
            ))}
          </Rows>
        </View>
      )}
    </AppShell>
  );
}

/** Looks for a newer app and restarts into it: the page's own step, or small beside its reason. */
function UpdateCheck({
  checking,
  small = false,
  onPress,
}: {
  readonly checking: boolean;
  readonly small?: boolean;
  readonly onPress: () => void;
}): React.JSX.Element {
  return (
    <Button
      label={t(checking ? 'sync.updateNeeded.checking' : 'sync.updateNeeded.check')}
      variant={small ? 'secondary' : 'primary'}
      size={small ? 'compact' : undefined}
      onPress={onPress}
      disabled={checking}
      testID="sync-update-check"
    />
  );
}

/** One of several problems: what is wrong, and what to do about it. */
function ProblemPart({
  input,
  kind,
}: {
  readonly input: SyncStatusInput;
  readonly kind: SyncProblem['kind'];
}): React.JSX.Element {
  const { title, body } = problemWords(input, kind, 'phone');
  return (
    <View style={styles.section} testID={`sync-problem-${kind}`}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.sectionText}>{body}</Text>
    </View>
  );
}

/** What was refused of someone who left, for the owner to read and mark checked in their place. */
function LeaverRefusalsSheet({
  refusals,
  rows,
  now,
  onClose,
  onMarkHandled,
}: {
  readonly refusals: ColleagueRefusals;
  readonly rows: readonly RejectedOpRow[];
  readonly now: number;
  readonly onClose: () => void;
  readonly onMarkHandled: (opIds: readonly string[]) => void;
}): React.JSX.Element {
  const [limit, setLimit] = useState(REJECTED_SHOWN);
  const shown = rows.slice(0, limit);
  return (
    <Sheet
      title={keepNumbersWhole(colleagueRefusalLine(refusals))}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <Button
          label={t('sync.rejected.handled')}
          onPress={() => onMarkHandled(refusedOpIds(shown))}
          testID="sync-leaver-handled"
        />
      }
      testID="sync-leaver"
    >
      <OpRows rows={shown} now={now} held={false} testID="sync-leaver-op" />
      {rows.length > limit ? (
        <View style={styles.sectionAction}>
          <TextButton
            label={t('sync.rejected.more', {
              count: Math.min(rows.length - limit, REJECTED_SHOWN),
            })}
            onPress={() => setLimit((before) => before + REJECTED_SHOWN)}
            testID="sync-leaver-more"
          />
        </View>
      ) : null}
    </Sheet>
  );
}

/**
 * A list of the person's changes the server turned back, or holds for the owner. A refusal leads with
 * why and what to do; held work shares one reason, said once above the list, so each row leads with
 * which change it was instead, in calm grey rather than red.
 */
function OpRows({
  rows,
  now,
  held,
  onOpen,
  refillOf,
  leads,
  testID,
}: {
  readonly rows: readonly RejectedOpRow[];
  readonly now: number;
  readonly held: boolean;
  /** Opens a row's detail; without it the rows only tell. */
  readonly onOpen?: ((row: RejectedOpRow) => void) | undefined;
  readonly refillOf?: RefillOf | undefined;
  /** The row whose "Isi lagi" is the page's next step. */
  readonly leads?: string | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Rows style={styles.rows} testID={`${testID}-list`}>
      {rows.map((row) => {
        // `translateOpType` degrades an unknown type to "Change", never a raw id.
        const opType = translateOpType(row.type);
        const time = formatRelative(now - row.at);
        const subject = row.subject === null ? null : keepNumbersWhole(row.subject);
        const what =
          subject === null
            ? t('sync.rejected.opMeta', { opType, time })
            : t('sync.rejected.opMetaSubject', { opType, subject, time });
        const refill = refillOf?.(row) ?? null;
        return (
          <ListRow
            key={row.opId}
            leading={
              <View style={[styles.rowIcon, held ? styles.rowIconHeld : null]}>
                <Icon
                  name={held ? 'pending' : 'rejected'}
                  size={size.iconInline}
                  color={held ? color.textMuted : color.danger}
                />
              </View>
            }
            primaryText={held ? opType : translateRejection(row.rejectionCode, row.rejectionReason)}
            secondaryText={held ? [...(subject === null ? [] : [subject]), time].join(' · ') : what}
            below={
              refill === null ? undefined : (
                <RefillAction row={row} refill={refill} lead={row.opId === leads} />
              )
            }
            onPress={onOpen === undefined ? undefined : () => onOpen(row)}
            testID={`${testID}-${row.opId}`}
          />
        );
      })}
    </Rows>
  );
}

/** "Isi lagi": the form filled in as it was, or why it cannot be. */
function RefillAction({
  row,
  refill,
  lead,
}: {
  readonly row: RejectedOpRow;
  readonly refill: () => Promise<boolean>;
  readonly lead: boolean;
}): React.JSX.Element {
  const { gone, busy, press } = useRefill(refill);
  return (
    <View style={styles.refill}>
      {gone ? (
        <Text style={styles.refillGone}>{t('sync.rejected.refillGone')}</Text>
      ) : (
        <Button
          label={t('sync.rejected.refill')}
          variant={lead ? 'primary' : 'secondary'}
          size="compact"
          busy={busy}
          onPress={press}
          testID={`sync-rejected-refill-${row.opId}`}
        />
      )}
    </View>
  );
}

/** The headline's icon and tone per state. Only a real problem is coloured. */
const HERO: Record<SyncTitleState, { readonly icon: IconName; readonly tone: HeroTone }> = {
  synced: { icon: 'syncSynced', tone: 'success' },
  pending: { icon: 'pending', tone: 'neutral' },
  photosPending: { icon: 'photos', tone: 'neutral' },
  heldForOwner: { icon: 'pending', tone: 'neutral' },
  syncing: { icon: 'syncSyncing', tone: 'neutral' },
  offline: { icon: 'syncOffline', tone: 'neutral' },
  unreached: { icon: 'syncOffline', tone: 'neutral' },
  attention: { icon: 'warning', tone: 'warning' },
};

type HeroTone = 'success' | 'neutral' | 'warning';

const TONE: Record<HeroTone, { readonly bg: string; readonly fg: string }> = {
  success: { bg: color.successBg, fg: color.success },
  neutral: { bg: color.surfaceAlt, fg: color.textMuted },
  warning: { bg: color.warningBg, fg: color.warning },
};

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', gap: space.md, paddingTop: space.sm },
  heroDisc: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: { flex: 1 },
  // `heading`, not `title`: beside the disc a title-size line wrapped "Semua sudah / disinkronkan".
  headline: { ...type.heading, color: color.text },
  answer: { ...type.body, color: color.text, marginTop: space.xs },
  meta: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  lastSynced: { marginTop: space.sm },
  box: {
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    padding: space.lg,
    marginTop: space.xl,
  },
  boxTitle: { ...type.bodyBold, color: color.text },
  track: {
    height: space.sm,
    marginTop: space.sm,
    borderRadius: radius.full,
    overflow: 'hidden',
    backgroundColor: color.border,
  },
  filled: { height: '100%', borderRadius: radius.full, backgroundColor: color.primary },
  check: { alignItems: 'flex-start', marginTop: space.md },
  inlineError: { marginTop: space.lg },
  inlineErrorText: { ...type.bodySm, color: color.danger },
  section: { marginTop: space.xl },
  sectionTitle: { ...type.bodyBold, color: color.text },
  sectionText: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  refillGone: { ...type.bodySm, color: color.text },
  refill: { flex: 1, alignItems: 'flex-start', marginTop: space.sm },
  sectionAction: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: space.xs },
  rows: {
    marginTop: space.md,
    marginHorizontal: -space.lg,
  },
  rowIcon: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    backgroundColor: color.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconHeld: { backgroundColor: color.surfaceAlt },
  rowIconColleague: { backgroundColor: color.warningBg },
  disabledReason: {
    ...type.bodySm,
    color: color.textMuted,
    marginBottom: space.sm,
    textAlign: 'center',
  },
  sheetBody: { ...type.body, color: color.text },
  technicalToggle: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: space.sm },
  technical: {
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
    marginTop: space.xs,
  },
  technicalText: { ...type.caption, color: color.text },
});
