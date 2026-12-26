// A person's profile photo as devices and the server exchange it (/v1/people): one small square
// JPEG, as base64. Its version is its hash, named beside the person in the chat's list of people.
import { z } from 'zod';

/** The side a device cuts a photo to. */
export const PERSON_PHOTO_EDGE = 256;
/** The largest side the server takes. */
export const PERSON_PHOTO_EDGE_MAX = 512;
export const PERSON_PHOTO_BYTES_MAX = 60_000;

export const zPersonPhotoVersion = z.string().regex(/^[0-9a-f]{32}$/);

export const zSetPersonPhotoRequest = z.object({
  jpeg: z.base64().max(Math.ceil(PERSON_PHOTO_BYTES_MAX / 3) * 4),
});
export type SetPersonPhotoRequest = z.infer<typeof zSetPersonPhotoRequest>;

export const zPersonPhoto = z.object({ version: zPersonPhotoVersion, jpeg: z.base64() });
export type PersonPhoto = z.infer<typeof zPersonPhoto>;

/** The version the person's photo has now, null once it is removed. */
export const zPersonPhotoChanged = z.object({ version: zPersonPhotoVersion.nullable() });
export type PersonPhotoChanged = z.infer<typeof zPersonPhotoChanged>;
