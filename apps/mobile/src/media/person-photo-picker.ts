import type { PersonPhotoTaking } from '@bolusi/modules/screen-kit';

/** The two places a profile photo comes from on a phone, each cut to a square by the person. */
export interface PersonPhotoPicker {
  readonly camera: PersonPhotoTaking;
  readonly gallery: PersonPhotoTaking;
}
