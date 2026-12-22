// Server config, read ONCE at boot through a Zod-validated module (security-guide §10) — no
// ad-hoc process.env reads scattered through code. `.env.example` is the authoritative list of
// required vars; secrets live only in the gitignored `.env`.
import type { BlockList } from 'node:net';

import { z } from 'zod';

import { parseTrustedProxies } from './middleware/client-ip.js';

const zConfig = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  // The directory holding per-tenant system-device signing keys (01 §3.6, 10-db §12): a
  // DirectorySystemKeyStore reads `system-device-<tenantId>.key` (the file `provision-tenant`
  // writes) from it. Optional here so tests build apps without one; main.ts requires it and checks
  // every active business's key before serving (sync/system-key-store.ts `requireSystemKeyDir`).
  SYSTEM_KEY_DIR: z.string().min(1).optional(),
  // The Expo push access token (api/04-push §7): the bearer credential the server presents to the
  // Expo push HTTP API (`Authorization: Bearer …`; enhanced push security). Read HERE, in the one
  // Zod boot reader (security-guide §10), and consumed by `push/expo-transport.ts`
  // (`pushPortFromConfig`, wired in main.ts). It is OPTIONAL at the schema level so `loadConfig`
  // stays reusable — but absence is NOT a graceful "feature off": push has
  // no honest no-op (a server that accepts push tokens but never delivers is the task-134 defect), so
  // `pushPortFromConfig` FAILS CLOSED and LOUD when it is missing. Set it, or the server refuses to
  // boot.
  EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
  // OPTIONAL. The web app's build (apps/web/dist) to serve at the site root: the customer's repair
  // status page the slip's QR opens. Unset ⇒ the server answers the API only (web.ts).
  WEB_DIR: z.string().min(1).optional(),
  // OPTIONAL. Where ready copies of a store's device database are kept for setting up new devices
  // in minutes (sync/copy). Unset ⇒ a new device replays every change, as before.
  COPY_DIR: z.string().min(1).optional(),
  // OPTIONAL. `owner/name` of the GitHub repository whose `mobile-ota-*` pre-releases carry the
  // phones' signed over-the-air updates (app-updates/releases.ts). Unset ⇒ phones are told there
  // is nothing newer.
  APP_UPDATES_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .optional(),
  // OPTIONAL, together. Integrated QRIS through Xendit (qris/service.ts): the 32-byte base64 key
  // that seals each payment account's Xendit secret key at rest, and this server's public origin,
  // where Xendit posts payments. Either unset ⇒ QRIS through Xendit is off and its routes answer
  // 503; QRIS by hand works as before. It also needs SYSTEM_KEY_DIR (the payment is a system record).
  // PUBLIC_URL also marks cookies Secure: TLS ends at the proxy, so the request URL the server sees
  // is http either way; cookies are Secure unless this says http.
  PAYMENT_SECRETS_KEY: z.string().min(1).optional(),
  PUBLIC_URL: z.url().optional(),
  // OPTIONAL. Comma-separated tenant ids of test businesses, the only ones that may connect a Xendit
  // test key (`xnd_development_`) and have Xendit pay a QR. Unset = none: production takes live keys.
  QRIS_TEST_TENANTS: z
    .string()
    .regex(/^\s*[0-9a-f-]{36}(\s*,\s*[0-9a-f-]{36})*\s*$/i)
    .optional(),
  // OPTIONAL. Comma-separated addresses or CIDR ranges of the reverse proxies in front of this
  // server. Unset, X-Forwarded-For is ignored and the socket peer is the client. Set, a request
  // whose peer is one of them is keyed by the rightmost forwarded address that is not.
  TRUSTED_PROXY_CIDRS: z.string().optional(),
  // OPTIONAL. AI providers' API keys (docs/ai.md); each unset one is skipped, all unset = AI off.
  // With any key set, AI_RP_PER_USD (rupiah per US dollar, for budgets) must be set too.
  AI_GEMINI_API_KEY: z.string().min(1).optional(),
  AI_QWEN_API_KEY: z.string().min(1).optional(),
  AI_DEEPSEEK_API_KEY: z.string().min(1).optional(),
  AI_GLM_API_KEY: z.string().min(1).optional(),
  // OPTIONAL. Free keys (Google AI Studio's free tier, a Model Studio account's free quota), tried
  // before the paid ones, except in Tanya AI; their calls cost nothing. A free key's project must have no billing.
  AI_GEMINI_FREE_API_KEY: z.string().min(1).optional(),
  AI_QWEN_FREE_API_KEY: z.string().min(1).optional(),
  AI_RP_PER_USD: z.coerce.number().positive().optional(),
  // OPTIONAL. Where error alerts go (alerts.ts): an https URL taking a plain-text POST, such as an
  // ntfy.sh topic. Unset = errors reach the journal only.
  ALERT_URL: z.url({ protocol: /^https$/ }).optional(),
  // OPTIONAL, together. Web Push for the back office in a browser (push/web-push.ts): this server's
  // VAPID key pair in base64url (`pnpm --filter @bolusi/server web-push-keys` makes one) and who runs
  // it, as `mailto:` or an https URL, for the push services. Unset ⇒ browsers offer no notifications.
  WEB_PUSH_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{87}$/)
    .optional(),
  WEB_PUSH_PRIVATE_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  WEB_PUSH_SUBJECT: z
    .string()
    .regex(/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/)
    .optional(),
});

