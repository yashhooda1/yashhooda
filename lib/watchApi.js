// lib/watchApi.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// HOODAAGENTS WATCH API — API keys, device pairing, per-key limits (Dec 2026)
//
// The Apple Watch app can't use the site's gateway: watchOS sends no Origin
// header and can't run the browser requestToken handshake. So the Watch gets
// its own credential — a revocable HoodaAgents API key (hk_live_…) tied to a
// site account — and its own limits on top of the account's monthly quota.
//
// Redis layout (all under Upstash, same instance as the rest of the site):
//   apikey:<sha256>             hash  { id, email, name, created, lastUsed, revoked }
//   apikeys:email:<email>       set   of key hashes for that account
//   watchpair:user:<CODE>       json  { devHash, status, email?, name? }      TTL 10 min
//   watchpair:dev:<sha256>      json  { userCode, status, rawKey? }           TTL 10 min
//   wl:min:<hash>:<YYYY-MM-DDTHH:MM>   counter  TTL 60s
//   wl:day:<hash>:<YYYY-MM-DD>         counter  TTL 26h
//   watch:spend:<YYYY-MM>              micro-USD spent by all watch keys this month
//
// Only the SHA-256 of a key is stored. The raw key exists once: in the pairing
// record for at most 10 minutes, deleted the moment the Watch collects it.
// ══════════════════════════════════════════════════════════════════════════════
import { createHash, randomBytes } from 'crypto';
import { Redis } from '@upstash/redis';
import { isAdminEmail } from './auth.js';
import { isPremiumByEmail } from './usageLimit.js';

let _redis = null;
export function watchRedis() {
    if (_redis) return _redis;
    _redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
    return _redis;
}
// Tests inject an in-memory stand-in.
export function __setRedisForTests(r) { _redis = r; }

// ── LIMITS ────────────────────────────────────────────────────────────────────
// Free keys also count against the account's 20 messages/month (checked in the route).
export const WATCH_LIMITS = {
    free:    { perMinute: 3,        perDay: 10,       maxOutputTokens: 250 },
    premium: { perMinute: 15,       perDay: 300,      maxOutputTokens: 500 },
    admin:   { perMinute: Infinity, perDay: Infinity, maxOutputTokens: 1000 },
};
export const MAX_KEYS_PER_ACCOUNT = 5;
export const MAX_MESSAGE_CHARS    = 1000;
const PAIR_TTL = 600;   // 10 minutes

export function monthlyBudgetMicros() {
    const usd = parseFloat(process.env.WATCH_MONTHLY_BUDGET_USD || '25');
    return Math.round((Number.isFinite(usd) && usd > 0 ? usd : 25) * 1e6);
}

// ── HELPERS ───────────────────────────────────────────────────────────────────
export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');
const normEmail = (e) => String(e || '').toLowerCase().trim();
const parse = (v) => { if (v == null) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };

