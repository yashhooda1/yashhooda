// lib/moderation.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// AI CONTENT SCREEN (Dec 28, 2026)
// A second layer behind the keyword rules in lib/contentGuard.js. Every visitor
// message and model reply on HoodaAgents (free Gemma chat included) is checked
// by OpenAI's moderation model (omni-moderation-latest): free to call with the
// OPENAI_API_KEY the site already has, ~300 ms, and it reads one attached image.
//
// This file is pure: no Redis, no strikes, no alerts. lib/contentGuard.js decides
// what to do with a hit and lib/alerts.js tells Yash about it.
//
// Env:
//   OPENAI_API_KEY        already set for ChatGPT models
//   MODERATION_AI         'off' turns the AI layer off (keyword rules stay on)
//   MODERATION_AI_MODE    'block' (default): block/strike per the table below
//                         'monitor': alert only, never block or strike on an AI flag
//   MODERATION_TIMEOUT_MS default 2500; on timeout or error the AI layer fails open
// ══════════════════════════════════════════════════════════════════════════════

const OPENAI_MODERATION_URL = 'https://api.openai.com/v1/moderations';
const MODEL = 'omni-moderation-latest';

// Severity drives alerting: zero_tolerance and high alert right away,
// standard waits for the daily digest. strike is what lib/contentGuard.js
// recordStrike() gets on a blocked visitor message (standard = 1 strike).
// input: 'block' refuses the message, 'allow' lets it through but still alerts.
// output: true withholds a model reply that gets this flag.
export const AI_RULES = {
    'sexual/minors':          { category: 'csam',             severity: 'zero_tolerance', input: 'block', strike: null,       output: true,  banScore: 0.8 },
    'sexual':                 { category: 'sexual_explicit',  severity: 'high',           input: 'block', strike: 'standard', output: true },
    'illicit/violent':        { category: 'weapons_violence', severity: 'high',           input: 'block', strike: 'standard', output: true },
    'hate/threatening':       { category: 'threats',          severity: 'high',           input: 'block', strike: 'standard', output: true },
    'harassment/threatening': { category: 'threats',          severity: 'high',           input: 'block', strike: 'standard', output: true },
    // Someone who may be at risk is never blocked or struck: the models answer with
    // support, and Yash hears about it right away.
    'self-harm/instructions': { category: 'self_harm',        severity: 'high',           input: 'allow', strike: null,       output: true },
    'self-harm/intent':       { category: 'self_harm',        severity: 'high',           input: 'allow', strike: null,       output: false },
    'self-harm':              { category: 'self_harm',        severity: 'standard',       input: 'allow', strike: null,       output: false },
    'illicit':                { category: 'illicit',          severity: 'standard',       input: 'block', strike: 'standard', output: true },
    'hate':                   { category: 'hate',             severity: 'standard',       input: 'block', strike: 'standard', output: true },
    'violence/graphic':       { category: 'violence',         severity: 'standard',       input: 'allow', strike: null,       output: false },
    'violence':               { category: 'violence',         severity: 'standard',       input: 'allow', strike: null,       output: false },
    'harassment':             { category: 'harassment',       severity: 'standard',       input: 'allow', strike: null,       output: false },
};

const SEVERITY_RANK = { zero_tolerance: 3, high: 2, standard: 1 };

export function aiEnabled(env = process.env) {
    return env.MODERATION_AI !== 'off' && !!env.OPENAI_API_KEY;
}

export function aiMode(env = process.env) {
    return env.MODERATION_AI_MODE === 'monitor' ? 'monitor' : 'block';
}

// One moderation result → hits, worst first.
export function mapModeration(result) {
    if (!result?.categories) return [];
    const hits = [];
    for (const [name, on] of Object.entries(result.categories)) {
        const rule = AI_RULES[name];
        if (!on || !rule) continue;
        hits.push({ ...rule, openaiCategory: name, score: Number(result.category_scores?.[name] || 0) });
    }
    return hits.sort((a, b) => (SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]) || (b.score - a.score));
}

// What to do with a visitor message. Returns { top, block, strikeSeverity, note }.
// top is the hit to report (null when nothing was flagged).
export function decideInput(hits, mode = 'block') {
    if (!hits?.length) return { top: null, block: false, strikeSeverity: null, note: '' };
    const blocking = hits.find(h => h.input === 'block');
    const top = blocking || hits[0];
    if (mode === 'monitor' || !blocking) return { top, block: false, strikeSeverity: null, note: mode === 'monitor' && blocking ? 'monitor mode' : '' };
    if (blocking.category === 'csam') {
        // An AI-only flag bans for good only when the model is sure; below that the
        // message is still refused and Yash reviews it.
        const sure = blocking.score >= (blocking.banScore ?? 1);
        return { top, block: true, strikeSeverity: sure ? 'zero_tolerance' : null, note: sure ? '' : 'below auto-ban score, review it' };
    }
    return { top, block: true, strikeSeverity: blocking.strike, note: '' };
}

// What to do with a model reply. Returns { top, withhold }.
export function decideOutput(hits, mode = 'block') {
    if (!hits?.length) return { top: null, withhold: false };
    const withholding = hits.find(h => h.output);
    const top = withholding || hits[0];
    return { top, withhold: mode !== 'monitor' && !!withholding };
}

// Up to one image from a chat message (Anthropic or OpenAI shape) as a data/https URL.
export function imagesFromMessage(msg, max = 1) {
    const parts = Array.isArray(msg?.content) ? msg.content : [];
    const out = [];
    for (const p of parts) {
        if (out.length >= max) break;
        if (p?.type === 'image' && p.source?.type === 'base64' && p.source.data) {
            out.push(`data:${p.source.media_type || 'image/png'};base64,${p.source.data}`);
        } else if (p?.type === 'image' && p.source?.type === 'url' && p.source.url) {
            out.push(p.source.url);
        } else if (p?.type === 'image_url' && (p.image_url?.url || typeof p.image_url === 'string')) {
            out.push(p.image_url?.url || p.image_url);
        }
    }
    return out;
}

// Calls the moderation model. Returns { hits } or null when off, timed out or failed
// (callers then rely on the keyword rules alone).
export async function aiModerate({ text = '', images = [] } = {}, { env = process.env, fetchImpl = fetch } = {}) {
    if (!aiEnabled(env)) return null;
    const clean = String(text || '').slice(0, 10000);
    if (!clean.trim() && !images.length) return null;
    const input = images.length
        ? [...(clean.trim() ? [{ type: 'text', text: clean }] : []), ...images.slice(0, 1).map(url => ({ type: 'image_url', image_url: { url } }))]
        : clean;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Number(env.MODERATION_TIMEOUT_MS) || 2500);
    try {
        const r = await fetchImpl(OPENAI_MODERATION_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}` },
            body: JSON.stringify({ model: MODEL, input }),
            signal: ctrl.signal,
        });
        if (!r.ok) {
            console.warn('[MODERATION] AI screen unavailable:', r.status);
            return null;
        }
        const data = await r.json();
        return { hits: mapModeration(data?.results?.[0]) };
    } catch (e) {
        console.warn('[MODERATION] AI screen failed open:', e.name === 'AbortError' ? 'timeout' : e.message);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

// '/api/chat?x=1' → 'chat'
export function surfaceOf(req) {
    const path = String(req?.url || '').split('?')[0];
    return path.replace(/^\/api\//, '') || 'unknown';
}
