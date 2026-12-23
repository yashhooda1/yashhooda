// api/buildlog.js
// ══════════════════════════════════════════════════════════════════════════════
// AUTOMATED BUILD LOG — Gap 4: Ecosystem Fluency / Build in Public
// Reads from agent-learn Redis entries + manual entries
// Powers the /buildlog section on yashhooda.ai
// ══════════════════════════════════════════════════════════════════════════════

import { Redis } from '@upstash/redis';

export const maxDuration = 15;

const ALLOWED_ORIGINS = new Set([
  'https://yashhooda.ai',
  'https://www.yashhooda.ai',
  'https://yashhooda1.vercel.app',
]);

// ── STATIC SHIPPED MILESTONES (always shown, most recent first) ──────────────
const SHIPPED_MILESTONES = [
  {
    date:    '2026-12-23',
    title:   'HoodaAgents — Free Gemma 4 31B & 26B, No Account Needed',
    body:    'Visitors without an account can now chat with HoodaAgents on Google’s open-weight Gemma 4 31B and 26B, served from the Gemini API’s free tier. Every other model still needs an account. The free path is fenced off on purpose: it has no fallback, so free traffic can never land on a paid model, and it has its own off switch, per-visitor and sitewide daily limits, and the same VPN and datacenter IP screen that sign-up uses, on top of every guardrail the paid path already runs. Gemma gets a compact prompt so several messages a minute fit under the free token limit, a busy Gemma model hands off to the other one before showing a friendly “try again in a minute,” and only the final answer is shown, never Gemma’s planning text. Small talk like “hi” skips retrieval, so it shows no source chips. The 🔊 replay button now works for everyone, using the browser’s built-in voice for signed-out visitors, and the image button hides on Gemma, whose API rejects images.',
    tags:    ['hoodaagents', 'gemma-4', 'open-weights', 'guardrails', 'rate-limiting', 'llm-routing', 'ai-engineering'],
    type:    'shipped',
    links:   [
      { label: 'Try it', url: 'https://www.yashhooda.ai/#tars' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/140' },
    ],
  },
  {
    date:    '2026-12-22',
    title:   'Site Themes — Sunset, 60-Second Rotation, Holiday Themes & a 2027 Rollover',
    body:    'A ninth theme, Sunset (plum surfaces, hot-pink accent and original palm silhouettes), and the site now rotates through all nine themes every minute on the same clock as the favicon and the GitHub README cards, until a visitor picks one to pin. Two seasonal themes switch on and off by themselves in US Eastern time, decided in the browser so cached pages and tabs left open across midnight flip on time with no deploy: a red and green Christmas banner with snowfall drawn on a background canvas (Dec 24–25), and a gold “Happy New Year 2027” banner with a one-time confetti pop-up (Jan 1). Both respect reduced motion and have tests for their window edges. A sweep of the site and every pipeline repo for hard-coded years means the footer, the ClimatePulse card, the coldest-reading table, the sports schedules and HoodaAgents’ web searches all follow the date into 2027, and SoundPulse no longer drops Dec 31 weather when a fetch crosses a year.',
    tags:    ['frontend', 'themes', 'css', 'canvas', 'accessibility', 'testing'],
    type:    'shipped',
    links:   [
      { label: 'Preview the holiday theme', url: 'https://www.yashhooda.ai/?christmas=1' },
      { label: '2027 rollover PR', url: 'https://github.com/yashhooda1/yashhooda/pull/137' },
    ],
  },
  {
    date:    '2026-12-22',
    title:   'METAR Stream — Moved to the MacBook, Honest Freshness & Labeled Numbers',
    body:    'METAR Stream now runs on a MacBook Pro: portable scripts, a Mac setup script and launchd jobs for the producer, the hourly publish and a daily dbt refresh, with proof screenshots of the stream and Redpanda Console on the new host. Two display bugs came out of the move. The hourly publish re-exports Silver whether or not new reports arrive, so the panel looked fresh while the stream was stopped; it now judges freshness by the newest report, using a UTC window end the exporter added, and says plainly when no new reports have come in. And the batch and streaming stats looked contradictory (2.8% vs 92.2% duplicates) because they count different things, so each block now says what it counts: the hourly GitHub Actions job counts only new reports, while the streaming producer re-sends the full set every 60 seconds and Silver keeps one copy.',
    tags:    ['data-engineering', 'streaming', 'kafka', 'redpanda', 'dbt', 'aviation', 'metar', 'data-quality'],
    type:    'shipped',
    links:   [
      { label: 'METAR Stream', url: 'https://www.yashhooda.ai/#metar' },
      { label: 'Source', url: 'https://github.com/yashhooda1/metar-stream' },
    ],
  },
  {
    date:    '2026-12-22',
    title:   'Infinite Flight — Live Flight Fixes + Tracker Weather Layers',
    body:    'Real flights exposed three bugs in the Infinite Flight panels. Route histories can start with fixes from before the spawn, which drew lines across the country and inflated distance flown; the API now drops any fix that would need more than 1,200 kt to reach, including whole stale blocks, in the live track, stored replays and on read. A single missed lookup made a mid-air flight look landed; the card now stays “In flight” through it. And after landing, the Current Flight card is rebuilt from the same recorded track as the replay, so it shows the full path to the gate. Phones now get the same tiled map as desktop. The standalone IF Flight Tracker gained °F weather, a 3D satellite globe, live radar, live satellite clouds blended from GOES-East, GOES-West and Himawari, a US rain/snow/ice layer from NOAA HRRR, a draggable flight card and weather at the origin airport.',
    tags:    ['aviation', 'infinite-flight', 'maps', 'leaflet', 'data-quality', 'weather'],
    type:    'shipped',
    links:   [
      { label: 'Infinite Flight', url: 'https://www.yashhooda.ai/#infinite-flight' },
      { label: 'IF Flight Tracker', url: 'https://github.com/yashhooda1/IF-Flight-Tracker' },
    ],
  },
  {
    date:    '2026-12-19',
    title:   'SoundPulse — Six Years of Spotify History, Faster Hourly Runs',
    body:    'Backfilled listening history back to 2020 from Spotify’s extended streaming export as one Bronze batch. Silver already prefers the export over the API, so plays both sources saw are counted once. Because the repo is public, the importer keeps an allowlist of fields and drops device, network and location details. Genres had all been “untagged” because Spotify returns no artist genres for a Development Mode app, so a keyless MusicBrainz fallback fills them in with curated genres only. That made hourly runs spend almost nine minutes on genre lookups for hundreds of newly imported artists while dbt took seconds, so hourly runs now look up only recently played artists on a time budget, with a manual full backfill. A weekly keepalive re-enables the schedule through the Actions API, because GitHub disables scheduled workflows in quiet public repos after 60 days.',
    tags:    ['data-engineering', 'pipeline', 'medallion', 'dbt', 'github-actions', 'music'],
    type:    'shipped',
    links:   [
      { label: 'SoundPulse', url: 'https://www.yashhooda.ai/#music' },
      { label: 'Source', url: 'https://github.com/yashhooda1/soundpulse' },
    ],
  },
  {
    date:    '2026-12-17',
    title:   'HoodaRun — App Store Prep & Every Activity to the Watch',
    body:    'HoodaRun moved from first TestFlight build toward App Review. On the app side: a privacy manifest, a privacy policy published at yashhooda.ai/hoodarun/privacy, no more asking Health for workout routes it doesn’t use, account deletion with a link to it in the app, and App Intent descriptions App Store Connect accepts. The yashhooda.ai builder turned on Apple ID sign-in through CloudKit, fixed its iCloud query, and grew from runs and two fixed strength sessions into eight activities (running, strength, cycling, swimming, elliptical, cross training, stair climber, rowing) plus custom strength workouts with sets, reps and weight. Every activity can now be sent to the Watch, and signed-out visitors are told why the button is off. An Add to Calendar button exports any workout as an .ics event for people without the app. The mcp-apple-workouts server builds every activity HoodaRun schedules, and its iOS files were synced with the app repo.',
    tags:    ['apple-watch', 'ios', 'cloudkit', 'swift', 'app-store', 'privacy'],
    type:    'shipped',
    links:   [
      { label: 'Workout builder', url: 'https://www.yashhooda.ai/#hoodarun' },
      { label: 'Source', url: 'https://github.com/yashhooda1/HoodaRun' },
    ],
  },
  {
    date:    '2026-12-16',
    title:   'HoodaAgents — GPT-6.3 Astra, GPT-6.2 & Gemini 4 Carbon, With a Sync Test',
    body:    'Added GPT-6.3 Astra (newest), GPT-6.2 Astra and GPT-6.2 Sol to every chat surface, each falling back one step on a model-access error. Swapped Gemini 4 Argon for Gemini 4 Carbon after Google started redirecting the Argon id, moved visitors who had Argon saved, and gave Gemini 4 a larger output cap so its thinking can’t use up a voice reply. A new test checks that the three chat APIs serve exactly the models listed in the Models tab, so the catalog and the picker can’t drift apart again.',
    tags:    ['hoodaagents', 'llm-routing', 'gpt-6', 'gemini-4', 'fallbacks', 'testing'],
    type:    'shipped',
    links:   [
      { label: 'Models tab', url: 'https://www.yashhooda.ai/#tars' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/126' },
    ],
  },
  {
    date:    '2026-12-15',
    title:   'US Elections — Final 2026 Results + 2000–2012',
    body:    'Loaded every 2026 House district (one row per candidate with a per-district source link) and the remaining Senate races, then finished the House once all races were called. Three districts had only their Republican and minor-party rows, so the build had marked the wrong winner; with the missing rows added, the chamber counts match AP’s. The dashboard now also covers 2000, 2004, 2008 and 2012, for Senate, House and governor on the race panel and presidential results on the county map, which meant handling 1990 and 2000 census electoral votes, a mid-term party switch, recall elections and independents who ran off a party line.',
    tags:    ['data-engineering', 'python', 'pipeline', 'data-quality', 'elections', 'dataviz'],
    type:    'shipped',
    links:   [
      { label: 'Live dashboard', url: 'https://www.yashhooda.ai/#elections' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/123' },
    ],
  },
  {
    date:    '2026-12-14',
    title:   'ClimatePulse — 31 Cities, °F/°C Switcher & Coldest of the Year',
    body:    'ClimatePulse grew from 24 to 31 cities, adding Kansas City, Frankfurt, Athens, Madrid, Lisbon, Mexico City and São Paulo, with non-NOAA stations sourced from Mexico’s SMN and Brazil’s INMET and city-specific notes (altitude and publishing lag for Mexico City, a Southern Hemisphere summer and a provisional trend for São Paulo). A °F/°C switcher converts every chart, table and threshold, using ×5/9 for slopes and differences rather than the absolute formula. A new Coldest of the Year tab ranks each city by that year’s lowest reading, with a click-to-spotlight view. The pipeline also got a NOAA outage breaker, so an outage shows as one outage line instead of 29 false regressions.',
    tags:    ['data-engineering', 'climate', 'pipeline', 'noaa', 'dataviz'],
    type:    'shipped',
    links:   [
      { label: 'Live Dashboard', url: 'https://www.yashhooda.ai/#climate' },
      { label: 'GitHub', url: 'https://github.com/yashhooda1/climatepulse' },
    ],
  },
  {
    date:    '2026-12-08',
    title:   'SoundPulse — Music Section & Multi-Source Pipeline',
    body:    'A new music section fed by a multi-source pipeline in its own repo: Bronze ingests from Spotify with a Last.fm fallback, and dbt builds Silver and Gold. The page shows now playing (Redis-cached), listening KPIs, top artists and tracks by window, a weekday × hour heatmap, hours per month, genre mix, music × running, music × weather, recent plays and a pipeline panel. Until the first pipeline run lands, the API returns 503 and the section shows a warming-up state instead of fake numbers.',
    tags:    ['data-engineering', 'pipeline', 'medallion', 'dbt', 'spotify', 'music', 'dataviz'],
    type:    'shipped',
    links:   [
      { label: 'SoundPulse', url: 'https://www.yashhooda.ai/#music' },
      { label: 'Source', url: 'https://github.com/yashhooda1/soundpulse' },
    ],
  },
  {
    date:    '2026-12-06',
    title:   'Infinite Flight — Own Section, Logbook & FlightAware-Style Replay',
    body:    'Infinite Flight moved out of the flight tracker into its own section. While a flight is live, each refresh stores a time-stamped track, and a logbook of the last five flights merges the Infinite Flight Live API logbook with flights the site recorded itself. Any flight can be replayed: the aircraft moves along the interpolated track with live readouts for altitude, ground speed, vertical speed and heading, speeds up to 120×, and an altitude and ground-speed profile you can drag to seek, in the FlightAware layout. Airports show their city everywhere from a bundled table of 17,757 airports built from OurAirports, with no runtime lookups, and ground speed shows mph next to knots.',
    tags:    ['aviation', 'infinite-flight', 'serverless', 'upstash-redis', 'dataviz'],
    type:    'shipped',
    links:   [
      { label: 'Infinite Flight', url: 'https://www.yashhooda.ai/#infinite-flight' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/78' },
    ],
  },
  {
    date:    '2026-12-02',
    title:   'HoodaAgents for Apple Watch — Device Pairing & API Keys',
    body:    'The server side of a HoodaAgents watchOS client. watchOS sends no Origin header and can’t run the browser token handshake, so the Watch signs in with its own revocable API key from a device-code flow: it shows a short code, you approve it on yashhooda.ai, and it collects its key exactly once. Keys are stored only as hashes and can be listed and revoked from the site. Watch chat uses a fast model with a wrist-sized prompt and the same retrieval and memory as the site, with per-plan limits, a shared monthly budget and its own off switch. Covered by 11 tests against an in-memory Redis, with the SwiftUI client in the same repo.',
    tags:    ['hoodaagents', 'apple-watch', 'api-keys', 'device-pairing', 'serverless', 'testing'],
    type:    'shipped',
    links:   [
      { label: 'Pair a Watch', url: 'https://www.yashhooda.ai/#watch' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/69' },
    ],
  },
  {
    date:    '2026-12-01',
    title:   'HoodaRun — First Build in TestFlight',
    body:    'HoodaRun, my Apple Watch Ultra workout app, has its first build (0.1.0) uploaded to App Store Connect for TestFlight after I joined the Apple Developer Program. That unlocks the paid-team capabilities the free account could not use, starting with iCloud and CloudKit, which the yashhooda.ai web builder relies on to put workouts in each user\'s own iCloud. Testing is internal for now, with an App Store release planned. The source is public on GitHub.',
    tags:    ['apple-watch', 'ios', 'testflight', 'cloudkit', 'swift'],
    type:    'shipped',
    links:   [
      { label: 'Workout builder', url: 'https://www.yashhooda.ai/#hoodarun' },
      { label: 'Source', url: 'https://github.com/yashhooda1/HoodaRun' },
    ],
  },
  {
    date:    '2026-11-09',
    title:   'US Elections 2016–2026 — Nationwide, Statewide & County Drill-Down',
    body:    'A nonpartisan elections dashboard covering six elections (2016, 2020, 2024 presidential; 2018, 2022, 2026 midterms) across all 50 states, DC and 3,100+ counties. It runs on a stdlib-Python medallion pipeline. Bronze is MIT Election Lab precinct returns, certified 2016 county totals, 2020/2024 county returns, OpenElections and hand-entered 2026 statewide results with source URLs. Silver normalizes to county FIPS, and gold is compact JSON drawn with vendored D3 and us-atlas, with no third-party calls at runtime. The cleaning was the real work. Precincts that report a TOTAL row next to their early/election-day/mail breakdown were double-counting. Fusion-party lines had New York 2022 Republican Senate votes 20% short until Conservative-line votes were credited to the candidate. The common 2016 county file turned out to be an election-night scrape about 2 million votes short in slow-counting western states, so it was replaced with certified totals. Undervote rows and mislabeled parties are dropped or corrected. A GitHub Actions gate checks the gold totals against 24 certified statewide and national results within ±1.5%, and most land within 0.1%. The page has an election picker, margin or swing view, state and county maps with click-to-drill, each county’s six-election history with ACS demographics, a sortable table, a potential-factors scatter (association, not cause) and a Texas 2016→2026 spotlight. 2026 is statewide-only and unofficial until certified county files are dropped in.',
    tags:    ['data-engineering', 'medallion', 'python', 'pipeline', 'data-quality', 'ci', 'd3', 'dataviz', 'elections'],
    type:    'shipped',
    links:   [
      { label: 'Live dashboard', url: 'https://www.yashhooda.ai/#elections' },
      { label: 'Pipeline', url: 'https://github.com/yashhooda1/yashhooda/tree/main/pipelines/elections' },
    ],
  },
  {
    date:    '2026-11-05',
    title:   'HoodaAgents — DeepSeek V4 Pro + V4.1 Flash',
    body:    'Added DeepSeek to the model picker as two models: DeepSeek V4 Pro (flagship) and DeepSeek V4.1 Flash (fast, very low cost). Both live in the shared lib/models.js catalog, so they work in chat, web-search chat and voice, each on its OpenAI-compatible path. Pro falls back to Flash on a model-access error instead of failing. Thinking is off by default, because V4 reasons by default, which is slow, bills reasoning tokens and would use up the voice token budget. DEEPSEEK_THINKING=on re-enables it at low effort. Only the answer content is ever shown, never reasoning_content. The retired deepseek-chat and deepseek-reasoner IDs are not used. Request shape and fallback were verified against a mocked API, and the picker shows the DeepSeek logo in its brand blue.',
    tags:    ['hoodaagents', 'llm-routing', 'deepseek', 'multi-model', 'fallbacks', 'ai-engineering'],
    type:    'shipped',
    links:   [
      { label: 'Models tab', url: 'https://www.yashhooda.ai/#tars' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/22' },
    ],
  },
  {
    date:    '2026-10-31',
    title:   'DocShield — Security Gate for AI Document Pipelines',
    body:    'A pre-ingestion scanner for any document headed to an LLM. It returns ALLOW / REVIEW / BLOCK with evidence and OWASP LLM Top 10 (2025), MITRE ATT&CK, ATLAS and CWE mappings for every finding. It catches four kinds of problem. Malicious PDFs: auto-run JavaScript, Launch actions, embedded executables, #hex-obfuscated names and decompression bombs. Disguised files: an EXE renamed to .pdf, double extensions, RTL-override names and polyglots. Indirect prompt injection a human never sees: white text, render-mode-3 layers, sub-1pt fonts, off-page text, metadata, Unicode-tag smuggling, zero-width splits, homoglyphs and base64. Secrets and PII, with the evidence redacted. It has zero dependencies and no model in the decision, so it cannot be prompt-injected itself. A hand-written PDF parser and content-stream interpreter separate visible text from hidden text. On its own corpus it caught 26/26 malicious files against 2/26 for the old upload filter, with one documented false alarm. There are 59 tests, a STRIDE threat model, SARIF export, and a CI eval gate (recall ≥ 95%, FPR ≤ 15%).',
    tags:    ['security', 'prompt-injection', 'owasp-llm', 'mitre-atlas', 'pdf', 'testing', 'ci'],
    type:    'shipped',
    links:   [
      { label: 'Try it live', url: 'https://www.yashhooda.ai/#docshield' },
      { label: 'Threat model', url: 'https://github.com/yashhooda1/yashhooda/blob/main/docshield/THREAT_MODEL.md' },
    ],
  },
  {
    date:    '2026-10-30',
    title:   'Preflight Brief Agent — Route Go/No-Go in METAR Stream',
    body:    'Turns a route (e.g. KAUS → KHOU) into a pilot-style preflight weather brief with go / caution / no-go flags. It pulls METARs and TAFs from NOAA, plus FAA NOTAMs when keyed. If an airport has no TAF, it uses the nearest TAF station within 40 nm and re-validates that choice. The flags come from deterministic rules in lib/preflight.js, a JS port of the metar-stream Python rules, parity-checked on shared fixtures, so the model never decides go/no-go. A short narrative from the fast model is login-gated. The endpoint is rate limited, behind a kill switch, and Redis-cached (weather 5 min, narratives 10 min).',
    tags:    ['agent', 'aviation', 'metar', 'noaa', 'deterministic-rules', 'serverless'],
    type:    'shipped',
    links:   [
      { label: 'METAR Stream', url: 'https://www.yashhooda.ai/#metar' },
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pull/19' },
    ],
  },
  {
    date:    '2026-10-27',
    title:   'HoodaAgents — Claude 5.5 / GPT-6.1 / Gemini 4 / Grok 4.7, fallback chains, RAG refresh',
    body:    'Added 13 models across every chat surface (chat, voice, web-search, Models tab) from a new shared catalog in lib/models.js: Claude Opus/Sonnet/Haiku 5.5, GPT-6.1 Terra & Sol, GPT-6 Sol & Luna, GPT-5.4 nano, Gemini 4 Argon, Gemini 3.6 Flash and 3.5 Flash-Lite, Grok 4.7 and 4.6. Every provider branch now retries one step down on a model-access error instead of 502ing, and the small utility model behind CRAG grading, reranking, analysis and extraction is env-selectable (ANTHROPIC_FAST_MODEL). Rebuilt the RAG knowledge base with 20 current chunks ingested as dense + sparse vectors — and fixed the sparse query shape so hybrid retrieval actually returns sparse hits. Refreshed the running knowledge everywhere: Austin and the Apple Watch Ultra 4. Also fixed two latent syntax errors (prompt-lab.js, darkweb.js) that had taken those endpoints down.',
    tags:    ['hoodaagents', 'llm-routing', 'claude-5.5', 'gpt-6', 'gemini-4', 'grok-4.7', 'rag', 'upstash-vector', 'running'],
    type:    'shipped',
    links:   [
      { label: 'Models tab', url: 'https://www.yashhooda.ai/#tars' },
      { label: 'GitHub', url: 'https://github.com/yashhooda1/yashhooda' },
    ],
  },
  {
    date:    '2026-10-27',
    title:   'yashhooda.ai v2 — Themes, ⌘K Navigator, Fit Check, New Logo',
    body:    'Redesigned the site shell without removing a single feature. Added an 8-theme system (Terminal, Midnight, Aurora, Ember, Cockpit, Rose, Daylight, Paper) driven by CSS custom properties — 300+ hard-coded colors were tokenized so the nav, cards, charts, particle canvas and chat panel all recolor together, with a flash-free boot script and per-device persistence. Navigation got a ⌘K / Ctrl+K command palette with fuzzy search over every section and action, recent jumps, voice input (Web Speech API), keyboard shortcuts (/, ?, t, c, g+letter), a desktop section rail with scroll-spy, a sticky breadcrumb, and a mobile bottom bar. New AI features: Fit Check (paste a job description → deterministic keyword scan in the browser plus a login-gated Claude Haiku report that scores the fit, cites proof per strength, lists honest gaps it is told not to bluff about, and writes a tailored pitch — cached 24h, rate-limited, kill-switch protected), an AI Navigator mode in the palette (/api/navigate routes natural-language questions to the right section), and a “✨ Ask AI” button on every section that pre-loads an explain-this prompt into HoodaAgents. Shipped a new YH monogram logo (SVG + favicon + touch icons), OpenGraph/description meta, /llms.txt, and fixed a long-standing markup bug where a missing wrapper div closed the main column early so every section after About rendered full-bleed.',
    tags:    ['redesign', 'themes', 'command-palette', 'accessibility', 'ai-features', 'fit-check', 'vanilla-js', 'vercel', 'claude-haiku'],
    type:    'shipped',
    links:   [
      { label: 'GitHub PR', url: 'https://github.com/yashhooda1/yashhooda/pulls' },
    ],
  },
  {
    date:    '2026-10-23',
    title:   'HoodaRun — Build a Workout, Run It on Apple Watch',
    body:    'A Garmin Connect–style workout builder for HoodaRun, my Apple Watch Ultra workout app. It covers easy runs, tempos, intervals, mile repeats, fartleks and long runs. Build a workout on yashhooda.ai and sign in with your Apple ID, and it is saved to your own private iCloud through CloudKit. HoodaRun on iPhone picks it up and schedules it in the Workout app with step-by-step pace and heart-rate alerts. Claude-built plans from mcp-apple-workouts use the exact same workout format. The builder runs in preview mode until a CloudKit web API token is set.',
    tags:    ['apple-watch', 'cloudkit', 'ios', 'running', 'mcp'],
    type:    'shipped',
    links:   [
      { label: 'Workout builder', url: 'https://www.yashhooda.ai/#hoodarun' },
    ],
  },
  {
    date:    '2026-09-21',
    title:   'Hooda AI Governance Studio — Risk-Based Human Oversight',
    body:    'Shipped an interactive AI governance solution that turns responsible-AI principles into an operational decision tool. Teams classify a use case across six risk signals — consequential impact, autonomous action, sensitive data, scale, reviewability, and reversibility — then receive one of four proportional governance tiers with concrete controls for human approval, least-privilege access, audit logging, appeals, monitoring, rollback, and kill switches. The studio exports a reusable Markdown governance brief with named ownership and approval fields, and is designed to complement NIST AI RMF, OECD principles, and the EU AI Act without presenting itself as legal advice or compliance certification. Integrated it into yashhooda.ai as a dedicated solution and a featured section between Projects and Explorations.',
    tags:    ['ai-governance', 'responsible-ai', 'human-in-the-loop', 'risk-management', 'security', 'policy', 'vanilla-js', 'vercel'],
    type:    'shipped',
    links:   [
      { label: 'Live Governance Studio', url: 'https://www.yashhooda.ai/solutions/ai-governance' },
      { label: 'GitHub', url: 'https://github.com/yashhooda1/yashhooda/tree/main/solutions/ai-governance' },
    ],
  },

   {
    date:    '2026-08-27',
    title:   'Running Coach SFT — Fine-Tuned a 3B and Measured What It Didn\'t Learn',
    body:    'Published a 1,527-example running-coaching corpus where every pace is computed from a Daniels/Gilbert VDOT implementation rather than typed into a template, then fine-tuned Qwen2.5-3B on it and built an eval that scores whether prescribed paces actually follow from the athlete\'s fitness. Because the numbers are generated, the corpus itself scores 0.0% off-zone — a verified floor. The base model was 47.3%. The fine-tune learned the format almost perfectly (pace density 349 → 1,242 against a ground truth of 1,066; on one task it matched the reference exactly, 60 for 60) and the arithmetic barely at all: 39.3% off-zone, with three of five tasks getting worse. Training loss hit 0.07 at 96.7% token accuracy, so it isn\'t undertrained — validation loss looked excellent the whole way and would have read as success without an eval measuring the numbers directly. Six years of my own Strava history replaced the generator\'s invented constants; the heat rule didn\'t survive, coming out at 0.235 s/mi per °F at matched heart rate against the 15–20 s/mi rule of thumb, with year fixed effects doing the load-bearing work. One row of the results table is my metric being wrong rather than the model, and it\'s documented as such. The negative result is the point: it\'s the measured case for PaceForge\'s design decision that the LLM is the interface, not the reasoning engine.',
    tags:    ['fine-tuning', 'lora', 'peft', 'evals', 'synthetic-data', 'huggingface', 'running', 'negative-results'],
    type:    'shipped',
    links:   [
      { label: 'GitHub',  url: 'https://github.com/yashhooda1/running-coach-dataset' },
      { label: 'Dataset', url: 'https://huggingface.co/datasets/hoodarunner/running-coach-sft' },
      { label: 'Model',   url: 'https://huggingface.co/hoodarunner/running-coach-qwen3b-lora' },
    ],
   },
   {
    date:    '2026-08-25',
    title:   'Pace Calculator + Race Time by Temperature',
    body:    'Two more running tools on the site. The pace calculator solves for whichever of pace, time, or distance you leave out, and reports the result six ways plus race times from 400m to the marathon. The interesting one is the inverse: give it a result and the conditions you ran it in, and it strips the heat penalty back out to recover the cool-air performance underneath, then re-applies it anywhere else — an 18:15 5K at 85°F with a 74°F dew point is a 17:18 in cool air. Output is a temp × dew matrix of predicted finishes, color-coded by severity zone, with your actual conditions outlined. Added a duration factor to the shared model (0.86× at 18 minutes, 1.0× at 60, 1.13× at three hours) because heat compounds with time on your feet — a marathon bleeds far more to a hot day than a 5K does — and backported it to the heat-adjusted pace tool so both read from one model. Round-trip is exact: feed the original conditions back in and the original time comes out.',
    tags:    ['running', 'weather', 'modeling', 'vanilla-js', 'tools'],
    type:    'shipped',
    links:   [
      { label: 'Pace Calculator', url: 'https://www.yashhooda.ai/#pace-calc' },
      { label: 'Race Time by Temperature', url: 'https://www.yashhooda.ai/#heat-equivalent' },
    ],
  },
  {
    date:    '2026-08-23',
    title:   'Heat-Adjusted Pace — Live METAR Conditions',
    body:    'Shipped a heat-adjusted pace tool that answers the Houston summer question: what should today actually cost me? Temperature plus dew point interpolated across the standard heat-pace bands, scaled by effort, with a severity gauge and a table of how the answer moves if the forecast shifts. The part I cared about was the input: instead of asking the runner to look up the dew point, a serverless endpoint pulls the live observation from the same NOAA METAR feed behind METAR Stream and fills both fields — Upstash-cached at a 5-minute TTL, degrading to manual entry if the feed is unreachable. Zero dependencies, no build step, scoped CSS, one drop-in section.',
    tags:    ['running', 'weather', 'metar', 'noaa', 'serverless', 'vercel'],
    type:    'shipped',
    links:   [
      { label: 'Live on yashhooda.ai', url: 'https://www.yashhooda.ai/#heat-pace' },
    ],
  },
  {
    date:    '2026-08-22',
    title:   'PaceForge — Offline AI Running Coach with Garmin + Strava MCP',
    body:    'Shipped a running coach that runs entirely on a local model — no API keys, no cloud inference, training data never leaves the machine. The design decision: the LLM is the interface, not the reasoning engine. VDOT, Banister TRIMP, EWMA acute:chronic workload ratio, and 5K periodisation are deterministic unit-tested functions; the model only selects tools and explains results, so every recommendation traces to a named threshold rather than a black box. Two MCP servers (Garmin: 7 tools including structured-workout writes; Strava: 6 read/analysis), hybrid dense+BM25 RAG over a running-science corpus, 289 tests, mypy --strict, CI across Linux/macOS/Windows with a smoke job that proves the offline claim by running the full pipeline with no model, no credentials, and no network.',
    tags:    ['mcp', 'local-llm', 'ollama', 'offline-ai', 'agent', 'garmin', 'strava', 'testing'],
    type:    'shipped',
    links:   [
      { label: 'GitHub', url: 'https://github.com/yashhooda1/paceforge' },
      { label: 'Ollama Model', url: 'https://ollama.com/hoodarunner/paceforge-coach' },
    ],
  },
  {
    date:    '2026-07-12',
    title:   'SLM Offline Agent — Local ReAct Loop, No API Key',
    body:    'A fully offline ReAct agent running on a local small language model: no API key, no network calls, no framework. The reasoning loop is hand-written rather than inherited from LangChain, so every thought → action → observation step is inspectable instead of buried in an abstraction — which is exactly what you need when the model is small enough to reason badly. Six sandboxed tools, a stdlib-only SSE server, and content guardrails on the output path. The test suite runs green with no model loaded, so CI validates the agent control flow independently of whatever the model happens to say that day.',
    tags:    ['agent', 'react', 'local-llm', 'ollama', 'offline-ai', 'python', 'testing', 'guardrails'],
    type:    'shipped',
    links:   [
      { label: 'Ollama Model', url: 'https://ollama.com/hoodarunner/offline-agent' },
    ],
  },
  {
    date:    '2026-06-27',
    title:   'Prompt Lab + LLM-as-Judge Eval Layer',
    body:    'Added systematic prompt engineering (zero-shot, few-shot, CoT, XML, role-based, extended thinking) with side-by-side comparison UI. Deployed LLM-as-judge scoring every chat response on helpfulness/accuracy/safety using claude-haiku.',
    tags:    ['prompt-engineering', 'evals', 'observability', 'ai-engineering'],
    type:    'feature',
    links:   [{ label: 'Live on yashhooda.ai', url: 'https://www.yashhooda.ai' }],
  },
  {
    date:    '2026-06-25',
    title:   '7-Layer AI Security Gateway — Production Hardened',
    body:    'Shipped IP reputation blocking (ASN + VPN detection), kill switch (Redis-backed), per-endpoint rate limiting, jailbreak detection (25+ patterns), content guard with auto-ban, file upload security (magic byte validation), and output filtering. Site survived active attacker campaign.',
    tags:    ['security', 'production', 'ai-engineering', 'infrastructure'],
    type:    'shipped',
    links:   [],
  },
  {
    date:    '2026-06-15',
    title:   'Auth System — JWT + Email Verification + Stripe',
    body:    'Built full auth stack: JWT HS256 signed sessions, bcrypt password hashing, Resend email verification, password reset flow, 20 msg/month free tier enforcement, Stripe checkout for Pro ($5/month) and Supporter ($12/3 months) plans.',
    tags:    ['auth', 'stripe', 'saas', 'production'],
    type:    'shipped',
    links:   [],
  },
  {
    date:    '2026-06-10',
    title:   'Multi-Model LLM Registry — 11 Models Live',
    body:    'Shipped multi-provider model routing across Anthropic (Claude Opus/Sonnet), OpenAI (GPT-5.5/5.4/mini), xAI (Grok-3/mini), Google (Gemini 2.5 Flash/Pro), and Meta (Llama 4 Maverick, Llama 3.3 70B via Together.ai). Users can switch mid-conversation.',
    tags:    ['multi-model', 'routing', 'llm-registry', 'ai-engineering'],
    type:    'shipped',
    links:   [],
  },
  {
    date:    '2026-05-20',
    title:   'Hybrid RAG — Sparse + Dense Vectors + CRAG + Reranker',
    body:    'Upgraded RAG from basic dense retrieval to full hybrid (BM25 sparse + text-embedding-3-small dense) with RRF fusion, Corrective RAG (LLM quality scoring 1-5, auto web fallback, query rewriting), and cross-encoder reranker. Eval scores improved ~0.8 points on average.',
    tags:    ['rag', 'vector-db', 'upstash', 'retrieval', 'ai-engineering'],
    type:    'shipped',
    links:   [],
  },
  {
    date:    '2026-05-10',
    title:   'ClimatePulse — 55-Year NOAA Analytics Pipeline',
    body:    'Bronze→Silver→Gold pipeline for 55 years of NOAA daily station data (Houston IAH + Newark EWR). Key findings: Houston warming +0.805°F/decade, winter nights +1.005°F/decade. Auto-refreshes weekly via GitHub Actions + PAT secret.',
    tags:    ['data-engineering', 'climate', 'pipeline', 'medallion', 'python'],
    type:    'shipped',
    links:   [
      { label: 'GitHub', url: 'https://github.com/yashhooda1/climatepulse' },
      { label: 'Live Dashboard', url: 'https://www.yashhooda.ai/#climate' },
    ],
  },
];

// ── FORMAT AGENT-LEARN ENTRIES AS BUILD LOG ITEMS ────────────────────────────
function formatAgentEntry(entry) {
  try {
    const parsed = typeof entry === 'string' ? JSON.parse(entry) : entry;
    if (!parsed?.timestamp) return null;
    const sources = parsed.sources || [];
    const findings = sources.flatMap(s => s.findings || []).slice(0, 3);
    return {
      date:    new Date(parsed.timestamp).toISOString().slice(0, 10),
      title:   `Agent Learn Cycle — ${sources.length} source${sources.length !== 1 ? 's' : ''} processed`,
      body:    findings.length
        ? findings.join(' • ')
        : 'Background learning cycle completed — knowledge base updated.',
      tags:    ['agent', 'learning', 'autonomous', 'rag'],
      type:    'agent',
      vectors: parsed.vectors || 0,
      elapsed: parsed.elapsed || null,
    };
  } catch { return null; }
}

// ── MAIN HANDLER ─────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET')    return res.status(405).json({ error: 'Method not allowed' });

  // ── Pull agent-learn entries from Redis ───────────────────────────────────
  let agentEntries = [];
  try {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      const redis   = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
      const raw     = await redis.lrange('hooda_agent_log', 0, 9);
      agentEntries  = (raw || []).map(formatAgentEntry).filter(Boolean);
    }
  } catch (err) {
    console.warn('[BUILDLOG] Redis fetch failed:', err.message);
  }

  // ── Merge and sort all entries ────────────────────────────────────────────
  const all = [...SHIPPED_MILESTONES, ...agentEntries]
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 50);

  // ── Stats summary ─────────────────────────────────────────────────────────
  const tagCounts = {};
  all.forEach(e => (e.tags || []).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
  const topTags   = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([tag]) => tag);
  // Newest entry date, not request time, so "Last updated" reflects the last ship
  const lastUpdated = all.length ? `${all[0].date}T12:00:00Z` : null;

  return res.status(200).json({
    entries:      all,
    total:        all.length,
    topTags,
    tagCount:     Object.keys(tagCounts).length,
    lastUpdated,
    generatedAt:  new Date().toISOString(),
  });
}
