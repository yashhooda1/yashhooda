// lib/rateLimit.js
// ══════════════════════════════════════════════════════════════════════════════
// RATE LIMITER — per-identity token bucket + hour window + global daily cap + auto-ban
//
// Dec 31, 2026 (heavy traffic from users and AI agents):
//   • Identity-based: a signed-in request is limited by its account, not its IP, so
//     people sharing one IP (office, campus, mobile carrier) don't use up each other's
//     limits. Visitors with no account are still limited by IP, exactly as before.
//     Signed-in traffic also has a looser per-IP backstop (IP_BACKSTOP x the limits),
//     so many accounts on one IP can't multiply their way past it.
//   • Token bucket: the per-minute limit is now a bucket of maxPerMinute tokens that
//     refills smoothly (one token every 60/maxPerMinute seconds). Short bursts up to
//     the bucket size pass; a fixed minute window let 2x through at a minute boundary.
//   • Atomic + shared: all counters and the bucket update in ONE Redis Lua script, so
//     every Vercel instance sees the same state and a counter can never be left
//     without its expiry. If the script can't run, the old fixed-window counters are
//     used instead, so the limits never silently switch off.
//   • 429s carry Retry-After (and retryAfter in the body) with the real wait.
// Unchanged: the 1h → 24h → 7d → 30d velocity auto-ban (>30 in 5 min), IP bans,
// the per-endpoint global daily cap, admin exemption, fail-open if Redis is down.
// ══════════════════════════════════════════════════════════════════════════════

import { createHash } from 'crypto';
import { Redis } from '@upstash/redis';
import { isAdminRequest, getAuthUser } from './auth.js';
// Dec 30, 2026: an auto-ban flags the IP and shows the visitor a notice with the terms reminder.
import { noticeViolation } from './violationNotice.js';

let redis = new Redis({
    url:   process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
});
let clock = () => Date.now();
export function __setRateLimitRedisForTests(r) { redis = r; }
export function __setRateLimitClockForTests(fn) { clock = fn || (() => Date.now()); }

const ADMIN_NOT_EXEMPT = new Set(['auth-login', 'auth-signup', 'auth-forgot', 'auth-reset', 'admin-verify']);

// Signed-in traffic from one IP may use this many times the per-account limits in total.
export const IP_BACKSTOP = 5;
const VELOCITY_MAX = 30;   // requests per 5 minutes before an auto-ban (unchanged)

export function clientIp(req) {
    return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
}

// Who a request counts against: the signed-in account (by a hash of its email, so no
// address sits in Redis key names) or, with no account, the IP.
export function clientIdentity(req, user) {
    if (user === undefined) { try { user = getAuthUser(req); } catch { user = null; } }
    const email = typeof user?.email === 'string' ? user.email.toLowerCase().trim() : '';
    if (email) return { kind: 'user', key: `u:${createHash('sha256').update(email).digest('hex').slice(0, 32)}`, email };
    const ip = clientIp(req);
    return { kind: 'ip', key: `ip:${ip}`, ip };
}

