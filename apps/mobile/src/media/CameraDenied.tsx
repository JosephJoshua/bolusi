// The camera (or microphone) permission is off. A second request on a denied permission shows
// nothing, so the one way on is the app's page in the phone's settings: the button opens it, and
// coming back from there asks again, so the camera opens without another tap.
import { t } from '@bolusi/i18n';
import { UnauthorizedState } from '@bolusi/ui';
import { useEffect, useRef } from 'react';
import { AppState, Linking } from 'react-native';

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
  // The OS's own permission prompt also sends the app away and back, so only a visit to the
  // settings asks again.
  const visited = useRef(false);
  const retry = useRef(onRetry);
  retry.current = onRetry;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !visited.current) return;
      visited.current = false;
      retry.current();
    });
    return () => subscription.remove();
  }, []);
  return (
    <UnauthorizedState
      title={t(video ? 'media.permission.videoDeniedTitle' : 'media.permission.cameraDeniedTitle')}
      hint={t(video ? 'media.permission.videoDeniedBody' : 'media.permission.cameraDeniedBody')}
      actionLabel={t('auth.setup.openSettings')}
      onAction={() => {
        visited.current = true;
        void Linking.openSettings();
      }}
      backLabel={t('core.action.back')}
      onBack={onBack}
      testID={testID}
    />
  );
}
