// The one way the server calls a model (docs/ai.md). For each call it picks the feature's usual or
// cheaper models by what the business has left this month, skips models whose breaker is open or
// whose provider has no key, reserves the worst-case cost, calls with the feature's timeout, and
// settles the real cost. A reply the caller cannot use is sent back once with the reason; a failed
// model hands over to the next. It only reads and writes AI tables: what a reply may change in the
// business is the caller's business, and goes through the same commands and checks as a person's.
import type { ForTenant } from '@bolusi/db-server';
import type { AiFeature } from '@bolusi/schemas';

import { CircuitBreakers } from './breaker.js';
import { chooseTier, reserveCall, settleCall, type AiCaller } from './budget.js';
import {
  AI_MODELS,
  AI_ROUTES,
  costMilliRp,
  type AiAccount,
  type AiModel,
  type AiTokens,
} from './models.js';
import {
  AiProviderError,
  AiReplyError,
  schemaInstruction,
  type AiCall,
  type AiMessage,
  type AiProviders,
} from './providers.js';

export interface AiRequest<T> {
  readonly system: string;
  readonly messages: readonly AiMessage[];
  readonly jsonSchema?: Record<string, unknown>;
  readonly maxOutputTokens: number;
  /** Turn the reply into what the caller needs, or throw saying why it cannot be used. */
  readonly parse: (text: string) => T;
}

export interface AiResult<T> {
  readonly value: T;
  readonly model: string;
  /** Thousandths of a Rupiah the business paid, every attempt included; 0 on a free key. */
  readonly costMilliRp: number;
}

/** No model could answer: none configured, all failing, or every reply unusable. */
export class AiUnavailableError extends Error {
  constructor(readonly lastError: string | undefined) {
    super(`AI unavailable${lastError === undefined ? '' : `: ${lastError}`}`);
    this.name = 'AiUnavailableError';
  }
}

export interface AiGatewayDeps {
  readonly forTenant: ForTenant;
  readonly providers: AiProviders;
  /** Providers' free keys, tried before every paid one; their calls cost the business nothing. */
  readonly freeProviders?: AiProviders;
  readonly rpPerUsd: number;
  readonly now: () => number;
  readonly newId: () => string;
  readonly breakers?: CircuitBreakers;
}

/** How the caller follows one call. */
export interface AiRunOptions {
  /**
   * The reply's text as it is written, the whole text so far each time; '' when a failed attempt's
   * text is taken back and another model starts over. Only a text reply (no `jsonSchema`) streams.
   */
  readonly onText?: (soFar: string) => void;
  /** Aborted when nobody waits for the answer any more: the call stops, and nothing more is tried. */
  readonly signal?: AbortSignal;
}

/** The caller stopped waiting; what was spent until then is settled. */
export class AiAbortedError extends Error {
  constructor() {
    super('AI call stopped');
    this.name = 'AiAbortedError';
  }
}

export interface AiGateway {
  run<T>(
    caller: AiCaller,
    feature: AiFeature,
    request: AiRequest<T>,
    options?: AiRunOptions,
  ): Promise<AiResult<T>>;
}

/**
 * Tokens a prompt may take, rounded up: about three characters a token, a page photo at most
 * IMAGE_TOKENS, and speech at 32 tokens a second, its length bounded by its bytes at 8 kbit/s.
 */
const IMAGE_TOKENS = 2_000;
const AUDIO_TOKENS_PER_KB = 32;
function estimateInputTokens(
  system: string,
  messages: readonly AiMessage[],
  schema?: object,
): { readonly input: number; readonly audio: number } {
  let chars =
    system.length +
    (schema === undefined ? 0 : schemaInstruction(schema as Record<string, unknown>).length);
  let images = 0;
  let audio = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.kind === 'text') chars += part.text.length;
      else if (part.kind === 'audio') {
        audio += Math.ceil(((part.base64.length * 3) / 4 / 1000) * AUDIO_TOKENS_PER_KB);
      } else images += 1;
    }
  }
  return { input: Math.ceil(chars / 3) + images * IMAGE_TOKENS + audio, audio };
}

/** What the business pays for a call at `list` price: nothing on a free key. */
function billed(account: AiAccount, list: number): number {
  return account === 'free' ? 0 : list;
}

const NO_TOKENS: AiTokens = { input: 0, cachedInput: 0, output: 0 };

