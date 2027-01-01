import type { z } from 'zod';
import { checkLinks, mask, MASK_NOTE, REMINDER, unmask } from './guard.js';

/** Anthropic's library, loaded by the first request to a model: most servers never make one, and it takes about 20 MB. */
const loadSdk = async () => {
  const [{ default: Anthropic }, { betaZodOutputFormat }] = await Promise.all([import('@anthropic-ai/sdk'), import('@anthropic-ai/sdk/helpers/beta/zod')]);
  return { Anthropic, betaZodOutputFormat };
};
type Sdk = Awaited<ReturnType<typeof loadSdk>>['Anthropic'];

export const DEFAULT_MODEL = 'claude-opus-5-5';

/** Models that accept the server-side refusal fallback. */
const FALLBACK_MODELS = new Set([
  'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2',
]);

/** Why a request gave no usable answer, for the usage log. */
export type AiFailure = 'refused' | 'cut_off' | 'unreadable' | 'key_rejected' | 'bad_request' | 'rate_limited' | 'unavailable';

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  attempts: number;
  /** How many values were hidden from the model. */
  masked: number;
}

export class AiProviderError extends Error {
  /** What the request used before it failed; an answer nobody can read still costs tokens. */
  usage?: AiUsage;

  constructor(
    message: string,
    /** HTTP status to show the caller. */
    readonly status: number,
    readonly failure: AiFailure = 'unavailable',
  ) {
    super(message);
  }
}

export interface StructuredRequest<T> {
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  /** Says what was refused or cut off, in the error a person sees. */
  task: string;
  /** The answer is shown as Markdown: take out links that were not in the prompt. */
  markdown?: boolean;
  /** Room for thinking and the answer together, for answers that are long. */
  maxTokens?: number;
}

/** An answer that doesn't fit its schema is asked for once more; models are not the same twice. */
const MAX_ATTEMPTS = 2;

/**
 * Calls Claude with the workspace's own API key and returns the answer parsed
 * against `schema`. Thinking is adaptive; refusals fall back server-side.
 * Secrets and personal data are hidden on the way out and put back on the way in (guard.ts).
 * Features call `AiService.ask`, which also keeps the log and the monthly limit.
 */
export async function askStructured<T>(
  apiKey: string,
  model: string,
  req: StructuredRequest<T>,
): Promise<{ output: T; model: string; usage: AiUsage }> {
  const { Anthropic, betaZodOutputFormat } = await loadSdk();
  // The key is always the team's own: never fall back to server credentials.
  // ANTHROPIC_BASE_URL is still honoured, for gateways and tests.
  const client = new Anthropic({ apiKey, authToken: null, maxRetries: 2, timeout: 5 * 60_000 });
  const useFallback = FALLBACK_MODELS.has(model);
  const format = betaZodOutputFormat(req.schema);
  const safe = mask(req.prompt);
  const usage: AiUsage = { inputTokens: 0, outputTokens: 0, attempts: 0, masked: safe.hidden.size };
  const fail = (err: AiProviderError) => Object.assign(err, { usage });

  while (usage.attempts < MAX_ATTEMPTS) {
    usage.attempts++;
    let response;
    try {
      response = await client.beta.messages.create({
        model,
        max_tokens: req.maxTokens ?? 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format },
        system: safe.hidden.size ? `${req.system}\n\n${MASK_NOTE}` : req.system,
        messages: [{ role: 'user', content: `${safe.text}\n\n${REMINDER}` }],
        ...(useFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      });
    } catch (err) {
      throw fail(toProviderError(Anthropic, err));
    }
    const u = response.usage;
    usage.inputTokens += (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
    usage.outputTokens += u?.output_tokens ?? 0;

    if (response.stop_reason === 'refusal') throw fail(new AiProviderError(`the model declined to ${req.task}`, 422, 'refused'));
    if (response.stop_reason === 'max_tokens') {
      throw fail(new AiProviderError(`the answer was cut off while trying to ${req.task}`, 502, 'cut_off'));
    }
    const text = response.content.find((b) => b.type === 'text');
    if (!text) continue;
    let parsed: T;
    try {
      parsed = format.parse(text.text) as T;
    } catch {
      continue;
    }
    // Links are checked first: a hidden value inside a link's address is still hidden here, as it was in the prompt.
    return { output: unmask(req.markdown ? checkLinks(parsed, safe.text) : parsed, safe.hidden), model: response.model, usage };
  }
  throw fail(new AiProviderError('the model returned an answer Trace could not read, twice; try again', 502, 'unreadable'));
}

function toProviderError(Anthropic: Sdk, err: unknown): AiProviderError {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AiProviderError('the workspace API key was rejected; an admin can update it in AI settings', 400, 'key_rejected');
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new AiProviderError('the model in AI settings was not found', 400, 'bad_request');
  }
  if (err instanceof Anthropic.BadRequestError) {
    return new AiProviderError(`the model API rejected the request: ${err.message}`, 400, 'bad_request');
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AiProviderError('the workspace API key is rate limited; try again shortly', 429, 'rate_limited');
  }
  if (err instanceof Anthropic.APIError) {
    return new AiProviderError(`the model API failed (${err.status ?? 'no status'})`, 502);
  }
  return new AiProviderError('could not reach the model API', 502);
}
