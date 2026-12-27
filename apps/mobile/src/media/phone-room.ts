import { isCaptureRefused } from '@bolusi/core';
import { Paths } from 'expo-file-system';

/** Too little room is left on the phone to keep a photo or a file (06 §7). */
export const phoneFull = (): boolean => isCaptureRefused(Paths.availableDiskSpace);
