// tests/rate-limit.test.js — HoodaAgents heavy-traffic protections (run: npm run test:ratelimit)
// Covers lib/rateLimit.js (identity limits, token bucket, IP backstop, auto-bans, Retry-After),
// lib/concurrency.js (in-flight caps, interactive vs agent lanes) and js/fetch-backoff.js.
// Redis is an in-memory stand-in whose eval() runs JS copies of the two Lua scripts
// (the Lua itself was checked against a real redis-server when written). No network.
process.env.UPSTASH_REDIS_REST_URL   = 'http://127.0.0.1:9';
process.env.UPSTASH_REDIS_REST_TOKEN = 'test';
process.env.JWT_SECRET               = 'test-secret';

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import jwt from 'jsonwebtoken';

// Shared libs (violation notices) talk to Upstash over fetch: answer with empty results.
globalThis.fetch = async (url) => {
    if (String(url).startsWith(process.env.UPSTASH_REDIS_REST_URL)) {
        return new Response(JSON.stringify({ result: null }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`network disabled in tests: ${url}`);
};

const rl = await import('../lib/rateLimit.js');
const cc = await import('../lib/concurrency.js');
const notice = await import('../lib/violationNotice.js');
notice._setSendForTests(async () => true);
await import('../js/fetch-backoff.js');
const { fetchWithBackoff, backoffDelayMs } = globalThis;

// ── in-memory Redis with the two scripts ─────────────────────────────────────
class MemRedis {
    constructor() { this.kv = new Map(); this.h = new Map(); this.z = new Map(); this.failEval = false; }
    async get(k) { return this.kv.has(k) ? this.kv.get(k) : null; }
    async mget(...ks) { return ks.map(k => (this.kv.has(k) ? this.kv.get(k) : null)); }
    async set(k, v) { this.kv.set(k, String(v)); return 'OK'; }
    async incr(k) { const v = parseInt(this.kv.get(k) || '0', 10) + 1; this.kv.set(k, String(v)); return v; }
    async expire() { return 1; }
    async zrem(k, m) { this.z.get(k)?.delete(m); return 1; }
    async eval(script, keys, args) {
        if (this.failEval) throw new Error('ERR unknown command');
        if (script === rl.LIMIT_LUA) return this.limit(keys, args.map(Number));
        if (script === cc.ACQUIRE_LUA) return this.acquire(keys, args);
        throw new Error('unknown script');
    }
    limit(keys, a) {
        const [now, nb, nc] = a;
        const counts = [];
        for (let i = 0; i < nc; i++) counts.push(Number(this.incr_sync(keys[nb + i])));
        let allowed = 1, wait = 0;
        const st = [];
        for (let i = 0; i < nb; i++) {
            const cap = a[3 + 2 * i], per = a[4 + 2 * i];
            let { t, ts } = this.h.get(keys[i]) || { t: cap, ts: now };
            if (now > ts) { t = Math.min(cap, t + (now - ts) / per); ts = now; }
            if (t < 1) { allowed = 0; wait = Math.max(wait, Math.ceil((1 - t) * per)); }
            st.push({ t, ts });
        }
        st.forEach((s, i) => this.h.set(keys[i], { t: allowed ? s.t - 1 : s.t, ts: s.ts }));
        return [allowed, wait, ...counts];
    }
    incr_sync(k) { const v = parseInt(this.kv.get(k) || '0', 10) + 1; this.kv.set(k, String(v)); return v; }
    acquire([laneKey, idKey], [now, ttl, laneMax, perId, slot]) {
        const cut = Number(now) - Number(ttl);
        for (const k of [laneKey, idKey]) {
            const s = this.z.get(k) || new Map();
            for (const [m, score] of s) if (score <= cut) s.delete(m);
            this.z.set(k, s);
        }
        if (this.z.get(idKey).size >= Number(perId)) return -1;
        if (this.z.get(laneKey).size >= Number(laneMax)) return -2;
        this.z.get(laneKey).set(slot, Number(now));
        this.z.get(idKey).set(slot, Number(now));
        return 1;
    }
}

let mem, now;
beforeEach(() => {
    mem = new MemRedis();
    now = Date.UTC(2026, 11, 31, 18, 30, 0);
    rl.__setRateLimitRedisForTests(mem);
    rl.__setRateLimitClockForTests(() => now);
    cc.__setConcurrencyRedisForTests(mem);
    cc.__setConcurrencyClockForTests(() => now);
});

const tokenFor = (email, plan = 'free') => jwt.sign({ email, plan, verified: true }, 'test-secret');
function mkReq({ ip = '203.0.113.7', email } = {}) {
    const headers = { 'x-forwarded-for': ip };
    if (email) headers.authorization = `Bearer ${tokenFor(email)}`;
    return { headers, body: {} };
}
function mkRes() {
    const res = new EventEmitter();
    res.statusCode = 200; res.headers = {}; res.body = null;
    res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    return res;
}
async function hit(opts, limits) {
    const res = mkRes();
    const ok = await rl.rateLimit(mkReq(opts), res, { endpoint: 'chat', maxPerMinute: 5, maxPerHour: 100, maxDailyGlobal: 10000, ...limits });
    return { ok, res };
}

// ── 1 + 2: identity-based token bucket ───────────────────────────────────────
test('a visitor gets a burst of maxPerMinute, then 429 with the real wait', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await hit({})).ok, true);
    const { ok, res } = await hit({});
    assert.equal(ok, false);
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers['retry-after'], '12');       // one token every 60/5 = 12 s
    assert.equal(res.body.retryAfter, 12);
    now += 12_000;                                         // the bucket refills smoothly
    assert.equal((await hit({})).ok, true);
    assert.equal((await hit({})).ok, false);
});

