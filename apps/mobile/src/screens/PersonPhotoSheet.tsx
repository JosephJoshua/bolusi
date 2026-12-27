// "Foto profil" from the account menu: the person's own photo as colleagues see it, a new one from
// the camera or the gallery, and taking it away. And the owner's row in Tim that takes away a
// colleague's.
import { initialsOf } from '@bolusi/device/models/switcher/model';
import { t } from '@bolusi/i18n';
import { usePersonPhotoEdit } from '@bolusi/modules/screen-kit';
import {
  Avatar,
  Banner,
  Button,
  ConfirmSheet,
  Icon,
  ListRow,
  Rows,
  Sheet,
  Text,
  color,
  size,
  space,
  type,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useBrowserHost } from '../browser/host.js';
import type { PersonPhotoPicker } from '../media/person-photo-picker.js';
import { useSettingsVisit } from '../media/settings-visit.js';

const styles = StyleSheet.create({
  who: { alignItems: 'center', gap: space.md, paddingBottom: space.lg },
  // Its rows are inset by themselves, as in the account menu.
  rows: { marginHorizontal: -space.lg },
  problem: { gap: space.md, paddingBottom: space.sm },
  hint: { ...type.body, color: color.textMuted, textAlign: 'center' },
});

export function PersonPhotoSheet({
  userId,
  initials,
  picker,
  onClose,
}: {
  readonly userId: string;
  readonly initials: string;
  readonly picker: PersonPhotoPicker;
  readonly onClose: () => void;
}): React.JSX.Element | null {
  const edit = usePersonPhotoEdit(userId);
  const inBrowser = useBrowserHost() !== null;
  const [cameraShut, setCameraShut] = useState(false);
  const takePhoto = (): Promise<boolean> =>
    edit === null
      ? Promise.resolve(false)
      : edit.set(async () => {
          const taken = await picker.camera();
          setCameraShut(taken === 'noCamera');
          return taken;
        });
  const openSettings = useSettingsVisit(() => void takePhoto());
  if (edit === null) return null;
  const row = (
    name: 'camera' | 'photos' | 'discard',
    label: string,
    act: () => Promise<boolean>,
    testID: string,
  ): React.JSX.Element => (
    <ListRow
      leading={
        <Icon
          name={name}
          size={size.iconInline}
          color={name === 'discard' ? color.danger : color.text}
        />
      }
      primaryText={label}
      danger={name === 'discard'}
      onPress={edit.busy ? undefined : () => void act()}
      testID={testID}
    />
  );
  return (
    <Sheet
      title={t('auth.profilePhoto.title')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="person-photo"
    >
      <View style={styles.who}>
        <Avatar userId={userId} initials={initials} size="switcher" testID="person-photo-avatar" />
        <Text style={styles.hint}>{t('auth.profilePhoto.hint')}</Text>
      </View>
      {edit.problem === null ? null : (
        <View style={styles.problem}>
          <Banner
            variant="warning"
            message={
              cameraShut && inBrowser ? t('auth.profilePhoto.problem.cameraBrowser') : edit.problem
            }
            testID="person-photo-problem"
          />
          {cameraShut && !inBrowser ? (
            <Button
              label={t('auth.setup.openSettings')}
              onPress={() => openSettings()}
              testID="person-photo-settings"
            />
          ) : null}
        </View>
      )}
      <Rows style={styles.rows}>
        {row('camera', t('auth.profilePhoto.camera'), takePhoto, 'person-photo-camera')}
        {row(
          'photos',
          t('auth.profilePhoto.gallery'),
          () => {
            setCameraShut(false);
            return edit.set(picker.gallery);
          },
          'person-photo-gallery',
        )}
        {edit.has
          ? row('discard', t('auth.profilePhoto.remove'), edit.remove, 'person-photo-remove')
          : null}
      </Rows>
    </Sheet>
  );
}

/** For an owner, on the page of someone with a photo: takes it away after asking. */
export function RemovePhotoRow({
  userId,
  name,
  disabled,
  onSheet,
}: {
  readonly userId: string;
  readonly name: string;
  readonly disabled: boolean;
  /** The page's one sheet: the question opens in it, null closes it. */
  readonly onSheet: (sheet: React.JSX.Element | null) => void;
}): ReactNode {
  const edit = usePersonPhotoEdit(userId);
  if (edit === null || (!edit.mayRemove && edit.problem === null)) return null;
  return (
    <View>
      {edit.problem === null ? null : (
        <Banner variant="warning" message={edit.problem} testID="staff-photo-problem" />
      )}
      <Rows>
        <ListRow
          leading={
            <Avatar
              userId={userId}
              initials={initialsOf(name)}
              size="row"
              testID="staff-photo-avatar"
            />
          }
          primaryText={t('auth.profilePhoto.removeOf')}
          danger
          onPress={
            disabled || edit.busy
              ? undefined
              : () =>
                  onSheet(
                    <ConfirmSheet
                      title={t('auth.profilePhoto.removeConfirm.title', { name })}
                      message={t('auth.profilePhoto.removeConfirm.body', { name })}
                      confirmLabel={t('auth.profilePhoto.removeConfirm.confirm')}
                      onConfirm={() => {
                        onSheet(null);
                        void edit.remove();
                      }}
                      cancelLabel={t('core.action.back')}
                      onCancel={() => onSheet(null)}
                      testID="staff-photo-confirm"
                    />,
                  )
          }
          testID="staff-photo-remove"
        />
      </Rows>
    </View>
  );
}
