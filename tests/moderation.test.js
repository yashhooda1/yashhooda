// tests/moderation.test.js — node --test tests/moderation.test.js
// AI screen decisions (lib/moderation.js) and alert routing (lib/alerts.js).
// No network: fetch and Redis are stubbed, so no real email, push or text is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapModeration, decideInput, decideOutput, imagesFromMessage, aiModerate, surfaceOf } from '../lib/moderation.js';
import { safeExcerpt, routeAlert, reportFlag, buildDigest, buildAlertEmail, pushEnabled, _setRedisForTests, _setFetchForTests } from '../lib/alerts.js';

const result = (cats, scores = {}) => ({
    categories: Object.fromEntries(Object.keys(cats).map(k => [k, cats[k]])),
    category_scores: scores,
});

test('mapModeration orders the worst hit first and ignores unflagged categories', () => {
    const hits = mapModeration(result({ violence: true, 'sexual/minors': true, harassment: false }, { violence: 0.9, 'sexual/minors': 0.95 }));
    assert.equal(hits.length, 2);
    assert.equal(hits[0].category, 'csam');
    assert.equal(hits[1].category, 'violence');
});

test('csam: sure AI flag blocks with a permanent-ban strike, unsure flag blocks with no strike', () => {
    const sure = decideInput(mapModeration(result({ 'sexual/minors': true }, { 'sexual/minors': 0.93 })));
    assert.equal(sure.block, true);
    assert.equal(sure.strikeSeverity, 'zero_tolerance');
    const unsure = decideInput(mapModeration(result({ 'sexual/minors': true }, { 'sexual/minors': 0.4 })));
    assert.equal(unsure.block, true);
    assert.equal(unsure.strikeSeverity, null);
    assert.match(unsure.note, /review/);
});

test('self-harm is never blocked or struck, but is reported as high', () => {
    const d = decideInput(mapModeration(result({ 'self-harm/intent': true }, { 'self-harm/intent': 0.9 })));
    assert.equal(d.block, false);
    assert.equal(d.strikeSeverity, null);
    assert.equal(d.top.severity, 'high');
});

test('a blocking category wins over a monitor-only one and gets a standard strike', () => {
    const d = decideInput(mapModeration(result({ harassment: true, illicit: true }, { harassment: 0.9, illicit: 0.6 })));
    assert.equal(d.block, true);
    assert.equal(d.top.category, 'illicit');
    assert.equal(d.strikeSeverity, 'standard');
});

test('monitor mode never blocks or strikes on an AI flag', () => {
    const d = decideInput(mapModeration(result({ sexual: true }, { sexual: 0.99 })), 'monitor');
    assert.equal(d.block, false);
    assert.equal(d.strikeSeverity, null);
    assert.equal(d.top.category, 'sexual_explicit');
});

test('replies: sexual content is withheld, a supportive self-harm reply is not', () => {
    assert.equal(decideOutput(mapModeration(result({ sexual: true }))).withhold, true);
    assert.equal(decideOutput(mapModeration(result({ 'self-harm': true }))).withhold, false);
    assert.equal(decideOutput([]).top, null);
});

test('imagesFromMessage reads Anthropic and OpenAI image parts, one by default', () => {
    const msg = { content: [
        { type: 'text', text: 'hi' },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
        { type: 'image_url', image_url: { url: 'https://example.com/a.png' } },
    ] };
    assert.deepEqual(imagesFromMessage(msg), ['data:image/jpeg;base64,AAAA']);
    assert.equal(imagesFromMessage(msg, 2).length, 2);
    assert.deepEqual(imagesFromMessage({ content: 'text only' }), []);
});

test('aiModerate is off without a key, parses a result, and fails open on errors', async () => {
    assert.equal(await aiModerate({ text: 'x' }, { env: {} }), null);
    const env = { OPENAI_API_KEY: 'k' };
    let sent;
    const ok = await aiModerate({ text: 'hello', images: ['data:image/png;base64,AA'] }, { env, fetchImpl: async (url, init) => {
        sent = JSON.parse(init.body);
        return { ok: true, json: async () => ({ results: [result({ violence: true }, { violence: 0.7 })] }) };
    } });
    assert.equal(sent.model, 'omni-moderation-latest');
    assert.equal(sent.input[1].type, 'image_url');
    assert.equal(ok.hits[0].category, 'violence');
    assert.equal(await aiModerate({ text: 'x' }, { env, fetchImpl: async () => ({ ok: false, status: 500 }) }), null);
    assert.equal(await aiModerate({ text: 'x' }, { env, fetchImpl: async () => { throw new Error('boom'); } }), null);
    assert.equal(await aiModerate({ text: 'x' }, { env: { ...env, MODERATION_AI: 'off' } }), null);
});

test('surfaceOf names the route', () => {
    assert.equal(surfaceOf({ url: '/api/chat-voice?x=1' }), 'chat-voice');
});

