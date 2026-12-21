import { Redis } from '@upstash/redis';
import { isModelAccessError, THINKS_BY_DEFAULT_RE, FAST_MODEL } from '../lib/models.js';

export const maxDuration = 60;

// ── 30-MIN RESPONSE CACHE ─────────────────────────────────────────────────────
// One Strava pull + one Claude call per 30 min for the whole site, regardless
// of how many visitors (or bots) load the homepage.
const CACHE_KEY = 'analytics:homepage:v4'; // v4 (Dec 2026): health-first coach and loadHealth; purges older payloads
const CACHE_TTL = 1800; // seconds
const FAIL_TTL  = 120;  // if the AI insights failed, cache briefly so a transient error doesn't stick for 30 min

const cacheRedis = (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
  ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
  : null;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET')     return res.status(405).json({ error: 'Method not allowed' });

  // Cache hit → return immediately, zero API spend
  if (cacheRedis) {
    try {
      const cached = await cacheRedis.get(CACHE_KEY);
      if (cached) {
        res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');
        res.setHeader('X-Cache', 'HIT');
        return res.status(200).json(typeof cached === 'string' ? JSON.parse(cached) : cached);
      }
    } catch (e) {
      console.error('[ANALYTICS] cache read failed:', e.message);
    }
  }

  const clientId     = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  const refreshToken = process.env.STRAVA_REFRESH_TOKEN;
  const openaikey = process.env.OPENAI_API_KEY;

  try {
    // 1. Get Strava access token
    const tokenRes = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    });
    const tokenData = await tokenRes.json();
    const access_token = tokenData?.access_token;
    if (!access_token) {
      console.error('Strava token exchange failed:', JSON.stringify(tokenData).slice(0, 300));
      return res.status(502).json({ error: 'Strava auth failed', detail: tokenData });
    }

    const actRes = await fetch('https://www.strava.com/api/v3/athlete/activities?per_page=60&page=1', {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    const activities = await actRes.json();

    if (!Array.isArray(activities)) {
      console.error(`Strava activities ${actRes.status}:`, JSON.stringify(activities).slice(0, 300));
      return res.status(502).json({ error: 'Strava activities unavailable', detail: activities });
    }

    const runs = activities.filter(a => a.type === 'Run');

    // 4. ── WEEKLY MILEAGE TREND (last 8 weeks) ──
    const weeklyTrend = [];
    for (let i = 7; i >= 0; i--) {
      const weekStart = new Date();
      const day = weekStart.getDay();
      const daysFromMonday = day === 0 ? 6 : day - 1;
      weekStart.setDate(weekStart.getDate() - daysFromMonday - (i * 7));
      weekStart.setHours(0,0,0,0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      weekEnd.setHours(23,59,59,999);
      const miles = runs
        .filter(r => { const d = new Date(r.start_date_local); return d >= weekStart && d <= weekEnd; })
        .reduce((sum, r) => sum + r.distance / 1609.34, 0);
      const label = weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      weeklyTrend.push({ week: label, miles: parseFloat(miles.toFixed(1)) });
    }

    // 5. ── ATL / CTL / FORM ──
    const today = new Date();
    let ctl = 0, atl = 0;
    for (let i = 41; i >= 0; i--) {
      const day = new Date(today);
      day.setDate(today.getDate() - i);
      const dayStart = new Date(day); dayStart.setHours(0,0,0,0);
      const dayEnd = new Date(day); dayEnd.setHours(23,59,59,999);
      const dayLoad = runs
        .filter(r => { const d = new Date(r.start_date_local); return d >= dayStart && d <= dayEnd; })
        .reduce((sum, r) => sum + (r.suffer_score || (r.distance / 1609.34) * 10), 0);
      ctl = ctl + (dayLoad - ctl) / 42;
      atl = atl + (dayLoad - atl) / 7;
    }
    const form = parseFloat((ctl - atl).toFixed(1));
    const ctlRounded = parseFloat(ctl.toFixed(1));
    const atlRounded = parseFloat(atl.toFixed(1));

    // 6. ── PACE ZONE BREAKDOWN ──
    let easy = 0, moderate = 0, threshold = 0, hard = 0;
    runs.slice(0, 30).forEach(r => {
      if (!r.average_heartrate) return;
      const hr = r.average_heartrate;
      if (hr < 150) easy++;
      else if (hr < 160) moderate++;
      else if (hr < 170) threshold++;
      else hard++;
    });
    const total = easy + moderate + threshold + hard || 1;
    const paceZones = {
      easy: Math.round(easy/total*100),
      moderate: Math.round(moderate/total*100),
      threshold: Math.round(threshold/total*100),
      hard: Math.round(hard/total*100),
    };

    // 7. ── LOAD HEALTH (Dec 2026): the section's focus is staying injury free and consistent ──
    // Race predictions were removed: Yash runs by feel, so the site shows no predicted race times.
    const DAY_MS = 86400000;
    const runDay = r => new Date(r.start_date_local);
    const milesIn = (fromDays, toDays) => runs
      .filter(r => { const age = (today - runDay(r)) / DAY_MS; return age >= fromDays && age < toDays; })
      .reduce((s, r) => s + r.distance / 1609.34, 0);
    const acute7 = milesIn(0, 7);
    const chronicWeekly = milesIn(0, 28) / 4;
    const acwr = chronicWeekly > 0 ? parseFloat((acute7 / chronicWeekly).toFixed(2)) : null;
    const prev7 = milesIn(7, 14);
    const rampPct = prev7 > 0 ? Math.round((acute7 - prev7) / prev7 * 100) : null;
    // Days in a row with a run, counting back from the most recent run (0 = no run in the last 2 days).
    const runDays = new Set(runs.map(r => runDay(r).toDateString()));
    let streak = 0;
    for (let i = 0; i < 30; i++) {
      const d = new Date(today); d.setDate(today.getDate() - i);
      if (runDays.has(d.toDateString())) streak++;
      else if (i > 1 || streak > 0) break;
    }
    const weeksWithRuns = weeklyTrend.slice(0, 7).filter(w => w.miles > 0).length; // last 7 complete weeks
    const loadStatus = acwr == null ? 'not enough data'
      : acwr > 1.5 ? 'spike — back off'
      : acwr > 1.3 ? 'climbing fast — watch it'
      : acwr >= 0.8 ? 'steady'
      : 'light — room to build';
    const loadHealth = {
      acute_7d_mi: parseFloat(acute7.toFixed(1)),
      chronic_weekly_mi: parseFloat(chronicWeekly.toFixed(1)),
      acwr, rampPct, loadStatus,
      daysInARow: streak,
      weeksWithRuns, weeksCounted: 7,
    };

    // 8. ── WEATHER PER RUN (Open-Meteo Archive API) ──
    async function getRunWeather(lat, lon, dateStr) {
      try {
        const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
          `&start_date=${dateStr}&end_date=${dateStr}` +
          `&hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,apparent_temperature` +
          `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`;
        const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
        if (!r.ok) return null;
        const d = await r.json();
        const temps     = d.hourly?.temperature_2m       || [];
        const humidity  = d.hourly?.relative_humidity_2m || [];
        const feelsLike = d.hourly?.apparent_temperature || [];
        const wind      = d.hourly?.wind_speed_10m       || [];
        const gustArr   = d.hourly?.wind_gusts_10m       || [];
        const sliceArr  = (arr) => arr.slice(10, 14).filter(v => v !== null);
        const avg       = (arr) => arr.length ? arr.reduce((a,b) => a+b,0)/arr.length : null;
        const tempF    = avg(sliceArr(temps));
        const humidPct = avg(sliceArr(humidity));
        const feelsF   = avg(sliceArr(feelsLike));
        const windMph  = avg(sliceArr(wind));
        const gustMph  = avg(sliceArr(gustArr));
        if (tempF === null) return null;
        const tempC = (tempF - 32) * 5/9;
        const w     = windMph || 0;
        const g     = gustMph || w;

        // ── HEAT (El Helou 2012, Ely 2007) — unchanged ──
        let perfImpact = 0;
        if      (tempC <= 15) perfImpact = 0;
        else if (tempC <= 20) perfImpact = -1.5;
        else if (tempC <= 25) perfImpact = -4;
        else if (tempC <= 30) perfImpact = -10;
        else if (tempC <= 35) perfImpact = -17;
        else                  perfImpact = -25;
        if (humidPct >= 70 && tempC > 20) perfImpact -= (humidPct - 70) * 0.1;

        // ── WIND CHILL (NWS formula — only valid at <=50F with wind >3mph) ──
        const windChillF = (tempF <= 50 && w > 3)
          ? Math.round(35.74 + 0.6215 * tempF - 35.75 * Math.pow(w, 0.16) + 0.4275 * tempF * Math.pow(w, 0.16))
          : Math.round(tempF);

        // ── COLD PENALTY ──
        // Small and driven by footing, clothing weight, and airway irritation,
        // NOT thermoregulation. 32-50F is the performance optimum: zero penalty.
        let coldImpact = 0;
        if      (windChillF >= 32) coldImpact = 0;
        else if (windChillF >= 20) coldImpact = -0.5;
        else if (windChillF >= 10) coldImpact = -1.5;
        else if (windChillF >= 0)  coldImpact = -3;
        else                       coldImpact = -5;

        // ── WIND PENALTY (Pugh 1971, Davies 1980) ──
        // Drag scales with the square of wind speed. Anchored at 10mph headwind
        // = ~11 sec/mi. We don't know run direction, so assume a loop/out-and-back:
        // half the miles into it, and a tailwind only returns ~45% of what the
        // headwind took. Net = ~27.5% of the full headwind cost.
        const headwindSecPerMi = 0.11 * w * w;
        const windSecPerMi     = parseFloat((0.275 * headwindSecPerMi).toFixed(1));
        // Express as % against a nominal 7:30/mi so it composes with the temp scores
        const windImpact = -parseFloat(((windSecPerMi / 450) * 100).toFixed(1));

        perfImpact = perfImpact + coldImpact + windImpact;

        const heatRisk = tempC > 35 ? 'extreme' : tempC > 30 ? 'very high' : tempC > 25 ? 'high' : tempC > 20 ? 'moderate' : 'low';
        const coldRisk = windChillF <= 0 ? 'extreme' : windChillF <= 15 ? 'high' : windChillF <= 32 ? 'moderate' : 'low';
        const windRisk = (g >= 30 || w >= 25) ? 'extreme' : (g >= 22 || w >= 18) ? 'high' : w >= 12 ? 'moderate' : 'low';

        return {
          tempF:     Math.round(tempF),
          feelsF:    feelsF   != null ? Math.round(feelsF)   : null,
          humidity:  humidPct != null ? Math.round(humidPct) : null,
          windMph:   windMph  != null ? Math.round(windMph)  : null,
          gustMph:   gustMph  != null ? Math.round(gustMph)  : null,
          windChillF,
          tempC:     Math.round(tempC),
          perfImpact: parseFloat(perfImpact.toFixed(1)),
          windSecPerMi,
          heatRisk, coldRisk, windRisk,
        };
      } catch(e) {
        return null;
      }
    }

    // Fetch weather for last 10 runs in parallel
    const runsForWeather = runs.slice(0, 10);
    const weatherResults = await Promise.all(
      runsForWeather.map(r => {
        if (!r.start_latlng || r.start_latlng.length < 2) return Promise.resolve(null);
        const dateStr = r.start_date_local.split('T')[0];
        return getRunWeather(r.start_latlng[0], r.start_latlng[1], dateStr);
      })
    );

    // Build weather-enriched run summary
    const recentRunsSummary = runs.slice(0, 20).map((r, i) => {
      try {
        const wx = i < 10 ? weatherResults[i] : null;
        const secPerMi = r.average_speed > 0 ? 1609.34 / r.average_speed : null;
        const paceStr = secPerMi
          ? (() => {
              const m = Math.floor(secPerMi / 60);
              const s = Math.round(secPerMi % 60);
              return s === 60 ? `${m+1}:00/mi` : `${m}:${s.toString().padStart(2,'0')}/mi`;
            })()
          : null;
        return {
          date:     r.start_date_local.split('T')[0],
          miles:    (r.distance/1609.34).toFixed(2),
          pace:     paceStr,
          hr:       r.average_heartrate || null,
          name:     r.name,
          location: (r.start_latlng && r.start_latlng.length >= 2)
            ? `${r.start_latlng[0].toFixed(2)},${r.start_latlng[1].toFixed(2)}`
            : null,
          weather:  wx ? {
            tempF: wx.tempF, feelsF: wx.feelsF, humidity: wx.humidity,
            windMph: wx.windMph, gustMph: wx.gustMph, windChillF: wx.windChillF,
            perfImpact: wx.perfImpact, windSecPerMi: wx.windSecPerMi,
            heatRisk: wx.heatRisk, coldRisk: wx.coldRisk, windRisk: wx.windRisk,
          } : null,
        };
      } catch (e) {
        console.warn(`[analytics] skipped malformed run ${r?.id}:`, e.message);
        return null;
      }
    }).filter(Boolean);

    // Build weather context summary for Claude
    const runsWithWeather = recentRunsSummary.filter(r => r.weather);
    const hotRuns = runsWithWeather.filter(r => r.weather.tempF >= 85);
    const coldRuns  = runsWithWeather.filter(r => r.weather.windChillF <= 32);
    const windyRuns = runsWithWeather.filter(r => r.weather.windRisk === 'high' || r.weather.windRisk === 'extreme');
    const avgWind = runsWithWeather.length
      ? Math.round(runsWithWeather.reduce((s,r) => s + (r.weather.windMph||0), 0) / runsWithWeather.length)
      : null;
    const avgTempF = runsWithWeather.length
      ? Math.round(runsWithWeather.reduce((s,r) => s + r.weather.tempF, 0) / runsWithWeather.length)
      : null;
    const avgHumidity = runsWithWeather.length
      ? Math.round(runsWithWeather.reduce((s,r) => s + (r.weather.humidity||0), 0) / runsWithWeather.length)
      : null;
    const avgPerfImpact = runsWithWeather.length
      ? parseFloat((runsWithWeather.reduce((s,r) => s + r.weather.perfImpact, 0) / runsWithWeather.length).toFixed(1))
      : null;

    const weatherContext = runsWithWeather.length ? `
WEATHER CONDITIONS ACROSS RECENT RUNS (actual data per activity location):
- Runs analyzed with weather data: ${runsWithWeather.length}
- Average temperature: ${avgTempF}°F
- Average humidity: ${avgHumidity}%
- Average performance impact from conditions: ${avgPerfImpact}%
- Runs in heat (≥85°F): ${hotRuns.length} of ${runsWithWeather.length}
- Runs in cold (wind chill ≤32°F): ${coldRuns.length} of ${runsWithWeather.length}
- Runs in significant wind (≥18mph or gusting ≥22): ${windyRuns.length} of ${runsWithWeather.length}
- Average wind: ${avgWind}mph
- Per-run weather breakdown:
${runsWithWeather.slice(0,8).map(r =>
   `  ${r.date} | ${r.miles}mi @ ${r.pace || '?'} | ${r.weather.tempF}°F chill ${r.weather.windChillF}°F | ${r.weather.humidity}% humidity | wind ${r.weather.windMph}mph gust ${r.weather.gustMph} (${r.weather.windSecPerMi}s/mi) | impact: ${r.weather.perfImpact}% | heat: ${r.weather.heatRisk} cold: ${r.weather.coldRisk} wind: ${r.weather.windRisk}`
).join('\n')}

TEMPERATURE SCIENCE (El Helou 2012, Ely 2007; Pugh 1971, Davies 1980):
- Optimal marathon training: 45-54°F (7-12°C)
- Heat: -1.5% at 68°F, -4% at 77°F, -10% at 86°F, -17% at 95°F, -25% at 104°F
- Humidity ≥70% prevents sweat evaporation — compounds heat stress significantly
- Cold: 32-50°F is the performance optimum, NOT a penalty. Below freezing the cost is
  small (-0.5% to -3%) and comes from footing, clothing weight, and airway irritation
  rather than thermoregulation. Do not tell him cold weather is slowing him down when
  the wind chill is above freezing — it is not.
- Wind: drag scales with the SQUARE of wind speed. A 10mph headwind costs ~11 sec/mi;
  a tailwind returns only ~45% of that, so out-and-back routes always lose net time.
  windSecPerMi in the data is the already-netted loop estimate.
- Houston summers: 90-100°F with 70-85% humidity June-Sept requires 60-90 sec/mile slower
- Boulder altitude (~5,400 ft): additional ~3-5% performance reduction vs sea level
` : '';

    // 9. ── AI INSIGHTS via Claude ──
    // AFTER — Gemini Flash, free, works now
    const coachPrompt = `You are a friendly, experienced running coach looking at Yash Hooda's training data. Your main job is keeping him healthy, injury free and consistent, not making him faster.
Context: he runs by feel as a hobby with no goal times, and this site never names his upcoming races, a goal time or a predicted race time. His PRs (5K 18:15, 8K 29:48, Half Marathon 1:24:31) and past race results are background only. He lives in the Houston, TX area again (after a brief stint in Austin in fall 2026). He is lacto vegetarian: dairy is fine; no meat, fish or eggs.
CTL (fitness): ${ctlRounded}, ATL (fatigue): ${atlRounded}, Form: ${form}
Load check: last 7 days ${loadHealth.acute_7d_mi} mi vs a 28-day average of ${loadHealth.chronic_weekly_mi} mi/week, acute:chronic ratio ${loadHealth.acwr ?? 'n/a'} (${loadHealth.loadStatus}); change vs the week before: ${loadHealth.rampPct == null ? 'n/a' : loadHealth.rampPct + '%'}; ${loadHealth.daysInARow} days in a row with a run; ran in ${loadHealth.weeksWithRuns} of the last ${loadHealth.weeksCounted} weeks.
Weekly miles, last 8 weeks (last one is this week so far): ${weeklyTrend.map(w => `${w.week} ${w.miles}`).join(', ')}
Pace zones by heart rate (last 30 runs): ${JSON.stringify(paceZones)}
${weatherContext}
Recent 20 runs (with actual weather per location): ${JSON.stringify(recentRunsSummary)}

TEMPERATURE SCIENCE CONTEXT:
- Optimal marathon training temp: 7-12°C (45-54°F)
- Performance drops -2 to -5% at 20-25°C, -5 to -15% at 25-30°C, >-15% above 30°C
- High humidity (≥70%) prevents sweat evaporation — compounds heat stress significantly
- Houston summers require slowing easy runs 60-90 sec/mile vs cool-weather easy pace
- Boulder altitude will slow pace ~3-5% vs sea level Houston training
- He is back in the flat, humid, sea-level Houston area. Runs logged in Austin during fall 2026 were on hillier ground, so treat those as extra load, not slowness
- 80/20 rule: 80% easy (conversational), 20% quality — crucial in heat to avoid overtraining

Write 3 short coaching notes (2-3 sentences each), in a casual, encouraging voice:
1. Load and overtraining check: is his training load steady, climbing too fast or too light? Use the acute:chronic ratio, the week-over-week change, days in a row, ATL/CTL/form and the easy-run share. Above about 1.3 or a jump of more than ~10-15% in a week is a flag; say plainly if he should ease off, and if things look steady, say so.
2. Recovery: one or two specific recovery moves for this week (an easy or rest day, sleep, easy-pace discipline, mobility), adjusted for the actual weather on his recent runs (heat, cold or wind, whichever the data shows; do not default to heat).
3. Fuel: one or two lacto vegetarian meal or snack ideas that fit this week's load and the weather (for example paneer, Greek yogurt, dal, chickpeas, milk, rice, oats, fruit). No meat, fish or eggs.

Rules: do not predict race times, set goal times or mention an upcoming race. Do not diagnose injuries or give medical advice; if the data hints at a problem, suggest he listen to his body and see a professional if pain sticks around. No bullet points — flowing paragraphs separated by newlines.`;

    let insights = 'Unable to generate insights at this time.';
    let insightsOk = false;
    let insightsModel = null;
    // ── Oct 2026 fix ──────────────────────────────────────────────────────────
    // After the model refresh this call failed and the 30-min cache pinned the
    // failure. Root causes we now guard against, in order:
    //   • `thinking: { type: 'disabled' }` is rejected (400) by Claude 5.x models,
    //     which think by default — a 400 is NOT an access error, so the old
    //     fallback never fired. We now send no thinking param to those models.
    //   • Thinking tokens count against max_tokens, so 2000 could be eaten by
    //     thinking and return zero text blocks → "Claude insights empty".
    //   • Any non-OK / empty result now walks a chain of models instead of one
    //     access-error-only retry, ending on the proven Haiku 4.5 snapshot.
    const INSIGHTS_MODEL = process.env.ANTHROPIC_INSIGHTS_MODEL || 'claude-sonnet-5-5';
    const CHAIN = [...new Set([INSIGHTS_MODEL, 'claude-sonnet-5', 'claude-sonnet-4-6', FAST_MODEL, 'claude-haiku-4-5-20251001'])];

    const callInsights = (model, { withThinkingOff } = {}) => {
      const thinks = THINKS_BY_DEFAULT_RE.test(model);
      const body = {
        model,
        max_tokens: thinks ? 6000 : 2000,
        messages: [{ role: 'user', content: coachPrompt }],
      };
      // Only pre-5 models accept an explicit thinking:disabled; 5.x reject it.
      if (withThinkingOff && !thinks) body.thinking = { type: 'disabled' };
      return fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      });
    };

    if (!process.env.ANTHROPIC_API_KEY) {
      console.error('[analytics] ANTHROPIC_API_KEY not set — skipping insights');
    } else {
      for (const model of CHAIN) {
        try {
          let claudeRes = await callInsights(model, { withThinkingOff: true });
          let errBody = '';
          if (!claudeRes.ok) {
            errBody = await claudeRes.text();
            // If the model objected to the thinking param, retry once without it.
            if (claudeRes.status === 400 && /thinking/i.test(errBody)) {
              console.warn(`[analytics] ${model} rejected thinking param — retrying without it`);
              claudeRes = await callInsights(model, { withThinkingOff: false });
              if (!claudeRes.ok) errBody = await claudeRes.text();
            }
          }
          if (!claudeRes.ok) {
            let pj = {}; try { pj = JSON.parse(errBody); } catch {}
            const kind = isModelAccessError(claudeRes.status, pj) ? 'not accessible' : `HTTP ${claudeRes.status}`;
            console.error(`[analytics] insights via ${model} failed (${kind}):`, errBody.slice(0, 400));
            continue; // next model in the chain
          }
          const claudeData = await claudeRes.json();
          const insightText = (claudeData.content ?? [])
            .filter(b => b.type === 'text')
            .map(b => b.text)
            .join('')
            .trim();
          if (insightText) {
            insights = insightText; insightsOk = true; insightsModel = model;
            break;
          }
          console.error(`[analytics] insights via ${model} returned no text (stop_reason=${claudeData.stop_reason}):`, JSON.stringify(claudeData).slice(0, 300));
        } catch (e) {
          console.error(`[analytics] insights via ${model} threw:`, e.message);
        }
      }
    }

    // Last resort: OpenAI (the key was already read above but never used). Keeps the
    // coach alive if every Claude model is unavailable or the Anthropic key is missing.
    if (!insightsOk && openaikey) {
      const OPENAI_CHAIN = [process.env.OPENAI_INSIGHTS_MODEL || 'gpt-5.5', 'gpt-5.4-mini'];
      for (const model of OPENAI_CHAIN) {
        try {
          const r = await fetch('https://api.openai.com/v1/responses', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${openaikey}` },
            body: JSON.stringify({ model, input: coachPrompt, reasoning: { effort: 'low' }, max_output_tokens: 1500 }),
            signal: AbortSignal.timeout(40000),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) { console.error(`[analytics] OpenAI insights via ${model} failed (HTTP ${r.status}):`, JSON.stringify(d).slice(0, 300)); continue; }
          const text = (d.output_text || (d.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('')).trim();
          if (text) { insights = text; insightsOk = true; insightsModel = model; break; }
        } catch (e) {
          console.error(`[analytics] OpenAI insights via ${model} threw:`, e.message);
        }
      }
    }

        const payload = {
          weeklyTrend,
          fitness: { ctl: ctlRounded, atl: atlRounded, form },
          paceZones,
          loadHealth,
          insights,
          insightsOk,
          insightsModel,
          generatedAt: new Date().toISOString(),
        };

        if (cacheRedis) {
          // failed insights are cached only briefly so the next load retries
          try { await cacheRedis.set(CACHE_KEY, JSON.stringify(payload), { ex: insightsOk ? CACHE_TTL : FAIL_TTL }); }
          catch (e) { console.error('[ANALYTICS] cache write failed:', e.message); }
        }

        res.setHeader('Cache-Control', insightsOk ? 's-maxage=1800, stale-while-revalidate=3600' : 's-maxage=120');
        res.setHeader('X-Cache', 'MISS');
        return res.status(200).json(payload);

   } catch (err) {
     console.error('Analytics error:', err);
     return res.status(500).json({ error: 'Internal server error' });
   }
 }
