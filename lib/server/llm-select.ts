/**
 * Picks the language-model provider from environment variables (pure, unit-tested; no secrets leave the server).
 *
 * LLM_PROVIDER = "anthropic" | "gemini" chooses a provider when its key AND model are set. Otherwise whichever
 * provider is fully configured is used (Anthropic first, then Gemini). No model name is ever hard-coded:
 * ANTHROPIC_MODEL / GEMINI_MODEL come from the environment. Without a complete pair, AI is "not available".
 * GEMINI_FALLBACK_MODELS (optional, comma-separated) lists Gemini models to try when the main one returns 503 / 429.
 */
export type LlmProvider = 'anthropic' | 'gemini';

export interface LlmChoice {
  provider: LlmProvider;
  apiKey: string;
  model: string;
  /** Gemini only: models to try next, in order, when the main one is overloaded (503) or rate-limited (429). */
  fallbacks: string[];
}

type Env = Record<string, string | undefined>;

const PAIRS: Record<LlmProvider, [key: string, model: string]> = {
  anthropic: ['ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL'],
  gemini: ['GEMINI_API_KEY', 'GEMINI_MODEL'],
};

function configured(env: Env, provider: LlmProvider): LlmChoice | null {
  const [k, m] = PAIRS[provider];
  const apiKey = env[k]?.trim();
  const model = env[m]?.trim();
  if (!apiKey || !model) return null;
  return { provider, apiKey, model, fallbacks: provider === 'gemini' ? fallbackModels(env.GEMINI_FALLBACK_MODELS, model) : [] };
}

/**
 * GEMINI_FALLBACK_MODELS: a comma-separated list of model ids ("models/x" works too). Blanks, repeats and the main
 * model are dropped; at most 3 are kept, so one question never makes more than 4 tries.
 */
export function fallbackModels(list: string | undefined, main: string): string[] {
  const id = (m: string) => m.trim().replace(/^models\//, '');
  const out: string[] = [];
  for (const m of (list ?? '').split(',').map(id)) if (m && m !== id(main) && !out.includes(m)) out.push(m);
  return out.slice(0, MAX_FALLBACKS);
}

export const MAX_FALLBACKS = 3;

export function selectLlm(env: Env = process.env): LlmChoice | null {
  const wanted = env.LLM_PROVIDER?.trim().toLowerCase();
  const order: LlmProvider[] = wanted === 'gemini' ? ['gemini', 'anthropic'] : ['anthropic', 'gemini'];
  for (const p of order) {
    const c = configured(env, p);
    if (c) return c;
  }
  return null;
}
