/* js/if-replay.js — Infinite Flight logbook (last 5 flights) + FlightAware-style replay.
 *
 * Data:  GET /api/infinite-flight?view=logbook   -> { flights:[...], source }
 *        GET /api/infinite-flight?replay=<id>    -> { samples:[[epochMs, lat, lon, altFt, gsKts, trk]], ... }
 *
 * The replay interpolates between recorded fixes, so the aircraft moves smoothly at any
 * playback speed, and the altitude / ground-speed profile follows the same clock.
 * Leaflet map with the same CARTO tiles as the live panel; inline SVG only if Leaflet fails to load.
 */
(function () {
  "use strict";

  var EP = "/api/infinite-flight";
  var SPEEDS = [1, 10, 30, 60, 120];
  var $ = function (id) { return document.getElementById(id); };
  var host = $("if-logreplay");
  if (!host) return;

  /* ------------------------------------------------ helpers */

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // "Houston (KIAH)" when the API knows the city (lib/airport-cities.js), else just the ICAO
  function apt(icao, city) { return city ? city + " (" + (icao || "????") + ")" : (icao || "????"); }
  // knots + statute mph: "421 kt (484 mph)"
  function ktMph(kt) { return kt == null || isNaN(kt) ? "—" : Math.round(kt).toLocaleString() + " kt (" + Math.round(kt * 1.15078).toLocaleString() + " mph)"; }
  function num(v, suf) { return v == null || isNaN(v) ? "—" : Math.round(v).toLocaleString() + (suf || ""); }
  function pad(n) { return String(n).padStart(2, "0"); }
  function hm(min) {
    if (min == null) return "—";
    return Math.floor(min / 60) + "h " + pad(Math.round(min % 60)) + "m";
  }
  function hms(sec) {
    sec = Math.max(0, Math.floor(sec));
    return Math.floor(sec / 3600) + ":" + pad(Math.floor((sec % 3600) / 60)) + ":" + pad(sec % 60);
  }
  function localClock(ms) { var d = new Date(ms); return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()); }
  function zClock(ms) { var d = new Date(ms); return pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + "Z"; }
  function day(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "—";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  var RAD = Math.PI / 180, R_NM = 3440.065;
  function nmDist(a1, o1, a2, o2) {
    var dLat = (a2 - a1) * RAD, dLon = (o2 - o1) * RAD;
    var h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(a1 * RAD) * Math.cos(a2 * RAD) * Math.pow(Math.sin(dLon / 2), 2);
    return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a1, o1, a2, o2) {
    var y = Math.sin((o2 - o1) * RAD) * Math.cos(a2 * RAD);
    var x = Math.cos(a1 * RAD) * Math.sin(a2 * RAD) - Math.sin(a1 * RAD) * Math.cos(a2 * RAD) * Math.cos((o2 - o1) * RAD);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }
  function lerpAngle(a, b, f) { var d = ((b - a + 540) % 360) - 180; return (a + d * f + 360) % 360; }
  function niceMax(v) {
    if (!v || v <= 0) return 1000;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var steps = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * p >= v * 1.05) return steps[i] * p;
    return 10 * p;
  }

  var PLANE = '<path d="M0,-10 C-0.8,-10 -1.5,-9.2 -1.5,-7.5 L-1.5,-2.5 L-9,3 L-9,5 L-1.5,2 L-1.5,7 L-4,8.5 L-4,10 L0,9 L4,10 L4,8.5 L1.5,7 L1.5,2 L9,5 L9,3 L1.5,-2.5 L1.5,-7.5 C1.5,-9.2 0.8,-10 0,-10 Z" fill="#38d17a" stroke="#0d1114" stroke-width="0.8"/>';

  /* ------------------------------------------------ logbook */

  var flights = [], selectedId = null;

  function renderLog(data) {
    flights = (data && data.flights) || [];
    var box = $("ifr-logbody");
    if (!flights.length) {
      $("ifr-logwrap").innerHTML = '<div class="ifr-empty">No flights logged yet — the logbook fills in after the next Infinite Flight session.</div>';
      return;
    }
    box.innerHTML = flights.map(function (f) {
      var o = apt(f.origin, f.originCity), d = apt(f.destination, f.destinationCity);
      var tag = f.inProgress ? '<span class="tag live">live</span>'
        : f.source === "offline" ? '<span class="tag">solo</span>' : "";
      var act = f.replayId
        ? '<button type="button" class="ifr-play" data-id="' + esc(f.replayId) + '" aria-label="Replay ' + esc(o + " to " + d) + '">&#9654; Replay</button>'
        : '<span class="dim" title="No position track was recorded for this flight">no track</span>';
      return '<tr data-id="' + esc(f.replayId || "") + '"' + (f.replayId && f.replayId === selectedId ? ' class="on"' : "") + '>' +
        '<td class="c-date" data-k="Date">' + esc(day(f.date)) + '</td>' +
        '<td class="c-route">' + esc(o) + '<span class="arrow">→</span>' + esc(d) + tag + '</td>' +
        '<td data-k="Aircraft">' + esc(f.aircraft || "—") + '</td>' +
        '<td data-k="Callsign">' + esc(f.callsign || "—") + '</td>' +
        '<td class="num" data-k="Time">' + esc(hm(f.durationMin)) + '</td>' +
        '<td class="dim" data-k="Server">' + esc((f.server || "—").replace(/ Server$/i, "")) + '</td>' +
        '<td class="c-act">' + act + '</td></tr>';
    }).join("");

    $("ifr-src").textContent = data.source === "if"
      ? "Logbook from the Infinite Flight Live API. Replays use the position track recorded during each flight."
      : "Flights recorded by this site while they were in the air.";

    // A flight still in the air keeps growing: reload its replay (if it isn't being watched)
    // so the replay keeps up with the live panel.
    var sel = selectedId && flights.find(function (f) { return f.replayId === selectedId; });
    if (sel && (sel.inProgress || meta.inProgress) && !playing && cur === 0) loadReplay(selectedId, false);

    // Pre-load the newest replayable flight (paused) so the replay panel is never empty.
    if (!selectedId) {
      var first = flights.find(function (f) { return f.replayId; });
      if (first) loadReplay(first.replayId, false);
    }
  }

  function loadLog() {
    fetch(EP + "?view=logbook", { headers: { Accept: "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d.error) throw new Error(d.error); renderLog(d); })
      .catch(function () {
        $("ifr-logwrap").innerHTML = '<div class="ifr-empty">Logbook unavailable right now.</div>';
      });
  }

  host.addEventListener("click", function (e) {
    var b = e.target.closest(".ifr-play");
    if (!b) return;
    loadReplay(b.getAttribute("data-id"), true);
    var rp = $("ifr-replay");
    if (rp && rp.scrollIntoView) rp.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  /* ------------------------------------------------ replay state */

  var S = [], EST = [], CUM = [], T0 = 0, T = 0, cur = 0, playing = false, speed = 30, loop = false, follow = false;
  var raf = null, lastNow = 0, lastIdx = -1, lastLabel = 0, lastPan = 0, meta = {};
  var map = null, mapLayers = [], flownLine = null, planeMk = null, useLeaflet = false;
  var svgFlown = null, svgEst = null, svgPlane = null, svgProj = null, estLine = null;

  // The flown part of the track up to the plane, split into recorded and estimated stretches.
  function flownParts(p) {
    var rec = [], est = [], run = null, runEst = null;
    for (var i = 1; i <= p.i + 1 && i < S.length; i++) {
      var e = !!EST[i], a = [S[i - 1][1], S[i - 1][2]];
      var b = i === p.i + 1 ? [p.lat, p.lon] : [S[i][1], S[i][2]];
      if (!run || runEst !== e) { run = [a]; runEst = e; (e ? est : rec).push(run); }
      run.push(b);
    }
    return { rec: rec, est: est };
  }

  function sampleAt(tAbs) {
    var lo = 0, hi = S.length - 1;
    if (tAbs <= S[0][0]) return interp(0, 0);
    if (tAbs >= S[hi][0]) return interp(hi - 1, 1);
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (S[mid][0] <= tAbs) lo = mid; else hi = mid; }
    return interp(lo, (tAbs - S[lo][0]) / ((S[lo + 1][0] - S[lo][0]) || 1));
  }
  function interp(i, f) {
    var a = S[i], b = S[i + 1] || a;
    var lat = a[1] + (b[1] - a[1]) * f, lon = a[2] + (b[2] - a[2]) * f;
    var alt = a[3] == null ? null : a[3] + ((b[3] == null ? a[3] : b[3]) - a[3]) * f;
    var gs = a[4] == null ? null : a[4] + ((b[4] == null ? a[4] : b[4]) - a[4]) * f;
    var brg = (a[1] === b[1] && a[2] === b[2]) ? null : bearing(a[1], a[2], b[1], b[2]);
    var ta = a[5] != null ? a[5] : brg, tb = b[5] != null ? b[5] : ta;
    var trk = ta == null ? 0 : lerpAngle(ta, tb == null ? ta : tb, f);
    var dtMin = (b[0] - a[0]) / 60000;
    var vs = dtMin > 0 && a[3] != null && b[3] != null ? (b[3] - a[3]) / dtMin : 0;
    var real = a[6] + ((b[6] == null ? a[6] : b[6]) - a[6]) * f;
    return { i: i, est: !!EST[i + 1], real: real, lat: lat, lon: lon, alt: alt, gs: gs, trk: trk, vs: vs, dist: CUM[i] + (CUM[i + 1] != null ? (CUM[i + 1] - CUM[i]) * f : 0) };
  }

  /* ------------------------------------------------ airport markers */

  // Origin at the first fix, destination at the last — except while the flight is still
  // in the air, when the last fix is just where the plane is now. Then the destination
  // goes at the real airport (sent as destinationPos), or is left off. Likewise, a track
  // that only starts mid-route gets its origin label at the airport, not on its first fix.
  function aptPoints() {
    var a = S[0], b = S[S.length - 1], out = [];
    var o = meta.originPos, oll = [a[1], a[2]];
    var named = !!meta.origin;
    if (o && o[0] != null && o[1] != null && nmDist(a[1], a[2], o[0], o[1]) > 25) oll = [o[0], o[1]];
    else if (!o && a[3] > 5000) named = false;   // recording starts in the air: don't call that the airport
    out.push({ ll: oll, name: named ? apt(meta.origin, meta.originCity) : null });
    var d = meta.inProgress ? meta.destinationPos : [b[1], b[2]];
    if (d && d[0] != null && d[1] != null) {
      out.push({ ll: [d[0], d[1]], name: meta.destination ? apt(meta.destination, meta.destinationCity) : null,
        same: meta.origin && meta.origin === meta.destination });
    }
    return out;
  }

  /* ------------------------------------------------ map: Leaflet */

  function planeIcon() {
    return L.divIcon({ className: "ifr-plane", iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<svg width="30" height="30" viewBox="-15 -15 30 30">' + PLANE + "</svg>" });
  }

  function buildLeaflet(el) {
    if (!map) {
      el.innerHTML = "";
      map = L.map(el, { zoomControl: true, attributionControl: false, scrollWheelZoom: false, dragging: !L.Browser.mobile });
      L.tileLayer(window.CARTO_DARK || "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
        { maxZoom: 13, attribution: window.CARTO_ATTRIB || "&copy; OpenStreetMap contributors, &copy; CARTO" }).addTo(map);
      L.control.attribution({ prefix: false }).addTo(map);
    }
    mapLayers.forEach(function (l) { map.removeLayer(l); });
    mapLayers = [];
    var all = S.map(function (s) { return [s[1], s[2]]; });
    mapLayers.push(L.polyline(all, { color: "#7d8894", weight: 1.5, dashArray: "5 6", opacity: 0.8 }).addTo(map));
    flownLine = L.polyline([], { color: "#ffb020", weight: 3, opacity: 0.95, lineJoin: "round" }).addTo(map);
    estLine = L.polyline([], { color: "#ffb020", weight: 2.5, opacity: 0.75, dashArray: "2 7", lineCap: "round" }).addTo(map);
    mapLayers.push(flownLine, estLine);
    var apts = aptPoints();
    apts.forEach(function (p) {
      var c = L.circleMarker(p.ll, { radius: 4.5, color: "#e6ebf0", fillColor: "#e6ebf0", fillOpacity: 1, weight: 1 });
      if (p.name && !p.same) c.bindTooltip(esc(p.name), { permanent: true, direction: "top", className: "if-tip" });
      mapLayers.push(c.addTo(map));
    });
    planeMk = L.marker(all[0], { icon: planeIcon(), zIndexOffset: 1000 })
      .bindTooltip("", { permanent: true, direction: "right", offset: [14, 0], className: "ifr-label" })
      .addTo(map);
    mapLayers.push(planeMk);
    map.fitBounds(all.concat(apts.map(function (p) { return p.ll; })), { padding: [30, 30] });
    setTimeout(function () { if (map) map.invalidateSize(); }, 0);
  }

  /* ------------------------------------------------ map: SVG (phones) */

  function buildSvg(el) {
    if (map) { map.remove(); map = null; mapLayers = []; }
    var W = 800, H = 420, PAD = 30;
    var apts = aptPoints();
    var lats = S.map(function (s) { return s[1]; }).concat(apts.map(function (p) { return p.ll[0]; }));
    var lons = S.map(function (s) { return s[2]; }).concat(apts.map(function (p) { return p.ll[1]; }));
    var minLat = Math.min.apply(null, lats), maxLat = Math.max.apply(null, lats);
    var minLon = Math.min.apply(null, lons), maxLon = Math.max.apply(null, lons);
    var latSpan = Math.max(maxLat - minLat, 0.1), lonSpan = Math.max(maxLon - minLon, 0.1);
    var cosLat = Math.cos(((minLat + maxLat) / 2) * RAD), target = (W - 2 * PAD) / (H - 2 * PAD);
    if ((lonSpan * cosLat) / latSpan < target) lonSpan = (target * latSpan) / cosLat; else latSpan = (lonSpan * cosLat) / target;
    var cLat = (minLat + maxLat) / 2, cLon = (minLon + maxLon) / 2;
    svgProj = {
      x: function (lon) { return PAD + ((lon - (cLon - lonSpan / 2)) / lonSpan) * (W - 2 * PAD); },
      y: function (lat) { return H - PAD - ((lat - (cLat - latSpan / 2)) / latSpan) * (H - 2 * PAD); }
    };
    var pts = S.map(function (s) { return svgProj.x(s[2]).toFixed(1) + "," + svgProj.y(s[1]).toFixed(1); }).join(" ");
    var g = "";
    for (var k = 1; k < 6; k++) {
      g += '<line x1="' + (W / 6) * k + '" y1="0" x2="' + (W / 6) * k + '" y2="' + H + '" stroke="#1a2027"/>';
      g += '<line x1="0" y1="' + (H / 5) * k + '" x2="' + W + '" y2="' + (H / 5) * k + '" stroke="#1a2027"/>';
    }
    function aptMark(p) {
      if (!p || !p.name || p.same) return "";
      var name = p.name, x = svgProj.x(p.ll[1]), y = svgProj.y(p.ll[0]);
      return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="5" fill="#e6ebf0"/>' +
        '<text x="' + (x + 8).toFixed(1) + '" y="' + (y - 8).toFixed(1) + '" fill="#e6ebf0" font-family="Space Mono, monospace" font-size="14">' + esc(name) + "</text>";
    }
    el.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Flight replay map">' + g +
      '<polyline points="' + pts + '" fill="none" stroke="#7d8894" stroke-width="1.5" stroke-dasharray="5 6"/>' +
      '<path id="ifr-svg-flown" fill="none" stroke="#ffb020" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<path id="ifr-svg-est" fill="none" stroke="#ffb020" stroke-opacity="0.75" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/>' +
      aptMark(apts[0]) + aptMark(apts[1]) +
      '<g id="ifr-svg-plane">' + PLANE.replace("<path", '<path transform="scale(1.4)"') + "</g></svg>";
    svgFlown = el.querySelector("#ifr-svg-flown");
    svgEst = el.querySelector("#ifr-svg-est");
    svgPlane = el.querySelector("#ifr-svg-plane");
  }

  /* ------------------------------------------------ profile chart */

  var CH = { W: 800, H: 180, L: 56, R: 52, T: 22, B: 30 }, chartScale = null;

  function buildChart() {
    var el = $("ifr-chart");
    var maxAlt = 0, maxGs = 0;
    S.forEach(function (s) { if (s[3] > maxAlt) maxAlt = s[3]; if (s[4] > maxGs) maxGs = s[4]; });
    var aMax = niceMax(maxAlt), gMax = niceMax(maxGs);
    var iw = CH.W - CH.L - CH.R, ih = CH.H - CH.T - CH.B;
    chartScale = {
      x: function (tAbs) { return CH.L + ((tAbs - T0) / (T || 1)) * iw; },
      ya: function (a) { return CH.T + ih - (a / aMax) * ih; },
      yg: function (g) { return CH.T + ih - (g / gMax) * ih; },
      t: function (px) { return Math.max(0, Math.min(T, ((px - CH.L) / iw) * T)); }
    };
    var grid = "";
    for (var k = 0; k <= 4; k++) {
      var y = CH.T + (ih / 4) * k;
      grid += '<line x1="' + CH.L + '" x2="' + (CH.W - CH.R) + '" y1="' + y + '" y2="' + y + '" stroke="#1e3354" stroke-dasharray="' + (k === 4 ? "0" : "4 4") + '"/>';
      grid += '<text x="' + (CH.L - 6) + '" y="' + (y + 3) + '" text-anchor="end" fill="#8fb4e6" font-size="10">' + Math.round(aMax * (1 - k / 4)).toLocaleString() + "</text>";
      grid += '<text x="' + (CH.W - CH.R + 6) + '" y="' + (y + 3) + '" fill="#8fb4e6" font-size="10">' + Math.round(gMax * (1 - k / 4)) + "</text>";
    }
    // estimated stretches (wantEst) and recorded ones drawn as separate paths
    function path(ix, sy, wantEst) {
      var d = "";
      for (var i = 1; i < S.length; i++) {
        if (!!EST[i] !== !!wantEst) continue;
        var a = S[i - 1], b = S[i];
        d += "M" + chartScale.x(a[0]).toFixed(1) + "," + sy(a[ix] || 0).toFixed(1) + "L" + chartScale.x(b[0]).toFixed(1) + "," + sy(b[ix] || 0).toFixed(1);
      }
      return d;
    }
    el.innerHTML = '<svg viewBox="0 0 ' + CH.W + " " + CH.H + '" font-family="Space Mono, monospace" aria-label="Altitude and ground speed profile">' + grid +
      '<text x="12" y="' + (CH.T + ih / 2) + '" fill="#8fb4e6" font-size="10" transform="rotate(-90 12 ' + (CH.T + ih / 2) + ')" text-anchor="middle">ALTITUDE (FT)</text>' +
      '<text x="' + (CH.W - 8) + '" y="' + (CH.T + ih / 2) + '" fill="#8fb4e6" font-size="10" transform="rotate(90 ' + (CH.W - 8) + " " + (CH.T + ih / 2) + ')" text-anchor="middle">GROUND SPEED (KT)</text>' +
      '<path d="' + path(3, chartScale.ya) + '" fill="none" stroke="#38d17a" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="' + path(4, chartScale.yg) + '" fill="none" stroke="#facc15" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<path d="' + path(3, chartScale.ya, true) + '" fill="none" stroke="#38d17a" stroke-opacity="0.6" stroke-width="2" stroke-dasharray="2 6"/>' +
      '<text x="' + CH.L + '" y="' + (CH.H - 10) + '" fill="#cfe0f5" font-size="10">' + esc(localClock(S[0][6]).slice(0, 5)) + " local · " + zClock(S[0][6]) + "</text>" +
      '<text x="' + (CH.W - CH.R) + '" y="' + (CH.H - 10) + '" fill="#cfe0f5" font-size="10" text-anchor="end">' + esc(localClock(S[S.length - 1][6]).slice(0, 5)) + " local · " + zClock(S[S.length - 1][6]) + "</text>" +
      '<line id="ifr-cur" y1="' + (CH.T - 6) + '" y2="' + (CH.T + ih) + '" stroke="#fff" stroke-width="1.5"/>' +
      '<circle id="ifr-cur-a" r="3.5" fill="#38d17a"/><circle id="ifr-cur-g" r="3.5" fill="#facc15"/>' +
      '<text id="ifr-cur-t" y="' + (CH.T - 9) + '" font-size="11" text-anchor="middle"></text>' +
      "</svg>";
  }

  function seekFromPointer(e) {
    var svg = $("ifr-chart").querySelector("svg");
    if (!svg || !chartScale) return;
    var r = svg.getBoundingClientRect();
    var px = ((e.clientX - r.left) / r.width) * CH.W;
    cur = chartScale.t(px);
    draw();
  }

  /* ------------------------------------------------ draw one frame */

  function draw() {
    if (!S.length) return;
    var tAbs = T0 + cur, p = sampleAt(tAbs);

    // strip readouts
    $("ifr-time").textContent = localClock(p.real) + " · " + zClock(p.real);
    $("ifr-elapsed").textContent = hms(cur / 1000);
    $("ifr-alt").textContent = num(p.alt, " ft");
    $("ifr-gs").textContent = ktMph(p.gs);
    var vsEl = $("ifr-vs");
    vsEl.textContent = Math.abs(p.vs) < 100 ? "level" : (p.vs > 0 ? "↑ " : "↓ ") + num(Math.abs(p.vs), " fpm");
    vsEl.className = "if-v" + (p.vs >= 100 ? " up" : p.vs <= -100 ? " down" : "");
    $("ifr-hdg").textContent = String(Math.round(p.trk) % 360).padStart(3, "0") + "°";
    $("ifr-pos").textContent = p.lat.toFixed(4) + ", " + p.lon.toFixed(4);
    $("ifr-dist").textContent = num(p.dist, " nm");

    // transport
    $("ifr-clock").innerHTML = "<b>T+" + hms(cur / 1000) + "</b> / " + hms(T / 1000) +
      (p.est ? ' <span class="ifr-estflag">estimated</span>' : "");
    $("ifr-scrub").value = T ? Math.round((cur / T) * 1000) : 0;

    // map
    if (useLeaflet && map && planeMk) {
      var parts = flownParts(p);
      flownLine.setLatLngs(parts.rec);
      estLine.setLatLngs(parts.est);
      planeMk.setLatLng([p.lat, p.lon]);
      var ic = planeMk.getElement() && planeMk.getElement().querySelector("svg");
      if (ic) ic.style.transform = "rotate(" + p.trk + "deg)";
      var now = performance.now();
      if (now - lastLabel > 200 || !playing) {
        lastLabel = now;
        planeMk.setTooltipContent(esc(meta.callsign || "") + " " + esc(meta.aircraft || "") + "<br>" +
          (p.est ? "estimated position" : num(p.alt, " ft") + " · " + ktMph(p.gs)));
      }
      if (follow && (now - lastPan > 400 || !playing)) { lastPan = now; map.panTo([p.lat, p.lon], { animate: false }); }
    } else if (svgPlane && svgProj) {
      {
        var sp = flownParts(p);
        var d = function (runs) {
          return runs.map(function (r) {
            return r.map(function (q, k) { return (k ? "L" : "M") + svgProj.x(q[1]).toFixed(1) + "," + svgProj.y(q[0]).toFixed(1); }).join("");
          }).join("");
        };
        svgFlown.setAttribute("d", d(sp.rec));
        svgEst.setAttribute("d", d(sp.est));
      }
      svgPlane.setAttribute("transform", "translate(" + svgProj.x(p.lon).toFixed(1) + "," + svgProj.y(p.lat).toFixed(1) + ") rotate(" + p.trk.toFixed(0) + ")");
    }
    lastIdx = p.i;

    // chart cursor
    if (chartScale) {
      var x = chartScale.x(tAbs).toFixed(1);
      var c = $("ifr-cur"); if (c) { c.setAttribute("x1", x); c.setAttribute("x2", x); }
      var ca = $("ifr-cur-a"); if (ca) { ca.setAttribute("cx", x); ca.setAttribute("cy", chartScale.ya(p.alt || 0)); }
      var cg = $("ifr-cur-g"); if (cg) { cg.setAttribute("cx", x); cg.setAttribute("cy", chartScale.yg(p.gs || 0)); }
      var ct = $("ifr-cur-t");
      if (ct) {
        ct.setAttribute("x", Math.max(CH.L + 110, Math.min(CH.W - CH.R - 110, +x)));
        ct.innerHTML = '<tspan fill="#38d17a">' + num(p.alt, " ft") + '</tspan><tspan fill="#cfe0f5"> | </tspan><tspan fill="#facc15">' + ktMph(p.gs) + "</tspan>";
      }
    }
  }

  /* ------------------------------------------------ playback loop */

  function frame(now) {
    if (!playing) return;
    var dt = lastNow ? Math.min(now - lastNow, 250) : 0;
    lastNow = now;
    cur += dt * speed;
    if (cur >= T) {
      if (loop) cur = 0;
      else { cur = T; setPlaying(false); draw(); return; }
    }
    draw();
    raf = requestAnimationFrame(frame);
  }

  function setPlaying(on) {
    playing = !!on && S.length > 1;
    var b = $("ifr-playbtn");
    b.innerHTML = playing ? "&#10074;&#10074; Pause" : "&#9654; Play";
    b.setAttribute("aria-label", playing ? "Pause replay" : "Play replay");
    cancelAnimationFrame(raf);
    if (playing) {
      if (cur >= T) cur = 0;
      lastNow = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  function step(deltaMs) {
    cur = Math.max(0, Math.min(T, cur + deltaMs));
    draw();
  }

  function setSpeed(v) {
    speed = v;
    Array.prototype.forEach.call(host.querySelectorAll("[data-speed]"), function (b) {
      b.setAttribute("aria-pressed", String(+b.getAttribute("data-speed") === v));
    });
  }

  /* ------------------------------------------------ load a flight */

  function loadReplay(id, autoplay) {
    if (!id) return;
    selectedId = id;
    Array.prototype.forEach.call(host.querySelectorAll("#ifr-logbody tr"), function (tr) {
      tr.classList.toggle("on", tr.getAttribute("data-id") === id);
    });
    setPlaying(false);
    var panel = $("ifr-replay");
    panel.hidden = false;
    $("ifr-title").textContent = "Loading…";

    fetch(EP + "?replay=" + encodeURIComponent(id), { headers: { Accept: "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error || !d.samples || d.samples.length < 2) throw new Error(d.error || "No track");
        meta = d;
        S = d.samples.slice().sort(function (a, b) { return a[0] - b[0]; });
        // Replay clock: time away from a flight that Infinite Flight later resumed (sent as
        // pauses) is cut out, so the replay runs for the time flown. s[6] keeps the real time.
        var P = d.pauses || [], off = 0, pi = 0, pausedMs = 0;
        S = S.map(function (s) {
          while (pi < P.length && P[pi][1] <= s[0]) { var g = P[pi][1] - P[pi][0]; off += Math.max(0, g - 1000); pausedMs += g; pi++; }
          var o = s.slice(0, 6); while (o.length < 6) o.push(null); o[0] = s[0] - off; o[6] = s[0]; return o;
        });
        // EST[i]: the stretch from S[i-1] to S[i] is estimated, not recorded (sent as [fromMs, toMs])
        var E = d.estimated || [];
        EST = S.map(function (s, i) {
          return i > 0 && E.some(function (r) { return S[i - 1][6] >= r[0] && s[6] <= r[1]; });
        });
        var estMs = 0;
        for (var j = 1; j < S.length; j++) if (EST[j]) estMs += S[j][6] - S[j - 1][6];
        CUM = [0];
        for (var i = 1; i < S.length; i++) CUM.push(CUM[i - 1] + nmDist(S[i - 1][1], S[i - 1][2], S[i][1], S[i][2]));
        T0 = S[0][0]; T = S[S.length - 1][0] - T0; cur = 0; lastIdx = -1;

        $("ifr-title").textContent = apt(d.origin, d.originCity) + " → " + apt(d.destination, d.destinationCity) + " · " +
          (d.aircraft || "aircraft") + (d.callsign ? " · " + d.callsign : "") + " · " + day(T0) +
          (pausedMs >= 60000 ? " · resumed after " + hm(pausedMs / 60000) + " away" : "") +
          (estMs >= 60000 ? " · " + hm(estMs / 60000) + " estimated (dotted)" : S[0][3] > 5000 ? " · track starts mid-flight" : "");

        var el = $("ifr-map");
        useLeaflet = typeof window.L !== "undefined";
        if (useLeaflet) { try { buildLeaflet(el); } catch (e) { useLeaflet = false; } }
        if (!useLeaflet) buildSvg(el);
        buildChart();
        draw();
        if (autoplay) setPlaying(true);
      })
      .catch(function () {
        $("ifr-title").textContent = "No recorded track for this flight.";
        S = [];
      });
  }

  /* ------------------------------------------------ controls */

  host.addEventListener("click", function (e) {
    var t = e.target.closest("button");
    if (!t || !host.contains(t)) return;
    if (t.id === "ifr-playbtn") setPlaying(!playing);
    else if (t.id === "ifr-back") step(-60000);
    else if (t.id === "ifr-fwd") step(60000);
    else if (t.hasAttribute("data-speed")) setSpeed(+t.getAttribute("data-speed"));
    else if (t.id === "ifr-loop") { loop = !loop; t.setAttribute("aria-pressed", String(loop)); }
    else if (t.id === "ifr-follow") { follow = !follow; t.setAttribute("aria-pressed", String(follow)); draw(); }
  });

  $("ifr-scrub").addEventListener("input", function (e) {
    cur = (e.target.value / 1000) * T;
    draw();
  });

  var dragging = false, chartEl = $("ifr-chart");
  chartEl.addEventListener("pointerdown", function (e) {
    dragging = true;
    if (chartEl.setPointerCapture) chartEl.setPointerCapture(e.pointerId);
    seekFromPointer(e);
  });
  chartEl.addEventListener("pointermove", function (e) { if (dragging) seekFromPointer(e); });
  chartEl.addEventListener("pointerup", function () { dragging = false; });
  chartEl.addEventListener("pointercancel", function () { dragging = false; });

  // Keyboard: Space = play/pause, ←/→ = ∓1 minute (only while focus is inside the replay)
  $("ifr-replay").addEventListener("keydown", function (e) {
    if (e.target.tagName === "INPUT" && e.key !== " ") return;
    if (e.key === " ") { e.preventDefault(); setPlaying(!playing); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); step(-60000); }
    else if (e.key === "ArrowRight") { e.preventDefault(); step(60000); }
  });

  document.addEventListener("visibilitychange", function () { if (document.hidden) setPlaying(false); });

  setSpeed(speed);

  /* ------------------------------------------------ start when visible */

  function start() {
    loadLog();
    setInterval(function () { if (!document.hidden) loadLog(); }, 60 * 1000);
  }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(); }
    }, { rootMargin: "300px 0px" });
    io.observe(document.getElementById("infinite-flight") || host);  // start as soon as the section is reached
  } else {
    start();
  }
})();
