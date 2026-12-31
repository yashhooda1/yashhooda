// lib/concurrency.js
// ══════════════════════════════════════════════════════════════════════════════
// TRAFFIC ISOLATION — in-flight (concurrency) limits per lane (Dec 31, 2026)
//
// Rate limits count requests over time; this caps how many run AT ONCE, so a flood
// of slow model calls can't take every slot. Two lanes are kept apart:
//   interactive — people chatting on yashhooda.ai (/api/chat)
//   agent       — automated callers with an API key (/api/watch op=chat, hk_live_ keys)
// Each lane has a cap per identity (account, IP or key) and a cap for the whole lane,
// so agents filling their lane never use the slots people need, and the other way round.
//
// Slots live in two Redis sorted sets per request (lane + identity), added and
// checked in one Lua script so every Vercel instance shares the count. A slot is
// freed when the response closes; one that's never freed (a crashed instance)
// drops out after SLOT_TTL_MS. Admin is never counted. Fails open if Redis is down.
//
// Tune without code changes (Vercel env, then redeploy):
//   HOODA_INTERACTIVE_PER_ID (default 4)   HOODA_INTERACTIVE_MAX (default 200)
//   HOODA_AGENT_PER_KEY      (default 2)   HOODA_AGENT_MAX       (default 20)
// ══════════════════════════════════════════════════════════════════════════════

import { randomBytes } from 'crypto';
import { Redis } from '@upstash/redis';

let redis = null;
function getRedis() {
    if (redis) return redis;
    if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) return null;
    redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
    return redis;
}
let clock = () => Date.now();
export function __setConcurrencyRedisForTests(r) { redis = r; }
export function __setConcurrencyClockForTests(fn) { clock = fn || (() => Date.now()); }

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export function laneLimits(env = process.env) {
    return {
        interactive: { perId: num(env.HOODA_INTERACTIVE_PER_ID, 4), max: num(env.HOODA_INTERACTIVE_MAX, 200), retryAfter: 2 },
        agent:       { perId: num(env.HOODA_AGENT_PER_KEY, 2),      max: num(env.HOODA_AGENT_MAX, 20),        retryAfter: 5 },
    };
}

// A slot older than this is treated as finished (chat's maxDuration is 60 s).
export const SLOT_TTL_MS = 90_000;

// KEYS: lane set, identity set   ARGV: nowMs, ttlMs, laneMax, perIdMax, slotId
// Returns 1 (slot taken), -1 (identity at its cap) or -2 (lane full).
export const ACQUIRE_LUA = `
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - ttl)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - ttl)
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[4]) then return -1 end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return -2 end
redis.call('ZADD', KEYS[1], now, ARGV[5])
redis.call('ZADD', KEYS[2], now, ARGV[5])
redis.call('PEXPIRE', KEYS[1], ttl * 2)
redis.call('PEXPIRE', KEYS[2], ttl * 2)
return 1
`;

const MESSAGES = {
    interactive: {
        '-1': 'You have a few replies still on the way. Please wait for them to finish.',
        '-2': 'HoodaAgents is very busy right now. Please try again in a moment.',
    },
    agent: {
        '-1': 'This API key already has the most requests running at once. Wait for one to finish.',
        '-2': 'The agent API is busy right now. Try again shortly.',
    },
};

// Takes a slot for this request, or says why not.
// Returns { ok: true, release } or { ok: false, status: 429, retryAfter, body }.
// Pass res to have the slot freed automatically when the response closes.
export async function acquireSlot(lane, identityKey, res, env = process.env) {
    const lim = laneLimits(env)[lane];
    const noop = { ok: true, release: async () => {} };
    if (!lim || !identityKey) return noop;
    const r = getRedis();
    if (!r) return noop;

    const laneKey = `cc:${lane}`;
    const idKey   = `cc:${lane}:${identityKey}`;
    const slotId  = randomBytes(8).toString('hex');
    try {
        const got = Number(await r.eval(ACQUIRE_LUA, [laneKey, idKey], [clock(), SLOT_TTL_MS, lim.max, lim.perId, slotId].map(String)));
        if (got === -1 || got === -2) {   // anything else (an odd reply) fails open
            const reason = got === -1 ? 'per_identity' : 'lane_full';
            console.warn(`[CONCURRENCY] ${lane} ${reason} id=${identityKey}`);
            if (res?.setHeader) res.setHeader('Retry-After', String(lim.retryAfter));
            return {
                ok: false, status: 429, retryAfter: lim.retryAfter,
                body: { error: 'too_many_in_flight', reason, message: MESSAGES[lane][String(got)], retryAfter: lim.retryAfter },
            };
        }
    } catch (err) {
        console.warn('[CONCURRENCY] Redis error (fail open):', err.message);
        return noop;
    }

    let done = false;
    const release = async () => {
        if (done) return;
        done = true;
        try { await Promise.all([r.zrem(laneKey, slotId), r.zrem(idKey, slotId)]); }
        catch { /* the slot drops out after SLOT_TTL_MS anyway */ }
    };
    if (res && typeof res.once === 'function') {
        res.once('close', release);
        res.once('finish', release);
    }
    return { ok: true, release };
}
