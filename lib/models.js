// lib/models.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// SHARED MODEL CATALOG (added Oct 2026)
//
// One place that knows which chat models exist, which provider serves them,
// what to fall back to when an account lacks access, and which small model to
// use for cheap utility calls (CRAG grading, reranking, extraction).
//
// api/chat.js, api/chat-voice.js and api/chat-search.js still carry their own
// MODELS objects (kept for history and because each has provider-specific
// request shapes); they import the ADDITIONS below so new models land in all
// three at once. index.html's AI_MODELS list is the user-facing mirror.
//
// Verified against provider docs on 2026-10-27:
//   Anthropic: claude-fable-5-1 (current selected), claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5
//              Re-verified 2026-11-11: claude-fable-5-2 (released Nov 9) is now the latest Fable.
//   OpenAI:    gpt-6.1-terra (Oct 26), gpt-6.1-sol, gpt-6-astra, gpt-6-sol, gpt-6-luna, gpt-5.6-*, gpt-5.5, gpt-5.4(-mini/-nano)
//   Google:    gemini-4-carbon (flagship), gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash-lite, gemini-3.1-pro-preview
//   xAI:       grok-4.7 (Sep 21), grok-4.6, grok-4.5, grok-4.3
//   DeepSeek:  deepseek-v4-pro, deepseek-flash (= V4.1 Flash) — added 2026-11-05.
//              OpenAI-compatible at api.deepseek.com. Thinking is ON by default
//              on both; the site sends DEEPSEEK_CHAT_OPTIONS to turn it off.
//              (deepseek-chat / deepseek-reasoner were retired 2026-07-24.)
//   Re-verified 2026-12-14 on developers.openai.com/api/docs/models: gpt-6.3-astra
//              (announced Dec 14; Responses API, reasoning.effort low..max, $8/$40).
//              Also gpt-6.2-astra ($8/$40) and gpt-6.2-sol ($2/$10), released Nov 17.
//   Dec 2026: Google redirected gemini-4-argon to gemini-4-carbon on Dec 15
//              (AI Studio notice, Dec 1). Carbon launched Nov 10; same pricing and
//              API shape. It thinks at MEDIUM by default and thinking counts
//              toward maxOutputTokens, so Gemini 4 calls get GEMINI_4_MAX_OUTPUT_TOKENS.
// ══════════════════════════════════════════════════════════════════════════════

// Dec 27, 2026 — cut to 9 models to hold down token costs and limit what an
// attacker (or a stolen admin login) can spend. These 9 are the ONLY models any
// endpoint may call, for every visitor, signed-in user and admin alike:
//   Claude Opus 5.5, Claude Haiku 5.5, ChatGPT 6.3 Astra, ChatGPT 5.5, Grok 4.7,
//   Gemma 4 31B, Gemma 4 26B, DeepSeek V4.1 Flash, Llama 4 Maverick.
// To add one back, add it here AND to index.html AI_MODELS (tests/models-sync.test.js
// checks both). Everything removed now falls back to Gemma 4 31B.
export const ALLOWED_MODELS = Object.freeze([
    'claude-opus-5-5', 'claude-haiku-5-5', 'gpt-6.3-astra', 'gpt-5.5', 'grok-4.7',
    'gemma-4-31b', 'gemma-4-26b', 'deepseek-flash', 'llama-4-maverick',
]);

// New entries merged into every endpoint registry: { key: { provider, api } }.
export const MODEL_ADDITIONS = {
    // Anthropic — Claude 5.5
    'claude-opus-5-5':   { provider: 'anthropic', api: 'claude-opus-5-5' },
    'claude-haiku-5-5':  { provider: 'anthropic', api: 'claude-haiku-5-5' },
    // OpenAI — GPT-6.3 Astra (announced Dec 14): faster, native audio/video input.
    'gpt-6.3-astra':     { provider: 'openai',    api: 'gpt-6.3-astra' },
    // Dec 2026 — Gemma 4 (Google's open-weight models), free on the Gemini API.
    // Open to visitors without an account; see lib/freeModels.js. They get NO
    // entry in FALLBACKS on purpose: a fallback would hand free traffic to a paid model.
    'gemma-4-31b':       { provider: 'google', api: 'gemma-4-31b-it' },
    'gemma-4-26b':       { provider: 'google', api: 'gemma-4-26b-a4b-it' },
    // xAI — Grok 4.7
    'grok-4.7':          { provider: 'xai',       api: 'grok-4.7' },
    // DeepSeek — V4.1 Flash
    'deepseek-flash':    { provider: 'deepseek',  api: 'deepseek-flash' },
};

