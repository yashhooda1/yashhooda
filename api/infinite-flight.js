// api/infinite-flight.js
// Infinite Flight live tracker for yashhooda.ai
//
// GET  /api/infinite-flight            -> current flight (live), last flight, or idle
// POST /api/infinite-flight            -> log an offline / Autopilot+ flight manually
//        headers: x-if-token: $IF_ADMIN_TOKEN
//        body:    { origin, destination, aircraft, callsign, waypoints:[["KIAH",29.98,-95.34], ...],
//                   startedAt, endedAt, note }
//        body:    { clear: true }       -> wipe the manual entry
//
// Env vars:
//   IF_API_KEY               Infinite Flight Live API key
//   IF_USERNAME              your Infinite Flight community username (case-insensitive match)
//   IF_ADMIN_TOKEN           shared secret for POSTing offline flights
//   UPSTASH_REDIS_REST_URL   (already set on this project)
//   UPSTASH_REDIS_REST_TOKEN (already set on this project)

import AIRPORT_CITIES from "../lib/airport-cities.js";

const API = "https://api.infiniteflight.com/public/v2";
// Accepts either env var name — INFINITE_FLIGHT_API_KEY is what's set on Vercel.
const IF_KEY = process.env.INFINITE_FLIGHT_API_KEY || process.env.IF_API_KEY;

const KEY_LIVE = "if:live";        // hot cache of the current live payload  (20s)
const KEY_LAST = "if:last";        // most recent completed flight            (60d)
const KEY_SEEN = "if:seen";        // first-sighting timestamp per flightId   (12h)
const KEY_FLEET = "if:fleet";      // aircraftId -> name map                  (24h)
const KEY_MANUAL = "if:manual";    // manually posted offline flight          (60d)
const KEY_REPLAYS = "if:replays";  // HASH flightId -> replay meta JSON (local logbook + index)
const KEY_REPLAY = "if:replay:";   // + flightId -> recorded samples           (180d)
const KEY_UID = "if:uid";          // IF userId for IF_USERNAME                (7d)
const KEY_LOGBOOK = "if:logbook";  // shaped last-N logbook payload            (5m)
const REPLAY_TTL = 60 * 60 * 24 * 180;
const LOGBOOK_SIZE = 5;
const KEY_LIVERIES = "if:liveries"; // liveryId -> aircraft name             (24h)

/* ------------------------------------------------------------------ redis */

