// The phone's approval pieces: the requests on a record (a servisan's page), and the full-screen
// step that answers one (approve or reject, with a note) or takes it back. What a request is
// about reads in its own module's words, handed in as a `ApprovalDescription`.
import { formatMoney, formatRelative, keepNumbersWhole } from '@bolusi/i18n';
import {
  bleedMargins,
  Chip,
  color,
  ConfirmSheet,
  type IconName,
  ListRow,
  numeric,
  radius,
  space,
  Text,
  TextButton,
  TextInput,
  type,
  useBleed,
  Rows,
  CoachedView,
} from '@bolusi/ui';
import { t } from '@bolusi/i18n';
import { StyleSheet, View } from 'react-native';

import { useApprovalDecision } from '../decide.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import {
  APPROVAL_STATUS_TONE,
  approvalActionable,
  approvalByLine,
  approvalStatusLabel,
  type ApprovalDescription,
} from '../copy.js';
import { approvalKindKey, ta } from '../i18n.js';
import type { ApprovalRow } from '../queries.js';
import type { ApprovalsPort } from '../runtime.js';

const STATUS_ICON: Readonly<Record<ApprovalRow['status'], IconName>> = {
  waiting: 'pending',
  approved: 'success',
  rejected: 'rejected',
  withdrawn: 'remove',
  closed: 'remove',
};

export function ApprovalStatusChip({
  status,
  testID,
}: {
  readonly status: ApprovalRow['status'];
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Chip
      label={approvalStatusLabel(status)}
      icon={STATUS_ICON[status]}
      tone={APPROVAL_STATUS_TONE[status]}
      testID={testID}
    />
  );
}

/**
 * A record's requests, newest first, as one section; nothing when it has none. A row opens when
 * there is something to do with it: answer it, or take it back.
 */
