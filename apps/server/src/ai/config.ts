// The AI gateway from the boot config (docs/ai.md): one provider per key set, free keys apart. No
// key, no gateway, and every AI feature answers that AI is off.
import type { ForTenant } from '@bolusi/db-server';

import type { ServerConfig } from '../config.js';
import { uuidv7 } from '../uuidv7.js';
import { createAiGateway, type AiGateway } from './gateway.js';
import { geminiProvider, openAiFormatProvider, type AiProviders } from './providers.js';

const QWEN_BASE_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const GLM_BASE_URL = 'https://api.z.ai/api/paas/v4';

export function aiGatewayFromConfig(
  config: ServerConfig,
  deps: { readonly forTenant: ForTenant; readonly now: () => number },
): AiGateway | undefined {
  const ai = config.ai;
  if (ai === undefined) return undefined;
  const providers: AiProviders = {
    ...(ai.geminiApiKey === undefined ? {} : { gemini: geminiProvider(ai.geminiApiKey) }),
    ...(ai.qwenApiKey === undefined
      ? {}
      : { qwen: openAiFormatProvider(QWEN_BASE_URL, ai.qwenApiKey) }),
    ...(ai.deepseekApiKey === undefined
      ? {}
      : { deepseek: openAiFormatProvider(DEEPSEEK_BASE_URL, ai.deepseekApiKey) }),
    ...(ai.glmApiKey === undefined
      ? {}
      : { glm: openAiFormatProvider(GLM_BASE_URL, ai.glmApiKey) }),
  };
  const freeProviders: AiProviders = {
    ...(ai.geminiFreeApiKey === undefined ? {} : { gemini: geminiProvider(ai.geminiFreeApiKey) }),
    ...(ai.qwenFreeApiKey === undefined
      ? {}
      : { qwen: openAiFormatProvider(QWEN_BASE_URL, ai.qwenFreeApiKey) }),
  };
  return createAiGateway({
    forTenant: deps.forTenant,
    providers,
    freeProviders,
    rpPerUsd: ai.rpPerUsd,
    now: deps.now,
    newId: () => uuidv7(deps.now()),
  });
}