// One atomic step for every limit on a request.
// KEYS:  buckets..., counters...
// ARGV:  nowMs, nBuckets, nCounters, (capacity, msPerToken) per bucket, ttlSeconds per counter
// Counters: INCR, with the expiry set when new or found missing.
// Buckets: refill by elapsed time; the request passes only if EVERY bucket has a token,
// and then takes one from each. Returns { allowed (1/0), waitMs, count per counter }.
export const LIMIT_LUA = `
local now = tonumber(ARGV[1])
local nb = tonumber(ARGV[2])
local nc = tonumber(ARGV[3])
local counts = {}
for i = 1, nc do
  local k = KEYS[nb + i]
  local n = redis.call('INCR', k)
  if n == 1 or redis.call('TTL', k) < 0 then redis.call('EXPIRE', k, tonumber(ARGV[3 + 2 * nb + i])) end
  counts[i] = n
end
local allowed = 1
local wait = 0
local state = {}
for i = 1, nb do
  local cap = tonumber(ARGV[2 + 2 * i])
  local per = tonumber(ARGV[3 + 2 * i])
  local b = redis.call('HMGET', KEYS[i], 't', 'ts')
  local tokens = tonumber(b[1])
  local ts = tonumber(b[2])
  if tokens == nil or ts == nil then tokens = cap; ts = now end
  if now > ts then tokens = math.min(cap, tokens + (now - ts) / per); ts = now end
  if tokens < 1 then
    allowed = 0
    local w = math.ceil((1 - tokens) * per)
    if w > wait then wait = w end
  end
  state[i] = { cap, per, tokens, ts }
end
for i = 1, nb do
  local s = state[i]
  local left = s[3]
  if allowed == 1 then left = left - 1 end
  redis.call('HSET', KEYS[i], 't', tostring(left), 'ts', tostring(s[4]))
  redis.call('PEXPIRE', KEYS[i], math.ceil(s[1] * s[2]) + 60000)
end
local out = { allowed, wait }
for i = 1, nc do out[2 + i] = counts[i] end
return out
`;

const msPerToken = (perMinute) => Math.max(1, Math.ceil(60000 / Math.max(1, perMinute)));

function tooMany(res, seconds, error) {
    const s = Math.max(1, Math.ceil(seconds));
    res.setHeader('Retry-After', String(s));
    res.status(429).json({ error, retryAfter: s });
    return false;
}

// The pre-Dec 31 fixed windows, used only if the Lua script itself can't run.
async function legacyCounts(counters, minuteKey, maxPerMinute, nowMs) {
    const keys   = [minuteKey, ...counters.map(c => c.key)];
    const ttls   = [60, ...counters.map(c => c.ttl)];
    const counts = await Promise.all(keys.map(k => redis.incr(k)));
    await Promise.all(counts.map((n, i) => (n === 1 ? redis.expire(keys[i], ttls[i]) : null)));
    const [minCount, ...rest] = counts;
    return { allowed: minCount <= maxPerMinute ? 1 : 0, waitMs: 60000 - (nowMs % 60000), counts: rest };
}

