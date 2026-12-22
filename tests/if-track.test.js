import { test } from "node:test";
import assert from "node:assert/strict";
import { dropSpikes, stillFlying } from "../api/infinite-flight.js";

const ll = (s) => ({ lat: s[1], lon: s[2], ms: s[0] });

// Dec 22 KFLL-KEWR: the Live API route started with a run of fixes parked at KDEN.
const KDEN = [39.83096, -104.67414], FLL = [26.074, -80.14011];
const t0 = 1797955157662;
const stale = Array.from({ length: 9 }, (_, i) => [t0 + i * 15000, ...KDEN]);
const flown = Array.from({ length: 20 }, (_, i) => [t0 + 160000 + i * 30000, FLL[0] + i * 0.03, FLL[1] - i * 0.01]);

test("drops a block of fixes left over from a previous spawn", () => {
  const out = dropSpikes([...stale, ...flown], ll);
  assert.equal(out.length, flown.length);
  assert.deepEqual(out[0], flown[0]);
});

test("drops the stale block early in the flight too", () => {
  const out = dropSpikes([...stale, ...flown.slice(0, 4)], ll);
  assert.deepEqual(out, flown.slice(0, 4));
});

test("still drops a lone stray fix mid-route (Dec 16 Georgia case)", () => {
  const pts = [...flown.slice(0, 10), [flown[9][0] + 15000, 33.27, -83.86], ...flown.slice(10)];
  assert.deepEqual(dropSpikes(pts, ll), flown);
});

test("drops a bad first fix and a bad final fix", () => {
  const pts = [[t0, ...KDEN], ...flown.slice(1), [flown[19][0] + 15000, ...KDEN]];
  assert.deepEqual(dropSpikes(pts, ll), flown.slice(1));
});

test("leaves a clean track alone", () => {
  assert.deepEqual(dropSpikes(flown, ll), flown);
});

test("stillFlying holds a fresh live snapshot, not an old or finished one", () => {
  const now = Date.now();
  const last = { status: "last", mode: "online", updatedAt: new Date(now - 30000).toISOString(),
    startedAt: new Date(now - 1020000).toISOString(), etaSec: 6000, endedAt: null };
  const h = stillFlying(last);
  assert.equal(h.status, "live");
  assert.ok(h.etaSec <= 5971 && h.etaSec >= 5968);
  assert.ok(h.durationSec >= 1019);
  assert.equal(stillFlying({ ...last, updatedAt: new Date(now - 4 * 60000).toISOString() }), null);
  assert.equal(stillFlying({ ...last, endedAt: new Date(now).toISOString() }), null);
  assert.equal(stillFlying({ ...last, mode: "offline" }), null);
});
