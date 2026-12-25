/**
 * TechnicianSkillsScreen — "Keahlian teknisi": which repairs each technician at the store does. Each
 * starts at "Semua servis"; turning it off shows the repair types to tick. Intake suggests a
 * technician from these; nobody is held to them. Leaving with an unsaved change asks first.
 */
import { CheckGrid, ConfirmSheet, EmptyState, SwitchRow } from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';

import { tn } from '../i18n.js';
import { useSkillsForm } from '../queue-hooks.js';
import { FlowScreen, QueryView, Section, repairStyles, type RepairChrome } from './parts.js';

export interface TechnicianSkillsScreenProps {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function TechnicianSkillsScreen({
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID = 'repair.skills',
}: TechnicianSkillsScreenProps): React.JSX.Element {
  const form = useSkillsForm(onClose);
  const { runner, changed } = form;
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  useEffect(() => {
    onRegisterDiscardGuard?.(changed ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterDiscardGuard?.(null);
  }, [changed, onRegisterDiscardGuard]);

  return (
    <QueryView query={form.query} onBack={onClose} onRetry={form.retry} testID={testID}>
      {() => (
        <FlowScreen
          chrome={chrome}
          title={tn('repair.skills.title')}
          dirty="asks"
          onBack={() => (changed ? setPendingLeave(() => onClose) : onClose())}
          help={tn('repair.skills.help')}
          primaryLabel={form.rows.length === 0 ? undefined : tn('repair.skills.save')}
          onPrimary={() => (changed ? form.save() : onClose())}
          primaryDisabled={form.empty !== null}
          primaryHint={
            form.empty === null ? undefined : tn('repair.skills.pickOne', { name: form.empty.name })
          }
          busy={runner.busy}
          errorCode={runner.errorCode}
          onClearError={runner.clearError}
          notice={form.notice}
          onClearNotice={form.clearNotice}
          overlay={
            pendingLeave === null ? null : (
              <ConfirmSheet
                title={tn('repair.options.discardTitle')}
                message={tn('repair.options.discardMessage')}
                confirmLabel={tn('repair.options.discard')}
                onConfirm={() => {
                  const proceed = pendingLeave;
                  setPendingLeave(null);
                  proceed();
                }}
                cancelLabel={tn('repair.options.keepEditing')}
                onCancel={() => setPendingLeave(null)}
                testID={`${testID}.discard`}
              />
            )
          }
          testID={testID}
        >
          {form.rows.length === 0 ? (
            <EmptyState title={tn('repair.skills.noTechnicians')} testID={`${testID}.none`} />
          ) : form.repairTypes.length === 0 ? (
            <EmptyState title={tn('repair.skills.noTypes')} testID={`${testID}.noTypes`} />
          ) : (
            form.rows.map((row, index) => (
              <Section
                key={row.id}
                title={row.name}
                first={index === 0}
                testID={`${testID}.row.${row.id}`}
              >
                <SwitchRow
                  label={tn('repair.skills.all')}
                  value={row.repairTypes === null}
                  onValueChange={(on) => form.setTakesAll(row, on)}
                  testID={`${testID}.row.${row.id}.all`}
                />
                {row.repairTypes === null ? null : (
                  <View style={repairStyles.gap}>
                    <CheckGrid
                      options={form.repairTypes.map((type) => ({
                        value: type.id,
                        label: type.label,
                      }))}
                      selected={row.repairTypes}
                      onToggle={(type) => form.toggle(row, type)}
                      testID={`${testID}.row.${row.id}.types`}
                    />
                  </View>
                )}
              </Section>
            ))
          )}
        </FlowScreen>
      )}
    </QueryView>
  );
}