const R_URL = process.env.UPSTASH_REDIS_REST_URL;
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(command) {
  if (!R_URL || !R_TOK) return null;
  try {
    const r = await fetch(R_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${R_TOK}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j.result ?? null;
  } catch {
    return null;
  }
}

async function rGet(key) {
  const v = await redis(["GET", key]);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

async function rSet(key, value, ttlSeconds) {
  const cmd = ["SET", key, JSON.stringify(value)];
  if (ttlSeconds) cmd.push("EX", String(ttlSeconds));
  return redis(cmd);
}

/* -------------------------------------------------------------- if client */

async function ifGet(path) {
  const r = await fetch(`${API}${path}`, {
     headers: { Authorization: `Bearer ${IF_KEY}` },
  });
  if (!r.ok) throw new Error(`IF ${path} -> ${r.status}`);
  const j = await r.json();
  // Live API v2 wraps everything as { errorCode, result }
  if (j && typeof j === "object" && "errorCode" in j) {
    if (j.errorCode !== 0) throw new Error(`IF ${path} errorCode ${j.errorCode}`);
    return j.result;
  }
  return j;
}

/* ------------------------------------------------------------------ geo */

const R_NM = 3440.065;
const rad = (d) => (d * Math.PI) / 180;

function nm(a, b) {
  if (!a || !b) return 0;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pathNm(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += nm(points[i - 1], points[i]);
  return total;
}

// The Live API's route history now and then carries one stray fix hundreds of miles
// off the real path (e.g. a point over Georgia on a KIAH-KLAX flight), which drew a
// line across the map and inflated the distance flown. Drop any fix the aircraft could
// only reach at an impossible ground speed. `get` maps an item to { lat, lon, ms }.
const MAX_GS_KT = 1200;
function impliedKt(a, b) {
  const hours = Math.max(Math.abs(b.ms - a.ms), 1000) / 3600000;
  return nm(a, b) / hours;
}
// A jump the aircraft couldn't have made. The slack matters for fixes a fraction of a second
// apart: a live reading stamped with a slightly older report time sits up to a mile or so off
// the route fix next to it, which read as thousands of knots and cut tracks into pieces
// (Dec 12 UA1897 KFLL-KIAH lost its takeoff and three stretches over the Gulf that way).
const JUMP_SLACK_NM = 2;
function tooFar(a, b) {
  return nm(a, b) > MAX_GS_KT * (Math.abs(b.ms - a.ms) / 3600000) + JUMP_SLACK_NM;
}
// Leftover fixes from a previous spawn (e.g. a run of points parked at KDEN before a
// KFLL-KEWR flight) come as a whole block, which the single-spike pass below keeps.
// Split the track wherever the aircraft would have to jump at an impossible speed,
// anchor on the newest block (or the biggest, when the newest is a lone fix or two),
// and keep only the blocks that join up with it.
//
// A lone bad fix right at a split must not cut the real flight in two. On Dec 24
// (UA169 KEWR-EDDF) one reading at 22:02:38Z lagged behind (64 kt at FL370), so the
// next fix looked like a 1,463 kt jump: the 541 fixes before it, 5.5 hours from the
// Newark gate, were thrown away as a "previous spawn". So when two blocks don't join
// end to start, try again without up to EDGE_FIXES - 1 fixes on either side of the split.
const EDGE_FIXES = 3;
function joinBlocks(pts, left, right) {
  for (let n = 0; n <= 2 * (EDGE_FIXES - 1); n++) {
    let best = null;
    for (let da = 0; da <= n; da++) {
      const db = n - da;
      if (da >= EDGE_FIXES || db >= EDGE_FIXES || da >= left.length || db >= right.length) continue;
      const pa = pts[left[left.length - 1 - da]], pb = pts[right[db]];
      if (tooFar(pa, pb)) continue;
      const kt = impliedKt(pa, pb);
      if (!best || kt < best.kt) best = { kt, keepLeft: left.length - da, fromRight: db };
    }
    if (best) return best;   // fewest fixes dropped; among those, the most plausible speed
  }
  return null;
}

function dropStaleBlocks(items, get) {
  if (!items || items.length < 2) return items || [];
  const pts = items.map(get);
  const segs = [[0]];
  for (let i = 1; i < pts.length; i++) {
    if (tooFar(pts[i - 1], pts[i])) segs.push([]);
    segs[segs.length - 1].push(i);
  }
  if (segs.length === 1) return items;
  let a = segs.length - 1;
  if (segs[a].length < 3) {
    a = segs.reduce((best, s, k) => (s.length > segs[best].length ? k : best), 0);
  }
  let kept = segs[a];
  for (let k = a - 1; k >= 0; k--) {
    const j = joinBlocks(pts, segs[k], kept);
    if (j) kept = [...segs[k].slice(0, j.keepLeft), ...kept.slice(j.fromRight)];
  }
  for (let k = a + 1; k < segs.length; k++) {
    const j = joinBlocks(pts, kept, segs[k]);
    if (j) kept = [...kept.slice(0, j.keepLeft), ...segs[k].slice(j.fromRight)];
  }
  const keep = new Set(kept);
  return items.filter((_, i) => keep.has(i));
}

function dropSpikes(items, get) {
  items = dropStaleBlocks(items, get);
  if (!items || items.length < 3) return items || [];
  const pts = items.map(get);
  const out = [];
  let prev = null;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], next = pts[i + 1];
    const badNext = next ? tooFar(p, next) : false;
    if (prev) {
      // isolated jump away from the path and back again (or a bad final fix)
      if (tooFar(prev, p) && (badNext || !next)) continue;
    } else if (badNext && pts[i + 2] && !tooFar(next, pts[i + 2])) {
      continue; // bad first fix
    }
    out.push(items[i]);
    prev = p;
  }
  return out;
}
const sampleLL = (s) => ({ lat: s[1], lon: s[2], ms: s[0] });

// Infinite Flight can resume a flight you left: the aircraft comes back at a saved point,
// sometimes behind where it was. Dec 22 UA1079 KFLL-KEWR was left over Maryland at 18:04Z,
// came back at 18:09Z at its 17:57Z position north of Richmond, was left again at 18:13Z and
// finished on Dec 23 from that same point at 15:49Z, so its replay ran 24:28:20. Drop each stretch that was flown and then rewound, and
// report the time away as pauses so the replay, the logbook and the card leave it out.
// Takes samples sorted by time ([ms, lat, lon, ...]); returns { samples, pauses: [[fromMs, toMs]] }.
const PAUSE_MS = 3 * 60 * 1000;   // no fixes for this long...
const PAUSE_KT = 60;              // ...while getting no further than this speed allows is a pause
const REWIND_NM = 5;              // a resume lands this close to an earlier fix of the same flight
function resumeTrim(samples) {
  const out = (samples || []).slice();
  const pauses = [];
  const at = (s) => ({ lat: s[1], lon: s[2] });
  for (let i = 1; i < out.length; i++) {
    if (out[i][0] - out[i - 1][0] < PAUSE_MS) continue;
    const back = at(out[i]);
    let best = i - 1, bestD = nm(at(out[i - 1]), back);
    for (let j = i - 2; j >= 0 && out[i - 1][0] - out[j][0] <= 3600 * 1000; j--) {
      const d = nm(at(out[j]), back);
      if (d < bestD) { best = j; bestD = d; }
    }
    if (best < i - 1 && bestD <= REWIND_NM && nm(at(out[i - 1]), back) > bestD + JUMP_SLACK_NM) {
      // the rewound stretch, and any pause inside it (UA1079 came back to the same point twice)
      while (pauses.length && pauses[pauses.length - 1][1] > out[best][0]) pauses.pop();
      out.splice(best + 1, i - 1 - best);
      i = best + 1;
    }
    const a = out[i - 1], b = out[i], hours = (b[0] - a[0]) / 3600000;
    if (b[0] - a[0] >= PAUSE_MS && nm(at(a), at(b)) / hours < PAUSE_KT) pauses.push([a[0], b[0]]);
  }
  return { samples: out, pauses };
}
const pausedMs = (pauses, upTo = Infinity) =>
  (pauses || []).reduce((t, [a, b]) => t + Math.max(0, Math.min(b, upTo) - a), 0);

/* -------------------------------------------------------- flight plan */

// flightPlanItems is a tree: SIDs/STARs/airways carry `children`.
// Flatten to leaves so we get every real fix with coordinates.
function flattenPlan(items, out = []) {
  for (const it of items || []) {
    if (it.children && it.children.length) {
      flattenPlan(it.children, out);
    } else if (it.location && (it.location.latitude || it.location.longitude)) {
      out.push({
        name: it.identifier || it.name || "",
        lat: it.location.latitude,
        lon: it.location.longitude,
        altitude: it.altitude ?? null,
      });
    }
  }
  return out;
}

const isIcao = (s) => /^[A-Z]{4}$/.test(s || "");

function endpointsFrom(leaves) {
  const origin = leaves.find((w) => isIcao(w.name)) || leaves[0] || null;
  const dest =
    [...leaves].reverse().find((w) => isIcao(w.name)) ||
    leaves[leaves.length - 1] ||
    null;
  return { origin, dest: dest === origin ? null : dest };
}

/* ---------------------------------------------------------- city names */

// "KIAH" -> "Houston". Overrides win over the OurAirports table (lib/airport-cities.js),
// e.g. Sugar Land Regional is listed under Houston but reads better as Houston-Sugar Land.
const CITY_OVERRIDES = {
  KSGR: "Houston-Sugar Land",
  EDDF: "Frankfurt",
};
function cityOf(icao) {
  const k = String(icao || "").trim().toUpperCase();
  if (!isIcao(k)) return null;
  return CITY_OVERRIDES[k] || AIRPORT_CITIES[k] || null;
}

// Adds city names to a live / last-flight payload without touching what's cached.
function withCities(p) {
  if (!p || typeof p !== "object") return p;
  const out = { ...p };
  if (p.origin && typeof p.origin === "object") out.origin = { ...p.origin, city: cityOf(p.origin.icao) };
  if (p.destination && typeof p.destination === "object") out.destination = { ...p.destination, city: cityOf(p.destination.icao) };
  if (Array.isArray(p.waypoints)) {
    out.waypoints = p.waypoints.map((w) => (w && isIcao(w.name) ? { ...w, city: cityOf(w.name) } : w));
  }
  return out;
}

/* ------------------------------------------------------------ fleet names */

async function aircraftName(aircraftId) {
  if (!aircraftId) return null;
  let fleet = await rGet(KEY_FLEET);
  if (!fleet) {
    try {
      const list = await ifGet("/aircraft");
      fleet = Object.fromEntries((list || []).map((a) => [a.id, a.name]));
      await rSet(KEY_FLEET, fleet, 86400);
    } catch {
      return null;
    }
  }
  return fleet[aircraftId] || null;
}

/* ------------------------------------------------------------ find flight */

async function findLiveFlight(username) {
  const sessions = await ifGet("/sessions");
  // Expert first — that's where the route endpoint is richest.
  const ordered = [...(sessions || [])].sort((a, b) => {
    const rank = (s) => (/expert/i.test(s.name) ? 0 : /training/i.test(s.name) ? 1 : 2);
    return rank(a) - rank(b);
  });

  const want = (username || "").toLowerCase();
  let missed = false;
  for (const s of ordered) {
    let flights;
    try {
      flights = await ifGet(`/sessions/${s.id}/flights`);
    } catch {
      missed = true;   // couldn't read this server, so "not found" isn't certain
      continue;
    }
    const mine = (flights || []).find(
      (f) => (f.username || "").toLowerCase() === want
    );
    if (mine) return { session: s, flight: mine };
  }
  return missed ? { unsure: true } : null;
}

// One missed lookup mid-flight (a server list that failed to load, or the flight briefly
// missing from it) used to flip the card to "Last flight · arrived" and finish the flight
// from its replay. Keep showing the last live reading until it has been gone this long.
const LIVE_GRACE_MS = 3 * 60 * 1000;
function stillFlying(last) {
  if (!last || last.mode === "offline" || last.endedAt || !last.updatedAt) return null;
  const age = Date.now() - Date.parse(last.updatedAt);
  if (!(age >= 0 && age < LIVE_GRACE_MS)) return null;
  const started = last.startedAt ? Date.parse(last.startedAt) : NaN;
  return {
    ...last,
    status: "live",
    holding: true,
    // count on from the last reading, which already leaves out any pause (resumeTrim)
    durationSec: last.durationSec != null ? last.durationSec + Math.round(age / 1000)
      : started ? Math.max(0, Math.floor((Date.now() - started) / 1000)) : null,
    etaSec: last.etaSec != null ? Math.max(0, last.etaSec - Math.round(age / 1000)) : null,
  };
}

async function buildLivePayload(session, flight) {
  const [planRaw, routeRaw, acName] = await Promise.all([
    ifGet(`/sessions/${session.id}/flights/${flight.flightId}/flightplan`).catch(() => null),
    ifGet(`/sessions/${session.id}/flights/${flight.flightId}/route`).catch(() => null),
    aircraftName(flight.aircraftId),
  ]);

  const leaves = flattenPlan(planRaw?.flightPlanItems);
  const { origin, dest } = endpointsFrom(leaves);

  const track = dropSpikes((routeRaw || [])
    .filter((p) => p.latitude != null && p.longitude != null)
    .map((p) => ({
      lat: p.latitude,
      lon: p.longitude,
      alt: p.altitude,
      gs: p.groundSpeed,
      trk: p.track,
      t: p.date,
    })), (p) => ({ lat: p.lat, lon: p.lon, ms: Date.parse(p.t) }));

  // Start time: first route sample if available, otherwise the first moment
  // this endpoint ever saw the flight (Casual server has no route history).
  let startedAt = track[0]?.t || null;
  if (!startedAt) {
    const seenKey = `${KEY_SEEN}:${flight.flightId}`;
    let seen = await rGet(seenKey);
    if (!seen) {
      seen = new Date().toISOString();
      await rSet(seenKey, seen, 43200);
    }
    startedAt = seen;
  }

  const here = { lat: flight.latitude, lon: flight.longitude };
  // A resumed flight: leave out what was rewound and the time spent away (resumeTrim).
  const resumed = resumeTrim(track.map((p) => [Date.parse(p.t), p.lat, p.lon, p]));
  const flown = resumed.samples.map((x) => x[3]);
  const flownNm = flown.length > 1 ? pathNm(flown) : 0;
  const totalNm =
    origin && dest ? pathNm([origin, ...leaves.slice(1, -1), dest]) : flownNm;
  const remainingNm = dest ? nm(here, dest) : null;

  let progressPct = null;
  if (totalNm > 0 && remainingNm != null) {
    progressPct = Math.max(0, Math.min(100, ((totalNm - remainingNm) / totalNm) * 100));
  }

  const durationSec = startedAt
    ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime() - pausedMs(resumed.pauses)) / 1000))
    : null;

  let etaSec = null;
  if (remainingNm != null && flight.speed > 40) {
    etaSec = Math.round((remainingNm / flight.speed) * 3600);
  }

  // Record the flown track (with altitude / speed / time) so the logbook can
  // replay this flight after it ends. Best-effort: never blocks the live view.
  await captureReplay({
    id: flight.flightId,
    callsign: flight.callsign || null,
    aircraft: acName,
    server: session.name,
    origin: origin ? origin.name : null,
    destination: dest ? dest.name : null,
    originPos: origin ? [r5(origin.lat), r5(origin.lon)] : null,
    destinationPos: dest ? [r5(dest.lat), r5(dest.lon)] : null,
    startedAt,
  }, track, flight).catch(() => null);

  return {
    status: "live",
    mode: "online",
    server: session.name,
    flightId: flight.flightId,
    callsign: flight.callsign || null,
    username: flight.username || null,
    virtualOrganization: flight.virtualOrganization || null,
    aircraft: acName,
    origin: origin ? { icao: origin.name, lat: origin.lat, lon: origin.lon } : null,
    destination: dest ? { icao: dest.name, lat: dest.lat, lon: dest.lon } : null,
    waypoints: leaves.map((w) => ({ name: w.name, lat: w.lat, lon: w.lon })),
    position: {
      lat: flight.latitude,
      lon: flight.longitude,
      altitudeFt: flight.altitude,
      groundSpeedKts: flight.speed,
      verticalSpeedFpm: flight.verticalSpeed,
      headingDeg: flight.heading,
      trackDeg: flight.track,
    },
    track: flown.map((p) => [p.lat, p.lon]),
    startedAt,
    durationSec,
    etaSec,
    distanceNm: {
      flown: Math.round(flownNm),
      total: Math.round(totalNm),
      remaining: remainingNm == null ? null : Math.round(remainingNm),
    },
    progressPct: progressPct == null ? null : Math.round(progressPct),
    updatedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------- logbook + replay */
//
// GET /api/infinite-flight?view=logbook   -> last 5 flights (IF logbook, merged with
//                                            flights this endpoint recorded itself)
// GET /api/infinite-flight?replay=<id>    -> time-stamped samples for one flight
//
// Sample format (compact, one array per fix):
//   [epochMs, lat, lon, altitudeFt, groundSpeedKts, trackDeg]
// The Live API reports ground speed, not indicated airspeed, so the replay shows GS.

const r5 = (v) => (v == null || isNaN(v) ? null : Math.round(v * 1e5) / 1e5);
const ri = (v) => (v == null || isNaN(v) ? null : Math.round(v));
const MAX_SAMPLES = 4000;

function toSample(t, lat, lon, alt, gs, trk) {
  const ms = typeof t === "number" ? t : Date.parse(t);
  if (!ms || lat == null || lon == null) return null;
  return [ms, r5(lat), r5(lon), ri(alt), ri(gs), ri(trk)];
}

// Keeps every fix as recorded and filters on read, so a filter mistake can't destroy a track
// for good: one did on Dec 12 (UA1897), after Infinite Flight had stopped serving its route.
function mergeSamples(a, b) {
  const byT = new Map();
  for (const s of [...(a || []), ...(b || [])]) if (s && s[0]) byT.set(s[0], s);
  let out = [...byT.values()].sort((x, y) => x[0] - y[0]);
  while (out.length > MAX_SAMPLES) out = out.filter((_, i) => i % 2 === 0 || i === out.length - 1);
  return out;
}

// Distance and time leave out stretches that were rewound and time spent away (resumeTrim).
function summarize(samples) {
  const { samples: flown, pauses } = resumeTrim(samples);
  let maxAlt = 0, dist = 0;
  for (let i = 0; i < flown.length; i++) {
    if (flown[i][3] > maxAlt) maxAlt = flown[i][3];
    if (i) dist += nm({ lat: flown[i - 1][1], lon: flown[i - 1][2] }, { lat: flown[i][1], lon: flown[i][2] });
  }
  const first = flown[0], last = flown[flown.length - 1];
  const paused = pausedMs(pauses);
  return {
    count: samples.length,
    maxAltFt: maxAlt,
    distanceNm: Math.round(dist),
    startedAt: first ? new Date(first[0]).toISOString() : null,
    endedAt: last ? new Date(last[0]).toISOString() : null,
    durationSec: first && last ? Math.round((last[0] - first[0] - paused) / 1000) : null,
    pausedSec: Math.round(paused / 1000),
  };
}

async function hGetMeta(id) {
  const v = await redis(["HGET", KEY_REPLAYS, id]);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

async function hAllMeta() {
  const flat = (await redis(["HGETALL", KEY_REPLAYS])) || [];
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    try { out.push({ id: flat[i], ...JSON.parse(flat[i + 1]) }); } catch { /* skip */ }
  }
  return out;
}

async function storeReplay(id, meta, samples) {
  const stored = await rGet(KEY_REPLAY + id);
  const merged = mergeSamples(stored, samples);
  const prev = await hGetMeta(id);
  const sum = summarize(dropSpikes(merged, sampleLL));
  if (prev && prev.count === sum.count && prev.endedAt === sum.endedAt) return prev;   // nothing new
  if (!stored && prev && prev.count > sum.count) return prev;   // stored track unreadable — don't shrink it
  const full = { ...(prev || {}), ...meta, ...sum };
  await rSet(KEY_REPLAY + id, merged, REPLAY_TTL);
  await redis(["HSET", KEY_REPLAYS, id, JSON.stringify(full)]);
  await redis(["DEL", KEY_LOGBOOK]);
  return full;
}

// Called on every live refresh. Route history (Expert/Training) is merged with
// the current position, so even the Casual server builds a track over time.
async function captureReplay(meta, track, flight) {
  const samples = (track || []).map((p) => toSample(p.t, p.lat, p.lon, p.alt, p.gs, p.trk));
  samples.push(toSample(
    flight.lastReport || Date.now(), flight.latitude, flight.longitude,
    flight.altitude, flight.speed, flight.track ?? flight.heading
  ));
  const clean = samples.filter(Boolean);
  if (!clean.length) return null;
  return storeReplay(meta.id, meta, clean);
}

async function ifPost(path, body) {
  const r = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${IF_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`IF ${path} -> ${r.status}`);
  const j = await r.json();
  if (j && typeof j === "object" && "errorCode" in j) {
    if (j.errorCode !== 0) throw new Error(`IF ${path} errorCode ${j.errorCode}`);
    return j.result;
  }
  return j;
}

async function ifUserId() {
  const cached = await rGet(KEY_UID);
  if (cached) return cached;
  const res = await ifPost("/users", { discourseNames: [process.env.IF_USERNAME] });
  const uid = Array.isArray(res) && res[0] ? res[0].userId : null;
  if (uid) await rSet(KEY_UID, uid, 60 * 60 * 24 * 7);
  return uid;
}

async function fleetMap() {
  let fleet = await rGet(KEY_FLEET);
  if (!fleet) {
    try {
      const list = await ifGet("/aircraft");
      fleet = Object.fromEntries((list || []).map((a) => [a.id, a.name]));
      await rSet(KEY_FLEET, fleet, 86400);
    } catch {
      fleet = {};
    }
  }
  return fleet;
}

// Expert/Training keep the flown route for a while after landing — try it for
// logbook entries this endpoint never saw live. Misses are remembered for 6h.
async function fetchRemoteReplay(entry) {
  if (await redis(["GET", `if:noroute:${entry.id}`])) return null;
  try {
    const pts = await ifGet(`/flight/${entry.id}/route`);
    const samples = (pts || [])
      .map((p) => toSample(p.date, p.latitude, p.longitude, p.altitude, p.groundSpeed, p.track))
      .filter(Boolean);
    if (samples.length >= 2) {
      return storeReplay(entry.id, {
        id: entry.id, callsign: entry.callsign, aircraft: entry.aircraft, server: entry.server,
        origin: entry.origin, destination: entry.destination,
      }, samples);
    }
  } catch { /* fall through */ }
  await redis(["SET", `if:noroute:${entry.id}`, "1", "EX", "21600"]);
  return null;
}

// The user-flights logbook reports aircraftId as all zeros (IF plans to drop it in
// favour of liveryId), so resolve the aircraft type from the livery instead.
const ZERO_ID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
async function liveryMap() {
  let map = await rGet(KEY_LIVERIES);
  if (map) return map;
  try {
    const list = await ifGet("/aircraft/liveries");
    map = {};
    for (const l of list || []) {
      const name = l.aircraftName || l.aircraft || null;
      if (l.id && name) map[l.id] = name;
    }
    if (Object.keys(map).length) await rSet(KEY_LIVERIES, map, 86400);
  } catch {
    map = {};
  }
  return map;
}

function logbookAircraft(f, fleet, liveries) {
  const byType = f.aircraftId && !ZERO_ID.test(f.aircraftId) ? fleet[f.aircraftId] : null;
  return byType || (f.liveryId ? liveries[f.liveryId] : null) || null;
}

function matchMeta(entry, metas) {
  const exact = metas.find((m) => m.id === entry.id);
  if (exact) return exact;
  const c = Date.parse(entry.date);
  if (!c) return null;
  const slack = 45 * 60 * 1000;
  let best = null, bestGap = Infinity;
  for (const m of metas) {
    if (m.matched || m.manual) continue;
    const s = Date.parse(m.startedAt), e = Date.parse(m.endedAt);
    if (!s || !e || c < s - slack || c > e + slack) continue;
    if (entry.callsign && m.callsign && entry.callsign.toLowerCase() !== m.callsign.toLowerCase()) continue;
    const gap = Math.min(Math.abs(c - s), Math.abs(c - e));
    if (gap < bestGap) { best = m; bestGap = gap; }
  }
  return best;
}

// A spawn that never went anywhere (a respawn at the gate, a session that dropped before
// pushback) isn't a flight: IF lists some as 0-minute "???? -> ????" rows, and this site
// recorded one on Dec 24 as a second 6-minute KEWR-EDDF flight. Keep them out of the logbook.
function isNonFlight(e) {
  if (e.inProgress) return false;
  if (e.source === "if") return !(e.durationMin > 0) && !e.origin && !e.destination && !e.landings;
  if (e.source === "recorded") return (e.distanceNm ?? 0) < 5 && (e.durationMin ?? 0) < 15;
  return false;
}

function metaToEntry(m) {
  const ended = Date.parse(m.endedAt);
  return {
    id: m.id,
    date: m.startedAt || m.endedAt,
    origin: m.origin || null,
    destination: m.destination || null,
    aircraft: m.aircraft || null,
    callsign: m.callsign || null,
    server: m.server || null,
    durationMin: m.durationSec != null ? Math.round(m.durationSec / 60) : null,
    distanceNm: m.distanceNm ?? null,
    maxAltFt: m.maxAltFt ?? null,
    landings: null,
    replayId: m.count >= 2 ? m.id : null,
    inProgress: !m.manual && ended && Date.now() - ended < 90 * 1000,
    source: m.manual ? "offline" : "recorded",
  };
}

// A logbook entry for a flight that expired on AutoPilot+. IF entries carry landings and the
// takeoff time; recorded ones go by their track.
async function expiredEntry(e, replayId = e.replayId) {
  if (e.inProgress || e.source === "offline" || e.landings > 0) return false;
  const dep = Date.parse(e.date);
  if (!dep || Date.now() - dep < AP_PLUS_MS) return false;
  const samples = replayId ? await cleanSamples(replayId) : [];
  const departedMs = e.source === "if" ? dep : takeoffMs(samples) || dep;
  return apPlusExpired({ landings: e.landings ?? null, airborneEnd: endsAirborne(samples), departedMs });
}

async function buildLogbook() {
  const metas = await hAllMeta();
  let entries = [];
  let source = "recorded";
  const expired = new Set();   // flights that expired on AutoPilot+ (see apPlusExpired)

  if (IF_KEY && process.env.IF_USERNAME) {
    try {
      const uid = await ifUserId();
      if (uid) {
        const page = await ifGet(`/users/${uid}/flights?page=1`);
        const list = Array.isArray(page) ? page : page?.data || [];
        const [fleet, liveries] = await Promise.all([fleetMap(), liveryMap()]);
        const listed = list
          .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
          .map((f) => ({
            id: f.id,
            date: f.created,
            origin: f.originAirport || null,
            destination: f.destinationAirport || null,
            aircraft: logbookAircraft(f, fleet, liveries),
            callsign: f.callsign || null,
            server: f.server || null,
            durationMin: f.totalTime != null ? Math.round(f.totalTime)
              : (f.dayTime != null || f.nightTime != null) ? Math.round((f.dayTime || 0) + (f.nightTime || 0)) : null,
            distanceNm: null,
            maxAltFt: null,
            landings: f.landingCount ?? null,
            xp: f.xp ?? null,
            replayId: null,
            inProgress: false,
            source: "if",
          }))
          .filter((e) => !isNonFlight(e));
        entries = [];
        for (const e of listed) {
          if (entries.length >= LOGBOOK_SIZE) break;
          if (await expiredEntry(e, e.id)) { expired.add(e.id); continue; }
          entries.push(e);
        }
        source = "if";
      }
    } catch { entries = []; source = "recorded"; }
  }

  for (const m of metas) if (expired.has(m.id)) m.matched = true;

  // Attach recorded replays to IF logbook entries (by id, else by time overlap).
  const missing = [];
  for (const e of entries) {
    const m = matchMeta(e, metas);
    if (m && m.count >= 2) {
      m.matched = true;
      e.replayId = m.id;
      e.distanceNm = m.distanceNm ?? null;
      e.maxAltFt = m.maxAltFt ?? null;
      e.origin = e.origin || m.origin || null;
      e.destination = e.destination || m.destination || null;
      e.aircraft = e.aircraft || m.aircraft || null;
    } else if (m) {
      m.matched = true;
    } else {
      missing.push(e);
    }
  }
  const fetched = await Promise.all(missing.map((e) => fetchRemoteReplay(e)));
  fetched.forEach((m, i) => {
    if (!m) return;
    const e = missing[i];
    e.replayId = e.id;
    e.distanceNm = m.distanceNm ?? null;
    e.maxAltFt = m.maxAltFt ?? null;
  });

  // Recorded / offline flights the IF logbook doesn't have (in-progress, Solo).
  for (const m of metas) {
    if (m.matched) continue;
    const e = metaToEntry(m);
    if (!isNonFlight(e) && !(await expiredEntry(e))) entries.push(e);
  }

  entries.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  return { flights: entries.slice(0, LOGBOOK_SIZE), source, updatedAt: new Date().toISOString() };
}

async function handleLogbook(res) {
  let payload = await rGet(KEY_LOGBOOK);
  if (!payload) {
    payload = await buildLogbook();
    await rSet(KEY_LOGBOOK, payload, 300);
  }
  // The IF logbook lists the flight that's still in the air as a finished one.
  const live = await rGet(KEY_LIVE);
  const liveId = live && live.status === "live" ? live.flightId : null;
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
  return res.status(200).json({
    ...payload,
    flights: (payload.flights || []).map((f) => ({
      ...f, originCity: cityOf(f.origin), destinationCity: cityOf(f.destination),
      inProgress: !!(f.inProgress || (liveId && (f.id === liveId || f.replayId === liveId))),
    })),
  });
}

// Pull the Live API's full route for a flight (at most every 30s) into its stored replay.
async function pullRoute(id, cur, meta, samples) {
  if (!IF_KEY || !(await redis(["SET", `if:rr:${id}`, "1", "NX", "EX", "30"]))) return { meta, samples };
  try {
    const pts = await ifGet(`/flight/${id}/route`);
    const fresh = (pts || [])
      .map((p) => toSample(p.date, p.latitude, p.longitude, p.altitude, p.groundSpeed, p.track))
      .filter(Boolean);
    if (fresh.length) {
      meta = await storeReplay(id, meta || { id, callsign: cur.callsign, aircraft: cur.aircraft,
        server: cur.server, origin: cur.origin && cur.origin.icao,
        destination: cur.destination && cur.destination.icao, startedAt: cur.startedAt }, fresh) || meta;
      samples = await rGet(KEY_REPLAY + id) || samples;
    }
  } catch { /* keep what's stored */ }
  return { meta, samples };
}

// The last-flight card is a snapshot from the last time someone had the page open while
// flying, so it can stop mid-route. Once the flight is gone from the server, finish it
// from the recorded replay: the full track to the gate, final position, time and distance.
// A flight finished while the track was missing its start (see joinBlocks) starts far from
// its origin airport. Try to rebuild it from the Live API route for a day after landing,
// at most every 10 minutes, while the route is still there.
const REPAIR_WINDOW_MS = 24 * 3600 * 1000;
function startsAway(p) {
  const o = p && p.origin, t = p && p.track && p.track[0];
  return !!(o && o.lat != null && t && nm({ lat: t[0], lon: t[1] }, o) > 25);
}

async function finishLast(last) {
  if (!last || !last.flightId || last.mode === "offline") return last;
  if (last.endedAt) {
    if (!startsAway(last) || Date.now() - Date.parse(last.endedAt) > REPAIR_WINDOW_MS) return last;
    if (!(await redis(["SET", `if:repair:${last.flightId}`, "1", "NX", "EX", "600"]))) return last;
  }
  let samples = await rGet(KEY_REPLAY + last.flightId);
  const meta = await hGetMeta(last.flightId);
  ({ samples } = await pullRoute(last.flightId, last, meta, samples));
  samples = dropSpikes(samples || [], sampleLL);
  if (samples.length < 2) return last;
  const sum = summarize(samples);
  const { samples: flown } = resumeTrim(samples);
  const end = samples[samples.length - 1];
  const here = { lat: end[1], lon: end[2] };
  const dest = last.destination;
  const remaining = dest && dest.lat != null ? Math.round(nm(here, dest)) : null;
  const total = last.distanceNm && last.distanceNm.total;
  const t0 = Math.min(samples[0][0], Date.parse(last.startedAt) || Infinity);
  const startedAt = new Date(t0).toISOString();
  const done = {
    ...last,
    startedAt,
    position: { lat: end[1], lon: end[2], altitudeFt: end[3], groundSpeedKts: end[4],
      verticalSpeedFpm: 0, headingDeg: end[5], trackDeg: end[5] },
    track: flown.map((s) => [s[1], s[2]]),
    durationSec: Math.max(0, Math.round((end[0] - t0) / 1000) - sum.pausedSec),
    etaSec: null,
    distanceNm: { flown: sum.distanceNm, total: total ?? sum.distanceNm, remaining },
    progressPct: total > 0 && remaining != null
      ? Math.round(Math.max(0, Math.min(100, ((total - remaining) / total) * 100))) : 100,
    updatedAt: sum.endedAt,
    endedAt: sum.endedAt,
  };
  await rSet(KEY_LAST, done, 60 * 60 * 24 * 60);
  return done;
}

/* ------------------------------------------------- Autopilot+ expiry */
// AutoPilot+ keeps a flight going on Infinite Flight's servers, pauses it about 30 minutes
// before arrival and holds it for 48 hours. One that's never picked back up expires in the app
// without landing: Dec 29 UA10 KIAH-EDDF stopped at 08:11Z on Dec 30 at FL356, 558 kt and
// 278 nm out, and the site kept showing it as arrived. The Live API has no "expired" flag:
// the flight drops off the server and Infinite Flight's logbook lists it with landingCount 0.
// So a flight counts as expired once it never landed (no landing in the IF logbook, or a
// recorded track that ends in the air) and 48 hours have passed since takeoff, the earliest
// AutoPilot+ could have gone on. It's left out on read, not deleted, so a flight that's
// picked back up comes back with its live reading.
const AP_PLUS_MS = 48 * 3600 * 1000;
const AIRBORNE_KT = 60;

// samples are cleaned ([ms, lat, lon, alt, gs, trk]); null when there's nothing to go on
function endsAirborne(samples) {
  const end = samples && samples[samples.length - 1];
  return end && end[4] != null ? end[4] >= AIRBORNE_KT : null;
}
function takeoffMs(samples) {
  const s = (samples || []).find((x) => x[4] != null && x[4] >= AIRBORNE_KT);
  return s ? s[0] : null;
}
// landings from the IF logbook (null when unknown) outrank the track; a track that ends on
// the ground keeps a 0-landing session (a taxi, a spawn) from counting as an expired flight
function unlanded(landings, airborneEnd) {
  if (landings > 0) return false;
  if (landings === 0) return airborneEnd !== false;
  return airborneEnd === true;
}
function apPlusExpired({ landings = null, airborneEnd = null, departedMs, now = Date.now() }) {
  return unlanded(landings, airborneEnd) && !!departedMs && now - departedMs >= AP_PLUS_MS;
}

// Landing count and takeoff time from the IF logbook, remembered for a while.
async function ifLandings(id) {
  const none = { landings: null, created: null };
  if (!IF_KEY || !process.env.IF_USERNAME || !id || id.startsWith("manual-")) return none;
  const key = `if:landed:${id}`;
  const hit = await rGet(key);
  if (hit) return hit;
  let out = none;
  try {
    const uid = await ifUserId();
    const f = uid ? await ifGet(`/users/${uid}/flights/${id}`) : null;
    if (f) out = { landings: f.landingCount ?? null, created: f.created || null };
  } catch { /* not in the logbook yet, or IF is down */ }
  await rSet(key, out, out.landings > 0 ? 30 * 86400 : 600);
  return out;
}

async function cleanSamples(id) {
  return dropSpikes((await rGet(KEY_REPLAY + id)) || [], sampleLL);
}

// The card for a flight that ended: did it land, and has it expired on AutoPilot+?
async function lastStatus(last) {
  const gs = last.position && last.position.groundSpeedKts;
  const airborneEnd = gs == null ? null : gs >= AIRBORNE_KT;
  if (airborneEnd === false) return { unlanded: false, expired: false };
  const { landings, created } = await ifLandings(last.flightId);
  const departedMs = Date.parse(created || "") || Date.parse(last.startedAt || "") || null;
  return {
    unlanded: unlanded(landings, airborneEnd),
    expired: apPlusExpired({ landings, airborneEnd, departedMs }),
  };
}

// When the last flight expired, show the newest recorded flight that landed instead.
async function previousLanded(skipId) {
  const metas = (await hAllMeta())
    .filter((m) => m.id !== skipId && !m.manual && m.count >= 2 && !isNonFlight(metaToEntry(m)))
    .sort((a, b) => (Date.parse(b.endedAt) || 0) - (Date.parse(a.endedAt) || 0));
  for (const m of metas.slice(0, 3)) {
    const samples = await cleanSamples(m.id);
    if (samples.length < 2 || endsAirborne(samples) !== false) continue;
    return lastFromReplay(m, samples);
  }
  return null;
}

async function lastFromReplay(m, samples) {
  const sum = summarize(samples);
  const { samples: flown } = resumeTrim(samples);
  const end = samples[samples.length - 1];
  const apt = async (icao, pos) => {
    if (!icao) return null;
    const a = pos ? { lat: pos[0], lon: pos[1] } : await airportInfo(icao);
    return { icao, lat: a ? a.lat : null, lon: a ? a.lon : null };
  };
  const [origin, destination] = await Promise.all([apt(m.origin, m.originPos), apt(m.destination, m.destinationPos)]);
  const here = { lat: end[1], lon: end[2] };
  return {
    status: "last",
    mode: "online",
    server: m.server || null,
    flightId: m.id,
    callsign: m.callsign || null,
    username: process.env.IF_USERNAME || null,
    aircraft: m.aircraft || null,
    origin,
    destination,
    waypoints: [origin, destination].filter((a) => a && a.lat != null).map((a) => ({ name: a.icao, lat: a.lat, lon: a.lon })),
    position: { lat: end[1], lon: end[2], altitudeFt: end[3], groundSpeedKts: end[4],
      verticalSpeedFpm: 0, headingDeg: end[5], trackDeg: end[5] },
    track: flown.map((s) => [s[1], s[2]]),
    startedAt: sum.startedAt,
    durationSec: sum.durationSec,
    etaSec: null,
    distanceNm: { flown: sum.distanceNm, total: sum.distanceNm,
      remaining: destination && destination.lat != null ? Math.round(nm(here, destination)) : null },
    progressPct: 100,
    updatedAt: sum.endedAt,
    endedAt: sum.endedAt,
  };
}

// Where a recorded track has holes, say so instead of passing a straight line off as flown.
// Gaps of PAUSE_MS or more while the aircraft kept moving are estimated stretches. A track
// that starts in the air (Dec 12 UA1897 KFLL-KIAH: first fix at 16:34Z west of Tampa at
// FL320, after the takeoff, the climb and three later stretches were lost and Infinite
// Flight had stopped serving the route) gets an estimated lead-in from the origin airport
// at the takeoff time. Infinite Flight's logbook gives that time as the flight's `created`:
// on Dec 22 UA1079 and Dec 24 UA169 it matches the takeoff fix to the second.
const AIRBORNE_FT = 5000;
async function airportInfo(icao) {
  if (!isIcao(icao)) return null;
  const key = `if:apt:${icao}`;
  const hit = await rGet(key);
  if (hit) return hit.lat == null ? null : hit;
  let info = { lat: null };
  try {
    const a = await ifGet(`/airport/${icao}`);
    if (a && a.latitude != null) info = { lat: r5(a.latitude), lon: r5(a.longitude), elevFt: ri(a.elevation) };
  } catch { /* remembered as unknown below */ }
  await rSet(key, info, info.lat == null ? 6 * 3600 : 30 * 86400);
  return info.lat == null ? null : info;
}

async function departureOf(id, meta) {
  if (meta && meta.departedAt && meta.originPos) return meta;
  if (!IF_KEY || id.startsWith("manual-")) return meta;
  if (!(await redis(["SET", `if:dep:${id}`, "1", "NX", "EX", "21600"]))) return meta;   // tried lately
  try {
    const uid = await ifUserId();
    const f = uid ? await ifGet(`/users/${uid}/flights/${id}`) : null;
    if (!f || !f.created) return meta;
    const icao = (meta && meta.origin) || f.originAirport;
    const apt = await airportInfo(icao);
    const next = { ...(meta || { id }), departedAt: new Date(f.created).toISOString(),
      origin: icao || null, ...(apt ? { originPos: [apt.lat, apt.lon], originElevFt: apt.elevFt } : {}) };
    await redis(["HSET", KEY_REPLAYS, id, JSON.stringify(next)]);
    return next;
  } catch {
    return meta;
  }
}

function estimatedParts(samples, pauses, meta) {
  const estimated = [];
  let out = samples;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (b[0] - a[0] < PAUSE_MS) continue;
    if (pauses.some(([x, y]) => x === a[0] && y === b[0])) continue;
    estimated.push([a[0], b[0]]);
  }
  const first = samples[0];
  const dep = meta && Date.parse(meta.departedAt), o = meta && meta.originPos;
  if (first && first[3] > AIRBORNE_FT && dep && o && dep < first[0] && first[0] - dep < 3 * 3600 * 1000) {
    const from = { lat: o[0], lon: o[1], ms: dep }, to = { lat: first[1], lon: first[2], ms: first[0] };
    if (!tooFar(from, to)) {
      const y = Math.sin(rad(to.lon - from.lon)) * Math.cos(rad(to.lat));
      const x = Math.cos(rad(from.lat)) * Math.sin(rad(to.lat)) -
        Math.sin(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.cos(rad(to.lon - from.lon));
      const brg = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
      out = [[dep, o[0], o[1], meta.originElevFt ?? null, null, brg], ...samples];
      estimated.unshift([dep, first[0]]);
    }
  }
  return { samples: out, estimated };
}

async function handleReplay(res, id) {
  if (!/^[\w-]{1,80}$/.test(id || "")) return res.status(400).json({ error: "Bad flight id." });
  let samples = await rGet(KEY_REPLAY + id);
  let meta = await hGetMeta(id);
  if ((!samples || samples.length < 2) && IF_KEY && !id.startsWith("manual-")) {
    meta = await fetchRemoteReplay({ id }) || meta;
    samples = await rGet(KEY_REPLAY + id);
  }
  // The newest online flight may still be in the air. Its stored track only grows while
  // someone has the live panel open, so pull the Live API route (at most every 30s)
  // before answering — otherwise the replay stops wherever the last visitor left it.
  const [live, last] = await Promise.all([rGet(KEY_LIVE), rGet(KEY_LAST)]);
  let cur = [live, last].find((p) => p && p.flightId === id) || null;
  const airborne = !!(live && live.status === "live" && live.flightId === id);
  if (cur && !airborne && meta && meta.endedAt && Date.now() - Date.parse(meta.endedAt) > 6 * 3600 * 1000) cur = null;  // long landed
  if (cur) ({ meta, samples } = await pullRoute(id, cur, meta, samples));
  if (!samples || samples.length < 2) {
    return res.status(404).json({ error: "No recorded track for this flight." });
  }
  samples = dropSpikes(samples, sampleLL);   // stored as recorded; cleaned on read
  if (!airborne && !id.startsWith("manual-") && endsAirborne(samples)) {
    const dep = takeoffMs(samples);
    if (dep && Date.now() - dep >= AP_PLUS_MS) {
      const { landings, created } = await ifLandings(id);
      if (apPlusExpired({ landings, airborneEnd: true, departedMs: Date.parse(created || "") || dep })) {
        res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
        return res.status(404).json({ error: "This flight expired on Autopilot+ before landing.", expired: true });
      }
    }
  }
  const sum = summarize(samples);
  const trimmed = resumeTrim(samples);
  if (trimmed.samples[0] && trimmed.samples[0][3] > AIRBORNE_FT) meta = await departureOf(id, meta);
  const est = estimatedParts(trimmed.samples, trimmed.pauses, meta);
  const inProgress = !!(airborne ||
    (cur && sum.endedAt && Date.now() - Date.parse(sum.endedAt) < 3 * 60 * 1000));
  const recent = inProgress || (meta && meta.endedAt && Date.now() - Date.parse(meta.endedAt) < 10 * 60 * 1000);
  res.setHeader("Cache-Control", inProgress
    ? "public, s-maxage=15, stale-while-revalidate=30"
    : recent
    ? "public, s-maxage=30, stale-while-revalidate=60"
    : "public, s-maxage=3600, stale-while-revalidate=86400");
  const pos = (a) => (a && a.lat != null && a.lon != null ? [a.lat, a.lon] : null);
  return res.status(200).json({
    id, ...(meta || {}), ...sum,
    originCity: cityOf(meta && meta.origin), destinationCity: cityOf(meta && meta.destination),
    inProgress,
    // real airport positions when we know them, so an unfinished track isn't labelled as
    // arrived and a track that starts mid-route isn't labelled as the origin
    originPos: (cur && pos(cur.origin)) || (meta && meta.originPos) || null,
    destinationPos: (cur && pos(cur.destination)) || (meta && meta.destinationPos) || null,
    pauses: trimmed.pauses,
    estimated: est.estimated,   // [fromMs, toMs]: drawn as estimated, not flown as recorded
    samples: est.samples,
  });
}

/* -------------------------------------------------------------- handlers */

async function handlePost(req, res) {
  const token = req.headers["x-if-token"];
  if (!process.env.IF_ADMIN_TOKEN || token !== process.env.IF_ADMIN_TOKEN) {
    return res.status(401).json({ error: "Bad or missing x-if-token." });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

  if (body.clear) {
    await redis(["DEL", KEY_MANUAL]);
    return res.status(200).json({ ok: true, cleared: true });
  }

  if (!body.origin || !body.destination) {
    return res.status(400).json({ error: "origin and destination are required." });
  }

  // waypoints: [["KIAH", 29.98, -95.34], ["DAS", 31.1, -94.0], ...]
  const waypoints = (body.waypoints || []).map((w) =>
    Array.isArray(w) ? { name: w[0], lat: w[1], lon: w[2] } : w
  );

  const started = body.startedAt ? new Date(body.startedAt) : null;
  const ended = body.endedAt ? new Date(body.endedAt) : null;

  const entry = {
    status: "last",
    mode: "offline",
    server: "Solo / Autopilot+",
    callsign: body.callsign || null,
    aircraft: body.aircraft || null,
    origin: waypoints[0] || { icao: body.origin },
    destination: waypoints[waypoints.length - 1] || { icao: body.destination },
    waypoints,
    track: waypoints.map((w) => [w.lat, w.lon]).filter((p) => p[0] != null),
    startedAt: started ? started.toISOString() : null,
    endedAt: ended ? ended.toISOString() : null,
    durationSec:
      started && ended ? Math.max(0, Math.floor((ended - started) / 1000)) : body.durationSec ?? null,
    distanceNm: { total: Math.round(pathNm(waypoints.filter((w) => w.lat != null))) },
    note: body.note || null,
    updatedAt: new Date().toISOString(),
  };

  // Normalize the ICAO fields whether or not coords were supplied.
  entry.origin = { icao: body.origin, lat: entry.origin.lat ?? null, lon: entry.origin.lon ?? null };
  entry.destination = {
    icao: body.destination,
    lat: entry.destination.lat ?? null,
    lon: entry.destination.lon ?? null,
  };

  await rSet(KEY_MANUAL, entry, 60 * 60 * 24 * 60);

  // Also file it in the logbook. Optional body.samples ([[time, lat, lon, altFt, gsKts, trk], ...],
  // time as ISO or epoch ms) makes the offline flight replayable too.
  const manualId = `manual-${(started && started.getTime()) || Date.now()}`;
  const manualMeta = {
    manual: true,
    callsign: entry.callsign,
    aircraft: entry.aircraft,
    server: entry.server,
    origin: body.origin,
    destination: body.destination,
  };
  const manualSamples = (body.samples || [])
    .map((s) => Array.isArray(s) ? toSample(s[0], s[1], s[2], s[3], s[4], s[5]) : null)
    .filter(Boolean);
  if (manualSamples.length >= 2) {
    await storeReplay(manualId, manualMeta, manualSamples);
  } else {
    await redis(["HSET", KEY_REPLAYS, manualId, JSON.stringify({
      ...manualMeta, count: 0, startedAt: entry.startedAt, endedAt: entry.endedAt || entry.updatedAt,
      durationSec: entry.durationSec, distanceNm: entry.distanceNm.total,
    })]);
    await redis(["DEL", KEY_LOGBOOK]);
  }

  return res.status(200).json({ ok: true, entry, logbookId: manualId });
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-if-token");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();

  if (req.method === "POST") {
    try {
      return await handlePost(req, res);
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed." });

  const q = req.query || {};
  if (q.view === "logbook" || q.replay) {
    try {
      return q.replay ? await handleReplay(res, String(q.replay)) : await handleLogbook(res);
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }

  if (!IF_KEY || !process.env.IF_USERNAME) {
    return res.status(500).json({ error: "INFINITE_FLIGHT_API_KEY and IF_USERNAME are not configured." });
  }

  // Serve the hot cache first — this endpoint can be polled hard from the browser
  // without touching the Live API more than once every 20 seconds.
  const cached = await rGet(KEY_LIVE);
  if (cached) {
    res.setHeader("Cache-Control", "public, s-maxage=15, stale-while-revalidate=45");
    return res.status(200).json(withCities({ ...cached, cached: true }));
  }

  try {
    const found = await findLiveFlight(process.env.IF_USERNAME);

    if (!found || found.unsure) {
      const holding = stillFlying(await rGet(KEY_LAST));
      if (holding) {
        await rSet(KEY_LIVE, holding, 10);
        res.setHeader("Cache-Control", "public, s-maxage=10, stale-while-revalidate=20");
        return res.status(200).json(withCities(holding));
      }
    }

    if (found && found.flight) {
      const payload = await buildLivePayload(found.session, found.flight);
      await rSet(KEY_LIVE, payload, 20);
      // Keep a copy so the site still has something to show after landing.
      await rSet(KEY_LAST, { ...payload, status: "last", endedAt: null }, 60 * 60 * 24 * 60);
      res.setHeader("Cache-Control", "public, s-maxage=15, stale-while-revalidate=45");
      return res.status(200).json(withCities(payload));
    }

    // Not airborne online. Show whichever record is newer: the last live flight
    // or a manually logged offline flight.
    let [last, manual] = await Promise.all([rGet(KEY_LAST), rGet(KEY_MANUAL)]);
    last = await finishLast(last).catch(() => last);
    // A flight that ended in the air didn't arrive; once it has expired on AutoPilot+ it
    // isn't shown at all, and the newest flight that landed takes its place.
    if (last && last.flightId && last.mode !== "offline") {
      const st = await lastStatus(last).catch(() => null);
      if (st && st.expired) last = await previousLanded(last.flightId).catch(() => null);
      else if (st && st.unlanded) last = { ...last, landed: false };
    }
    const newest =
      last && manual
        ? new Date(manual.updatedAt) > new Date(last.updatedAt)
          ? manual
          : last
        : manual || last;

    const payload = newest
      ? { ...newest, status: "last" }
      : { status: "idle", updatedAt: new Date().toISOString() };

    await rSet(KEY_LIVE, payload, 60);
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json(withCities(payload));
  } catch (e) {
    const lastSnap = await rGet(KEY_LAST);
    const holding = stillFlying(lastSnap);
    if (holding) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(withCities({ ...holding, degraded: e.message }));
    }
    const fallback = lastSnap || (await rGet(KEY_MANUAL));
    if (fallback) {
      return res.status(200).json(withCities({ ...fallback, status: "last", degraded: e.message }));
    }
    return res.status(502).json({ error: e.message });
  }
}

// for tests/if-track.test.js
export { dropSpikes, stillFlying, isNonFlight, startsAway, resumeTrim, summarize, estimatedParts,
  endsAirborne, takeoffMs, unlanded, apPlusExpired };