export function createAiGateway(deps: AiGatewayDeps): AiGateway {
  const breakers = deps.breakers ?? new CircuitBreakers(deps.now);

  return {
    async run<T>(
      caller: AiCaller,
      feature: AiFeature,
      request: AiRequest<T>,
      options: AiRunOptions = {},
    ): Promise<AiResult<T>> {
      const route = AI_ROUTES[feature];
      const stopped = options.signal;
      const isStopped = (): boolean => stopped?.aborted === true;
      // Text already shown from an attempt that then failed is taken back before the next one.
      let shown = false;
      const onText =
        options.onText === undefined || request.jsonSchema !== undefined
          ? undefined
          : (soFar: string) => {
              shown = soFar !== '';
              options.onText?.(soFar);
            };
      const tier = await deps.forTenant(caller.tenantId, (db) =>
        chooseTier(db, caller, feature, deps.now()),
      );
      const needsImages = request.messages.some((m) => m.parts.some((p) => p.kind === 'image'));
      const needsAudio = request.messages.some((m) => m.parts.some((p) => p.kind === 'audio'));
      let spent = 0;
      let lastError: string | undefined;

      // Free keys first, in the route's order, then the paid ones: every model tried is one the
      // route already trusts with this feature, so a free answer is never a worse one.
      const models = tier === 'usual' ? route.models : route.economy;
      const attempts = [
        ...models.map((id) => ({ id, account: 'free' as const })),
        ...models.map((id) => ({ id, account: 'paid' as const })),
      ];
      for (const { id: modelId, account } of attempts) {
        const model: AiModel = AI_MODELS[modelId];
        const provider = (account === 'free' ? deps.freeProviders : deps.providers)?.[
          model.provider
        ];
        if (
          provider === undefined ||
          (needsImages && !model.images) ||
          (needsAudio && !model.audio)
        ) {
          continue;
        }
        // A free key's quota runs out on its own, so it has its own breaker.
        const breaker = account === 'free' ? `${model.id}:free` : model.id;
        let messages = request.messages;
        if (
          estimateInputTokens(request.system, messages, request.jsonSchema).input >
          model.maxInputTokens
        ) {
          continue;
        }
        if (!breakers.allow(breaker)) continue;

        let verdict: 'proved' | 'failed' | 'unproved' = 'unproved';
        try {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            if (isStopped()) throw new AiAbortedError();
            if (shown) onText?.('');
            const call: AiCall = {
              system: request.system,
              messages,
              maxOutputTokens: request.maxOutputTokens,
              ...(request.jsonSchema === undefined ? {} : { jsonSchema: request.jsonSchema }),
            };
            const id = deps.newId();
            const at = deps.now();
            const estimate = estimateInputTokens(request.system, messages, request.jsonSchema);
            const worst = billed(
              account,
              costMilliRp(
                model,
                {
                  input: estimate.input,
                  cachedInput: 0,
                  audioInput: estimate.audio,
                  output: request.maxOutputTokens,
                },
                deps.rpPerUsd,
                at,
              ),
            );
            await deps.forTenant(caller.tenantId, (db) =>
              reserveCall(db, {
                id,
                caller,
                feature,
                model: model.id,
                account,
                worstMilliRp: worst,
                now: at,
              }),
            );

            let text: string;
            let tokens: AiTokens;
            let written = '';
            const timeout = AbortSignal.timeout(route.timeoutMs);
            const signal = stopped === undefined ? timeout : AbortSignal.any([timeout, stopped]);
            try {
              const reply =
                onText !== undefined && provider.stream !== undefined
                  ? await provider.stream(model, call, signal, (soFar) => {
                      written = soFar;
                      onText(soFar);
                    })
                  : await provider.complete(model, call, signal);
              text = reply.text;
              tokens = reply.tokens;
            } catch (error) {
              // A call cut off by a stop or a timeout, or one that already wrote, reached the
              // provider, which bills the prompt and what was written: settle those estimates so
              // stopped calls still count against the limits. A refusal that wrote nothing is free.
              const failedTokens =
                error instanceof AiReplyError
                  ? error.tokens
                  : signal.aborted || written !== ''
                    ? {
                        input: estimate.input,
                        cachedInput: 0,
                        audioInput: estimate.audio,
                        output: Math.ceil(written.length / 3),
                      }
                    : NO_TOKENS;
              const list = costMilliRp(model, failedTokens, deps.rpPerUsd, at);
              const cost = billed(account, list);
              spent += cost;
              const failure = `${model.id}: ${(error as Error).message}`;
              lastError = failure;
              await deps.forTenant(caller.tenantId, (db) =>
                settleCall(db, id, {
                  costMilliRp: cost,
                  listMilliRp: list,
                  tokens: failedTokens,
                  latencyMs: deps.now() - at,
                  error: failure,
                  now: deps.now(),
                }),
              );
              if (isStopped()) throw new AiAbortedError();
              // A timeout or a refused connection says the model is down; a bad request does not.
              const down = !(error instanceof AiProviderError) || error.retryable;
              if (down) verdict = 'failed';
              break;
            }

            const list = costMilliRp(model, tokens, deps.rpPerUsd, at);
            const cost = billed(account, list);
            spent += cost;
            let value: T;
            try {
              value = request.parse(text);
            } catch (error) {
              const failure = `${model.id}: unusable reply: ${(error as Error).message}`;
              lastError = failure;
              await deps.forTenant(caller.tenantId, (db) =>
                settleCall(db, id, {
                  costMilliRp: cost,
                  listMilliRp: list,
                  tokens,
                  latencyMs: deps.now() - at,
                  error: failure,
                  now: deps.now(),
                }),
              );
              messages = [
                ...request.messages,
                { role: 'model', parts: [{ kind: 'text', text }] },
                {
                  role: 'user',
                  parts: [
                    {
                      kind: 'text',
                      text: `That reply cannot be used: ${(error as Error).message}. Answer again, following the rules exactly.`,
                    },
                  ],
                },
              ];
              continue;
            }
            await deps.forTenant(caller.tenantId, (db) =>
              settleCall(db, id, {
                costMilliRp: cost,
                listMilliRp: list,
                tokens,
                latencyMs: deps.now() - at,
                now: deps.now(),
              }),
            );
            verdict = 'proved';
            return { value, model: model.id, costMilliRp: spent };
          }
        } finally {
          if (verdict === 'proved') breakers.success(breaker);
          else if (verdict === 'failed') breakers.failure(breaker);
          else breakers.release(breaker);
        }
      }
      throw new AiUnavailableError(lastError);
    },
  };
}
