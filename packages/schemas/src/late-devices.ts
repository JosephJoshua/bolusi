import { z } from 'zod';

/** The store's devices whose cash sales may not have reached the server; null for one without a name. */
export const LateDevicesRes = z.object({ names: z.array(z.string().nullable()) });
export type LateDevicesRes = z.infer<typeof LateDevicesRes>;
