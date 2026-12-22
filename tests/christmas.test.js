// Merry Christmas & Happy Holidays 2026 window: 12:00 AM US Eastern Dec 24 → 12:00 AM US Eastern Dec 26.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const load = (file, name) => {
  const sandbox = { URLSearchParams, Date, Number };
  vm.runInNewContext(readFileSync(new URL(file, import.meta.url), 'utf8'), sandbox);
  return sandbox[name];
};
const { START, END, isActive, parsePreview } = load('../js/christmas.js', 'YHChristmas');
const NY = load('../js/new-year.js', 'YHNewYear');
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const eastern = ms => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}).format(new Date(ms));

test('window starts and ends at midnight US Eastern, 48 hours long', () => {
  assert.equal(eastern(START), '12/24/2026, 00:00:00');
  assert.equal(eastern(END), '12/26/2026, 00:00:00');
  assert.equal(END - START, 48 * 3600 * 1000);
});

test('on only inside the window', () => {
  assert.equal(isActive(Date.parse('2026-12-23T23:59:59-05:00')), false);
  assert.equal(isActive(Date.parse('2026-12-24T00:00:00-05:00')), true);
  assert.equal(isActive(Date.parse('2026-12-25T12:00:00-05:00')), true);
  assert.equal(isActive(Date.parse('2026-12-25T23:59:59-05:00')), true);
  assert.equal(isActive(Date.parse('2026-12-26T00:00:00-05:00')), false);
  // Houston sees it at 11 PM Dec 23 Central; Los Angeles at 9 PM Pacific
  assert.equal(isActive(Date.parse('2026-12-23T23:00:00-06:00')), true);
  assert.equal(isActive(Date.parse('2026-12-23T22:59:59-06:00')), false);
  assert.equal(isActive(Date.parse('2026-12-25T21:00:00-08:00')), false);
});

test('never overlaps the New Year window', () => {
  assert.ok(END <= NY.START);
  for (let t = START; t < END; t += 15 * 60 * 1000) assert.equal(NY.isActive(t), false);
  for (let t = NY.START; t < NY.END; t += 15 * 60 * 1000) assert.equal(isActive(t), false);
});

test('preview parameters', () => {
  assert.equal(isActive(Date.parse('2026-12-22T12:00:00Z'), parsePreview('?christmas=1').force), true);
  assert.equal(isActive(START + 1, parsePreview('?christmas=0').force), false);
  const p = parsePreview('?xmas_now=2026-12-24T00:00:00-05:00');
  assert.equal(p.preview, true);
  assert.equal(isActive(Date.now() + p.offset, p.force), true);
  assert.equal(parsePreview('?newyear=1').preview, false);
  assert.equal(parsePreview('').preview, false);
});

test('index.html loads the theme and its pre-paint boot uses the same window', () => {
  assert.match(indexHtml, /<link rel="stylesheet" href="\/css\/christmas\.css" \/>/);
  assert.match(indexHtml, /<script src="\/js\/christmas\.js" defer><\/script>/);
  assert.match(indexHtml, /n>=Date\.UTC\(2026,11,24,5\)&&n<Date\.UTC\(2026,11,26,5\)/);
  assert.equal(Date.UTC(2026, 11, 24, 5), START);
  assert.equal(Date.UTC(2026, 11, 26, 5), END);
});