export type ServerConfig = {
  readonly databaseUrl: string;
  readonly port: number;
  /** Directory of per-tenant system-device signing keys; main.ts requires it. */
  readonly systemKeyDir?: string;
  /** Expo push bearer token (api/04-push §7). Absent ⇒ `pushPortFromConfig` fails closed at boot —
   *  push has no silent no-op (task 134). */
  readonly expoAccessToken?: string;
  /** The web app's build directory, served at the site root; absent ⇒ API only. */
  readonly webDir?: string;
  /** Where ready copies for new devices live; absent ⇒ new devices replay every change. */
  readonly copyDir?: string;
  /** GitHub `owner/name` holding phone over-the-air updates; absent ⇒ none offered. */
  readonly appUpdatesRepo?: string;
  /** Whether cookies are marked Secure: true unless PUBLIC_URL is a plain-http origin. */
  readonly secureCookies: boolean;
  /** Proxies whose X-Forwarded-For is believed; absent ⇒ the header is never read. */
  readonly trustedProxies?: BlockList;
  /** Both set ⇒ integrated QRIS is on. */
  readonly paymentSecretsKey?: string;
  readonly publicUrl?: string;
  /** Tenants allowed Xendit test mode (`QRIS_TEST_TENANTS`); absent = none. */
  readonly qrisTestTenants?: readonly string[];
  /** Where error alerts are POSTed; absent ⇒ none are sent. */
  readonly alertUrl?: string;
  /** This server's VAPID keys for browsers' Web Push; absent ⇒ browsers get no notifications. */
  readonly webPush?: {
    readonly publicKey: string;
    readonly privateKey: string;
    readonly subject: string;
  };
  /** Present when at least one AI provider key is set. */
  readonly ai?: {
    readonly geminiApiKey?: string;
    readonly qwenApiKey?: string;
    readonly deepseekApiKey?: string;
    readonly glmApiKey?: string;
    readonly geminiFreeApiKey?: string;
    readonly qwenFreeApiKey?: string;
    readonly rpPerUsd: number;
  };
};

