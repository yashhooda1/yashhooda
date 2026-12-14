// lib/killSwitch.js
// ══════════════════════════════════════════════════════════════════════════════
// ADMIN-BYPASSABLE KILL SWITCH
// One place to disable expensive endpoints (code-agent, code) WITHOUT a redeploy.
//
// Two layers, checked in order:
//   1. Redis flag  — flip live from Upstash console, no deploy needed (preferred)
//   2. Env var     — set in Vercel dashboard (triggers a redeploy)
//
// Admin (correct ADMIN_PASSWORD) ALWAYS bypasses, even when the switch is on.
//
// USAGE in an endpoint:
//   import { checkKillSwitch } from '../lib/killSwitch.js';
//   const isAdminReq = adminPassword && adminPassword === process.env.ADMIN_PASSWORD;
//   const ks = await checkKillSwitch('code-agent', isAdminReq);
//   if (!ks.ok) return res.status(ks.status).json(ks.body);
//
// TO DISABLE an endpoint live (no deploy):
//   Upstash console →  SET killswitch:code-agent on
//   Re-enable       →  DEL killswitch:code-agent   (or SET ... off)
//
// TO DISABLE everything at once:
//   SET killswitch:global on
// ══════════════════════════════════════════════════════════════════════════════

import { Redis } from '@upstash/redis';

const redis = new Redis({
    url:   process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

// Map endpoint name → the env var that also disables it (redeploy-based fallback).
const ENV_FLAGS = {
    'code-agent': 'CODE_AGENT_OFF',
    'chat':       'CHAT_OFF',
    'fit-check':  'FIT_CHECK_OFF',
    'navigate':   'NAVIGATE_OFF',
    'preflight-brief': 'PREFLIGHT_OFF',
    'docshield':  'DOCSHIELD_OFF',
    'watch':      'WATCH_OFF',
};

// Endpoints whose public path calls no paid model. The global switch (a cost
// control) leaves them up in a degraded mode: the endpoint skips its model step
// when ks.degraded is set. Their own killswitch:<endpoint> flag still stops them.
// docshield is a deterministic in-process scanner with no model call at all, so
// degraded mode changes nothing for it.
const GLOBAL_EXEMPT = new Set(['preflight-brief', 'docshield']);

function onValue(v) {
    const s = String(v || '').toLowerCase();
    return s === 'on' || s === 'true' || s === '1';
}

function envSaysOff(endpoint) {
    return onValue(process.env[ENV_FLAGS[endpoint]]) ||
           (!GLOBAL_EXEMPT.has(endpoint) && onValue(process.env.ENDPOINT_KILL_ALL));
}

function isOnValue(v) {
    if (v === null || v === undefined) return false;
    const s = String(v).toLowerCase();
    return s === 'on' || s === 'true' || s === '1' || s === 'banned';
}

// ── MAIN CHECK ────────────────────────────────────────────────────────────────
// Returns { ok: true } to proceed, or { ok: false, status, body } to short-circuit.
export async function checkKillSwitch(endpoint, isAdmin = false) {
    // Admin always passes — they can keep using the endpoint while it's killed for everyone else.
    if (isAdmin) return { ok: true };

    const exempt = GLOBAL_EXEMPT.has(endpoint);
    let degraded = exempt && onValue(process.env.ENDPOINT_KILL_ALL);

    // 1. Redis live flags (no redeploy needed).
    try {
        const [globalFlag, endpointFlag] = await Promise.all([
            redis.get('killswitch:global'),
            redis.get(`killswitch:${endpoint}`),
        ]);
        if (exempt && isOnValue(globalFlag)) degraded = true;
        if ((!exempt && isOnValue(globalFlag)) || isOnValue(endpointFlag)) {
            return {
                ok: false,
                status: 503,
                body: {
                    error:   'service_unavailable',
                    message: 'This feature is temporarily disabled for maintenance. Please check back soon.',
                },
            };
        }
    } catch (e) {
        // If Redis is unreachable, fall through to env check — don't fail open silently.
        console.error('[KILL-SWITCH] redis check failed:', e.message);
    }

    // 2. Env var fallback (redeploy-based).
    if (envSaysOff(endpoint)) {
        return {
            ok: false,
            status: 503,
            body: {
                error:   'service_unavailable',
                message: 'This feature is temporarily disabled. Please check back soon.',
            },
        };
    }

    return degraded ? { ok: true, degraded: true } : { ok: true };
}

// ── Optional helpers to flip the switch from an admin endpoint ────────────────
export async function setKillSwitch(endpoint, on) {
    const key = endpoint === 'global' ? 'killswitch:global' : `killswitch:${endpoint}`;
    if (on) await redis.set(key, 'on');
    else    await redis.del(key);
    return { endpoint, on: !!on };
}

export async function getKillSwitchState() {
    try {
        const keys = ['killswitch:global', 'killswitch:code-agent', 'killswitch:chat'];
        const vals = await Promise.all(keys.map(k => redis.get(k)));
        return {
            global:        isOnValue(vals[0]),
            'code-agent':  isOnValue(vals[1]),
            'chat':        isOnValue(vals[2]),
        };
    } catch {
        return null;
    }
}