// Full catalog = the long-standing entries + additions (handy for new endpoints).
export const MODELS = {
    'gpt-5.5':            { provider: 'openai',    api: 'gpt-5.5' },
    'llama-4-maverick':   { provider: 'together',  api: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-Turbo' },
    ...MODEL_ADDITIONS,
};

export const isAllowedModel = (key) => typeof key === 'string' && ALLOWED_MODELS.includes(key);

// Dec 27, 2026: the two premium models cost the most per message, so only Pro accounts
// and admin may use them (chat, web search and the code agent). Free accounts keep the other 7.
export const PRO_ONLY_MODELS = Object.freeze(['claude-opus-5-5', 'gpt-6.3-astra']);
export const isProOnlyModel = (key) => PRO_ONLY_MODELS.includes(key);
export const PRO_ONLY_ERROR = Object.freeze({
    error:   'premium_required',
    message: 'Claude Opus 5.5 and ChatGPT 6.3 Astra are available on the Pro plan. Pick another model in the Models tab, like the free Gemma 4 31B.',
});
// Provider ids of the 9 (what actually goes in a request body).
export const ALLOWED_API_IDS = new Set(ALLOWED_MODELS.map((k) => MODELS[k].api));

// Anything outside the 9 (an old saved pick, a stale env var, a crafted request)
// lands on the free Gemma 4 31B instead.
export const FALLBACK_MODEL = 'gemma-4-31b';
export const allowedModelOr = (key, fallback = FALLBACK_MODEL) => (isAllowedModel(key) ? key : fallback);

// DEFAULT_CHAT_MODEL may only name one of the 9; anything else is ignored.
export const DEFAULT_MODEL = allowedModelOr(process.env.DEFAULT_CHAT_MODEL);

// Cheap utility model for grading / reranking / extraction / helper agents.
// Dec 27, 2026: pinned to Claude Haiku 5.5 (one of the 9, and about a tenth of
// Haiku 4.5's price). ANTHROPIC_FAST_MODEL is no longer read. Haiku 5.5 thinks by
// default, so every raw call spreads FAST_MODEL_OPTIONS to turn thinking off:
// that keeps content[0] a text block and small max_tokens budgets intact.
export const FAST_MODEL          = 'claude-haiku-5-5';
export const FAST_MODEL_OPTIONS  = Object.freeze({ thinking: { type: 'disabled' } });
export const FAST_MODEL_FALLBACK = null; // no fallback outside the 9

// Which model to try when an account cannot access the requested one.
// Dec 27, 2026: only fallbacks that stay inside the 9 are kept.
export const FALLBACKS = {
    'claude-opus-5-5':   'claude-haiku-5-5',
    'gpt-6.3-astra':     'gpt-5.5',
};

// Gemini 4 models think before answering, and the thinking tokens count toward
// maxOutputTokens. A small cap (voice uses 300) can be spent entirely on
// thinking and come back with no text, so Gemini 4 calls get this cap instead.
export const GEMINI_4_MAX_OUTPUT_TOKENS = 8192;
// Gemma 4 thinks too, but its free tier allows about 16K tokens a minute (prompt +
// output), so it gets a smaller cap that still leaves room after thinking.
export const GEMMA_4_MAX_OUTPUT_TOKENS = 4096;
export const geminiMaxTokens = (model, cap) => (
    /^gemini-4-/.test(model) ? Math.max(cap, GEMINI_4_MAX_OUTPUT_TOKENS)
    : /^gemma-4-/.test(model) ? Math.max(cap, GEMMA_4_MAX_OUTPUT_TOKENS)
    : cap);

// DeepSeek speaks the OpenAI Chat Completions format at this base URL.
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
// V4 models think by default (long latency, reasoning tokens billed). Portfolio
// chat doesn't need it, so every site call turns thinking off explicitly.
// Set DEEPSEEK_THINKING=on in Vercel to let it reason instead.
export const DEEPSEEK_CHAT_OPTIONS = process.env.DEEPSEEK_THINKING === 'on'
    ? { thinking: { type: 'enabled' }, reasoning_effort: 'low' }
    : { thinking: { type: 'disabled' } };

// Claude 5-generation models think by default; their first content block is
// `thinking`, and thinking tokens count against max_tokens.
export const THINKS_BY_DEFAULT_RE = /^claude-(opus-5|sonnet-5|haiku-5|fable-5|mythos-5)/;

// Provider error shapes that mean "this account cannot use this model".
export function isModelAccessError(status, data) {
    if (status === 404 || status === 403) return true;
    const e    = (data && data.error) || {};
    const code = String(e.code || e.type || '').toLowerCase();
    const msg  = String(e.message || '').toLowerCase();
    return code === 'model_not_found' || code === 'not_found_error'
        || (/model/.test(msg) && /(does not exist|not found|access|permission|not have|unavailable|unsupported)/.test(msg))
        // Fable/Mythos return 400 invalid_request_error when the org lacks 30-day data retention.
        || (status === 400 && /retention/.test(msg));
}

export function fallbackFor(apiModel) { return FALLBACKS[apiModel] || null; }

// POST /v1/messages with automatic one-step fallback on model-access errors.
// Returns { res, data, model } — `model` is the one that actually answered.
export async function anthropicWithFallback(apiKey, body, { fallback } = {}) {
    const call = async (model) => {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
            body:    JSON.stringify({ ...body, model }),
        });
        const data = await res.json().catch(() => ({}));
        return { res, data, model };
    };
    // Dec 27, 2026: never call a Claude model outside the 9.
    if (!ALLOWED_API_IDS.has(body.model)) {
        console.warn(`[models] ${body.model} is not one of the 9 allowed models — using ${FAST_MODEL}`);
        body = { ...body, model: FAST_MODEL };
    }
    let out = await call(body.model);
    const alt = fallback || fallbackFor(body.model) || (body.model === FAST_MODEL ? FAST_MODEL_FALLBACK : null);
    if (!out.res.ok && alt && alt !== body.model && ALLOWED_API_IDS.has(alt) && isModelAccessError(out.res.status, out.data)) {
        console.warn(`[models] ${body.model} not accessible — falling back to ${alt}`);
        out = await call(alt);
    }
    return out;
}
