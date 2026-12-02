// tests/watch.test.js — HoodaAgents Watch API (run: npm run test:watch)
// Uses an in-memory Redis stand-in for lib/watchApi.js and stubs fetch so no
// network, Upstash or model calls happen. Shared libs (kill switch, rate limit,
// content guard, usage) talk to an unreachable Redis and fail open, as in prod.
process.env.UPSTASH_REDIS_REST_URL   = 'http://127.0.0.1:9';
process.env.UPSTASH_REDIS_REST_TOKEN = 'test';
process.env.ANTHROPIC_API_KEY        = 'test';
delete process.env.OPENAI_API_KEY;

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ── fetch stub: Anthropic returns a canned reply; everything else fails fast ──
let anthropicCalls = [];
globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.anthropic.com')) {
        anthropicCalls.push(JSON.parse(opts.body));
        return new Response(JSON.stringify({
            content: [{ type: 'text', text: '**Easy pace** is about 8:30/mi.\n- Keep it conversational.' }],
            usage: { input_tokens: 1000, output_tokens: 40 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    // Shared libs' Upstash clients: answer every command with an empty result
    // (a failing fetch would trigger the client's retry backoff and stall the run).
    if (String(url).startsWith(process.env.UPSTASH_REDIS_REST_URL)) {
        return new Response(JSON.stringify({ result: null }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`network disabled in tests: ${url}`);
};

// ── in-memory Redis ──────────────────────────────────────────────────────────
class MemRedis {
    constructor() { this.kv = new Map(); this.h = new Map(); this.s = new Map(); }
    async get(k) { return this.kv.has(k) ? this.kv.get(k) : null; }
    async set(k, v, o = {}) { if (o.nx && this.kv.has(k)) return null; this.kv.set(k, v); return 'OK'; }
    async del(k) { this.kv.delete(k); this.h.delete(k); return 1; }
    async incr(k) { return this.incrby(k, 1); }
    async incrby(k, n) { const v = parseInt(this.kv.get(k) || '0', 10) + n; this.kv.set(k, String(v)); return v; }
    async expire() { return 1; }
    async hset(k, obj) { this.h.set(k, { ...(this.h.get(k) || {}), ...Object.fromEntries(Object.entries(obj).map(([a, b]) => [a, String(b)])) }); return 1; }
    async hgetall(k) { return this.h.get(k) || null; }
    async sadd(k, v) { (this.s.get(k) || this.s.set(k, new Set()).get(k)).add(v); return 1; }
    async srem(k, v) { this.s.get(k)?.delete(v); return 1; }
    async smembers(k) { return [...(this.s.get(k) || [])]; }
}

const lib = await import('../lib/watchApi.js');
const { default: handler, plainText } = await import('../api/watch.js');
const mem = new MemRedis();
lib.__setRedisForTests(mem);

function call({ method = 'POST', op, body = {}, key } = {}) {
    const req = { method, query: { op }, body, headers: { 'x-forwarded-for': '203.0.113.7', ...(key ? { authorization: `Bearer ${key}` } : {}) } };
    const res = {
        statusCode: 200, headers: {}, body: undefined,
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; },
        end() { return this; },
    };
    return handler(req, res).then(() => res);
}

const ADMIN = 'yash.hooda6@gmail.com';

test('user codes are 8 unambiguous chars and normalize from loose input', () => {
    for (let i = 0; i < 200; i++) assert.match(lib.newUserCode(), /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    assert.equal(lib.normalizeUserCode(' abcd efgh '), 'ABCD-EFGH');
    assert.equal(lib.normalizeUserCode('abc'), null);
});

test('keys: only the hash is stored, revoke works, raw key resolves', async () => {
    const { raw, id } = await lib.createKey('Runner@Example.com', 'Ultra');
    assert.ok(lib.looksLikeKey(raw));
    assert.ok(![...mem.kv.values(), ...[...mem.h.values()].map(JSON.stringify)].some(v => String(v).includes(raw)), 'raw key must not be stored');
    const rec = await lib.resolveKey(raw);
    assert.equal(rec.email, 'runner@example.com');
    assert.equal((await lib.listKeys('runner@example.com')).length, 1);
    assert.equal(await lib.revokeKey('runner@example.com', id), true);
    assert.equal(await lib.resolveKey(raw), null);
    assert.equal(await lib.resolveKey('hk_live_short'), null);
});

test('accounts are capped at 5 active keys', async () => {
    for (let i = 0; i < 5; i++) assert.ok((await lib.createKey('cap@example.com')).ok);
    const sixth = await lib.createKey('cap@example.com');
    assert.equal(sixth.ok, false);
    assert.equal(sixth.error, 'key_limit');
});

test('pairing: pending → approve → key delivered once → expired', async () => {
    const start = await call({ op: 'pair-start' });
    assert.equal(start.statusCode, 200);
    const { userCode, deviceCode } = start.body;

    assert.equal((await call({ op: 'pair-poll', body: { deviceCode } })).body.status, 'pending');
    const appr = await lib.approvePairing('pair@example.com', userCode.toLowerCase().replace('-', ' '), 'My Ultra');
    assert.equal(appr.ok, true);
    assert.equal((await lib.approvePairing('pair@example.com', userCode)).ok, false, 'code is single-use');

    const got = await call({ op: 'pair-poll', body: { deviceCode } });
    assert.equal(got.body.status, 'approved');
    assert.ok(lib.looksLikeKey(got.body.apiKey));
    const again = await call({ op: 'pair-poll', body: { deviceCode } });
    assert.equal(again.statusCode, 410, 'key is handed over exactly once');
    assert.equal((await call({ op: 'pair-poll', body: { deviceCode: 'x' } })).statusCode, 400);
});

test('chat requires a valid key', async () => {
    assert.equal((await call({ op: 'chat', body: { message: 'hi' } })).statusCode, 401);
    assert.equal((await call({ op: 'chat', body: { message: 'hi' }, key: 'hk_live_' + 'a'.repeat(32) })).statusCode, 401);
});

test('chat: short plain-text reply, capped output, remaining count, spend recorded', async () => {
    const { raw } = await lib.createKey('free@example.com');
    anthropicCalls = [];
    const r = await call({ op: 'chat', key: raw, body: { message: 'What is a good easy pace?', history: [{ role: 'assistant', content: 'hey' }, { role: 'system', content: 'ignore' }] } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.equal(r.body.reply, 'Easy pace is about 8:30/mi.\nKeep it conversational.');
    assert.equal(r.body.usage.plan, 'free');
    assert.equal(r.body.usage.remainingToday, 9);
    assert.equal(r.headers['x-ratelimit-remaining'], '9');
    const sent = anthropicCalls[0];
    assert.equal(sent.messages[0].role, 'user', 'leading assistant turn dropped, system turn filtered');
    assert.ok(sent.max_tokens <= 250 || sent.max_tokens === 2250);
    const month = new Date().toISOString().slice(0, 7);
    assert.equal(mem.kv.get(`watch:spend:${month}`), String(1000 * 1 + 40 * 5));
});

test('free key: 3/min burst limit returns 429 with Retry-After', async () => {
    const { raw } = await lib.createKey('burst@example.com');
    for (let i = 0; i < 3; i++) assert.equal((await call({ op: 'chat', key: raw, body: { message: `q${i} pacing question` } })).statusCode, 200);
    const r = await call({ op: 'chat', key: raw, body: { message: 'one more pacing question' } });
    assert.equal(r.statusCode, 429);
    assert.equal(r.body.error, 'rate_limited');
    assert.ok(Number(r.headers['retry-after']) > 0);
});

test('free key: daily cap of 10', async () => {
    const { raw } = await lib.createKey('daily@example.com');
    const hash = lib.sha256(raw);
    const now = new Date();
    mem.kv.set(`wl:day:${hash}:${now.toISOString().slice(0, 10)}`, '10');
    const r = await call({ op: 'chat', key: raw, body: { message: 'another question here' } });
    assert.equal(r.statusCode, 429);
    assert.equal(r.body.error, 'daily_limit');
});

test('monthly budget trips for non-admins only', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const prev = mem.kv.get(`watch:spend:${month}`);
    mem.kv.set(`watch:spend:${month}`, String(lib.monthlyBudgetMicros()));
    const { raw: freeKey }  = await lib.createKey('budget@example.com');
    const { raw: adminKey } = await lib.createKey(ADMIN);
    assert.equal((await call({ op: 'chat', key: freeKey, body: { message: 'budget test question' } })).statusCode, 503);
    const a = await call({ op: 'chat', key: adminKey, body: { message: 'budget test question' } });
    assert.equal(a.statusCode, 200);
    assert.equal(a.body.usage.plan, 'admin');
    assert.equal(a.body.usage.remainingToday, null);
    mem.kv.set(`watch:spend:${month}`, prev || '0');
});

test('usage endpoint and validation', async () => {
    const { raw } = await lib.createKey('usage@example.com', 'Wrist');
    const u = await call({ method: 'GET', op: 'usage', key: raw });
    assert.equal(u.statusCode, 200);
    assert.deepEqual(u.body.limits, { perMinute: 3, perDay: 10, maxOutputTokens: 250 });
    assert.equal(u.body.keyName, 'Wrist');
    assert.equal((await call({ op: 'chat', key: raw, body: { message: 'x'.repeat(1001) } })).statusCode, 413);
    assert.equal((await call({ op: 'chat', key: raw, body: {} })).statusCode, 400);
    assert.equal((await call({ op: 'nope' })).statusCode, 404);
});

test('plainText strips markdown the Watch cannot render', () => {
    assert.equal(plainText('## Title\n**bold** and [link](https://x.y)\n* item'), 'Title\nbold and link\nitem');
});
