/**
 * OpnameDetail — one stock opname on the phone: what it counts, how far it is and who counted, and
 * for whoever runs it what the counts differ by. The count sheet, the review and a paper sheet open
 * from here; its next step is the bottom action: end the counting, or approve.
 */
import { formatDayTimeInText, formatMoney, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Chip,
  ConfirmSheet,
  ListRow,
  Rows,
  Text,
  TextButton,
  bleedMargins,
  color,
  numeric,
  space,
  type,
  useBleed,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ThumbnailLoader } from '../../../screen-kit/index.js';
import { ActionErrorBanner, QueryView, Section } from '../../../screen-kit/screens/views.js';
import type { ScreenChrome } from '../../../screen-kit/screens/views.js';
import { PaperViewer } from '../../../screen-kit/screens/paper-viewer.js';
import { INVENTORY_PERMISSION } from '../../constants.js';
import { ti, type InventoryKey } from '../../i18n.js';
import { submitQuestion, useApplyOpname, useSubmitOpname } from '../../opname/actions.js';
import type { OpnameReview, OpnameRow, OpnameSheetLine } from '../../opname/queries.js';
import { opnameProgressText, opnameScopeText, sheetPhotoText } from '../../opname/view.js';
import { useInventoryQuery, useInventoryRuntime } from '../../runtime.js';
import type { OpnameApproval } from '../../opname/approval-state.js';
import { opnameStageChip, readApprovals, refusedApprovalText } from '../../opname/approval.js';

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export interface OpnameDetailProps {
  readonly opnameId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  /** This phone can print a paper sheet. */
  readonly canPrint: boolean;
  readonly onCount: (opname: OpnameRow) => void;
  /** The count sheet at the parts waiting for their recount. */
  readonly onRecounts: (opname: OpnameRow) => void;
  readonly onPrint: (opname: OpnameRow, lines: readonly OpnameSheetLine[]) => void;
  /** Pick a printed sheet to type its counts in. */
  readonly onTypePaper: (opname: OpnameRow) => void;
  readonly onReview: (opname: OpnameRow) => void;
  readonly onApprove: (opname: OpnameRow) => void;
  readonly onReject: (opname: OpnameRow) => void;
  /** What the last step did ("Stock opname dimulai."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function OpnameDetail({
  opnameId,
  chrome,
  onBack,
  canPrint,
  onCount,
  onRecounts,
  onPrint,
  onTypePaper,
  onReview,
  onApprove,
  onReject,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'inventory.opname.detail',
}: OpnameDetailProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const bleed = useBleed();
  const runs = runtime.hasPermission(INVENTORY_PERMISSION.manageOpname);
  const approves = runtime.hasPermission(INVENTORY_PERMISSION.approveOpname);
  const counts = runtime.hasPermission(INVENTORY_PERMISSION.count);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const submit = useSubmitOpname(opnameId, () => setSubmitted(true));
  const query = useInventoryQuery(
    async (rt) => {
      const [sheet, review, categories, papers, approvals] = await Promise.all([
        rt.query('opnameSheet', { opnameId }),
        runs ? rt.query('opnameReview', { opnameId }) : null,
        rt.query('listCategories', { includeArchived: true }),
        rt.query('opnameSheets', { opnameId }),
        readApprovals(rt, [opnameId]),
      ]);
      const found = sheet.rows[0];
      return found === undefined
        ? undefined
        : {
            ...found,
            review: review?.rows[0] ?? null,
            categories: categories.rows,
            papers: papers.rows.length,
            approval: approvals[opnameId],
          };
    },
    `opname.detail:${opnameId}:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : undefined;
  const opname = loaded?.opname;
  const refused = opname?.stage === 'submitted' ? refusedApprovalText(loaded?.approval) : null;
  const question = opname === undefined ? null : submitQuestion(opname);
  const counting = opname?.stage === 'counting';
  const primary: 'submit' | 'approve' | null =
    opname === undefined
      ? null
      : counting && counts
        ? 'submit'
        : opname.stage === 'submitted' && approves
          ? 'approve'
          : null;
  const [viewing, setViewing] = useState(false);
  const [applied, setApplied] = useState(false);
  const apply = useApplyOpname(opname, () => setApplied(true));
  const shownNotice: InventoryKey | null = submitted
    ? 'inventory.opname.done.submitted'
    : applied
      ? 'inventory.opname.done.applied'
      : notice;
  const say = (): void => {
    setSubmitted(false);
    setApplied(false);
    onClearNotice();
  };
  const errorCode = submit.runner.errorCode ?? apply.runner.errorCode;

  return (
    <AppShell
      scrollable
      title={opname?.opnameNumber ?? ti('inventory.opname.section')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      pageBanner={
        refused === null ? undefined : (
          <Banner variant="danger" message={refused} testID={`${testID}.refused`} />
        )
      }
      banner={
        errorCode !== null ? (
          <ActionErrorBanner
            errorCode={errorCode}
            onDismiss={() => {
              submit.runner.clearError();
              apply.runner.clearError();
            }}
            testID={`${testID}.error`}
          />
        ) : apply.message !== null ? (
          <Banner
            variant="warning"
            message={apply.message}
            actionLabel={apply.apply === null ? undefined : ti('inventory.opname.unapplied.apply')}
            onAction={apply.apply ?? undefined}
            testID={`${testID}.unapplied`}
          />
        ) : shownNotice !== null ? (
          <Banner
            variant="info"
            message={ti(shownNotice)}
            onPress={say}
            testID={`${testID}.notice`}
          />
        ) : undefined
      }
      bottomAction={
        opname === undefined || primary === null ? undefined : (
          <Button
            label={ti(
              primary === 'submit'
                ? 'inventory.opname.submit.action'
                : 'inventory.opname.approve.action',
            )}
            variant={refused === null ? 'primary' : 'secondary'}
            onPress={() => {
              if (primary === 'submit') setConfirmSubmit(true);
              else onApprove(opname);
            }}
            disabled={submit.runner.busy}
            busy={submit.runner.busy}
            testID={`${testID}.${primary}`}
          />
        )
      }
      overlay={
        viewing && loaded?.review != null ? (
          <PaperViewer
            load={runtime.loadPhoto ?? NO_PHOTO}
            pages={loaded.review.sheetPhotos.map((photo) => ({
              ...photo,
              label: sheetPhotoText(photo),
            }))}
            index={0}
            position={(number, pages) => ti('inventory.opname.scan.pageOf', { number, pages })}
            words={{
              unavailable: ti('inventory.opname.scan.photoUnavailable'),
              mismatch: ti('inventory.opname.scan.photoMismatch'),
            }}
            onClose={() => setViewing(false)}
            testID={`${testID}.sheetPhotos.viewer`}
          />
        ) : confirmSubmit && opname !== undefined && question !== null ? (
          <ConfirmSheet
            title={ti('inventory.opname.submit.title')}
            message={question.message}
            confirmLabel={ti(
              question.blocked
                ? 'inventory.opname.submit.toRecount'
                : 'inventory.opname.submit.action',
            )}
            tone="primary"
            onConfirm={() => {
              setConfirmSubmit(false);
              if (question.blocked) {
                onRecounts(opname);
                return;
              }
              say();
              submit.submit();
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmSubmit(false)}
            testID={`${testID}.submitConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(data) =>
          data === undefined
            ? null
            : renderOpname(
                data.opname,
                data.lines,
                data.review,
                data.categories,
                data.papers,
                data.approval,
              )
        }
      </QueryView>
    </AppShell>
  );

  function renderOpname(
    row: OpnameRow,
    lines: readonly OpnameSheetLine[],
    review: OpnameReview | null,
    categories: Parameters<typeof opnameScopeText>[1],
    papers: number,
    approval: OpnameApproval | undefined,
  ): React.JSX.Element {
    const chip = opnameStageChip(runtime, row, approval);
    const open = row.stage === 'counting' || row.stage === 'submitted';
    const counters = row.counters.map((counter) => counter.name ?? '').filter(Boolean);
    const facts = [
      ti('inventory.opname.detail.started', {
        date: formatDayTimeInText(row.startedAt),
        name: row.startedByName ?? '',
      }),
      ...(row.closedAt === null
        ? []
        : [
            ti('inventory.opname.detail.closed', {
              stage: ti(`inventory.opname.stage.${row.stage}`),
              date: formatDayTimeInText(row.closedAt),
              name: row.closedByName ?? '',
            }),
          ]),
      ...(counters.length === 0
        ? []
        : [ti('inventory.opname.detail.counters', { names: counters.join(', ') })]),
    ];
    return (
      <View testID={`${testID}.content`}>
        <Card testID={`${testID}.summary`}>
          <View style={styles.summaryTop}>
            <Text style={styles.scope}>{opnameScopeText(row, categories)}</Text>
            <Chip label={chip.label} icon={chip.icon} tone={chip.tone} testID={`${testID}.stage`} />
          </View>
          <Text style={styles.progress} testID={`${testID}.progress`}>
            {opnameProgressText(row)}
          </Text>
          {/* Counting is blind: what is short or over shows once it has ended. */}
          {review === null || row.stage === 'counting' ? null : (
            <View style={styles.totals} testID={`${testID}.totals`}>
              <Total
                label={ti('inventory.opname.review.missing', { count: review.missingQty })}
                value={review.lossValue}
                danger
              />
              <Total
                label={ti('inventory.opname.review.found', { count: review.foundQty })}
                value={review.gainValue}
              />
            </View>
          )}
          {facts.map((fact) => (
            <Text key={fact} style={styles.meta}>
              {fact}
            </Text>
          ))}
          {row.closeNote === null || row.closeNote === '' ? null : (
            <Text style={styles.note}>
              {open
                ? ti('inventory.opname.sheet.recountNote', { note: row.closeNote })
                : row.closeNote}
            </Text>
          )}
        </Card>

        <Section title={ti('inventory.opname.detail.work')} testID={`${testID}.work`}>
          <Rows style={bleedMargins(bleed)}>
            <ListRow
              bleed={bleed}
              primaryText={ti('inventory.opname.detail.sheet')}
              secondaryText={
                counting && counts
                  ? row.recountCount > 0
                    ? ti('inventory.opname.detail.sheetRecount', { count: row.recountCount })
                    : ti('inventory.opname.detail.sheetHint')
                  : ti('inventory.opname.detail.sheetDone')
              }
              onPress={() => onCount(row)}
              testID={`${testID}.count`}
            />
            {runs ? (
              <ListRow
                bleed={bleed}
                primaryText={ti('inventory.opname.detail.review')}
                secondaryText={ti('inventory.opname.detail.reviewHint')}
                onPress={() => onReview(row)}
                testID={`${testID}.review`}
              />
            ) : null}
            {review === null || review.sheetPhotos.length === 0 ? null : (
              <ListRow
                bleed={bleed}
                primaryText={ti('inventory.opname.detail.seeSheetPhotos')}
                secondaryText={ti('inventory.opname.detail.sheetPhotosCount', {
                  count: review.sheetPhotos.length,
                })}
                onPress={() => setViewing(true)}
                testID={`${testID}.sheetPhotos`}
              />
            )}
            {counting && counts && canPrint ? (
              <ListRow
                bleed={bleed}
                primaryText={ti('inventory.opname.paper.print')}
                secondaryText={ti('inventory.opname.paper.hint')}
                onPress={() => onPrint(row, lines)}
                testID={`${testID}.print`}
              />
            ) : null}
            {counting && counts && papers > 0 ? (
              <ListRow
                bleed={bleed}
                primaryText={ti('inventory.opname.paper.type')}
                secondaryText={ti('inventory.opname.paper.typeHint', { count: papers })}
                onPress={() => onTypePaper(row)}
                testID={`${testID}.typePaper`}
              />
            ) : null}
          </Rows>
        </Section>

        {open && runs ? (
          <View style={styles.reject}>
            <TextButton
              label={ti('inventory.opname.reject.action')}
              tone="danger"
              onPress={() => onReject(row)}
              disabled={submit.runner.busy}
              testID={`${testID}.reject`}
            />
          </View>
        ) : null}
      </View>
    );
  }
}

/** "Kurang 3" and, for whoever may see costs, what it is worth. */
function Total({
  label,
  value,
  danger = false,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly danger?: boolean | undefined;
}): React.JSX.Element {
  return (
    <Text style={styles.total}>
      {label}
      {value === null || value === 0 ? null : (
        <Text style={[styles.money, danger ? styles.loss : null]}>{` ${formatMoney(value)}`}</Text>
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  summaryTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  scope: { ...type.heading, color: color.text, flexShrink: 1 },
  progress: { ...type.body, color: color.text, marginTop: space.xs },
  totals: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, marginTop: space.xs },
  total: { ...type.body, color: color.textMuted },
  money: { ...type.bodyBold, color: color.text, ...numeric },
  loss: { color: color.danger },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  note: { ...type.body, color: color.text, marginTop: space.sm },
  reject: { marginTop: space['2xl'], alignItems: 'flex-start', marginLeft: -space.sm },
});
