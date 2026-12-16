// Makes a VAPID key pair for Web Push (push/web-push.ts) and prints the two lines to put in the
// server's environment. Keep the private key secret: whoever holds it can push to every browser
// that subscribed with this public key. Changing the pair later makes browsers subscribe again.
import { generateKeyPairSync } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = privateKey.export({ format: 'jwk' });
const point = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(jwk.x ?? '', 'base64url'),
  Buffer.from(jwk.y ?? '', 'base64url'),
]);
process.stdout.write(
  `WEB_PUSH_PUBLIC_KEY=${point.toString('base64url')}\nWEB_PUSH_PRIVATE_KEY=${jwk.d ?? ''}\n`,
);
