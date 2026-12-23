// Theme rotation pauses during the Christmas (Dec 24–25) and New Year (Jan 1) windows.
// Runs the real <head> boot scripts from index.html against a fake page and clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const headScript = indexHtml.match(/<script>\s*(\/\* Happy New Year 2027[\s\S]*?)<\/script>/)[1];
const R = ['terminal', 'midnight', 'aurora', 'ember', 'cockpit', 'rose', 'daylight', 'paper', 'sunset'];
const rotating = ms => R[Math.floor(ms / 60000) % R.length];

function boot(at, { search = '', saved = null } = {}) {
  const classes = new Set(), attrs = {};
  const document = { documentElement: {
    classList: { add: c => classes.add(c), contains: c => classes.has(c) },
    setAttribute: (k, v) => { attrs[k] = v; },
  } };
  const FakeDate = Object.assign(Object.create(Date), { now: () => Date.parse(at) });
  const sandbox = {
    document, Date: FakeDate, URLSearchParams, isFinite,
    location: { search },
    localStorage: { getItem: () => (saved == null ? null : JSON.stringify(saved)) },
    window: { matchMedia: () => ({ matches: false }) },
  };
  vm.runInNewContext(headScript, sandbox);
  return { theme: attrs['data-theme'], classes };
}

const XMAS_HOLD = rotating(Date.UTC(2026, 11, 24, 5));
const NY_HOLD = rotating(Date.UTC(2027, 0, 1, 5));

test('boot script runs after both holiday snippets', () => {
  const i = s => headScript.indexOf(s);
  assert.ok(i('/* Theme boot') > i('/* Happy New Year 2027'));
  assert.ok(i('/* Theme boot') > i('/* Merry Christmas'));
});

test('rotates as usual outside the holiday windows', () => {
  for (const at of ['2026-12-23T23:58:00-05:00', '2026-12-23T23:59:30-05:00', '2026-12-26T00:00:00-05:00', '2026-12-31T23:59:00-05:00', '2027-01-02T00:00:00-05:00', '2027-01-02T00:03:00-05:00']) {
    assert.equal(boot(at).theme, rotating(Date.parse(at)), at);
  }
});

test('holds one theme for the whole Christmas window', () => {
  for (const at of ['2026-12-24T00:00:00-05:00', '2026-12-24T00:01:00-05:00', '2026-12-24T09:17:00-05:00', '2026-12-25T12:04:00-05:00', '2026-12-25T23:59:59-05:00']) {
    const r = boot(at);
    assert.ok(r.classes.has('yh-xmas'), at);
    assert.equal(r.theme, XMAS_HOLD, at);
  }
});

test('holds one theme for the whole New Year window', () => {
  for (const at of ['2027-01-01T00:00:00-05:00', '2027-01-01T00:07:00-05:00', '2027-01-01T15:33:00-05:00', '2027-01-01T23:59:59-05:00']) {
    const r = boot(at);
    assert.ok(r.classes.has('yh-newyear'), at);
    assert.equal(r.theme, NY_HOLD, at);
  }
});

test('previews hold the same theme visitors will get', () => {
  assert.equal(boot('2026-12-23T12:01:00-06:00', { search: '?christmas=1' }).theme, XMAS_HOLD);
  assert.equal(boot('2026-12-23T12:01:00-06:00', { search: '?newyear=1' }).theme, NY_HOLD);
  assert.equal(boot('2026-12-23T12:01:00-06:00', { search: '?xmas_now=2026-12-24T00:05:00-05:00' }).theme, XMAS_HOLD);
  assert.equal(boot('2026-12-24T10:00:00-05:00', { search: '?christmas=0' }).theme, rotating(Date.parse('2026-12-24T10:00:00-05:00')));
});

test('a theme the visitor picked still wins', () => {
  assert.equal(boot('2026-12-24T10:00:00-05:00', { saved: 'paper' }).theme, 'paper');
  assert.equal(boot('2026-12-24T10:00:00-05:00', { saved: 'auto' }).theme, XMAS_HOLD);
});
