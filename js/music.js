/* ── SOUNDPULSE (#music) ───────────────────────────────────────────────────
 * Renders the music section from /api/music (SoundPulse gold JSON, written
 * hourly by github.com/yashhooda1/soundpulse) and /api/music?view=now.
 * Styles: /css/music.css. All chart colour is the theme accent (--green /
 * --accent-rgb), so every theme recolours it; magnitude is one hue, light →
 * dark, never a rainbow.
 * ────────────────────────────────────────────────────────────────────────── */
(function () {
  const root = document.getElementById('music-root');
  if (!root) return;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => (n == null ? '—' : Number(n).toLocaleString('en-US'));
  const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const WINDOWS = [['4w', 'Last 4 weeks'], ['6m', '6 months'], ['1y', '1 year'], ['all', 'All time']];
  const SOURCE_LABEL = { spotify_export: 'Spotify export', spotify_api: 'Spotify API', lastfm: 'Last.fm',
                         apple_export: 'Apple Music export', apple_api: 'Apple Music API' };
  const pace = s => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} /mi` : '—');
  const hm = mins => (mins >= 60 ? `${Math.floor(mins / 60)}h ${Math.round(mins % 60)}m` : `${Math.round(mins)}m`);
  const ago = iso => {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 90) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
  };
  const localTime = iso => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  // ── Shared hover tooltip ──────────────────────────────────────────────────
  const tip = document.createElement('div');
  tip.className = 'sp-tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  function showTip(el, x, y) {
    tip.innerHTML = el.dataset.tip;
    tip.style.display = 'block';
    const r = tip.getBoundingClientRect();
    const left = Math.min(Math.max(8, x - r.width / 2), window.innerWidth - r.width - 8);
    const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }
  root.addEventListener('pointermove', e => {
    const el = e.target.closest('[data-tip]');
    if (el) showTip(el, e.clientX, e.clientY); else tip.style.display = 'none';
  });
  root.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
  root.addEventListener('focusin', e => {
    const el = e.target.closest('[data-tip]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    showTip(el, r.left + r.width / 2, r.top);
  });
  root.addEventListener('focusout', () => { tip.style.display = 'none'; });

  // ── Pieces ────────────────────────────────────────────────────────────────
  const stat = (v, label, sub) => `<div class="travel-stat"><strong>${v}</strong><span>${label}</span>${sub ? `<em class="sp-sub">${sub}</em>` : ''}</div>`;

  // Horizontal ranked bars, one hue. Value text stays in text ink.
  function barList(rows, { label, value, fmt = num, sub, tipFn }) {
    if (!rows?.length) return '<p class="sp-empty">Nothing here yet.</p>';
    const max = Math.max(...rows.map(value)) || 1;
    return `<ol class="sp-bars">${rows.map((r, i) => `
      <li tabindex="0" data-tip="${esc(tipFn ? tipFn(r) : `${esc(label(r))}: ${fmt(value(r))}`)}">
        <span class="sp-rank">${i + 1}</span>
        <span class="sp-bar-name">${esc(label(r))}${sub ? `<small>${esc(sub(r) ?? '')}</small>` : ''}</span>
        <span class="sp-bar-track"><span class="sp-bar-fill" style="width:${Math.max(2, (100 * value(r)) / max)}%"></span></span>
        <span class="sp-bar-val">${fmt(value(r))}</span>
      </li>`).join('')}</ol>`;
  }

  function heatmap(cells) {
    const grid = {};
    let max = 1;
    for (const c of cells || []) { grid[`${c.dow}-${c.hour}`] = c; max = Math.max(max, c.minutes); }
    const hours = [...Array(24).keys()];
    const lab = h => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
    let html = '<div class="sp-heat" role="table" aria-label="Minutes listened by weekday and hour, last 365 days"><div class="sp-heat-row sp-heat-head" role="row"><span></span>';
    html += hours.map(h => `<span role="columnheader">${h % 3 === 0 ? lab(h) : ''}</span>`).join('') + '</div>';
    for (let d = 1; d <= 7; d++) {
      html += `<div class="sp-heat-row" role="row"><span role="rowheader">${DOW[d - 1]}</span>`;
      for (const h of hours) {
        const c = grid[`${d}-${h}`];
        const m = c ? c.minutes : 0;
        // sqrt scale so a few marathon sessions don't wash out the rest.
        const a = m ? 0.12 + 0.88 * Math.sqrt(m / max) : 0;
        html += `<span role="cell" tabindex="-1" class="sp-heat-cell" style="--a:${a.toFixed(3)}" data-tip="${esc(`<b>${DOW[d - 1]} ${lab(h)}–${lab((h + 1) % 24)}</b><br>${hm(m)} · ${num(c?.plays || 0)} plays`)}"></span>`;
      }
      html += '</div>';
    }
    return html + '</div><div class="sp-scale"><span>less</span><i style="--a:.12"></i><i style="--a:.4"></i><i style="--a:.7"></i><i style="--a:1"></i><span>more</span></div>';
  }

  function monthlyChart(months) {
    const rows = (months || []).slice(-24);
    if (!rows.length) return '';
    const W = 720, H = 190, pad = { l: 40, r: 8, t: 10, b: 34 };
    const max = Math.max(...rows.map(r => r.minutes)) || 1;
    const step = Math.min(34, (W - pad.l - pad.r) / rows.length);
    const bw = Math.min(28, Math.max(4, step - 2));   // 2px surface gap; capped so a short history isn't a wall of colour
    const y = v => pad.t + (H - pad.t - pad.b) * (1 - v / max);
    const ticks = [0, max / 2, max].map(v => Math.round(v / 60));
    let svg = `<svg class="sp-monthly" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hours listened per month">`;
    ticks.forEach(t => { const yy = y(t * 60); svg += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" class="sp-grid"/><text x="${pad.l - 6}" y="${yy + 4}" class="sp-axis" text-anchor="end">${t}h</text>`; });
    rows.forEach((r, i) => {
      const x = pad.l + i * step + 1, top = y(r.minutes), h = Math.max(1, H - pad.b - top);
      const d = new Date(r.month + 'T12:00:00');
      const name = d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
      // Rounded top, square baseline.
      const rad = Math.min(4, bw / 2, h);
      svg += `<path class="sp-mbar" tabindex="0" data-tip="${esc(`<b>${name}</b><br>${hm(r.minutes)} · ${num(r.streams)} streams<br>Top: ${esc(r.top_artist)}${r.top_genre ? ` · ${esc(r.top_genre)}` : ''}`)}" d="M${x},${H - pad.b} V${top + rad} Q${x},${top} ${x + rad},${top} H${x + bw - rad} Q${x + bw},${top} ${x + bw},${top + rad} V${H - pad.b} Z"/>`;
      // Short histories label every month; the year only goes under January and the first bar.
      const yearMark = d.getMonth() === 0 || i === 0;
      if (rows.length <= 12 || yearMark) svg += `<text x="${x + bw / 2}" y="${H - 10}" class="sp-axis" text-anchor="middle">${d.toLocaleString('en-US', { month: 'short' })}</text>`;
      if (yearMark) svg += `<text x="${x + bw / 2}" y="${H}" class="sp-axis" text-anchor="middle">${d.getFullYear()}</text>`;
    });
    return svg + '</svg>';
  }

  // ── Now playing ───────────────────────────────────────────────────────────
  async function renderNow() {
    const box = document.getElementById('sp-now');
    if (!box) return;
    try {
      const r = await fetch('/api/music?view=now');
      const d = await r.json();
      if (!d || d.configured === false || !d.track) {
        box.innerHTML = '<div class="sp-now-empty">🎧 Live now-playing turns on once Spotify or Last.fm is connected.</div>';
        return;
      }
      const label = d.playing ? '<span class="sp-live"><i></i>Listening now</span>' : `Last played ${ago(d.at)}`;
      const art = d.art ? `<img src="${esc(d.art)}" alt="" width="72" height="72" loading="lazy">` : '<div class="sp-art-ph">♪</div>';
      const title = d.url ? `<a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.track)}</a>` : esc(d.track);
      box.innerHTML = `${art}<div class="sp-now-text"><div class="sp-now-label">${label} · via ${d.source === 'spotify' ? 'Spotify' : 'Last.fm'}</div>
        <div class="sp-now-track">${title}</div><div class="sp-now-artist">${esc(d.artist)}${d.album ? ` — ${esc(d.album)}` : ''}</div></div>`;
    } catch {
      box.innerHTML = '<div class="sp-now-empty">Now playing is unavailable right now.</div>';
    }
  }

  // ── Panels ────────────────────────────────────────────────────────────────
  function topPanel(d, w) {
    const artists = d.top_artists?.[w] || [];
    const tracks = d.top_tracks?.[w] || [];
    return `<div class="sp-two">
      <div><h4>Top artists</h4>${barList(artists, {
        label: r => r.artist_name, value: r => r.minutes, fmt: hm, sub: r => r.genre,
        tipFn: r => `<b>${esc(r.artist_name)}</b><br>${hm(r.minutes)} · ${num(r.plays)} plays · ${num(r.tracks)} tracks${r.genre ? `<br>${esc(r.genre)}` : ''}` })}</div>
      <div><h4>Top tracks</h4>${barList(tracks, {
        label: r => r.track_name, value: r => r.plays, fmt: n => `${num(n)}×`, sub: r => r.artist_name,
        tipFn: r => `<b>${esc(r.track_name)}</b><br>${esc(r.artist_name)}<br>${num(r.plays)} plays · ${hm(r.minutes)}` })}</div>
    </div>`;
  }

  function genresPanel(d) {
    const col = (w, title) => {
      const rows = (d.genres?.[w] || []).filter(g => g.genre !== 'untagged').slice(0, 8);
      return `<div><h4>${title}</h4>${barList(rows, { label: r => r.genre, value: r => r.share_pct, fmt: v => `${v}%`,
        tipFn: r => `<b>${esc(r.genre)}</b><br>${r.share_pct}% of listening · ${hm(r.minutes)}` })}</div>`;
    };
    const untagged = (d.genres?.all || []).find(g => g.genre === 'untagged');
    return `<div class="sp-two">${col('6m', 'Last 6 months')}${col('all', 'All time')}</div>
      <p class="sp-note">Genre is each artist's top Last.fm tag${untagged ? `. ${untagged.share_pct}% of listening is by artists without a tag yet` : ''}.</p>`;
  }

  function runningPanel(d) {
    const r = d.running || {};
    const s = r.summary || {};
    if (!s.runs) return '<p class="sp-empty">No Strava runs overlap the listening history yet.</p>';
    const artists = (r.artists || []).slice(0, 10);
    const tracks = (r.tracks || []).slice(0, 8);
    return `
      <div class="travel-stats">
        ${stat(`${s.pct_with_music ?? 0}%`, 'runs with music', `${num(s.runs_with_music)} of ${num(s.runs)}`)}
        ${stat(hm(s.music_minutes || 0), 'listened on runs')}
        ${stat(s.avg_minutes_per_run ? hm(s.avg_minutes_per_run) : '—', 'per run with music')}
      </div>
      <div class="sp-two">
        <div><h4>Run soundtrack: artists</h4>${barList(artists, {
          label: a => a.artist_name, value: a => a.run_plays, fmt: n => `${num(n)} plays`,
          sub: a => (a.avg_pace_s_per_mi ? `led ${a.runs_led} runs · avg ${pace(a.avg_pace_s_per_mi)}` : `${a.runs} runs`),
          tipFn: a => `<b>${esc(a.artist_name)}</b><br>${num(a.run_plays)} plays across ${num(a.runs)} runs` +
            (a.avg_pace_s_per_mi ? `<br>Top artist on ${a.runs_led} runs, avg ${pace(a.avg_pace_s_per_mi)}` : '') })}</div>
        <div><h4>Most-played on runs</h4>${barList(tracks, {
          label: t => t.track_name, value: t => t.plays, fmt: n => `${num(n)}×`, sub: t => t.artist_name,
          tipFn: t => `<b>${esc(t.track_name)}</b><br>${esc(t.artist_name)}<br>${num(t.plays)} plays on ${num(t.runs)} runs` })}</div>
      </div>
      <h4>Recent runs and what played</h4>
      <div class="sp-table-wrap"><table class="sp-table"><thead><tr><th>Date</th><th>Run</th><th>Distance</th><th>Pace</th><th>Tracks</th><th>Top artist</th><th>First → last track</th></tr></thead><tbody>
        ${(r.recent_runs || []).map(x => `<tr><td>${esc(x.run_date)}</td><td>${esc(x.name)}</td><td>${x.distance_mi} mi</td><td>${pace(x.pace_s_per_mi)}</td>
          <td>${num(x.tracks_played)}</td><td>${esc(x.top_artist)}</td><td>${esc(x.first_track)} → ${esc(x.last_track)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="sp-note">A track counts toward a run if any part of it overlaps the run's elapsed time on Strava. Average pace is for runs where that artist was the most-played. It's a correlation, not a cause: easy days and race days get different playlists.</p>`;
  }

  function weatherPanel(d) {
    const w = d.weather || {};
    const conds = w.conditions || [];
    if (!conds.length) return '<p class="sp-empty">Weather join is waiting on METAR history.</p>';
    const stations = (w.stations || []).map(s => `${esc(s.icao)} (${esc(s.label)})`).join(', ');
    return `
      <div class="sp-two">
        <div><h4>Listening by sky condition</h4>${barList(conds, {
          label: c => c.bucket, value: c => c.share_pct, fmt: v => `${v}%`,
          sub: c => (c.signature_artist ? `signature: ${c.signature_artist} (${c.signature_lift}×)` : `top: ${c.top_artist}`),
          tipFn: c => `<b>${esc(c.bucket)}</b><br>${c.share_pct}% of listening · ${hm(c.minutes)}<br>Most played: ${esc(c.top_artist)}` +
            (c.signature_artist ? `<br>Over-represented: ${esc(c.signature_artist)}, ${c.signature_lift}× their usual share` : '') })}</div>
        <div><h4>By temperature</h4>${barList(w.temperature || [], {
          label: t => t.bucket, value: t => t.share_pct, fmt: v => `${v}%`, sub: t => `top: ${t.top_artist}`,
          tipFn: t => `<b>${esc(t.bucket)}</b><br>${t.share_pct}% of listening · ${hm(t.minutes)}<br>Most played: ${esc(t.top_artist)}` })}</div>
      </div>
      <p class="sp-note">Each play gets the METAR in force at my home airport when it ended, from the Iowa Mesonet ASOS archive (the same observations <a href="#metar">METAR Stream</a> ingests live). Stations: ${stations}. ${w.coverage_pct}% of plays matched. Plays from outside the US are left out rather than given the wrong weather. "Signature" is the artist with the biggest lift: their share of listening in that condition divided by their share overall.</p>`;
  }

  function recentPanel(d) {
    return `<ul class="sp-recent">${(d.recent || []).slice(0, 15).map(p => `
      <li><span class="sp-recent-time">${localTime(p.played_end_utc)}</span>
        <span class="sp-recent-track">${esc(p.track_name)} <small>${esc(p.artist_name)}</small></span>
        <span class="sp-recent-tags">${p.during_run ? '<span class="sp-chip">🏃 run</span>' : ''}${p.weather_condition ? `<span class="sp-chip">${esc(p.weather_condition)}${p.temp_f != null ? ` · ${Math.round(p.temp_f)}°F` : ''}</span>` : ''}</span></li>`).join('')}</ul>`;
  }

  function pipelinePanel(d) {
    const p = d.pipeline || {};
    const byLayer = l => (p.layers || []).filter(x => x.layer === l);
    const col = (l, title, desc) => `<div class="sp-layer sp-layer-${l}"><div class="sp-layer-head">${title}</div><p>${desc}</p>
      <ul>${byLayer(l).map(x => `<li><span>${esc(x.dataset)}</span><b>${num(x.row_count)}</b></li>`).join('')}</ul></div>`;
    const dbt = p.dbt || {};
    const k = d.kpis || {};
    return `
      <div class="sp-medallion">
        ${col('bronze', '🥉 Bronze', 'Raw plays from every source, append-only Parquet. IPs and user agents are stripped before anything is written.')}
        <div class="sp-arrow" aria-hidden="true">→</div>
        ${col('silver', '🥈 Silver', 'One row per listen. Cross-source dedupe, end-time normalisation, then joined to runs, weather, sessions and genre.')}
        <div class="sp-arrow" aria-hidden="true">→</div>
        ${col('gold', '🥇 Gold', 'The aggregates this page draws, built by dbt and exported to JSON.')}
      </div>
      <div class="travel-stats">
        ${stat(`${dbt.models_ok ?? '—'}/${dbt.models ?? '—'}`, 'dbt models built')}
        ${stat(`${dbt.tests_passed ?? '—'}/${dbt.tests ?? '—'}`, 'dbt tests passing')}
        ${stat(num(p.bronze_files), 'Bronze batches')}
        ${stat(`${k.exact_time_pct ?? '—'}%`, 'exact timestamps')}
        ${stat(`${k.estimated_duration_pct ?? '—'}%`, 'estimated durations')}
      </div>
      <h4>Sources after dedupe</h4>
      <div class="sp-table-wrap"><table class="sp-table"><thead><tr><th>Source</th><th>Into Bronze</th><th>Kept</th><th>Duplicates dropped</th><th>Covers</th><th>Timestamp</th></tr></thead><tbody>
        ${(d.sources || []).map(s => `<tr><td>${esc(SOURCE_LABEL[s.source] || s.source)}</td><td>${num(s.staged)}</td><td>${num(s.kept)}</td><td>${num(s.deduped)}</td>
          <td>${esc(s.first_date || '—')} → ${esc(s.last_date || '—')}</td><td>${esc({ end: 'exact (end)', start: 'exact (start)', first_seen: 'approx.', hour: 'hour' }[s.time_kind] || s.time_kind || '—')}${s.any_estimated ? ', est. duration' : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="sp-note">Stack: ${(p.stack || []).map(esc).join(' → ')}. Refreshed hourly by GitHub Actions; last build ${d.generated_at ? ago(d.generated_at) : '—'}.
        <a href="https://github.com/yashhooda1/soundpulse" target="_blank" rel="noopener">Source on GitHub ↗</a></p>`;
  }

  // ── Page ──────────────────────────────────────────────────────────────────
  function renderPending() {
    root.innerHTML = `<div class="sp-now" id="sp-now"></div>
      <div class="sp-pending"><strong>Pipeline warming up.</strong> SoundPulse is deployed and runs hourly. The analytics show up here after the first run with listening history: Spotify/Last.fm on the API side, plus a Spotify and Apple Music privacy-export backfill.
      <a href="https://github.com/yashhooda1/soundpulse" target="_blank" rel="noopener">See the pipeline ↗</a></div>`;
    renderNow();
  }

  function render(d) {
    const k = d.kpis;
    root.innerHTML = `
      <div class="sp-now" id="sp-now"></div>
      <div class="travel-stats">
        ${stat(num(Math.round(k.hours)), 'hours listened')}
        ${stat(num(k.streams), 'streams')}
        ${stat(num(k.artists), 'artists')}
        ${stat(`${num(k.longest_streak_days)} d`, 'longest daily streak')}
        ${stat(`${num(k.current_streak_days)} d`, 'current streak')}
        ${stat(`${k.skip_rate_pct}%`, 'skip rate')}
        ${stat(hm(k.median_session_min || 0), 'median session')}
      </div>
      <p class="sp-meta">${esc(k.first_play)} → ${esc(k.data_through)} · ${num(k.total_plays)} plays across ${(d.sources || []).filter(s => s.kept).length} sources</p>

      <div class="sp-tabs" role="tablist" aria-label="Time window">
        ${WINDOWS.filter(([w]) => d.top_artists?.[w]).map(([w, l], i) => `<button class="snow-tab${i === 0 ? ' active' : ''}" role="tab" aria-selected="${i === 0}" data-w="${w}">${l}</button>`).join('')}
      </div>
      <div id="sp-top">${topPanel(d, WINDOWS.find(([w]) => d.top_artists?.[w])?.[0] || 'all')}</div>

      <h3>When I listen</h3>
      ${heatmap(d.heatmap)}
      <h3>Hours per month</h3>
      ${monthlyChart(d.monthly)}

      <h3>Genre mix</h3>
      ${genresPanel(d)}

      <h3>🏃 Music × running</h3>
      ${runningPanel(d)}

      <h3>🌦️ Music × weather</h3>
      ${weatherPanel(d)}

      <h3>Recently played</h3>
      ${recentPanel(d)}

      <h3>🛠️ The pipeline</h3>
      ${pipelinePanel(d)}`;

    root.querySelectorAll('.sp-tabs [data-w]').forEach(b => b.addEventListener('click', () => {
      root.querySelectorAll('.sp-tabs [data-w]').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b); });
      document.getElementById('sp-top').innerHTML = topPanel(d, b.dataset.w);
    }));
    renderNow();
  }

  let pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => { if (!document.hidden) renderNow(); }, 30000);
  }

  async function load() {
    try {
      const r = await fetch('/api/music');
      if (!r.ok) throw new Error(r.status);
      render(await r.json());
    } catch {
      renderPending();
    }
    startPolling();
  }

  // Lazy: only fetch when the section gets near the viewport.
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) { io.disconnect(); load(); }
    }, { rootMargin: '400px' });
    io.observe(root);
  } else {
    load();
  }
})();