test('signed-in people on one shared IP each get their own limit', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await hit({ email: 'a@example.com' })).ok, true);
    assert.equal((await hit({ email: 'a@example.com' })).ok, false);
    for (let i = 0; i < 5; i++) assert.equal((await hit({ email: 'b@example.com' })).ok, true);
    // and a visitor with no account on the same IP isn't affected by either
    assert.equal((await hit({})).ok, true);
});

test('many accounts on one IP still stop at the IP backstop', async () => {
    let passed = 0;
    for (let a = 0; a < 8; a++) {
        for (let i = 0; i < 2; i++) if ((await hit({ email: `acct${a}@example.com` }, { maxPerMinute: 2 })).ok) passed++;
    }
    assert.equal(passed, 2 * rl.IP_BACKSTOP);              // 10 of 16
});

test('the hourly limit answers 429 with seconds until the hour ends', async () => {
    for (let i = 0; i < 3; i++) assert.equal((await hit({}, { maxPerMinute: 100, maxPerHour: 3 })).ok, true);
    const { ok, res } = await hit({}, { maxPerMinute: 100, maxPerHour: 3 });
    assert.equal(ok, false);
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers['retry-after'], String(30 * 60)); // 18:30 → 19:00
});

// ── auto-bans (unchanged for visitors, per account when signed in) ──────────
test('a visitor over 30 in 5 minutes gets an IP ban, as before', async () => {
    let last;
    for (let i = 0; i < 31; i++) last = await hit({}, { maxPerMinute: 100, maxPerHour: 100 });
    assert.equal(last.res.statusCode, 403);
    assert.equal(mem.kv.get('banned:203.0.113.7'), '1');
    assert.equal((await hit({ email: 'c@example.com' })).res.statusCode, 403);   // the IP ban covers everyone on it
});

test('a signed-in account over the velocity limit is banned by account, not the shared IP', async () => {
    let last;
    for (let i = 0; i < 31; i++) last = await hit({ email: 'spam@example.com' }, { maxPerMinute: 100, maxPerHour: 100 });
    assert.equal(last.res.statusCode, 403);
    assert.equal(mem.kv.get('banned:203.0.113.7'), undefined);
    assert.ok([...mem.kv.keys()].some(k => k.startsWith('banned:id:u:')));
    assert.equal((await hit({ email: 'spam@example.com' })).res.statusCode, 403);
    assert.equal((await hit({ email: 'other@example.com' })).ok, true);
    assert.equal((await hit({})).ok, true);
});

test('the admin account is never limited', async () => {
    for (let i = 0; i < 50; i++) assert.equal((await hit({ email: 'yash.hooda6@gmail.com' })).ok, true);
});

