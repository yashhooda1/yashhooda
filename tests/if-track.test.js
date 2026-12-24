import { test } from "node:test";
import assert from "node:assert/strict";
import { dropSpikes, stillFlying, isNonFlight, startsAway } from "../api/infinite-flight.js";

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

// Dec 24 UA169 KEWR-EDDF, fixes 536-545 of the Live API route: one reading at 22:02:38Z
// lagged behind (64 kt at FL370), so the next fix looked like a 1,463 kt jump and the
// 5.5 hours before it were dropped as a "previous spawn".
const UA169 = [
  ["2026-12-24T22:00:38.925Z", 51.50452, 1.45519], ["2026-12-24T22:00:41.105Z", 51.50296, 1.46443],
  ["2026-12-24T22:01:13.584Z", 51.48178, 1.5912], ["2026-12-24T22:01:45.096Z", 51.4606, 1.71778],
  ["2026-12-24T22:02:38.773Z", 51.46479, 1.6928],
  ["2026-12-24T22:03:14.897Z", 51.39962, 2.07083], ["2026-12-24T22:03:38.768Z", 51.3835, 2.16364],
  ["2026-12-24T22:04:16.098Z", 51.35829, 2.30869], ["2026-12-24T22:04:48.118Z", 51.33665, 2.43263],
  ["2026-12-24T22:05:20.135Z", 51.31461, 2.55642],
].map(([t, lat, lon]) => [Date.parse(t), lat, lon]);
// the hours before it: the same heading back toward the Atlantic, 32 s apart at ~550 kt
const before = Array.from({ length: 40 }, (_, i) => [UA169[0][0] - (40 - i) * 32000, 51.50452 + (40 - i) * 0.0105, 1.45519 - (40 - i) * 0.0625]);

test("one lagging fix at a split doesn't cut the flight in two (Dec 24 UA169)", () => {
  const out = dropSpikes([...before, ...UA169], ll);
  assert.equal(out.length, before.length + UA169.length - 1);
  assert.deepEqual(out[0], before[0]);
  assert.ok(!out.includes(UA169[4]), "the lagging 22:02:38Z fix is the one dropped");
});

test("a stale block still goes when the split also has a bad edge fix", () => {
  const out = dropSpikes([...stale, [t0 + 150000, FLL[0] + 0.5, FLL[1]], ...flown], ll);
  assert.deepEqual(out, flown);
});

test("isNonFlight hides spawns that never went anywhere", () => {
  assert.equal(isNonFlight({ source: "if", durationMin: 0, origin: null, destination: null, landings: 0 }), true);
  assert.equal(isNonFlight({ source: "recorded", durationMin: 6, distanceNm: 0 }), true);
  assert.equal(isNonFlight({ source: "recorded", durationMin: 6, distanceNm: 0, inProgress: true }), false);
  assert.equal(isNonFlight({ source: "if", durationMin: 340, origin: "KEWR", destination: "EDDF" }), false);
  assert.equal(isNonFlight({ source: "recorded", durationMin: 139, distanceNm: 1297 }), false);
  assert.equal(isNonFlight({ source: "offline", durationMin: 0 }), false);
});

test("startsAway spots a finished flight whose track begins mid-route", () => {
  const origin = { icao: "KEWR", lat: 40.69364, lon: -74.16862 };
  assert.equal(startsAway({ origin, track: [[51.39962, 2.07083], [51.3835, 2.16364]] }), true);
  assert.equal(startsAway({ origin, track: [[40.69814, -74.1767], [40.7, -74.17]] }), false);
  assert.equal(startsAway({ origin: null, track: [[51.39962, 2.07083]] }), false);
});
