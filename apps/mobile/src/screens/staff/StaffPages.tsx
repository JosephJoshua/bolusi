/**
 * The pages behind "Karyawan" that are forms rather than the list: adding or changing a person, a
 * deactivated person's page, and the frame every step shares. Kept apart from `StaffScreen` because
 * these pages scroll inside the frame, while the list scrolls through its own `List`.
 */
import {
  staffAdminFailure,
  type StaffActor,
  type StaffAdminFailure,
  type StaffDirectory,
  type StaffDraft,
  type StaffMember,
  type LeavingCheck,
} from '@bolusi/core';
import { t } from '@bolusi/i18n';
import type { LeaverHolds } from '@bolusi/modules/repair';
import {
  AppShell,
  Avatar,
  Banner,
  Button,
  Chip,
  ConfirmSheet,
  InlineAction,
  ListRow,
  SearchField,
  TextButton,
  TextInput,
  color,
  space,
  type,
  Text,
  Rows,
} from '@bolusi/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import { RemovePhotoRow } from '../PersonPhotoSheet.js';
import { PinPerson } from '../pin/PinEntry.js';
import { roleLabel } from '../switcher/UserRow.js';
import { initialsOf, SWITCHER_SEARCH_MIN } from '@bolusi/device/models/switcher/model';
import { HistoryRow } from '@bolusi/modules/audit/screens';

import type { StaffChange } from '@bolusi/device/bootstrap/staff';
import {
  deactivateMessage,
  type ElsewherePerson,
  FAILURE_KEY,
  formRoles,
  homeStoreOf,
  type Leaving,
  NOTHING_KNOWN,
  moveAsk,
  moveMessage,
  placeChoice,
  placeNote,
  placesLeft,
  ownNameProblem,
  PROBLEM_KEY,
  readOnlyText,
  staffChange,
  staffDraftProblem,
  storeNames,
  searchElsewhere,
  toggleRole,
  type WorkplacesRead,
} from '@bolusi/device/models/staff/model';
import { roleHint, roleName } from '@bolusi/device/models/staff/roles';

/**
 * The add form, and an active person's page: name, roles, then (for an existing person) the ways
 * forward that are not edits. Problems show once the owner presses the primary, next to the field.
 */
