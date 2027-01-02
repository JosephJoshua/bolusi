// Pictures and clips the phone's screens pass around by `uri`. The page may not fetch a `blob:` url
// (its security policy), so what a uri stands for is kept here until it is used.

const kept = new Map<string, Blob>();

export function keepBlob(blob: Blob): string {
  const uri = URL.createObjectURL(blob);
  kept.set(uri, blob);
  return uri;
}

export function dropBlob(uri: string): void {
  if (!kept.delete(uri)) return;
  URL.revokeObjectURL(uri);
}

/** The bytes behind a uri that is still shown; whoever shows it lets go of it. */
export async function readBytes(uri: string): Promise<{
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: string;
}> {
  const blob = kept.get(uri);
  if (blob === undefined) throw new Error('unknown picture or clip');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type };
}

/** The bytes behind a uri, which is given up: each is used once. */
export async function takeBytes(uri: string): Promise<{
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: string;
}> {
  const reading = readBytes(uri);
  dropBlob(uri);
  return reading;
}
