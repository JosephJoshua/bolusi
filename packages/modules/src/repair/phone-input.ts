// A customer's phone number as a command takes it.
import { z } from 'zod';

import { normalizePhone, phoneInvalid } from './contact.js';

/** A customer's number, stored one way (`normalizePhone`); one that can't be dialled is refused. */
export const zPhone = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .refine((phone) => phone === null || !phoneInvalid(phone), { message: 'not a phone number' })
  .transform((phone) => (phone === null ? null : normalizePhone(phone)));
