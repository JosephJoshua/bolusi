// "Karyawan" on the PC: the owner adds the people of this store, changes their name or roles, and
// deactivates or reactivates them (owner decision 2026-10-27). The phone's staff model decides who
// may be changed and which roles are offered; each change is a server call, so it needs the
// internet and the list shows only what the server took.
//
// A new person has no PIN. Right after adding, the owner is offered "Buat PIN", the same new-PIN
// dialog as "PIN karyawan": one PIN flow, not two.
import {
  leaverHolds,
  type LeaverHolds,
  PracticeProgress,
  useRepairRuntime,
} from '@bolusi/modules/repair/desktop';
import {
  useDoneNote,
  useOnChange,
  useRecordHistory,
  useToastScope,
} from '@bolusi/modules/screen-kit';
import {
  staffAdminFailure,
  type StaffActor,
  type StaffAdminFailure,
  type StaffDirectory,
  type StaffDraft,
  type StaffMember,
  type LeavingCheck,
} from '@bolusi/core';
import type { StaffChange, StaffControls, WebLoginControls } from '@bolusi/device/bootstrap/staff';
import {
  FAILURE_KEY,
  formRoles,
  homeStoreOf,
  type Leaving,
  NOTHING_KNOWN,
  hasOtherStaff,
  deactivateMessage,
  type ElsewherePerson,
  moveAsk,
  moveMessage,
  peopleElsewhere,
  placeChoice,
  placeNote,
  placesLeft,
  ownNameProblem,
  PROBLEM_KEY,
  readOnlyText,
  staffChange,
  staffDraftProblem,
  staffListItems,
  storeNames,
  toggleRole,
  searchElsewhere,
  type StaffListItem,
  staffStepPerson,
  type StaffStep,
  type WorkplacesRead,
} from '@bolusi/device/models/staff/model';
import { SWITCHER_SEARCH_MIN } from '@bolusi/device/models/switcher/model';
import { roleHint, roleName } from '@bolusi/device/models/staff/roles';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
import { t } from '@bolusi/i18n';
import {
  Avatar,
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  ForgottenWhenHidden,
  SettingsPanel,
  SearchField,
  Skeleton,
  StatePanel,
  TextField,
} from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  KeyRound,
  Lock,
  Plus,
  UserRound,
  Users,
  WifiOff,
  History,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { RemovePhotoButton } from '../PersonPhotoDialog.js';
import { ResetPinDialog, roleText } from './StaffPinsPanel.js';
import { useStaffWebLogin } from './StaffWebLogin.js';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly offline: boolean }
  | { readonly kind: 'ready'; readonly directory: StaffDirectory };

/** What a refused change says on the PC: offline asks to connect this computer, not a phone. */
function failureText(failure: StaffAdminFailure): string {
  return failure === 'offline' ? t('auth.pc.settings.staffOffline') : t(FAILURE_KEY[failure]);
}

