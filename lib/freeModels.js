// lib/freeModels.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// FREE PUBLIC MODELS (added Dec 2026)
//
// Gemma 4 (Google's open-weight models) is free on the Gemini API, so these two
// models are open to every visitor: no account, and they skip the chat kill
// switch (KILL_SWITCH, killswitch:chat, killswitch:global, CHAT_OFF,
// ENDPOINT_KILL_ALL). Every other model still needs an account and still obeys
// the kill switch. /api/chat also skips the paid Claude Haiku steps (CRAG
// grading, web fallback, query rewrite, reranking, suggestion chips) for them.
//
// Because anyone can call them, they get their own limits so strangers can't
// use up the free Gemini quota (Google caps Gemma per project, not per key):
//   - per IP:   FREE_MODEL_DAILY_PER_IP requests a day (default 30)
//   - overall:  FREE_MODEL_DAILY_GLOBAL requests a day (default 1000)
// The usual per-IP limits in /api/chat (10/min, 60/hour, auto-ban) still apply, and the
// sign-up IP reputation check (datacenter / VPN / proxy) runs on every free request.
//
// TO TURN JUST THESE TWO OFF (no deploy):
//   Upstash console →  SET killswitch:free-models on
//   Re-enable       →  DEL killswitch:free-models
// Or set FREE_MODELS_OFF=on in Vercel (redeploys).
// ══════════════════════════════════════════════════════════════════════════════

import { Redis } from '@upstash/redis';
import { checkSignupIp } from './ipReputation.js';
import { checkKillSwitch } from './killSwitch.js';

export const FREE_PUBLIC_MODELS = new Set(['gemma-4-31b', 'gemma-4-26b']);
export const isFreePublicModel  = (key) => FREE_PUBLIC_MODELS.has(key);

const PER_IP_DAILY = Number(process.env.FREE_MODEL_DAILY_PER_IP) || 30;
const GLOBAL_DAILY = Number(process.env.FREE_MODEL_DAILY_GLOBAL) || 1000;

const onValue = (v) => ['on', 'true', '1'].includes(String(v ?? '').toLowerCase());

const busy = (message) => ({ ok: false, status: 429, body: { error: 'free_limit_reached', message } });

function freeRedis() {
    if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) return null;
    return new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
}

// Why the free models are off, or null when they're open. Never touches the counters.
async function offReason(redis) {
    if (onValue(process.env.FREE_MODELS_OFF)) return 'env FREE_MODELS_OFF';
    if (!redis) return 'no Upstash env';                     // no limits → don't open up
    const flag = await redis.get('killswitch:free-models');
    if (onValue(flag)) return `killswitch:free-models=${String(flag)}`;
    return null;
}

// GET /api/chat?status=free — read-only check of the free path (no counters, no model call).
export async function freeModelStatus() {
    try {
        const reason = await offReason(freeRedis());
        return { open: !reason, reason: reason || null, perIpDaily: PER_IP_DAILY, globalDaily: GLOBAL_DAILY };
    } catch (e) {
        console.warn('[FREE-MODELS] status check failed:', e.message);
        return { open: false, reason: 'redis error' };
    }
}

// ── ONE GATE PER MODEL CALL (Dec 27, 2026) ────────────────────────────────────
// The same rule /api/chat applies, for every other route that calls a chat model
// (/api/chat-search, /api/chat-voice, /api/analyze):
//   - free Gemma 4  → killswitch:free-models + the free per-IP / daily limits
//   - any other model → KILL_SWITCH env + the main kill switch (killswitch:global,
//     killswitch:<endpoint>, CHAT_OFF, ENDPOINT_KILL_ALL). Admin passes the Redis/flag
//     checks, as in /api/chat. Pass modelKey null for a route that always uses a paid model.
// The account requirement for paid models stays in each route (checkUsageLimit / gate).
export async function checkModelAccess(req, modelKey, isAdmin = false, endpoint = 'chat') {
    if (modelKey && isFreePublicModel(modelKey)) return checkFreeModelAccess(req, isAdmin);
    if (process.env.KILL_SWITCH === 'on') {
        return { ok: false, status: 503, body: { error: 'service_unavailable', message: 'Service temporarily unavailable.' } };
    }
    return checkKillSwitch(endpoint, isAdmin);
}

// Returns { ok: true } to proceed, or { ok: false, status, body } to short-circuit.
// Dec 27, 2026: the admin account (lib/auth.js isAdminRequest) skips all of it — the off
// switches, the VPN check and the per-IP / daily counts — as it already passes the main
// kill switch. Everyone else is checked exactly as before.
export async function checkFreeModelAccess(req, isAdmin = false) {
    if (isAdmin) return { ok: true };
    const off = (reason, detail = '') => {
        console.warn(`[FREE-MODELS] paused: ${reason} ${detail}`);   // warn, so it shows in Vercel's default log view
        return { ok: false, status: 503, body: { error: 'service_unavailable', reason, message: 'The free models are paused right now. Please check back soon.' } };
    };
    const ip  = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
    const day = new Date().toISOString().slice(0, 10);
    try {
        const redis  = freeRedis();
        const reason = await offReason(redis);
        if (reason) return off(reason);

        // Same datacenter / VPN / proxy check that account sign-up uses (cached 7 days per IP,
        // fails open). Paid models get it through sign-up; the free path has no sign-up, so it runs here.
        const rep = await checkSignupIp(ip);
        if (rep.blocked) {
            console.warn(`[FREE-MODELS] blocked ip=${ip} reason=${rep.reason}`);
            return { ok: false, status: 403, body: { error: 'vpn_blocked', message: 'The free models are not available over a VPN or proxy. Please turn it off and try again.' } };
        }

        const ipKey     = `free-models:ip:${ip}:${day}`;
        const globalKey = `free-models:global:${day}`;
        const [ipCount, globalCount] = await Promise.all([redis.incr(ipKey), redis.incr(globalKey)]);
        if (ipCount === 1)     await redis.expire(ipKey, 86400);
        if (globalCount === 1) await redis.expire(globalKey, 86400);

        if (ipCount > PER_IP_DAILY) return busy(`You've used today's ${PER_IP_DAILY} free messages. Come back tomorrow, or create a free account for more models.`);
        if (globalCount > GLOBAL_DAILY) return busy('The free models are busy for today. Please try again tomorrow.');
    } catch (e) {
        // Fail closed: if the limits can't be checked, the free path stays shut.
        return off('redis error', e.message);
    }
    return { ok: true };
}