test('csam excerpts are never stored or sent; others are trimmed', () => {
    assert.match(safeExcerpt('csam', 'anything'), /withheld/);
    assert.equal(safeExcerpt('hate', 'a'.repeat(300)).length, 201);
});

function fakeRedis() {
    const kv = new Map(); const lists = new Map();
    return {
        kv, lists,
        async set(k, v, o) { if (o?.nx && kv.has(k)) return null; kv.set(k, v); return 'OK'; },
        async incr(k) { const n = (kv.get(k) || 0) + 1; kv.set(k, n); return n; },
        async expire() { return 1; },
        async lpush(k, v) { const l = lists.get(k) || []; l.unshift(v); lists.set(k, l); return l.length; },
        async ltrim() { return 'OK'; },
    };
}

const ev = (over = {}) => ({ ts: new Date().toISOString(), severity: 'high', category: 'hate', direction: 'input', identity: { type: 'ip', value: '1.2.3.4' }, ...over });

test('routeAlert: standard waits for the digest, repeats are deduped, the hourly cap holds', async () => {
    const r = fakeRedis();
    assert.equal(await routeAlert(ev({ severity: 'standard' }), r), 'digest');
    assert.equal(await routeAlert(ev(), r), 'immediate');
    assert.equal(await routeAlert(ev(), r), 'digest'); // same IP + category within 30 min
    const capped = fakeRedis();
    const env = { ALERT_MAX_PER_HOUR: '2' };
    const out = [];
    for (let i = 0; i < 3; i++) out.push(await routeAlert(ev({ identity: { type: 'ip', value: `9.9.9.${i}` } }), capped, env));
    assert.deepEqual(out, ['immediate', 'immediate', 'digest']);
    // zero tolerance skips the cap
    assert.equal(await routeAlert(ev({ severity: 'zero_tolerance', category: 'csam', identity: { type: 'ip', value: '7.7.7.7' } }), capped, env), 'immediate');
});

test('reportFlag sends full details only by email; push and text carry no excerpt, IP or email', async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
        RESEND_API_KEY: 'test', ALERT_EMAIL: 'owner@example.com', NTFY_TOPIC: 'test-topic',
        TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+15550000000', ALERT_PHONE: '+15551111111',
    });
    const calls = [];
    _setFetchForTests(async (url, init) => { calls.push({ url, init }); return { ok: true, text: async () => '' }; });
    const r = fakeRedis();
    _setRedisForTests(r);
    try {
        const e = await reportFlag({ surface: 'chat (free)', direction: 'input', category: 'threats', severity: 'high', source: 'ai', action: 'blocked, warning (1 strike)', identity: { type: 'email', value: 'visitor@example.com' }, excerpt: 'secret visitor words' });
        assert.equal(e.alerted, true);
        const email = calls.find(c => c.url.includes('resend'));
        const push  = calls.find(c => c.url.includes('ntfy'));
        const sms   = calls.find(c => c.url.includes('twilio'));
        assert.ok(email && push && sms);
        assert.match(email.init.body, /secret visitor words/);
        assert.match(email.init.body, /visitor@example.com/);
        for (const c of [push, sms]) {
            assert.doesNotMatch(String(c.init.body), /secret visitor words|visitor@example\.com/);
        }
        assert.equal(r.lists.get('mod:pending').length, 1);
        assert.equal(r.lists.get('mod:events').length, 1);

        calls.length = 0;
        const s = await reportFlag({ surface: 'chat', category: 'harassment', severity: 'standard', identity: { type: 'ip', value: '1.1.1.1' }, excerpt: 'x' });
        assert.equal(s.alerted, false);
        assert.equal(calls.length, 0); // digest only
    } finally {
        process.env = saved;
        _setFetchForTests((...a) => fetch(...a));
        _setRedisForTests(undefined);
    }
});

test('csam alert email has no excerpt and points to the CyberTipline', () => {
    const { text } = buildAlertEmail({ ...ev({ severity: 'zero_tolerance', category: 'csam' }), surface: 'chat', action: 'blocked', source: 'ai', excerpt: safeExcerpt('csam', 'x') });
    assert.match(text, /withheld/);
    assert.match(text, /CyberTipline/);
});

test('digest counts by category', () => {
    const d = buildDigest([ev({ surface: 'chat', action: 'blocked', excerpt: 'a' }), ev({ surface: 'chat', action: 'blocked', excerpt: 'b' }), ev({ category: 'violence', surface: 'chat', action: 'allowed', excerpt: 'c' })]);
    assert.match(d.subject, /3 flags/);
    assert.match(d.text, /hate: 2/);
});

test('PUSH_EVENTS picks which site events reach the iPhone', () => {
    assert.equal(pushEnabled('signup', {}), true);
    assert.equal(pushEnabled('pageview', {}), false);
    assert.equal(pushEnabled('pageview', { PUSH_EVENTS: 'all' }), true);
    assert.equal(pushEnabled('signup', { PUSH_EVENTS: 'none' }), false);
    assert.equal(pushEnabled('billing', { PUSH_EVENTS: 'moderation, billing' }), true);
});