export function ApprovalSection({
  rows,
  describe,
  onOpen,
  testID,
}: {
  readonly rows: readonly ApprovalRow[];
  readonly describe: (row: ApprovalRow) => ApprovalDescription;
  readonly onOpen: (row: ApprovalRow) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const bleed = useBleed();
  if (rows.length === 0) return null;
  return (
    <Section title={ta('approvals.section.title')} testID={testID}>
      {/* A row's own padding is hit area: its text lines up with the screen's content edge. */}
      <Rows style={bleedMargins(bleed)}>
        {rows.map((row) => {
          const description = describe(row);
          return (
            <ListRow
              key={row.id}
              primaryText={[ta(approvalKindKey(row.kind)), description.amount]
                .filter((part) => part !== null)
                .join(' · ')}
              secondaryText={approvalByLine(row)}
              trailing={
                <ApprovalStatusChip status={row.status} testID={`${testID}.${row.id}.status`} />
              }
              onPress={approvalActionable(row) ? () => onOpen(row) : undefined}
              bleed={bleed}
              testID={`${testID}.${row.id}`}
            />
          );
        })}
      </Rows>
    </Section>
  );
}

/** The record a request is on, as its answer card names it: "K7Q-0012", "Petrus · Samsung A54". */
export interface ApprovalSubject {
  readonly reference: string;
  readonly line: string | null;
}

/**
 * One request, full screen. The approver answers it ("Setujui" records the decision itself, as
 * theirs); the asker can take it back while it waits. The card says what is asked and on which
 * record first, then the amount at the size of a price being decided, then why and who asked.
 */
export function ApprovalStep({
  chrome,
  port,
  request,
  description,
  subject,
  now = Date.now(),
  askedAt,
  onDone,
  onCancel,
  testID = 'approvals.step',
}: {
  readonly chrome: ScreenChrome;
  readonly port: ApprovalsPort;
  readonly request: ApprovalRow;
  readonly description: ApprovalDescription;
  /** The record it is on; left out where the screen around it already names it. */
  readonly subject?: ApprovalSubject | undefined;
  /** The clock "6 menit lalu" is counted against. */
  readonly now?: number | undefined;
  /** When it was asked, as the list that opened it says it ("Hari ini 03.00"); else how long ago. */
  readonly askedAt?: string | undefined;
  /** Closes the step, with what happened in words. */
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const {
    runner,
    note,
    setNote,
    confirmWithdraw,
    setConfirmWithdraw,
    decides,
    beyond,
    withdraws,
    withdrawCopy,
    act,
  } = useApprovalDecision(port, request, onDone);
  const kind = ta(approvalKindKey(request.kind));
  return (
    <FlowScreen
      chrome={chrome}
      title={ta('approvals.section.title')}
      dirty={note.trim() !== ''}
      onBack={onCancel}
      question={decides ? ta('approvals.step.question') : undefined}
      primaryLabel={decides ? ta('approvals.action.approve') : undefined}
      onPrimary={decides ? () => act('approveRequest', 'approvals.done.approved') : undefined}
      primaryDisabled={beyond !== null}
      primaryHint={
        beyond === null
          ? undefined
          : ta('approvals.step.beyondLimit', { amount: formatMoney(beyond) })
      }
      secondary={
        decides
          ? {
              label: ta('approvals.action.reject'),
              onPress: () => act('rejectRequest', 'approvals.done.rejected'),
              testID: `${testID}.reject`,
            }
          : undefined
      }
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={
        confirmWithdraw ? (
          <ConfirmSheet
            title={withdrawCopy.title}
            message={withdrawCopy.message}
            confirmLabel={withdrawCopy.confirm}
            onConfirm={() => {
              setConfirmWithdraw(false);
              act('withdrawRequest', 'approvals.done.withdrawn');
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmWithdraw(false)}
            testID={`${testID}.withdrawConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <View style={styles.header}>
        <Text style={styles.what} accessibilityRole="header" testID={`${testID}.what`}>
          {subject === undefined ? kind : `${kind} ${keepNumbersWhole(subject.reference)}`}
        </Text>
        <ApprovalStatusChip status={request.status} testID={`${testID}.status`} />
      </View>
      {subject?.line === null || subject === undefined ? null : (
        <Text style={styles.subject} testID={`${testID}.subject`}>
          {subject.line}
        </Text>
      )}
      <View style={styles.box}>
        <Text style={styles.label}>{description.title}</Text>
        {description.amount === null ? null : (
          <Text style={styles.amount} testID={`${testID}.amount`}>
            {description.amount}
          </Text>
        )}
        {description.notes.map((line) => (
          <Text key={line} style={styles.note}>
            {line}
          </Text>
        ))}
      </View>
      <CoachedView style={styles.reasonBlock} testID={`${testID}.why`}>
        <Text style={styles.label}>{ta('approvals.step.reason')}</Text>
        <Text style={styles.reason} testID={`${testID}.reason`}>
          {request.reason}
        </Text>
        <Text style={styles.meta} testID={`${testID}.asked`}>
          {ta('approvals.step.askedBy', {
            name: request.requestedByName ?? '–',
            time: askedAt ?? formatRelative(Math.max(0, now - request.requestedAt)),
          })}
        </Text>
      </CoachedView>
      {decides ? (
        <View style={styles.gap}>
          <TextInput
            label={ta('approvals.step.note')}
            value={note}
            onChangeText={setNote}
            testID={`${testID}.note`}
          />
        </View>
      ) : null}
      {withdraws ? (
        <View style={styles.withdraw}>
          <TextButton
            label={ta('approvals.action.withdraw')}
            tone="danger"
            onPress={() => setConfirmWithdraw(true)}
            disabled={runner.busy}
            testID={`${testID}.withdraw`}
          />
        </View>
      ) : null}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // At a large font the chip drops under the heading rather than squeezing the number apart.
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  what: { ...type.heading, color: color.text, flexGrow: 1, flexShrink: 1 },
  subject: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  box: {
    padding: space.lg,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
    marginTop: space.lg,
  },
  label: { ...type.caption, color: color.textMuted },
  amount: { ...type.title, color: color.text, marginTop: space.xs, ...numeric },
  note: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  reasonBlock: { marginTop: space.xl, gap: space.xs },
  reason: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
  gap: { marginTop: space.xl },
  withdraw: { marginTop: space.xl, alignItems: 'flex-start', marginLeft: -space.sm },
});