export function StaffPanel({
  controls,
  actorUserId,
  resetPin,
}: {
  readonly controls: StaffControls;
  readonly actorUserId: string;
  /** Make a new person's first PIN; absent when this owner may not. */
  readonly resetPin?: ((targetUserId: string, newPin: string) => Promise<void>) | undefined;
}): React.JSX.Element {
  const repair = useRepairRuntime();
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [step, setStep] = useState<StaffStep>({ kind: 'list' });
  useToastScope(staffStepPerson(step));
  const { note: notice, say: setNotice } = useDoneNote();
  const [pinFor, setPinFor] = useState<PinTargetUser | null>(null);
  const actor: StaffActor = useMemo(
    () => ({ userId: actorUserId, tenantAdmin: controls.tenantAdmin }),
    [actorUserId, controls.tenantAdmin],
  );
  const latest = useRef(controls);
  latest.current = controls;

  const [places, setPlaces] = useState<WorkplacesRead>({ kind: 'loading' });
  const reload = useCallback(async (): Promise<StaffDirectory | null> => {
    // Read beside the list, which waits for nothing: only a person's page and adding one use it.
    void latest.current.workplaces().then(
      (value) => setPlaces({ kind: 'ready', value }),
      () => setPlaces({ kind: 'failed' }),
    );
    try {
      const directory = await latest.current.load();
      setLoaded({ kind: 'ready', directory });
      return directory;
    } catch (error: unknown) {
      setLoaded({ kind: 'error', offline: staffAdminFailure(error) === 'offline' });
      return null;
    }
  }, []);
  useOnChange(() => void reload(), [reload]);

  const directory = loaded.kind === 'ready' ? loaded.directory : null;
  const member = (id: string): StaffMember | undefined =>
    directory?.members.find((candidate) => candidate.id === id);
  const finish = (message: string | null): void => {
    setNotice(message);
    setStep({ kind: 'list' });
  };
  const makePin = (target: StaffMember | { id: string; name: string }): void => {
    setStep({ kind: 'list' });
    setPinFor({
      id: target.id,
      name: target.name,
      roleKeys: 'roleKeys' in target ? target.roleKeys : [],
      needsFirstPin: true,
      lockedOut: false,
    });
  };

  const items = directory === null ? [] : staffListItems(directory, actor);
  const elsewhere = directory === null ? [] : peopleElsewhere(places, directory);
  const brought =
    step.kind === 'bring' ? elsewhere.find((one) => one.member.id === step.id)?.member : undefined;
  const editing = step.kind === 'edit' ? member(step.id) : brought;
  const inactive = step.kind === 'inactive' ? member(step.id) : undefined;
  const readOnly = step.kind === 'readOnly' ? member(step.id) : undefined;
  const own = step.kind === 'own' ? member(step.id) : undefined;

  return (
    <SettingsPanel
      title={t('auth.staff.title')}
      lead={t('auth.staff.settingsSummary')}
      actions={
        directory === null ? undefined : (
          <Button
            label={t('auth.staff.add')}
            icon={Plus}
            variant="primary"
            onClick={() => {
              setNotice(null);
              setStep({ kind: 'add' });
            }}
            data-testid="desktop.settings.staff.add"
          />
        )
      }
      testId="desktop.settings.staff"
    >
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      {loaded.kind === 'loading' ? (
        <div className="flex flex-col gap-2" aria-busy>
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-14" />
          ))}
        </div>
      ) : directory === null ? (
        <StatePanel
          // No connection says so as the page opens, not as a fault.
          {...(loaded.kind === 'error' && loaded.offline
            ? {
                icon: WifiOff,
                tone: 'neutral' as const,
                title: t('auth.staff.offlineTitle'),
                hint: t('auth.pc.settings.staffOffline'),
              }
            : { icon: CircleAlert, tone: 'danger' as const, title: t('auth.staff.loadFailed') })}
          action={
            <Button
              label={t('core.action.retry')}
              variant="secondary"
              onClick={() => void reload()}
            />
          }
        />
      ) : !hasOtherStaff(directory, actor) ? (
        <StatePanel
          icon={Users}
          title={t('auth.staff.empty')}
          hint={t('auth.staff.emptyBody')}
          testId="desktop.settings.staff.empty"
        />
      ) : (
        <StaffTable
          items={items}
          onOpen={(next) => {
            setNotice(null);
            setStep(next);
          }}
        />
      )}

      {directory !== null && (step.kind === 'add' || editing !== undefined) ? (
        <PersonDialog
          key={editing?.id ?? 'new'}
          directory={directory}
          actor={actor}
          editing={editing ?? null}
          bringing={brought !== undefined}
          places={places}
          onElsewhere={
            step.kind === 'add' && elsewhere.length > 0
              ? () => setStep({ kind: 'elsewhere' })
              : undefined
          }
          onClose={() => finish(null)}
          onCreate={async (draft) => {
            const { userId } = await latest.current.onCreate(draft);
            await reload();
            setStep({ kind: 'added', id: userId, name: draft.name.trim() });
          }}
          onUpdate={async (userId, change, moved) => {
            await latest.current.onUpdate(userId, change);
            await reload();
            finish(moved ?? t('auth.staff.saved'));
          }}
          onDeactivate={async (target) => {
            await latest.current.onSetActive(target.id, false);
            await reload();
            finish(t('auth.staff.deactivated', { name: target.name }));
          }}
          beforeLeaving={(userId) => latest.current.beforeLeaving(userId)}
          holds={(target) => leaverHolds(repair, target)}
          onMakePin={resetPin === undefined ? undefined : makePin}
          // Whoever may make someone's PIN may give them a web sign-in (the same server rule).
          webLogin={
            resetPin === undefined ||
            editing === undefined ||
            brought !== undefined ||
            editing.id === actorUserId
              ? undefined
              : controls.webLogin
          }
          onWebLoginDone={(message) => finish(message)}
        />
      ) : null}

      {step.kind === 'elsewhere' ? (
        <ElsewhereDialog
          people={elsewhere}
          onBack={() => setStep({ kind: 'add' })}
          onPick={(id) => setStep({ kind: 'bring', id })}
        />
      ) : null}

      {step.kind === 'added' ? (
        <AddedDialog
          name={step.name}
          here={member(step.id) !== undefined}
          onLater={() => finish(null)}
          onMakePin={
            resetPin === undefined || member(step.id) === undefined
              ? undefined
              : () => makePin(member(step.id)!)
          }
        />
      ) : null}

      {inactive === undefined ? null : (
        <InactiveDialog
          target={inactive}
          onClose={() => finish(null)}
          onReactivate={async () => {
            await latest.current.onSetActive(inactive.id, true);
            await reload();
            finish(t('auth.staff.reactivated', { name: inactive.name }));
          }}
        />
      )}

      {directory === null || own === undefined ? null : (
        <OwnNameDialog
          directory={directory}
          own={own}
          onClose={() => finish(null)}
          onSave={async (name) => {
            await latest.current.onUpdate(own.id, { name });
            await reload();
            finish(t('auth.staff.saved'));
          }}
        />
      )}

      {readOnly === undefined ? null : (
        <ReadOnlyDialog target={readOnly} onClose={() => finish(null)} />
      )}

      {pinFor === null || resetPin === undefined ? null : (
        <ForgottenWhenHidden>
          <ResetPinDialog
            target={pinFor}
            resetPin={resetPin}
            onClose={() => {
              setPinFor(null);
              void reload();
            }}
          />
        </ForgottenWhenHidden>
      )}
    </SettingsPanel>
  );
}

