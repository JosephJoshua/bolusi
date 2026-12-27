// What the server says of this store's other devices as its drawer is counted (`useLateDevices`).
export type LateDevices =
  /** Their names; null for one without a name. */
  | { readonly kind: 'listed'; readonly names: readonly (string | null)[] }
  /** No answer: whether any other device sells here is what the device itself knows. */
  | { readonly kind: 'offline' }
  | { readonly kind: 'unavailable' };

export type LateDevicesRead = () => Promise<LateDevices>;