// No 0/O/1/I/L — the code is read off a 49 mm screen and typed on a phone.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newUserCode() {
    const bytes = randomBytes(8);
    let s = '';
    for (let i = 0; i < 8; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export function normalizeUserCode(code) {
    const s = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : null;
}

export function newRawKey() { return `hk_live_${randomBytes(24).toString('base64url')}`; }
export function looksLikeKey(k) { return typeof k === 'string' && /^hk_live_[A-Za-z0-9_-]{32}$/.test(k); }

export function bearerKey(req) {
    const h = req.headers?.authorization || '';
    return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

export async function planFor(email) {
    if (isAdminEmail(email)) return 'admin';
    return (await isPremiumByEmail(email)) ? 'premium' : 'free';
}

// ── KEYS ──────────────────────────────────────────────────────────────────────
export async function createKey(email, name = 'Apple Watch') {
    const r = watchRedis();
    email = normEmail(email);
    const existing = await r.smembers(`apikeys:email:${email}`) || [];
    let active = 0;
    for (const h of existing) {
        const k = await r.hgetall(`apikey:${h}`);
        if (k && String(k.revoked) !== '1') active++;
    }
    if (active >= MAX_KEYS_PER_ACCOUNT) return { ok: false, error: 'key_limit', message: `Revoke a key first — accounts can have ${MAX_KEYS_PER_ACCOUNT} active keys.` };

    const raw  = newRawKey();
    const hash = sha256(raw);
    const id   = hash.slice(0, 12);   // public handle for list/revoke; never the key itself
    await r.hset(`apikey:${hash}`, {
        id, email, name: String(name).slice(0, 40), created: Date.now(), lastUsed: 0, revoked: 0,
    });
    await r.sadd(`apikeys:email:${email}`, hash);
    return { ok: true, raw, id };
}

// Returns the key record (with .hash) or null for unknown / revoked / malformed keys.
export async function resolveKey(raw) {
    if (!looksLikeKey(raw)) return null;
    const hash = sha256(raw);
    const rec  = await watchRedis().hgetall(`apikey:${hash}`);
    if (!rec || !rec.email || String(rec.revoked) === '1') return null;
    return { ...rec, hash };
}

export async function touchKey(hash) {
    try { await watchRedis().hset(`apikey:${hash}`, { lastUsed: Date.now() }); } catch { /* non-fatal */ }
}

export async function listKeys(email) {
    const r = watchRedis();
    const hashes = await r.smembers(`apikeys:email:${normEmail(email)}`) || [];
    const out = [];
    for (const h of hashes) {
        const k = await r.hgetall(`apikey:${h}`);
        if (!k || String(k.revoked) === '1') continue;
        out.push({ id: k.id, name: k.name, created: Number(k.created) || 0, lastUsed: Number(k.lastUsed) || 0 });
    }
    return out.sort((a, b) => b.created - a.created);
}

export async function revokeKey(email, id) {
    const r = watchRedis();
    email = normEmail(email);
    const hashes = await r.smembers(`apikeys:email:${email}`) || [];
    const hash = hashes.find(h => h.slice(0, 12) === id);
    if (!hash) return false;
    await r.hset(`apikey:${hash}`, { revoked: 1 });
    await r.srem(`apikeys:email:${email}`, hash);
    return true;
}

// ── DEVICE PAIRING (OAuth device-code style) ──────────────────────────────────
// 1. Watch → startPairing(): gets userCode (shown on screen) + deviceCode (secret, kept on Watch)
// 2. Signed-in user enters userCode at yashhooda.ai/#watch → approvePairing()
// 3. Watch polls pollPairing(deviceCode) and receives the raw key exactly once.
export async function startPairing() {
    const r = watchRedis();
    const deviceCode = randomBytes(32).toString('base64url');
    const devHash    = sha256(deviceCode);
    let userCode;
    for (let i = 0; i < 5; i++) {
        const c = newUserCode();
        const ok = await r.set(`watchpair:user:${c}`, JSON.stringify({ devHash, status: 'pending' }), { nx: true, ex: PAIR_TTL });
        if (ok) { userCode = c; break; }
    }
    if (!userCode) throw new Error('could not allocate pairing code');
    await r.set(`watchpair:dev:${devHash}`, JSON.stringify({ userCode, status: 'pending' }), { ex: PAIR_TTL });
    return { userCode, deviceCode, expiresIn: PAIR_TTL, interval: 5 };
}

export async function approvePairing(email, userCodeInput, name) {
    const r = watchRedis();
    const userCode = normalizeUserCode(userCodeInput);
    if (!userCode) return { ok: false, status: 400, error: 'bad_code', message: 'Enter the 8-character code shown on your Watch.' };
    const pair = parse(await r.get(`watchpair:user:${userCode}`));
    if (!pair) return { ok: false, status: 404, error: 'code_not_found', message: 'That code expired or does not exist. Start pairing again on the Watch.' };
    if (pair.status !== 'pending') return { ok: false, status: 409, error: 'already_used', message: 'That code was already used.' };

    const created = await createKey(email, name || 'Apple Watch');
    if (!created.ok) return { ok: false, status: 409, error: created.error, message: created.message };

    await r.set(`watchpair:user:${userCode}`, JSON.stringify({ ...pair, status: 'approved' }), { ex: PAIR_TTL });
    await r.set(`watchpair:dev:${pair.devHash}`, JSON.stringify({ userCode, status: 'approved', rawKey: created.raw }), { ex: PAIR_TTL });
    return { ok: true, id: created.id };
}

export async function pollPairing(deviceCode) {
    if (typeof deviceCode !== 'string' || deviceCode.length < 32) return { status: 'invalid' };
    const r = watchRedis();
    const devHash = sha256(deviceCode);
    const rec = parse(await r.get(`watchpair:dev:${devHash}`));
    if (!rec) return { status: 'expired' };
    if (rec.status !== 'approved' || !rec.rawKey) return { status: 'pending' };
    // Hand the key over once, then forget it.
    await r.del(`watchpair:dev:${devHash}`);
    await r.del(`watchpair:user:${rec.userCode}`);
    return { status: 'approved', apiKey: rec.rawKey };
}

// ── LIMITS ────────────────────────────────────────────────────────────────────
// Counts this request against the key's minute + day windows and the global
// monthly budget. Returns { ok, status?, error?, retryAfter?, remainingToday, limits }.
export async function checkWatchLimits(hash, plan, now = new Date()) {
    const r = watchRedis();
    const limits  = WATCH_LIMITS[plan] || WATCH_LIMITS.free;
    const iso     = now.toISOString();
    const minKey  = `wl:min:${hash}:${iso.slice(0, 16)}`;
    const dayKey  = `wl:day:${hash}:${iso.slice(0, 10)}`;

    if (plan !== 'admin') {
        const spent = parseInt(await r.get(`watch:spend:${iso.slice(0, 7)}`) || '0', 10);
        if (spent >= monthlyBudgetMicros()) {
            return { ok: false, status: 503, error: 'watch_budget_exhausted', message: 'The Watch API has hit its monthly budget. It resets on the 1st.', retryAfter: secondsToMonthEnd(now), limits };
        }
    }

    const [minCount, dayCount] = await Promise.all([r.incr(minKey), r.incr(dayKey)]);
    if (minCount === 1) await r.expire(minKey, 60);
    if (dayCount === 1) await r.expire(dayKey, 60 * 60 * 26);

    const remainingToday = limits.perDay === Infinity ? null : Math.max(0, limits.perDay - dayCount);
    if (minCount > limits.perMinute) {
        return { ok: false, status: 429, error: 'rate_limited', message: 'Slow down — try again in a minute.', retryAfter: 60 - now.getUTCSeconds(), remainingToday, limits };
    }
    if (dayCount > limits.perDay) {
        return { ok: false, status: 429, error: 'daily_limit', message: 'Daily Watch limit reached. It resets at midnight UTC.', retryAfter: secondsToDayEnd(now), remainingToday: 0, limits };
    }
    return { ok: true, remainingToday, limits };
}

export async function peekWatchUsage(hash, plan, now = new Date()) {
    const limits = WATCH_LIMITS[plan] || WATCH_LIMITS.free;
    const used = parseInt(await watchRedis().get(`wl:day:${hash}:${now.toISOString().slice(0, 10)}`) || '0', 10);
    return { usedToday: used, remainingToday: limits.perDay === Infinity ? null : Math.max(0, limits.perDay - used), limits };
}

// Rough cost from token usage. Defaults are Haiku 4.5 list prices ($1 / $5 per MTok);
// override with WATCH_COST_IN_PER_MTOK / WATCH_COST_OUT_PER_MTOK if FAST_MODEL changes.
export async function recordSpend(usage, now = new Date()) {
    if (!usage) return;
    const inRate  = parseFloat(process.env.WATCH_COST_IN_PER_MTOK  || '1');
    const outRate = parseFloat(process.env.WATCH_COST_OUT_PER_MTOK || '5');
    const micros = Math.ceil((usage.input_tokens || 0) * inRate + (usage.output_tokens || 0) * outRate);
    if (micros <= 0) return;
    const key = `watch:spend:${now.toISOString().slice(0, 7)}`;
    try {
        const total = await watchRedis().incrby(key, micros);
        if (total === micros) await watchRedis().expire(key, 60 * 60 * 24 * 40);
    } catch { /* non-fatal */ }
}

export function secondsToDayEnd(now) {
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return Math.ceil((end - now.getTime()) / 1000);
}
function secondsToMonthEnd(now) {
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    return Math.ceil((end - now.getTime()) / 1000);
}