/** Everyone here: active people, then a heading and the deactivated ones. A row opens if allowed. */
function StaffTable({
  items,
  onOpen,
}: {
  readonly items: readonly StaffListItem[];
  readonly onOpen: (step: StaffStep) => void;
}): React.JSX.Element {
  return (
    <div
      className="rounded-md border border-border bg-surface"
      data-testid="desktop.settings.staff.list"
    >
      <div
        aria-hidden
        className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)_110px] lg:grid-cols-[minmax(200px,2fr)_minmax(140px,2fr)_minmax(160px,1fr)] gap-x-4 border-b border-border px-4 py-2 text-small font-semibold text-text-muted"
      >
        <span>{t('auth.pc.settings.colName')}</span>
        <span>{t('auth.pc.settings.colRoles')}</span>
        <span>{t('auth.pc.settings.colStatus')}</span>
      </div>
      <ul aria-label={t('auth.staff.title')}>
        {items.map((item) =>
          item.kind === 'inactiveHeading' ? (
            <li
              key="inactive"
              className="border-b border-border bg-surface-alt px-4 py-2 text-small font-semibold text-text-muted"
              data-testid="desktop.settings.staff.inactiveHeading"
            >
              {t('auth.staff.inactiveSection')}
            </li>
          ) : (
            <MemberRow key={item.member.id} item={item} onOpen={onOpen} />
          ),
        )}
      </ul>
    </div>
  );
}