test('if the Lua script cannot run, the old fixed minute window still limits', async () => {
    mem.failEval = true;
    for (let i = 0; i < 5; i++) assert.equal((await hit({})).ok, true);
    const { ok, res } = await hit({});
    assert.equal(ok, false);
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers['retry-after'], '60');
});

// ── 5: traffic isolation (concurrency lanes) ────────────────────────────────
test('one person can only have a few replies running at once; a closed response frees a slot', async () => {
    const env = { HOODA_INTERACTIVE_PER_ID: '2', HOODA_INTERACTIVE_MAX: '50' };
    const r1 = mkRes(), r2 = mkRes(), r3 = mkRes();
    assert.equal((await cc.acquireSlot('interactive', 'ip:1.2.3.4', r1, env)).ok, true);
    assert.equal((await cc.acquireSlot('interactive', 'ip:1.2.3.4', r2, env)).ok, true);
    const third = await cc.acquireSlot('interactive', 'ip:1.2.3.4', r3, env);
    assert.equal(third.ok, false);
    assert.equal(third.status, 429);
    assert.equal(r3.headers['retry-after'], '2');
    assert.equal(third.body.reason, 'per_identity');
    r1.emit('close');
    await new Promise(r => setImmediate(r));
    assert.equal((await cc.acquireSlot('interactive', 'ip:1.2.3.4', mkRes(), env)).ok, true);
});

test('a full agent lane never takes slots from people chatting', async () => {
    const env = { HOODA_AGENT_PER_KEY: '2', HOODA_AGENT_MAX: '3' };
    for (let k = 0; k < 3; k++) assert.equal((await cc.acquireSlot('agent', `key:${k}`, mkRes(), env)).ok, true);
    const blocked = await cc.acquireSlot('agent', 'key:9', mkRes(), env);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.body.reason, 'lane_full');
    assert.equal((await cc.acquireSlot('interactive', 'u:someone', mkRes(), env)).ok, true);
});

test('a slot that is never released drops out after SLOT_TTL_MS', async () => {
    const env = { HOODA_AGENT_PER_KEY: '1' };
    assert.equal((await cc.acquireSlot('agent', 'key:x', null, env)).ok, true);
    assert.equal((await cc.acquireSlot('agent', 'key:x', null, env)).ok, false);
    now += cc.SLOT_TTL_MS + 1;
    assert.equal((await cc.acquireSlot('agent', 'key:x', null, env)).ok, true);
});

// ── 4: client retries with backoff + jitter ──────────────────────────────────
const resp = (status, retryAfter) => new Response('{}', { status, headers: retryAfter == null ? {} : { 'Retry-After': String(retryAfter) } });

test('a short 429 is retried after Retry-After plus jitter, then succeeds', async () => {
    const answers = [resp(429, 2), resp(429, 2), resp(200)];
    const waits = [];
    const out = await fetchWithBackoff('/api/chat', {}, {
        fetch: async () => answers.shift(), sleep: async (ms) => { waits.push(ms); }, random: () => 0.5,
    });
    assert.equal(out.status, 200);
    assert.deepEqual(waits, [2000 + 250, 2000 + 500]);    // backoff 500 ms, then 1000 ms, half used as jitter
});

test('no retry when there is no Retry-After, or the wait is long', async () => {
    let calls = 0;
    const f = (r) => async () => { calls++; return r(); };
    assert.equal((await fetchWithBackoff('/x', {}, { fetch: f(() => resp(429)), sleep: async () => {} })).status, 429);
    assert.equal((await fetchWithBackoff('/x', {}, { fetch: f(() => resp(429, 3600)), sleep: async () => {} })).status, 429);
    assert.equal((await fetchWithBackoff('/x', {}, { fetch: f(() => resp(402, 1)), sleep: async () => {} })).status, 402);
    assert.equal(calls, 3);
});

test('retries stop after the limit, and jitter stays under the capped backoff', async () => {
    let calls = 0;
    const out = await fetchWithBackoff('/x', {}, { retries: 2, fetch: async () => { calls++; return resp(429, 1); }, sleep: async () => {} });
    assert.equal(out.status, 429);
    assert.equal(calls, 3);
    for (let a = 0; a < 10; a++) {
        const d = backoffDelayMs(1, a, { random: () => 0.999 });
        assert.ok(d >= 1000 && d < 1000 + 8000);
    }
});
