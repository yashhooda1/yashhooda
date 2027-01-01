import { test } from "node:test";
import assert from "node:assert/strict";
import { dropSpikes, stillFlying, isNonFlight, startsAway, resumeTrim, summarize, estimatedParts,
  endsAirborne, takeoffMs, unlanded, apPlusExpired } from "../api/infinite-flight.js";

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

// Dec 22-23 UA1079 KFLL-KEWR, Live API route fixes north of Richmond: left at 18:03:41Z, resumed
// at 18:09:09Z at the 17:57:07Z position, left again at 18:12:59Z, resumed Dec 23 15:49:32Z
// at the same saved point and flown on to Newark.
const UA1079 = [
  [1797961973266, 37.47816, -77.7515], [1797962017076, 37.56003, -77.68539], [1797962048899, 37.61951, -77.63734],
  [1797962147833, 37.69171, -77.57888], [1797962227504, 37.78746, -77.50129], [1797962318170, 37.95702, -77.36301],
  [1797962446071, 38.19466, -77.16817], [1797962531328, 38.35046, -77.03205], [1797962621788, 38.51051, -76.87757],
  [1797962949846, 37.78543, -77.50293], [1797963024878, 37.92525, -77.38891], [1797963125456, 38.11247, -77.23575],
  [1797963179181, 38.21227, -77.15371],
  [1798040972218, 37.79056, -77.49881], [1798041036331, 37.92229, -77.39129], [1798041132705, 38.11877, -77.23058],
  [1798041226518, 38.31073, -77.07011], [1798041321996, 38.49639, -76.89117], [1798041417645, 38.68252, -76.71072],
].map((s) => [...s, 37001, 480, 25]);

test("resumeTrim drops the rewound stretches and reports one pause (Dec 22-23 UA1079)", () => {
  const { samples, pauses } = resumeTrim(UA1079);
  assert.deepEqual(samples.map((s) => s[0]), [
    1797961973266, 1797962017076, 1797962048899, 1797962147833, 1797962227504,
    1798040972218, 1798041036331, 1798041132705, 1798041226518, 1798041321996, 1798041417645,
  ]);
  assert.deepEqual(pauses, [[1797962227504, 1798040972218]]);
  const sum = summarize(UA1079);
  assert.equal(sum.pausedSec, Math.round((1798040972218 - 1797962227504) / 1000));
  assert.ok(sum.durationSec < 20 * 60, `flown ${sum.durationSec}s, not a day`);
});

test("resumeTrim leaves a gap in reception alone when the aircraft kept flying", () => {
  // Dec 12 UA1897: 20 minutes without fixes over the Gulf, 137 nm further on
  const gap = [[1797093417000, 27.59603, -83.52986, 32000, 419, 288], [1797094603153, 28.29944, -85.99934, 32001, 412, 284]];
  const { samples, pauses } = resumeTrim(gap);
  assert.equal(samples.length, 2);
  assert.deepEqual(pauses, []);
});

test("a live reading and a route fix a moment apart don't split the track", () => {
  // the live reading carries a report time a few seconds older than its position
  const pts = [...flown.slice(0, 5), [flown[4][0] + 300, flown[4][1] + 0.012, flown[4][2] - 0.004], ...flown.slice(5)];
  assert.equal(dropSpikes(pts, ll).length, pts.length);
});

// Dec 12 UA1897 KFLL-KIAH: the stored track starts at 16:34:19Z west of Tampa at FL320; Infinite
// Flight's logbook has it created (taken off) at 16:03:38Z from KFLL.
const UA1897 = [
  [1797093259327, 27.50243, -83.21484, 32001, 420, 286], [1797093417000, 27.59603, -83.52986, 32000, 419, 288],
  [1797094603153, 28.29944, -85.99934, 32001, 412, 284], [1797094635145, 28.31757, -86.06554, 32001, 412, 284],
];
const KFLL_META = { departedAt: "2026-12-12T16:03:38.533Z", originPos: [26.07134, -80.14947], originElevFt: 65 };

test("estimatedParts adds a lead-in from the airport and marks the gap (Dec 12 UA1897)", () => {
  const { samples, estimated } = estimatedParts(UA1897, [], KFLL_META);
  assert.equal(samples.length, UA1897.length + 1);
  assert.deepEqual(samples[0].slice(0, 4), [Date.parse(KFLL_META.departedAt), 26.07134, -80.14947, 65]);
  assert.deepEqual(estimated, [[Date.parse(KFLL_META.departedAt), UA1897[0][0]], [UA1897[1][0], UA1897[2][0]]]);
});

test("estimatedParts leaves a track that starts on the ground, and pauses, alone", () => {
  const ground = [[flown[0][0] - 30000, 26.074, -80.14, 75, 0, 238], ...flown.map((s) => [...s, 3000, 250, 0])];
  assert.deepEqual(estimatedParts(ground, [], KFLL_META).estimated, []);
  const { samples, pauses } = resumeTrim(UA1079);
  assert.deepEqual(estimatedParts(samples, pauses, {}).estimated, []);
});

// Dec 29 UA10 KIAH-EDDF: paused by AutoPilot+ at FL356, 558 kt, 278 nm out, then expired.
const H = 3600 * 1000;
const ua10 = [[0, 29.99, -95.34, 115, 0, 130], [60000, 30.0, -95.3, 900, 150, 60], [8 * H, 52.37, 2.16, 35600, 558, 112]];
const landed = [[0, 41.97, -87.9, 650, 0, 180], [60000, 41.9, -87.95, 1000, 160, 200], [2 * H, 29.98, -95.34, 97, 0, 90]];

test("a track that ends at cruise didn't land; one that ends parked did", () => {
  assert.equal(endsAirborne(ua10), true);
  assert.equal(endsAirborne(landed), false);
  assert.equal(endsAirborne([]), null);
  assert.equal(takeoffMs(ua10), 60000);
});

test("the IF logbook's landing count outranks the track", () => {
  assert.equal(unlanded(1, true), false);
  assert.equal(unlanded(0, null), true);
  assert.equal(unlanded(0, false), false);   // a 0-landing session that ended on the ground
  assert.equal(unlanded(null, true), true);
  assert.equal(unlanded(null, null), false);
});

test("an unlanded flight expires 48 hours after takeoff, a landed one never does", () => {
  const dep = Date.parse("2026-12-30T00:25:16Z");
  assert.equal(apPlusExpired({ landings: 0, airborneEnd: true, departedMs: dep, now: dep + 47 * H }), false);
  assert.equal(apPlusExpired({ landings: 0, airborneEnd: true, departedMs: dep, now: dep + 48 * H }), true);
  assert.equal(apPlusExpired({ landings: 1, airborneEnd: true, departedMs: dep, now: dep + 100 * H }), false);
  assert.equal(apPlusExpired({ landings: null, airborneEnd: false, departedMs: dep, now: dep + 100 * H }), false);
  assert.equal(apPlusExpired({ landings: 0, airborneEnd: true, departedMs: null, now: dep + 100 * H }), false);
});