function MemberRow({
  item,
  onOpen,
}: {
  readonly item: Extract<StaffListItem, { kind: 'member' }>;
  readonly onOpen: (step: StaffStep) => void;
}): React.JSX.Element {
  const { member, self, open } = item;
  // One status at most, the one that needs the owner: you, deactivated, or a missing PIN.
  const status = self ? (
    <Chip label={t('auth.staff.you')} icon={UserRound} />
  ) : !member.active ? (
    <Chip label={t('auth.staff.inactive')} icon={Lock} />
  ) : !member.hasPin ? (
    <Chip label={t('auth.staff.noPin')} icon={KeyRound} tone="warning" />
  ) : null;
  const cells = (
    <>
      <span className="flex min-w-0 items-center gap-3">
        <Avatar userId={member.id} name={member.name} size={32} />
        <span
          className={clsx(
            'min-w-0 break-words text-body font-semibold',
            member.active ? 'text-text' : 'text-text-muted',
          )}
        >
          {member.name}
        </span>
      </span>
      <span className="min-w-0 break-words text-body text-text-muted">
        {roleText(member.roleKeys)}
      </span>
      <span className="flex items-center">{status}</span>
    </>
  );
  const grid =
    'grid w-full grid-cols-[minmax(0,3fr)_minmax(0,2fr)_110px] lg:grid-cols-[minmax(200px,2fr)_minmax(140px,2fr)_minmax(160px,1fr)] items-center gap-x-4 px-4 py-3 text-left';
  return (
    <li
      className="border-b border-border last:border-b-0"
      data-testid={`desktop.settings.staff.row.${member.id}`}
    >
      {open === null ? (
        <div className={grid}>{cells}</div>
      ) : (
        <button
          type="button"
          onClick={() => onOpen(open)}
          className={clsx(
            grid,
            'cursor-pointer hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none',
          )}
          data-testid={`desktop.settings.staff.open.${member.id}`}
        >
          {cells}
        </button>
      )}
    </li>
  );
}

/**
 * Adding someone, or an active person's page: name, roles, and for someone already here a missing
 * PIN and deactivating. Problems show once the owner presses save, beside the field.
 */