export function PersonForm({
  directory,
  actor,
  editing,
  bringing = false,
  places,
  onElsewhere,
  onRegisterBack,
  onCancel,
  onCreate,
  onUpdate,
  onDeactivate,
  onMakePin,
  practice,
  web,
  beforeLeaving,
  holds,
}: {
  readonly directory: StaffDirectory;
  readonly actor: StaffActor;
  readonly editing: StaffMember | null;
  /** They work at another store: this store starts picked, and only what moving takes is shown. */
  readonly bringing?: boolean | undefined;
  /** Where people work, for "Tempat kerja". */
  readonly places: WorkplacesRead;
  /** Pick someone of another store instead of adding a new person. */
  readonly onElsewhere?: (() => void) | undefined;
  readonly onRegisterBack: (back: (() => void) | null) => void;
  readonly onCancel: () => void;
  readonly onCreate: (draft: StaffDraft) => Promise<void>;
  readonly onUpdate: (
    userId: string,
    change: StaffChange,
    /** What to say once they work somewhere else than before. */
    moved: string | null,
  ) => Promise<void>;
  readonly onDeactivate: (member: StaffMember) => Promise<void>;
  readonly onMakePin?: ((userId: string) => void) | undefined;
  /** What they have done of Latihan. */
  readonly practice?: ((ask: (sheet: React.JSX.Element | null) => void) => ReactNode) | undefined;
  /** The "Akses web" row: its state line, and opening its page once the state is known. */
  readonly web?: { readonly status: string; readonly onOpen: (() => void) | null } | undefined;
  /** Asked as the confirm opens: store devices that may still hold their unsynced changes. */
  readonly beforeLeaving?: ((userId: string) => Promise<LeavingCheck>) | undefined;
  /** What they still hold in this store, said in the same confirm. */
  readonly holds?: ((member: StaffMember) => Promise<LeaverHolds>) | undefined;
}): React.JSX.Element {
  const [draft, setDraft] = useState<StaffDraft>(() => ({
    name: editing?.name ?? '',
    roleIds: editing?.roleIds ?? [],
  }));
  // "Tempat kerja": what was picked, or where they work now (and here, for someone brought here).
  const choice = editing === null ? null : placeChoice(places, editing.id);
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const picked =
    chosen ??
    (choice === null ? [] : bringing ? [...choice.current, choice.homeStoreId] : choice.current);
  const left = choice === null ? [] : placesLeft(choice, picked);
  const placeMissing = choice !== null && picked.length === 0;
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const [sheet, setSheet] = useState<'deactivate' | 'move' | React.JSX.Element | null>(null);
  /** Where the owner was going when unsaved changes had to ask first. */
  const [leavingFor, setLeavingFor] = useState<{ readonly go: () => void } | null>(null);
  // The confirm says the consequence at once; devices still holding unsynced work lead it once
  // the server answered. No answer (offline) leaves the plain consequence: deactivating fails too.
  const [leaving, setLeaving] = useState<Leaving>(NOTHING_KNOWN);
  const editingId = editing?.id;
  const asksLeaving = sheet === 'deactivate' || sheet === 'move';
  useEffect(() => {
    if (!asksLeaving || editingId === undefined || beforeLeaving === undefined) return;
    let live = true;
    void beforeLeaving(editingId).then(
      (check) => {
        if (live) setLeaving((known) => ({ ...known, check }));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asksLeaving, editingId, beforeLeaving]);
  const leavesHere =
    sheet === 'deactivate' || (choice !== null && left.includes(choice.homeStoreId));
  useEffect(() => {
    if (!asksLeaving || !leavesHere || editing === null || holds === undefined) return;
    let live = true;
    void holds(editing).then(
      (here) => {
        if (live) setLeaving((known) => ({ ...known, here }));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asksLeaving, leavesHere, editing, holds]);

  const roles = useMemo(
    () => formRoles(directory, actor, editing?.roleIds ?? []),
    [directory, actor, editing],
  );
  const problem = staffDraftProblem(draft, directory.members, editing?.id ?? null);
  const change =
    editing === null
      ? null
      : staffChange(
          editing,
          draft,
          choice === null ? undefined : { from: choice.current, to: picked },
        );
  const dirty =
    editing === null
      ? draft.name.trim() !== '' || draft.roleIds.length > 0
      : bringing
        ? chosen !== null || staffChange(editing, draft) !== null
        : change !== null;

  /** Every way off this form that is not saving it: unsaved changes ask first. */
  const leaveFor = (go: () => void): void => {
    if (busy) return;
    if (dirty) setLeavingFor({ go });
    else go();
  };
  // The header arrow and Android's back both come here.
  const leave = useLatestCallback(() => {
    if (busy) return;
    if (leavingFor !== null) setLeavingFor(null);
    else if (sheet !== null) setSheet(null);
    else leaveFor(onCancel);
  });
  useEffect(() => {
    onRegisterBack(() => leave);
    return () => onRegisterBack(null);
  }, [onRegisterBack, leave]);

  const run = (work: () => Promise<void>): void => {
    setBusy(true);
    setFailure(null);
    void work().then(
      () => setBusy(false),
      (error: unknown) => {
        setBusy(false);
        setFailure(staffAdminFailure(error));
      },
    );
  };

  const update = (): void => {
    if (editing === null || change === null) return;
    const moved =
      choice === null || change.storeIds === undefined
        ? null
        : t('auth.staff.moved', {
            name: draft.name.trim(),
            stores: storeNames(choice.stores, picked),
          });
    run(() => onUpdate(editing.id, change, moved));
  };
  const save = (): void => {
    setAttempted(true);
    if (problem !== null || placeMissing) return;
    if (editing === null) {
      run(() => onCreate({ name: draft.name.trim(), roleIds: draft.roleIds }));
    } else if (change === null) {
      onCancel();
    } else if (left.length > 0) {
      setSheet('move');
    } else {
      update();
    }
  };

  const openWeb = web?.onOpen ?? null;
  const nameProblem =
    attempted && problem !== null && problem !== 'roleMissing'
      ? t(PROBLEM_KEY[problem])
      : undefined;
  const testID = editing === null ? 'staff-add-form' : 'staff-edit-form';

  // Someone brought here comes for this, so it leads their page.
  const placesSection =
    editing === null || (choice === null && places.kind !== 'failed') ? null : (
      <View testID="staff-places">
        <Text style={styles.label}>{t('auth.staff.places')}</Text>
        <Text style={styles.hint}>
          {t(choice === null ? 'auth.staff.placesUnknown' : 'auth.staff.placesHint')}
        </Text>
        {choice === null ? null : (
          <Rows style={styles.rows}>
            {choice.stores.map((store) => (
              <ListRow
                key={store.id}
                primaryText={store.name}
                secondaryText={placeNote(choice, picked, store.id)?.text}
                checked={picked.includes(store.id)}
                onPress={() => {
                  if (busy) return;
                  setFailure(null);
                  setChosen(toggleRole(picked, store.id));
                }}
                testID={`staff-place-${store.id}`}
              />
            ))}
          </Rows>
        )}
        {attempted && placeMissing ? (
          <Text style={styles.error} testID="staff-place-problem">
            {t('auth.staff.problem.placeMissing')}
          </Text>
        ) : null}
      </View>
    );

  return (
    <StaffShell
      scrollable
      title={
        bringing && choice !== null
          ? t('auth.staff.bringTitle', { store: storeNames(choice.stores, [choice.homeStoreId]) })
          : t(editing === null ? 'auth.staff.addTitle' : 'auth.staff.editTitle')
      }
      onBack={leave}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={t(FAILURE_KEY[failure])}
            testID={`${testID}-failure`}
          />
        )
      }
      bottomAction={
        <Button
          label={t(
            editing === null
              ? 'auth.staff.add'
              : bringing
                ? 'auth.staff.bringConfirm'
                : 'auth.staff.save',
          )}
          onPress={save}
          busy={busy}
          testID={`${testID}-save`}
        />
      }
      overlay={
        leavingFor !== null ? (
          <ConfirmSheet
            title={t('auth.staff.discardTitle')}
            message={t('auth.staff.discardMessage')}
            confirmLabel={t('auth.staff.discard')}
            onConfirm={() => {
              setLeavingFor(null);
              leavingFor.go();
            }}
            cancelLabel={t('auth.staff.keepEditing')}
            onCancel={() => setLeavingFor(null)}
            tone="destructive"
            testID={`${testID}-discard`}
          />
        ) : sheet === 'deactivate' && editing !== null ? (
          <ConfirmSheet
            title={t('auth.staff.deactivateTitle', { name: editing.name })}
            message={deactivateMessage(editing.name, leaving, homeStoreOf(places))}
            confirmLabel={t('auth.staff.deactivateConfirm')}
            onConfirm={() => {
              setSheet(null);
              run(() => onDeactivate(editing));
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setSheet(null)}
            tone="destructive"
            testID="staff-deactivate-confirm"
          />
        ) : sheet === 'move' && editing !== null && choice !== null ? (
          <ConfirmSheet
            title={moveAsk(editing.name, choice, picked).title}
            message={moveMessage(
              editing.name,
              choice,
              left,
              leavesHere ? leaving : { ...leaving, here: null },
            )}
            confirmLabel={moveAsk(editing.name, choice, picked).confirm}
            onConfirm={() => {
              setSheet(null);
              update();
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setSheet(null)}
            tone="primary"
            testID="staff-move-confirm"
          />
        ) : typeof sheet === 'object' ? (
          sheet
        ) : null
      }
    >
      <View style={styles.form} testID={testID}>
        {onElsewhere === undefined ? null : (
          <Rows style={styles.lead}>
            <ListRow
              primaryText={t('auth.staff.elsewhere')}
              secondaryText={t('auth.staff.elsewhereHint')}
              onPress={busy ? undefined : () => leaveFor(onElsewhere)}
              showChevron
              testID="staff-elsewhere"
            />
          </Rows>
        )}
        <View>
          <TextInput
            label={t('auth.staff.name')}
            value={draft.name}
            onChangeText={(name) => {
              setFailure(null);
              setDraft((d) => ({ ...d, name }));
            }}
            autoCapitalize="words"
            autoCorrect={false}
            errorMessage={nameProblem}
            disabled={busy}
            testID={`${testID}-name`}
          />
        </View>

        {bringing ? placesSection : null}
        <View>
          <Text style={styles.label}>{t('auth.staff.roles')}</Text>
          <Rows style={styles.rows}>
            {roles.map((role) => (
              <ListRow
                key={role.id}
                primaryText={roleName(role)}
                secondaryText={roleHint(role)}
                checked={draft.roleIds.includes(role.id)}
                onPress={() => {
                  if (busy) return;
                  setFailure(null);
                  setDraft((d) => ({ ...d, roleIds: toggleRole(d.roleIds, role.id) }));
                }}
                testID={`${testID}-role-${role.key}`}
              />
            ))}
          </Rows>
          {attempted && problem === 'roleMissing' ? (
            <Text style={styles.error} testID={`${testID}-role-problem`}>
              {t(PROBLEM_KEY.roleMissing)}
            </Text>
          ) : null}
        </View>

        {bringing ? null : placesSection}
        {editing === null || bringing ? null : (
          <View style={styles.more}>
            {editing.hasPin || onMakePin === undefined ? null : (
              <InlineAction
                testID="staff-edit-nopin"
                action={
                  <TextButton
                    label={t('auth.staff.makePin')}
                    icon="pin"
                    onPress={() => leaveFor(() => onMakePin(editing.id))}
                    disabled={busy}
                    testID="staff-edit-make-pin"
                  />
                }
              >
                <Text style={styles.hint}>{t('auth.staff.makePinHint')}</Text>
              </InlineAction>
            )}
            {practice?.(setSheet)}
            {web === undefined ? null : (
              <View>
                <Text style={styles.label}>{t('auth.staff.webTitle')}</Text>
                <Rows style={styles.rows}>
                  <ListRow
                    primaryText={web.status}
                    onPress={openWeb === null || busy ? undefined : () => leaveFor(openWeb)}
                    showChevron={openWeb !== null}
                    testID="staff-edit-web"
                  />
                </Rows>
              </View>
            )}
            <HistoryRow record={{ id: editing.id, name: editing.name }} testID="staff-history" />
            <RemovePhotoRow
              userId={editing.id}
              name={editing.name}
              disabled={busy}
              onSheet={setSheet}
            />
            {/* Destructive, so set apart at the end and confirmed (design guide §2). */}
            <View style={[styles.edge, styles.danger]}>
              <TextButton
                label={t('auth.staff.deactivate')}
                tone="danger"
                onPress={() => setSheet('deactivate')}
                disabled={busy}
                testID="staff-deactivate"
              />
            </View>
          </View>
        )}
      </View>
    </StaffShell>
  );
}

/** The people of the owner's other stores: picking one opens their page with this store added. */
export function ElsewherePage({
  people,
  onBack,
  onPick,
}: {
  readonly people: readonly ElsewherePerson[];
  readonly onBack: () => void;
  readonly onPick: (userId: string) => void;
}): React.JSX.Element {
  const [search, setSearch] = useState('');
  const found = searchElsewhere(people, search);
  return (
    <StaffShell scrollable title={t('auth.staff.elsewhereTitle')} onBack={onBack}>
      {people.length < SWITCHER_SEARCH_MIN ? null : (
        <SearchField
          value={search}
          onChangeText={setSearch}
          placeholder={t('auth.staff.elsewhereSearch')}
          accessibilityLabel={t('auth.staff.elsewhereSearch')}
          clearLabel={t('core.action.clearSearch')}
          testID="staff-elsewhere-search"
        />
      )}
      {found.length === 0 ? <Text style={styles.hint}>{t('auth.staff.elsewhereNone')}</Text> : null}
      <Rows style={styles.rows}>
        {found.map(({ member, at }) => (
          <ListRow
            key={member.id}
            leading={<Avatar userId={member.id} initials={initialsOf(member.name)} size="row" />}
            primaryText={member.name}
            secondaryText={[roleLabel(member.roleKeys), at].filter(Boolean).join(' · ')}
            onPress={() => onPick(member.id)}
            showChevron
            testID={`staff-elsewhere-${member.id}`}
          />
        ))}
      </Rows>
    </StaffShell>
  );
}

/** Someone who works at other stores too, whom this owner cannot change: who can. */
export function ReadOnlyPage({
  target,
  onBack,
}: {
  readonly target: StaffMember;
  readonly onBack: () => void;
}): React.JSX.Element {
  return (
    <StaffShell title={t('auth.staff.title')} onBack={onBack}>
      <View style={styles.person} testID="staff-read-only-page">
        <PinPerson person={target} testID="staff-read-only-person" />
        {target.active ? null : (
          <View style={styles.centred}>
            <Chip label={t('auth.staff.inactive')} icon="lock" />
          </View>
        )}
        <Text style={styles.status}>{readOnlyText(target)}</Text>
      </View>
    </StaffShell>
  );
}

export function OwnNamePage({
  directory,
  own,
  onBack,
  onSave,
}: {
  readonly directory: StaffDirectory;
  readonly own: StaffMember;
  readonly onBack: () => void;
  readonly onSave: (name: string) => Promise<void>;
}): React.JSX.Element {
  const [name, setName] = useState(own.name);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const problem = attempted ? ownNameProblem(name, own, directory) : null;
  const save = (): void => {
    setAttempted(true);
    if (busy || ownNameProblem(name, own, directory) !== null) return;
    if (name.trim() === own.name) {
      onBack();
      return;
    }
    setBusy(true);
    setFailure(null);
    onSave(name.trim()).catch((error: unknown) => {
      setBusy(false);
      setFailure(staffAdminFailure(error));
    });
  };
  return (
    <StaffShell
      title={t('auth.staff.ownTitle')}
      scrollable
      onBack={() => (busy ? undefined : onBack())}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={t(FAILURE_KEY[failure])}
            testID="staff-own-failure"
          />
        )
      }
      bottomAction={
        <Button label={t('auth.staff.save')} onPress={save} busy={busy} testID="staff-own-save" />
      }
    >
      <View style={styles.form}>
        <TextInput
          label={t('auth.staff.name')}
          value={name}
          onChangeText={(next) => {
            setFailure(null);
            setName(next);
          }}
          autoCapitalize="words"
          autoCorrect={false}
          errorMessage={problem === null ? undefined : t(PROBLEM_KEY[problem])}
          disabled={busy}
          testID="staff-own-name"
        />
      </View>
    </StaffShell>
  );
}

export function InactivePage({
  target,
  onBack,
  onReactivate,
}: {
  readonly target: StaffMember;
  readonly onBack: () => void;
  readonly onReactivate: () => Promise<void>;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  return (
    <StaffShell
      title={t('auth.staff.title')}
      onBack={() => (busy ? undefined : onBack())}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={t(FAILURE_KEY[failure])}
            testID="staff-inactive-failure"
          />
        )
      }
      bottomAction={
        <Button
          label={t('auth.staff.reactivate')}
          busy={busy}
          onPress={() => {
            setBusy(true);
            setFailure(null);
            void onReactivate().then(
              () => setBusy(false),
              (error: unknown) => {
                setBusy(false);
                setFailure(staffAdminFailure(error));
              },
            );
          }}
          testID="staff-reactivate"
        />
      }
    >
      <View style={styles.person} testID="staff-inactive-page">
        <PinPerson person={target} testID="staff-inactive-person" />
        <View style={styles.centred}>
          <Chip label={t('auth.staff.inactive')} icon="lock" />
        </View>
        <Text style={styles.status}>{t('auth.staff.inactiveBody')}</Text>
      </View>
    </StaffShell>
  );
}

/** The frame every step shares: a back arrow and no sync chip or avatar (a focused owner task). */
export function StaffShell({
  title,
  onBack,
  scrollable = false,
  banner,
  bottomAction,
  overlay,
  children,
}: {
  readonly title: string;
  readonly onBack: () => void;
  readonly scrollable?: boolean;
  readonly banner?: React.ReactNode;
  readonly bottomAction?: React.ReactNode;
  readonly overlay?: React.ReactNode;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <AppShell
      scrollable={scrollable}
      title={title}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="staff-no-avatar" />}
      banner={banner}
      bottomAction={bottomAction}
      overlay={overlay}
      testID="staff-screen"
    >
      {children}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.md, gap: space.xl },
  label: { ...type.bodyBold, color: color.text },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  error: { ...type.bodySm, color: color.danger, marginTop: space.sm },
  rows: {
    marginHorizontal: -space.lg,
    marginTop: space.sm,
  },
  // First on the page, under the header's own space.
  lead: { marginHorizontal: -space.lg, marginTop: -space.sm },
  more: { gap: space.lg },
  // TextButtons carry their own padding; pull them back so the text lines up with the form's edge.
  edge: { alignItems: 'flex-start', marginLeft: -space.sm },
  danger: { marginTop: space.lg },
  person: { alignItems: 'center', paddingTop: space['2xl'], gap: space.md },
  centred: { alignItems: 'center' },
  status: { ...type.body, color: color.textMuted, textAlign: 'center' },
});
