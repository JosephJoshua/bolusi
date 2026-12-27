// The camera (or microphone) permission is off. A second request on a denied permission shows
// nothing, so the one way on is the app's page in the phone's settings: the button opens it, and
// coming back from there asks again, so the camera opens without another tap.
import { t } from '@bolusi/i18n';
import { UnauthorizedState } from '@bolusi/ui';

import { useBrowserHost } from '../browser/host.js';
import { useSettingsVisit } from './settings-visit.js';

export function CameraDenied({
  video = false,
  onRetry,
  onBack,
  testID,
}: {
  /** The clip needs the microphone too. */
  readonly video?: boolean | undefined;
  readonly onRetry: () => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const openSettings = useSettingsVisit(onRetry);
  const browser = useBrowserHost();
  if (browser !== null) {
    // A page cannot open the browser's settings: it says where the permission is, and tries again.
    return (
      <UnauthorizedState
        title={t(
          video ? 'media.permission.videoDeniedTitle' : 'media.permission.cameraDeniedTitle',
        )}
        hint={t(
          video ? 'media.permission.videoDeniedBrowser' : 'media.permission.cameraDeniedBrowser',
        )}
        actionLabel={t('core.action.retry')}
        onAction={onRetry}
        backLabel={t('core.action.back')}
        onBack={onBack}
        testID={testID}
      />
    );
  }
  return (
    <UnauthorizedState
      title={t(video ? 'media.permission.videoDeniedTitle' : 'media.permission.cameraDeniedTitle')}
      hint={t(video ? 'media.permission.videoDeniedBody' : 'media.permission.cameraDeniedBody')}
      actionLabel={t('auth.setup.openSettings')}
      onAction={() => openSettings()}
      backLabel={t('core.action.back')}
      onBack={onBack}
      testID={testID}
    />
  );
}
