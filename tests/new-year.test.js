// Happy New Year 2027 window: on from 12:00 AM to 12:00 AM US Eastern, Jan 1 → Jan 2 2027.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../js/new-year.js', import.meta.url), 'utf8');
const sandbox = { URLSearchParams, Date, Number };
vm.runInNewContext(src, sandbox);
const { START, END, isActive, parsePreview } = sandbox.YHNewYear;

const eastern = ms => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}).format(new Date(ms));

test('window starts and ends at midnight US Eastern', () => {
  assert.equal(eastern(START), '01/01/2027, 00:00:00');
  assert.equal(eastern(END), '01/02/2027, 00:00:00');
  assert.equal(END - START, 24 * 3600 * 1000);
});

test('on only inside the window', () => {
  assert.equal(isActive(Date.parse('2026-12-31T23:59:59-05:00')), false);
  assert.equal(isActive(Date.parse('2027-01-01T00:00:00-05:00')), true);
  assert.equal(isActive(Date.parse('2027-01-01T23:59:59-05:00')), true);
  assert.equal(isActive(Date.parse('2027-01-02T00:00:00-05:00')), false);
  // A visitor in Houston or Los Angeles sees it switch at Eastern midnight, not their own
  assert.equal(isActive(Date.parse('2026-12-31T23:30:00-06:00')), true);
  assert.equal(isActive(Date.parse('2026-12-31T20:59:00-08:00')), false);
  assert.equal(isActive(Date.parse('2027-01-01T21:00:00-08:00')), false);
});

test('preview parameters', () => {
  assert.equal(isActive(Date.parse('2026-12-22T12:00:00Z'), parsePreview('?newyear=1').force), true);
  assert.equal(isActive(START + 1, parsePreview('?newyear=0').force), false);
  const p = parsePreview('?ny_now=2027-01-01T12:00:00-05:00');
  assert.equal(p.preview, true);
  assert.equal(isActive(Date.now() + p.offset, p.force), true);
  assert.equal(parsePreview('').preview, false);
});
