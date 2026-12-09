// Who sees the Jual place: whoever may sell, where the store keeps a counter.
import { SALES_PERMISSION } from './constants.js';

export function opensSale(runtime: {
  readonly hasPermission: (permission: string) => boolean;
}): boolean {
  return runtime.hasPermission(SALES_PERMISSION.sell);
}