function PersonDialog({
  directory,
  actor,
  editing,
  bringing,
  places,
  onElsewhere,
  onClose,
  onCreate,
  onUpdate,
  onDeactivate,
  beforeLeaving,
  holds,
  onMakePin,
  webLogin,
  onWebLoginDone,
}: {
  readonly directory: StaffDirectory;
  readonly actor: StaffActor;
  readonly editing: StaffMember | null;
  /** They work at another store: this store starts picked, and only what moving takes is shown. */
  readonly bringing: boolean;
  /** Where people work, for "Tempat kerja". */
  readonly places: WorkplacesRead;
  /** Pick someone of another store instead of adding a new person. */
  readonly onElsewhere?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onCreate: (draft: StaffDraft) => Promise<void>;
  readonly onUpdate: (
    userId: string,
    change: StaffChange,
    /** What to say once they work somewhere else than before. */
    moved: string | null,
  ) => Promise<void>;
  readonly onDeactivate: (member: StaffMember) => Promise<void>;
  /** Asked as the confirm opens: store devices that may still hold their unsynced changes. */
  readonly beforeLeaving: (userId: string) => Promise<LeavingCheck>;
  /** What they still hold in this store, said in the same confirm. */
  readonly holds: (member: StaffMember) => Promise<LeaverHolds>;
  readonly onMakePin?: ((member: StaffMember) => void) | undefined;
  /** "Akses web", for an owner who may give this person a sign-in; absent otherwise. */
  readonly webLogin?: WebLoginControls | undefined;
  readonly onWebLoginDone: (message: string) => void;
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
  const [ask, setAsk] = useState<'deactivate' | 'move' | null>(null);
  /** Where the owner was going when unsaved changes had to ask first. */
  const [leavingFor, setLeavingFor] = useState<{ readonly go: () => void } | null>(null);
  // The confirm says the consequence at once; devices still holding unsynced work lead it once
  // the server answered. No answer (offline) leaves the plain consequence: deactivating fails too.
  const [leaving, setLeaving] = useState<Leaving>(NOTHING_KNOWN);
  const editingId = editing?.id;
  // Read once per confirm, through the panel's latest controls.
  const unsyncedRef = useRef(beforeLeaving);
  unsyncedRef.current = beforeLeaving;
  const holdsRef = useRef((): Promise<LeaverHolds | null> => Promise.resolve(null));
  holdsRef.current = () => (editing === null ? Promise.resolve(null) : holds(editing));
  const asksLeaving = ask === 'deactivate' || ask === 'move';
  const leavesHere = ask === 'deactivate' || (choice !== null && left.includes(choice.homeStoreId));
  useEffect(() => {
    if (!asksLeaving || editingId === undefined) return;
    let live = true;
    void unsyncedRef.current(editingId).then(
      (check) => {
        if (live) setLeaving((known) => ({ ...known, check }));
      },
      () => undefined,
    );
    void (leavesHere ? holdsRef.current() : Promise.resolve(null)).then(
      (here) => {
        if (live) setLeaving((known) => ({ ...known, here }));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asksLeaving, leavesHere, editingId]);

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
  const leave = (): void => leaveFor(onClose);
  const web = useStaffWebLogin({
    member: editing,
    controls: webLogin,
    leaveFor,
    onDone: onWebLoginDone,
  });
  // Who changed this person's record and when, for an owner; offered while nothing is unsaved.
  const openHistory = useRecordHistory();
  const offersHistory = editing !== null && openHistory !== null && !dirty;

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
    if (problem !== null || placeMissing || busy) return;
    if (editing === null) run(() => onCreate({ name: draft.name.trim(), roleIds: draft.roleIds }));
    else if (change === null) onClose();
    else if (left.length > 0) setAsk('move');
    else update();
  };

  const nameProblem =
    attempted && problem !== null && problem !== 'roleMissing'
      ? t(PROBLEM_KEY[problem])
      : undefined;
  const testId = editing === null ? 'desktop.staff.add' : 'desktop.staff.edit';

  // Someone brought here comes for this, so it leads their page.
  const placesSection =
    editing === null || (choice === null && places.kind !== 'failed') ? null : (
      <fieldset className="flex flex-col gap-2" data-testid="desktop.staff.places">
        <legend className="text-small font-semibold text-text">{t('auth.staff.places')}</legend>
        <p className="text-small text-text-muted">
          {t(choice === null ? 'auth.staff.placesUnknown' : 'auth.staff.placesHint')}
        </p>
        {choice === null ? null : (
          <div className="flex flex-col divide-y divide-border rounded-sm border border-border">
            {choice.stores.map((store) => (
              <TickRow
                key={store.id}
                title={store.name}
                hint={placeNote(choice, picked, store.id)?.text}
                checked={picked.includes(store.id)}
                disabled={busy}
                onToggle={() => {
                  setFailure(null);
                  setChosen(toggleRole(picked, store.id));
                }}
                testId={`desktop.staff.place.${store.id}`}
              />
            ))}
          </div>
        )}
        {attempted && placeMissing ? (
          <p role="alert" className="text-small text-danger">
            {t('auth.staff.problem.placeMissing')}
          </p>
        ) : null}
      </fieldset>
    );

  return (
    <>
      <Dialog
        open={ask === null && leavingFor === null && !web.open}
        onRequestClose={leave}
        title={
          bringing && choice !== null
            ? t('auth.staff.bringTitle', { store: storeNames(choice.stores, [choice.homeStoreId]) })
            : t(editing === null ? 'auth.staff.addTitle' : 'auth.staff.editTitle')
        }
        closeLabel={t('core.action.close')}
        // Wide enough for all its buttons beside each other.
        size={editing === null ? 'md' : 'lg'}
        testId={testId}
        banner={
          failure === null ? undefined : (
            <Banner
              tone={failure === 'offline' ? 'warning' : 'danger'}
              message={failureText(failure)}
            />
          )
        }
        aside={
          editing === null || bringing ? undefined : (
            <>
              <Button
                label={t('auth.staff.deactivate')}
                variant="dangerText"
                onClick={() => setAsk('deactivate')}
                disabled={busy}
                edge="start"
                data-testid="desktop.staff.deactivate"
              />
              {!offersHistory || openHistory === null ? null : (
                <Button
                  label={t('auth.audit.title')}
                  variant="text"
                  icon={History}
                  onClick={() => {
                    onClose();
                    openHistory({ id: editing.id, name: editing.name });
                  }}
                  disabled={busy}
                  data-testid="desktop.staff.history"
                />
              )}
            </>
          )
        }
        footer={
          <>
            <Button label={t('core.action.back')} onClick={leave} disabled={busy} />
            <Button
              label={t(
                editing === null
                  ? 'auth.staff.add'
                  : bringing
                    ? 'auth.staff.bringConfirm'
                    : 'auth.staff.save',
              )}
              variant="primary"
              onClick={save}
              busy={busy}
              data-testid={`${testId}.save`}
            />
          </>
        }
      >
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {onElsewhere === undefined ? null : (
            <button
              type="button"
              onClick={() => leaveFor(onElsewhere)}
              disabled={busy}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-sm border border-border px-3 py-2.5 text-left hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
              data-testid="desktop.staff.elsewhere"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold text-text">
                  {t('auth.staff.elsewhere')}
                </span>
                <span className="text-small text-text-muted">{t('auth.staff.elsewhereHint')}</span>
              </span>
              <ChevronRight size={18} aria-hidden className="shrink-0 text-text-muted" />
            </button>
          )}
          <TextField
            label={t('auth.staff.name')}
            error={nameProblem}
            value={draft.name}
            onChange={(event) => {
              setFailure(null);
              setDraft((current) => ({ ...current, name: event.target.value }));
            }}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            // The owner opened this to type a name.
            autoFocus={editing === null}
            data-testid={`${testId}.name`}
          />
          {bringing ? placesSection : null}
          <fieldset className="flex flex-col gap-2">
            <legend className="text-small font-semibold text-text">{t('auth.staff.roles')}</legend>
            <div className="flex flex-col divide-y divide-border rounded-sm border border-border">
              {roles.map((role) => (
                <TickRow
                  key={role.id}
                  title={roleName(role)}
                  hint={roleHint(role)}
                  checked={draft.roleIds.includes(role.id)}
                  disabled={busy}
                  onToggle={() => {
                    setFailure(null);
                    setDraft((current) => ({
                      ...current,
                      roleIds: toggleRole(current.roleIds, role.id),
                    }));
                  }}
                  testId={`${testId}.role.${role.key}`}
                />
              ))}
            </div>
            {attempted && problem === 'roleMissing' ? (
              <p
                role="alert"
                className="text-small text-danger"
                data-testid={`${testId}.roleProblem`}
              >
                {t(PROBLEM_KEY.roleMissing)}
              </p>
            ) : null}
          </fieldset>
          {bringing ? null : placesSection}
          {editing === null || editing.hasPin || onMakePin === undefined ? null : (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-sm bg-warning-bg px-4 py-3"
              data-testid="desktop.staff.edit.noPin"
            >
              <p className="text-body text-warning">{t('auth.staff.makePinHint')}</p>
              <Button
                label={t('auth.staff.makePin')}
                icon={KeyRound}
                size="sm"
                onClick={() => leaveFor(() => onMakePin(editing))}
                disabled={busy}
                data-testid="desktop.staff.edit.makePin"
              />
            </div>
          )}
          {editing === null || bringing ? null : (
            <PracticeProgress userId={editing.id} name={editing.name} />
          )}
          {editing === null || bringing ? null : (
            <RemovePhotoButton userId={editing.id} name={editing.name} disabled={busy} />
          )}
          {web.row}
          {/* Enter in the name field saves, as in any form. */}
          <button type="submit" hidden />
        </form>
      </Dialog>
      <ConfirmDialog
        open={leavingFor !== null}
        title={t('auth.staff.discardTitle')}
        message={t('auth.staff.discardMessage')}
        confirmLabel={t('auth.staff.discard')}
        cancelLabel={t('auth.staff.keepEditing')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setLeavingFor(null);
          // "Akses web" opens over this form, which then holds what is saved.
          setDraft({ name: editing?.name ?? '', roleIds: editing?.roleIds ?? [] });
          setChosen(null);
          leavingFor?.go();
        }}
        onCancel={() => setLeavingFor(null)}
        testId="desktop.staff.discard"
      />
      <ConfirmDialog
        open={ask === 'deactivate' && editing !== null}
        title={editing === null ? '' : t('auth.staff.deactivateTitle', { name: editing.name })}
        message={
          editing === null ? '' : deactivateMessage(editing.name, leaving, homeStoreOf(places))
        }
        confirmLabel={t('auth.staff.deactivateConfirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setAsk(null);
          if (editing !== null) run(() => onDeactivate(editing));
        }}
        onCancel={() => setAsk(null)}
        testId="desktop.staff.deactivateConfirm"
      />
      <ConfirmDialog
        open={ask === 'move' && editing !== null && choice !== null}
        title={
          editing === null || choice === null ? '' : moveAsk(editing.name, choice, picked).title
        }
        message={
          editing === null || choice === null
            ? ''
            : moveMessage(editing.name, choice, left, leaving)
        }
        confirmLabel={
          editing === null || choice === null ? '' : moveAsk(editing.name, choice, picked).confirm
        }
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={() => {
          setAsk(null);
          update();
        }}
        onCancel={() => setAsk(null)}
        testId="desktop.staff.moveConfirm"
      />
      {web.dialogs}
    </>
  );
}

/** One ticked or unticked choice of a list: a role, or a store. */
function TickRow({
  title,
  hint,
  checked,
  disabled,
  onToggle,
  testId,
}: {
  readonly title: string;
  readonly hint?: string | undefined;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <label
      className={clsx(
        'flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-surface-alt',
        disabled && 'pointer-events-none opacity-60',
      )}
      data-testid={testId}
      data-filled={checked}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={clsx(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-xs border peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40',
          checked ? 'border-primary bg-primary text-on-primary' : 'border-border bg-surface',
        )}
      >
        {checked ? <Check size={14} strokeWidth={3} /> : null}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-body font-semibold text-text">{title}</span>
        {hint === undefined ? null : <span className="text-small text-text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** The people of the owner's other stores: picking one opens their page with this store added. */
function ElsewhereDialog({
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
    <Dialog
      open
      onRequestClose={onBack}
      title={t('auth.staff.elsewhereTitle')}
      closeLabel={t('core.action.close')}
      testId="desktop.staff.elsewhereList"
      footer={<Button label={t('core.action.back')} onClick={onBack} />}
    >
      {people.length < SWITCHER_SEARCH_MIN ? null : (
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder={t('auth.staff.elsewhereSearch')}
          label={t('auth.staff.elsewhereSearch')}
          clearLabel={t('core.action.clearSearch')}
          className="mb-3"
          testId="desktop.staff.elsewhereSearch"
        />
      )}
      {found.length === 0 ? (
        <p className="text-body text-text-muted">{t('auth.staff.elsewhereNone')}</p>
      ) : null}
      <ul className="flex flex-col divide-y divide-border rounded-sm border border-border empty:hidden">
        {found.map(({ member, at }) => (
          <li key={member.id}>
            <button
              type="button"
              onClick={() => onPick(member.id)}
              className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
              data-testid={`desktop.staff.elsewhere.${member.id}`}
            >
              <Avatar userId={member.id} name={member.name} size={32} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-semibold break-words text-text">{member.name}</span>
                <span className="text-small break-words text-text-muted">
                  {[roleText(member.roleKeys), at].filter(Boolean).join(' · ')}
                </span>
              </span>
              <ChevronRight size={18} aria-hidden className="shrink-0 text-text-muted" />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function AddedDialog({
  name,
  here,
  onLater,
  onMakePin,
}: {
  readonly name: string;
  /** On this PC already; otherwise the next sync brings them. */
  readonly here: boolean;
  readonly onLater: () => void;
  readonly onMakePin?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onRequestClose={onLater}
      title={t('auth.staff.addTitle')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.staff.added"
      footer={
        onMakePin === undefined ? (
          <Button
            label={t('auth.pin.staff.finish')}
            variant="primary"
            onClick={onLater}
            autoFocus
          />
        ) : (
          <>
            <Button
              label={t('auth.staff.later')}
              onClick={onLater}
              data-testid="desktop.staff.added.later"
            />
            <Button
              label={t('auth.staff.makePinNow')}
              variant="primary"
              icon={KeyRound}
              onClick={onMakePin}
              autoFocus
              data-testid="desktop.staff.added.makePin"
            />
          </>
        )
      }
    >
      <div className="flex flex-col items-center gap-2 py-2 text-center">
        <CircleCheck size={40} strokeWidth={1.5} aria-hidden className="text-success" />
        <p className="text-heading font-semibold text-text">
          {t('auth.staff.addedTitle', { name })}
        </p>
        <p className="text-body text-text-muted">
          {here ? t('auth.pc.settings.addedBody') : t('auth.pc.settings.notYetHere', { name })}
        </p>
      </div>
    </Dialog>
  );
}

/** Someone who works at other stores too, whom this owner cannot change: who can. */
function ReadOnlyDialog({
  target,
  onClose,
}: {
  readonly target: StaffMember;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={target.name}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.staff.readOnly"
      footer={<Button label={t('core.action.close')} onClick={onClose} />}
    >
      <div className="flex items-start gap-3">
        <Avatar userId={target.id} name={target.name} size={40} />
        <div className="flex min-w-0 flex-col items-start gap-1">
          <p className="text-body font-semibold text-text">{roleText(target.roleKeys)}</p>
          {target.active ? null : <Chip label={t('auth.staff.inactive')} icon={Lock} />}
          <p className="text-body text-text-muted">{readOnlyText(target)}</p>
        </div>
      </div>
    </Dialog>
  );
}

/** The owner's own row: their name. */
function OwnNameDialog({
  directory,
  own,
  onClose,
  onSave,
}: {
  readonly directory: StaffDirectory;
  readonly own: StaffMember;
  readonly onClose: () => void;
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
      onClose();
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
    <Dialog
      open
      onRequestClose={() => (busy ? undefined : onClose())}
      title={t('auth.staff.ownTitle')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.staff.own"
      banner={
        failure === null ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={failureText(failure)}
          />
        )
      }
      footer={
        <>
          <Button label={t('core.action.close')} onClick={onClose} disabled={busy} />
          <Button
            label={t('auth.staff.save')}
            variant="primary"
            busy={busy}
            onClick={save}
            data-testid="desktop.staff.own.save"
          />
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <TextField
          label={t('auth.staff.name')}
          error={problem === null ? undefined : t(PROBLEM_KEY[problem])}
          value={name}
          onChange={(event) => {
            setFailure(null);
            setName(event.target.value);
          }}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          autoFocus
          data-testid="desktop.staff.own.name"
        />
      </form>
    </Dialog>
  );
}

function InactiveDialog({
  target,
  onClose,
  onReactivate,
}: {
  readonly target: StaffMember;
  readonly onClose: () => void;
  readonly onReactivate: () => Promise<void>;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  return (
    <Dialog
      open
      onRequestClose={() => (busy ? undefined : onClose())}
      title={target.name}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.staff.inactive"
      banner={
        failure === null ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={failureText(failure)}
          />
        )
      }
      footer={
        <>
          <Button label={t('core.action.close')} onClick={onClose} disabled={busy} />
          <Button
            label={t('auth.staff.reactivate')}
            variant="primary"
            busy={busy}
            onClick={() => {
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
            data-testid="desktop.staff.reactivate"
          />
        </>
      }
    >
      <div className="flex items-center gap-3">
        <Avatar userId={target.id} name={target.name} size={40} />
        <div className="flex min-w-0 flex-col gap-1">
          <Chip label={t('auth.staff.inactive')} icon={Lock} />
          <p className="text-body text-text-muted">{t('auth.staff.inactiveBody')}</p>
        </div>
      </div>
    </Dialog>
  );
}