export async function rateLimit(req, res, options = {}) {
    const {
        maxPerMinute   = 5,
        maxPerHour     = 20,
        maxDailyGlobal = 200,
        endpoint       = 'api',
    } = options;

    // ── STEP 0: Admin is never rate limited, counted or auto-banned (Dec 27, 2026) ──
    // Except on the sign-in and password endpoints, where the limit protects the account itself.
    if (!ADMIN_NOT_EXEMPT.has(endpoint) && isAdminRequest(req)) return true;

    const ip       = clientIp(req);
    const who      = clientIdentity(req);
    const signedIn = who.kind === 'user';

    // ── STEP 1: Check existing bans ────────────────────────────────────────
    // The IP ban always applies (as before). A signed-in request also checks its account's ban.
    try {
        const banKeys = signedIn ? [`banned:${ip}`, `banned:id:${who.key}`] : [`banned:${ip}`];
        const bans    = await redis.mget(...banKeys);
        if ((bans || []).some(Boolean)) {
            res.status(403).json({ error: 'Forbidden.' });
            return false;
        }
    } catch { /* Redis down — fail open, don't block legit users */ }

    const nowMs     = clock();
    const now       = new Date(nowMs);
    const dateKey   = now.toISOString().slice(0, 10);
    const hourKey   = now.toISOString().slice(0, 13);
    const minuteKey = now.toISOString().slice(0, 16);

    // Visitors with no account keep their pre-Dec 31 key names (who.key is `ip:<ip>`).
    const velKey    = signedIn ? `vel:${endpoint}:${who.key}` : `vel:${endpoint}:${ip}`;
    const buckets   = [{ key: `tb:${endpoint}:${who.key}`, cap: maxPerMinute, per: msPerToken(maxPerMinute) }];
    const counters  = [
        { kind: 'hour',     key: `rl:${endpoint}:${who.key}:hr:${hourKey}`, ttl: 3600,  max: maxPerHour },
        { kind: 'day',      key: `rl:${endpoint}:global:${dateKey}`,        ttl: 86400, max: maxDailyGlobal },
        { kind: 'velocity', key: velKey,                                    ttl: 300 },
    ];
    if (signedIn) {
        // Backstop for many accounts on one IP: IP_BACKSTOP x the per-account limits.
        buckets.push({ key: `tb:${endpoint}:ip:${ip}`, cap: maxPerMinute * IP_BACKSTOP, per: msPerToken(maxPerMinute * IP_BACKSTOP) });
        counters.push({ kind: 'hour', key: `rl:${endpoint}:ip:${ip}:hr:${hourKey}`, ttl: 3600, max: maxPerHour * IP_BACKSTOP });
    }

    try {
        // ── STEP 2: One atomic update of every bucket and counter ─────────
        let r;
        try {
            const out = await redis.eval(
                LIMIT_LUA,
                [...buckets.map(b => b.key), ...counters.map(c => c.key)],
                [nowMs, buckets.length, counters.length, ...buckets.flatMap(b => [b.cap, b.per]), ...counters.map(c => c.ttl)].map(String),
            );
            const [allowed, waitMs, ...counts] = out.map(Number);
            r = { allowed, waitMs, counts };
        } catch (err) {
            console.warn('[RATE-LIMIT] Lua script failed, using fixed windows:', err.message);
            r = await legacyCounts(counters, `rl:${endpoint}:${who.key}:min:${minuteKey}`, maxPerMinute, nowMs);
        }
        counters.forEach((c, i) => { c.count = r.counts[i]; });
        const velCount = counters.find(c => c.kind === 'velocity').count;

        // ── STEP 3: Auto-ban on velocity abuse (>30 req in 5 min) ─────────
        // A signed-in account is banned by account, so others on its IP aren't caught by it.
        if (velCount > VELOCITY_MAX) {
            // Escalating bans: 1h → 24h → 7d → 30d
            const banKey  = signedIn ? `ban_count:id:${who.key}` : `ban_count:${ip}`;
            const banHits = await redis.incr(banKey);
            if (banHits === 1) await redis.expire(banKey, 60 * 60 * 24 * 30);

            const banTtl =
                banHits >= 4 ? 60 * 60 * 24 * 30   // 30 days
              : banHits === 3 ? 60 * 60 * 24 * 7    // 7 days
              : banHits === 2 ? 60 * 60 * 24         // 24 hours
              :                 60 * 60;              // 1 hour

            await redis.set(signedIn ? `banned:id:${who.key}` : `banned:${ip}`, banHits.toString(), { ex: banTtl });
            console.warn(`[RATE-LIMIT] Auto-banned ${signedIn ? who.key : ip} (offense #${banHits}, TTL ${banTtl}s)`);
            // A signed-in account gets the notice by email; with only an IP it's shown on screen.
            const identity = signedIn ? { type: 'email', value: who.email } : { type: 'ip', value: ip };
            const notice = await noticeViolation({ identity, ip, category: 'rate_abuse', action: 'rate_ban', banSeconds: banTtl, surface: endpoint });
            res.status(403).json({ error: 'Forbidden.', ...(notice.onScreen ? { message: notice.onScreen } : {}) });
            return false;
        }

        // ── STEP 4: Standard rate checks (429 + Retry-After with the real wait) ──
        if (!r.allowed) return tooMany(res, r.waitMs / 1000, 'Too many requests. Slow down.');
        if (counters.some(c => c.kind === 'hour' && c.count > c.max)) {
            return tooMany(res, 3600 - Math.floor((nowMs % 3600000) / 1000), 'Hourly limit reached.');
        }
        if (counters.find(c => c.kind === 'day').count > maxDailyGlobal) {
            return tooMany(res, 86400 - Math.floor((nowMs % 86400000) / 1000), 'Daily global limit reached.');
        }

    } catch (err) {
        console.warn('[RATE-LIMIT] Redis error (fail open):', err.message);
        // Fail open — don't block legitimate users if Redis is down
    }

    return true;
}
