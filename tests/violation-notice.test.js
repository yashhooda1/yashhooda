// tests/violation-notice.test.js — node --test tests/violation-notice.test.js
// Violation notices (lib/violationNotice.js). No network: Redis and the email sender
// are stubbed, so no real email is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNotice, noticeViolation, withNotice, categoryLabel, TERMS_URL, _setRedisForTests, _setSendForTests } from '../lib/violationNotice.js';

function fakeRedis() {
    const kv = new Map(), lists = new Map(), sets = new Map();
    return {
        kv, lists, sets,
        async set(k, v, o = {}) { if (o.nx && kv.has(k)) return null; kv.set(k, v); return 'OK'; },
        async incr(k) { const n = (Number(kv.get(k)) || 0) + 1; kv.set(k, n); return n; },
        async expire() { return 1; },
        async lpush(k, v) { const l = lists.get(k) || []; l.unshift(v); lists.set(k, l); return l.length; },
        async ltrim() { return 'OK'; },
        async sadd(k, v) { const s = sets.get(k) || new Set(); s.add(v); sets.set(k, s); return 1; },
    };
}
function setup() {
    const redis = fakeRedis();
    const sent = [];
    _setRedisForTests(redis);
    _setSendForTests(async m => { sent.push(m); return true; });
    return { redis, sent };
}

test('the notice names the violation, action, date, terms and consequences', () => {
    const n = buildNotice({ category: 'piracy', action: 'temp_ban', date: new Date('2026-12-30T02:00:00Z') });
    assert.match(n.text, /Violation: Piracy/);
    assert.match(n.text, /Action taken: Access to HoodaAgents suspended for 1 hour/);
    assert.match(n.text, /Date: Dec 29, 2026/);
    assert.ok(n.text.includes(TERMS_URL));
    assert.match(n.text, /Failure to comply with the Terms of Use can result in additional consequences/);
    assert.doesNotMatch(n.text, /IP address/);
});

test('zero-tolerance violations are only named generically', () => {
    assert.equal(categoryLabel('csam'), 'Prohibited content (zero-tolerance category)');
    const n = buildNotice({ category: 'csam', action: 'long_ban' });
    assert.match(n.text, /Action taken: Access to HoodaAgents permanently banned/);
    assert.doesNotMatch(n.text, /child|minor|csam|sexual/i);
});

test('a signed-in user is emailed, with no IP and no on-screen notice', async () => {
    const { redis, sent } = setup();
    const r = await noticeViolation({ identity: { type: 'email', value: 'user@example.com' }, ip: '203.0.113.5', category: 'hate', action: 'warn', strikes: 1 });
    assert.equal(r.emailed, true);
    assert.equal(r.onScreen, null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'user@example.com');
    assert.match(sent[0].from, /HoodaAgents/);
    assert.doesNotMatch(sent[0].text, /203\.0\.113\.5/);
    assert.equal(redis.lists.get('violations:email:user@example.com').length, 1);
    assert.ok(redis.sets.get('flagged:ips').has('203.0.113.5'));
});

test('repeat strikes at the same level are not emailed twice, but an escalation is', async () => {
    const { sent } = setup();
    const id = { type: 'email', value: 'repeat@example.com' };
    await noticeViolation({ identity: id, category: 'hate', action: 'warn', strikes: 1 });
    await noticeViolation({ identity: id, category: 'hate', action: 'warn', strikes: 1 });
    await noticeViolation({ identity: id, category: 'hate', action: 'temp_ban', strikes: 2 });
    assert.equal(sent.length, 2);
    assert.match(sent[0].text, /Action taken: Warning/);
    assert.match(sent[1].text, /Action taken: Access to HoodaAgents suspended for 1 hour/);
});

test('the daily cap stops violation emails', async () => {
    const { sent } = setup();
    for (let i = 0; i < 3; i++) {
        await noticeViolation({ identity: { type: 'email', value: `u${i}@example.com` }, category: 'hate', action: 'warn', strikes: 1 }, { VIOLATION_EMAIL_DAILY_CAP: '2' });
    }
    assert.equal(sent.length, 2);
});

test('a visitor with no account gets the notice on screen with their IP, and the IP is flagged', async () => {
    const { redis, sent } = setup();
    const r = await noticeViolation({ identity: { type: 'ip', value: '198.51.100.7' }, category: 'jailbreak', action: 'warn', strikes: 1 });
    assert.equal(r.emailed, false);
    assert.equal(sent.length, 0);
    assert.match(r.onScreen, /IP address 198\.51\.100\.7/);
    assert.match(r.onScreen, /Violation: Trying to manipulate/);
    assert.ok(r.onScreen.includes(TERMS_URL));
    assert.match(r.onScreen, /additional consequences/);
    assert.ok(redis.sets.get('flagged:ips').has('198.51.100.7'));
    assert.equal(redis.lists.get('violations:ip:198.51.100.7').length, 1);
});

test('rate-limit bans say how long', async () => {
    setup();
    const r = await noticeViolation({ identity: { type: 'ip', value: '192.0.2.1' }, category: 'rate_abuse', action: 'rate_ban', banSeconds: 86400 });
    assert.match(r.onScreen, /suspended for 24 hours/);
});

test('admin never gets a notice, and nothing happens without an action', async () => {
    const { sent } = setup();
    const a = await noticeViolation({ identity: { type: 'email', value: 'yash.hooda6@gmail.com' }, category: 'hate', action: 'long_ban', strikes: 4 });
    const b = await noticeViolation({ identity: { type: 'ip', value: '192.0.2.9' }, category: 'hate', action: 'none' });
    assert.deepEqual(a, { emailed: false, onScreen: null });
    assert.deepEqual(b, { emailed: false, onScreen: null });
    assert.equal(sent.length, 0);
});

test('withNotice adds the on-screen notice or an emailed line', () => {
    assert.equal(withNotice('Blocked.', null), 'Blocked.');
    assert.equal(withNotice('Blocked.', { emailed: true }), "Blocked. We've emailed the details to your account address.");
    assert.equal(withNotice('Blocked.', { onScreen: 'Notice: x' }), 'Blocked.\n\nNotice: x');
});