/** Validate and normalize the environment. Throws a readable error if a required var is missing. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  // `KEY=` in an env file (systemd's EnvironmentFile included) means unset, not an empty value.
  const parsed = zConfig.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')),
  );
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server configuration (security-guide §10): ${detail}`);
  }
  const { WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY, WEB_PUSH_SUBJECT } = parsed.data;
  const webPushSet = [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY, WEB_PUSH_SUBJECT].filter(
    (value) => value !== undefined,
  ).length;
  if (webPushSet !== 0 && webPushSet !== 3) {
    throw new Error(
      'Invalid server configuration (security-guide §10): WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY and WEB_PUSH_SUBJECT are set together or not at all',
    );
  }
  let trustedProxies: BlockList | undefined;
  const proxies = parsed.data.TRUSTED_PROXY_CIDRS?.trim();
  if (proxies !== undefined && proxies !== '') {
    try {
      trustedProxies = parseTrustedProxies(proxies);
    } catch (error) {
      throw new Error(
        `Invalid server configuration (security-guide §10): TRUSTED_PROXY_CIDRS: ${(error as Error).message}`,
      );
    }
  }
  const {
    AI_GEMINI_API_KEY,
    AI_QWEN_API_KEY,
    AI_DEEPSEEK_API_KEY,
    AI_GLM_API_KEY,
    AI_GEMINI_FREE_API_KEY,
    AI_QWEN_FREE_API_KEY,
    AI_RP_PER_USD,
  } = parsed.data;
  const anyAiKey = [
    AI_GEMINI_API_KEY,
    AI_QWEN_API_KEY,
    AI_DEEPSEEK_API_KEY,
    AI_GLM_API_KEY,
    AI_GEMINI_FREE_API_KEY,
    AI_QWEN_FREE_API_KEY,
  ].some((key) => key !== undefined);
  if (anyAiKey && AI_RP_PER_USD === undefined) {
    throw new Error(
      'Invalid server configuration (security-guide §10): AI_RP_PER_USD: required with an AI provider key',
    );
  }
  return {
    databaseUrl: parsed.data.DATABASE_URL,
    port: parsed.data.PORT,
    secureCookies:
      parsed.data.PUBLIC_URL === undefined || new URL(parsed.data.PUBLIC_URL).protocol !== 'http:',
    ...(parsed.data.SYSTEM_KEY_DIR === undefined
      ? {}
      : { systemKeyDir: parsed.data.SYSTEM_KEY_DIR }),
    ...(parsed.data.EXPO_ACCESS_TOKEN === undefined
      ? {}
      : { expoAccessToken: parsed.data.EXPO_ACCESS_TOKEN }),
    ...(parsed.data.WEB_DIR === undefined ? {} : { webDir: parsed.data.WEB_DIR }),
    ...(parsed.data.COPY_DIR === undefined ? {} : { copyDir: parsed.data.COPY_DIR }),
    ...(parsed.data.ALERT_URL === undefined ? {} : { alertUrl: parsed.data.ALERT_URL }),
    ...(WEB_PUSH_PUBLIC_KEY === undefined ||
    WEB_PUSH_PRIVATE_KEY === undefined ||
    WEB_PUSH_SUBJECT === undefined
      ? {}
      : {
          webPush: {
            publicKey: WEB_PUSH_PUBLIC_KEY,
            privateKey: WEB_PUSH_PRIVATE_KEY,
            subject: WEB_PUSH_SUBJECT,
          },
        }),
    ...(parsed.data.APP_UPDATES_REPO === undefined
      ? {}
      : { appUpdatesRepo: parsed.data.APP_UPDATES_REPO }),
    ...(trustedProxies === undefined ? {} : { trustedProxies }),
    ...(parsed.data.PAYMENT_SECRETS_KEY === undefined
      ? {}
      : { paymentSecretsKey: parsed.data.PAYMENT_SECRETS_KEY }),
    ...(parsed.data.PUBLIC_URL === undefined
      ? {}
      : { publicUrl: parsed.data.PUBLIC_URL.replace(/\/+$/, '') }),
    ...(parsed.data.QRIS_TEST_TENANTS === undefined
      ? {}
      : {
          qrisTestTenants: parsed.data.QRIS_TEST_TENANTS.split(',').map((id) =>
            id.trim().toLowerCase(),
          ),
        }),
    ...(anyAiKey && AI_RP_PER_USD !== undefined
      ? {
          ai: {
            rpPerUsd: AI_RP_PER_USD,
            ...(AI_GEMINI_API_KEY === undefined ? {} : { geminiApiKey: AI_GEMINI_API_KEY }),
            ...(AI_QWEN_API_KEY === undefined ? {} : { qwenApiKey: AI_QWEN_API_KEY }),
            ...(AI_DEEPSEEK_API_KEY === undefined ? {} : { deepseekApiKey: AI_DEEPSEEK_API_KEY }),
            ...(AI_GLM_API_KEY === undefined ? {} : { glmApiKey: AI_GLM_API_KEY }),
            ...(AI_GEMINI_FREE_API_KEY === undefined
              ? {}
              : { geminiFreeApiKey: AI_GEMINI_FREE_API_KEY }),
            ...(AI_QWEN_FREE_API_KEY === undefined ? {} : { qwenFreeApiKey: AI_QWEN_FREE_API_KEY }),
          },
        }
      : {}),
  };
}
