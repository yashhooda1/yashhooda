// tests/hoodarun-ics.test.js: HoodaRun "Add to Calendar" .ics builder (run: npm run test:hoodarun)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../js/hoodarun-ics.js', import.meta.url), 'utf8');
const ctx = { crypto: globalThis.crypto };
vm.createContext(ctx);
vm.runInContext(src, ctx);   // no `window` in the context, so the script attaches to its globalThis
const ICS = ctx.HoodaRunICS;

const NOW = new Date(Date.UTC(2026, 11, 14, 21, 0, 0));
const tempo = {
    schema: 'hooda.workouts.custom/v1', activity: 'running', location: 'outdoor',
    display_name: 'Tempo 3x2mi, hard; fast\\ok',
    warmup: { goal: { type: 'distance', meters: 3218.68 }, alert: { type: 'hr_zone', zone: 2 }, display_name: null },
    blocks: [{ iterations: 3, steps: [
        { purpose: 'work', step: { goal: { type: 'distance', meters: 3218.68 }, alert: { type: 'speed', min_mps: 4.193, max_mps: 4.291 }, display_name: null } },
        { purpose: 'recovery', step: { goal: { type: 'time', seconds: 120 }, alert: { type: 'hr_zone', zone: 2 }, display_name: null } },
    ] }],
    cooldown: { goal: { type: 'distance', meters: 1609.34 }, alert: { type: 'hr_zone', zone: 2 }, display_name: null },
    estimated_seconds: 3600,
};
const unfold = (t) => t.replace(/\r\n /g, '');

test('timed workout: floating local times, alarm, CRLF, UID', () => {
    const t = ICS.build({ name: tempo.display_name, date: '2026-12-14', time: '18:00', workout: tempo, now: NOW, uid: 'abc@yashhooda.ai' });
    assert.ok(t.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
    assert.ok(t.endsWith('END:VCALENDAR\r\n'));
    assert.ok(!/[^\r]\n/.test(t), 'every newline is CRLF');
    const u = unfold(t);
    assert.match(u, /\r\nUID:abc@yashhooda\.ai\r\n/);
    assert.match(u, /\r\nDTSTAMP:20261214T210000Z\r\n/);
    assert.match(u, /\r\nDTSTART:20261214T180000\r\n/);   // no Z, no TZID
    // 2mi @ 8:30 + 3x(2mi @ ~6:19 + 2:00) + 1mi @ 8:30 ≈ 69.4 min, rounded up to 70
    assert.equal(ICS.estimateMinutes(tempo), 70);
    assert.match(u, /\r\nDTEND:20261214T191000\r\n/);
    assert.match(u, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:[^\r]+\r\nTRIGGER:-PT15M\r\nEND:VALARM/);
    assert.match(u, /\r\nSUMMARY:Tempo 3x2mi\\, hard\\; fast\\\\ok\r\n/);
});

test('notes list the steps and say it is a reminder', () => {
    const u = unfold(ICS.build({ date: '2026-12-14', time: '06:00', workout: tempo, now: NOW }));
    const desc = u.match(/\r\nDESCRIPTION:([^\r]+)\r\n/)[1];
    assert.match(desc, /1\. Warmup: 2 mi @ HR zone 2\\n/);
    assert.match(desc, /2\. Repeat 3x:\\n   - Run 2 mi @ 6:15-6:24\/mi\\n   - Recover 2:00 @ HR zone 2\\n/);
    assert.match(desc, /3\. Cooldown: 1 mi @ HR zone 2/);
    assert.match(desc, /calendar reminder\\, not a Watch workout/);
    assert.match(desc, /Start an Outdoor Run/);
});

test('crossing midnight moves the end date', () => {
    const u = unfold(ICS.build({ date: '2026-12-31', time: '23:30', workout: tempo, now: NOW }));
    assert.match(u, /DTSTART:20261231T233000/);
    assert.match(u, /DTEND:20270101T004000/);
});

test('all day: date-only event for that one day with a 7 AM alert', () => {
    const u = unfold(ICS.build({ date: '2026-02-28', time: null, workout: tempo, now: NOW }));
    assert.match(u, /DTSTART;VALUE=DATE:20260228\r\nDTEND;VALUE=DATE:20260301/);
    assert.ok(!/DTSTART:/.test(u), 'no timed start');
    assert.match(u, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:[^\r]+ today\r\nTRIGGER:PT7H\r\nEND:VALARM/);
});

test('all day across a year end', () => {
    const u = unfold(ICS.build({ date: '2026-12-31', time: null, workout: tempo, now: NOW }));
    assert.match(u, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
});

test('lines fold at 75 octets without splitting characters', () => {
    const long = 'Easy run 🏃 ' + 'é'.repeat(60) + ' 🏃🏃🏃';
    const t = ICS.build({ name: long, date: '2026-12-14', time: '06:00', workout: { ...tempo, display_name: long }, now: NOW });
    for (const line of t.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line);
    assert.ok(unfold(t).includes('SUMMARY:' + long));
});

test('strength uses its own duration and wording', () => {
    const w = { schema: 'hooda.workouts.custom/v1', activity: 'traditional_strength_training', location: 'indoor',
        display_name: 'Strength A', warmup: null, cooldown: null, estimated_seconds: 1800,
        blocks: [{ iterations: 4, steps: [
            { purpose: 'work', step: { goal: { type: 'open' }, alert: null, display_name: 'Romanian Deadlift · 8 reps' } },
            { purpose: 'recovery', step: { goal: { type: 'time', seconds: 90 }, alert: null, display_name: 'Rest' } } ] }] };
    const u = unfold(ICS.build({ date: '2026-12-15', time: '07:00', workout: w, now: NOW }));
    assert.match(u, /DTEND:20261215T073000/);
    assert.match(u, /Repeat 4x:\\n   - Romanian Deadlift · 8 reps\\n   - Rest 1:30/);
    assert.match(u, /Start a Strength workout/);
    assert.match(u, /CATEGORIES:Strength/);
});

test('filename is a safe slug', () => {
    assert.equal(ICS.filename('Tempo 3x2mi / HMP!', '2026-12-14'), 'hoodarun-tempo-3x2mi-hmp-2026-12-14.ics');
});
