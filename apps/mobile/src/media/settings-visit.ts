// A permission that was refused, or location switched off, is changed only in the phone's settings.
// This opens them, and does again what was asked for once the person is back, without another tap.
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Linking, Platform } from 'react-native';

/** `location`: the phone's own switch, where the system lets an app open it; else this app's page. */
export function useSettingsVisit(onReturn: () => void): (page?: 'app' | 'location') => void {
  // The system's own permission question also sends the app away and back, so only a visit to the
  // settings asks again.
  const visited = useRef(false);
  const back = useRef(onReturn);
  back.current = onReturn;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !visited.current) return;
      visited.current = false;
      back.current();
    });
    return () => subscription.remove();
  }, []);
  return useCallback((page = 'app') => {
    visited.current = true;
    const own = (): Promise<void> => Linking.openSettings();
    void (page === 'location' && Platform.OS === 'android'
      ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(own)
      : own());
  }, []);
}
