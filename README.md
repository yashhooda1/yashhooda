# Yash Hooda — Software Engineer + Aviation Enthusiast
**Live:** [yashhooda.ai](https://www.yashhooda.ai)

![yashhooda.ai](images/readme/site-hero.jpg)

My personal site, where I put the things I build for fun and the things I care about outside work: flying, running, travel, weather and climate. It's a personal page, not a resume or a pitch. It runs as a full-stack app with a hybrid RAG chatbot, real-time flight tracking, an Infinite Flight dashboard, live Strava training analytics, a 57-year climate analytics pipeline, Atlantic hurricane correlation analytics, a rising-seas & coastal-risk dashboard, a data-center growth & environmental-impact dashboard, network analysis tools, interactive snow & hike photo albums, live weather, and a 7-layer secure AI gateway — all deployed on Vercel.

Everything here runs unattended on real traffic. The chatbot has taken sustained real-world attack traffic and held; the climate pipeline refreshes itself daily against no-cost public data; the dashboards degrade to last-known-good rather than failing.

---

## 🧠 What's Actually Interesting Here

If you're skimming, these are the parts worth reading the code for:

- **Hybrid retrieval** — dense + sparse retrieval with Reciprocal Rank Fusion, CRAG relevance grading, and a cross-encoder reranking pass before anything reaches the model. `api/chat.js`.
- **Multi-model gateway** — one router across Anthropic, OpenAI, Google Gemini, xAI Grok and DeepSeek with per-model capability handling and graceful degradation when a provider errors.
- **Agent routing** — lightweight keyword-based routing into specialist system-prompt extensions (engineering deep-dive, running coach, career advisor) rather than a single monolithic prompt.
- **Medallion pipeline in anger** — ClimatePulse's Bronze→Silver→Gold layering with incremental per-station parquet caching, which cut each run from **741 NOAA API calls to 13**, plus dead-station handling, freshness checks, and per-station validation floors.
- **Honest analytics** — the hurricane, sea-level, and data-center dashboards all state their uncertainty in the UI: association vs. attribution, contested per-query figures shown as ranges, millennial ice ceilings labeled as ceilings rather than forecasts.
- **Domain-driven pipelines** — the aviation work isn't decorative. The METAR pipeline (Kafka → Spark Structured Streaming → Delta Lake, in a separate repo) ingests surface observations from every reporting US station and classifies them into the four FAA flight categories a pilot actually checks before departing. The flight tracker and Infinite Flight endpoints came from the same place.
- **Defense in depth** — a 7-layer security gateway built in response to real attack traffic, not as a checkbox. See the Security section.

---

## 🛡️ DocShield (Oct 2026): security gate for AI document pipelines

Live at [`/#docshield`](https://yashhooda.ai/#docshield). It scans documents **before** they reach a model and returns ALLOW / REVIEW / BLOCK with evidence and OWASP LLM Top 10 / MITRE ATT&CK / ATLAS / CWE mappings. It covers malicious-PDF triage, disguised and polyglot files, indirect prompt injection hidden from humans (white text, invisible layers, Unicode tags, homoglyphs, base64), and secrets/PII. Zero dependencies, no model in the decision.

| Piece | Where |
|---|---|
| Engine (file type, PDF parser + content-stream interpreter, injection, secrets, scoring, SARIF) | `lib/docshield/` |
| Endpoint, public, rate-limited, kill switch `docshield` / `DOCSHIELD_OFF` | `api/docshield.js` |
| UI | `js/docshield.js`, `css/docshield.css` |
| Tests (`npm run test:docshield`), eval vs `fileGuard` (`npm run eval:docshield`), CLI (`npm run docshield -- <path>`) | `docshield/` |
| Docs | [`docshield/README.md`](docshield/README.md), [`docshield/THREAT_MODEL.md`](docshield/THREAT_MODEL.md) |
| CI | `.github/workflows/docshield.yml` |

Eval on 39 labeled documents: **26/26 attacks caught vs 2/26** for the existing `fileGuard`, with 1 documented false positive. Re-run `node docshield/eval.js --write` after changing rules to refresh `public_data_docshield_eval.json`.

## ✨ v2 shell (Oct 2026): themes, ⌘K navigator

Nothing was removed in the v2 redesign — it is a layer on top of the existing page.

| Area | What shipped | Where |
|---|---|---|
| **Themes** | 8 themes — Terminal (default), Midnight, Aurora, Ember, Cockpit, Rose, Daylight, Paper — via CSS custom properties. 300+ hard-coded colors in `index.html` were tokenized (`rgba(76,175,80,…)` → `rgba(var(--accent-rgb),…)`, `#4caf50` → `var(--green)`, …) so nav, cards, charts, particle canvas and chat all recolor at once. Flash-free boot script in `<head>`, persisted in `localStorage("yh_theme")`, “match system” opt-in. | `css/themes.css`, `js/ui-shell.js` (`YH.theme`) |
| **Logo** | New YH monogram — Y whose stem doubles as the H's left bar, data-point dot, blinking terminal cursor. Theme-aware inline SVG in the nav; standalone `logo.svg`, `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png`, `logo-512.png` (OpenGraph). Old favicon kept as `favicon-legacy.svg`. | root |
| **Navigation** | `⌘K` / `Ctrl+K` / `/` command palette: fuzzy search over every section + actions, recent jumps, voice input (Web Speech API), `Tab` to toggle AI mode. Desktop section rail with scroll-spy (only shown when there is free margin), sticky breadcrumb under the nav, mobile bottom bar (Home · Jump · AI Chat · Music · Theme), keyboard shortcuts (`?` help, `t` cycle theme, `c` chat, `g`+`a/p/r/b/c/m` go-to). | `js/ui-shell.js` (`YH.palette`, `YH.rail`, `YH.keys`) |
| **AI Navigator** | Palette AI mode (`?` prefix or `Tab`): `POST /api/navigate` receives the live section index from the client and routes a natural-language question (“where can I convert my race time for heat?”) to the right section with a one-line answer. Login-gated, kill-switch `navigate`, 6h cache. | `api/navigate.js` |
| **Ask AI per section** | Every section heading gets “✨ Ask AI” (pre-loads an explain-this prompt into HoodaAgents) and “🔗” (copy deep link). | `js/ui-shell.js` (`YH.askAbout`) |
| **Fixes** | Restored the missing `<div class="skill-cloud">` in About — its stray closing tag ended `.container` early, so every section after About rendered full-bleed. Added `<meta name="description">`, OpenGraph tags, `/llms.txt`. The marked / highlight.js includes that sat inside a `<style>` block (never executed) are now loaded for real before `</body>`; `js/chat-enhanced.js` and `js/strava-map-fix.js` are intentionally still not activated pending a compatibility review. | `index.html`, `llms.txt`, `vercel.json` |

**Job fit (Dec 2026):** the standalone Fit Check section and `/api/fit-check` were removed. Visitors paste a job description (or ask "is Yash a good fit for…") into HoodaAgents instead; `lib/jobFit.js` detects it and routes to a Job Fit agent that lists strengths with proof and honest gaps, using the chat's own login, rate limits, content guard and `chat` kill switch.

Kill switch for the navigator: `SET killswitch:navigate on` (or env `NAVIGATE_OFF`).

### 🔒 Cut to 9 models (Dec 27, 2026)

To hold down token costs and limit what a breach could spend, HoodaAgents now offers exactly 9 models, for every visitor, signed-in user and admin alike: Claude Opus 5.5, Claude Haiku 5.5, ChatGPT 6.3 Astra, ChatGPT 5.5, Grok 4.7, Gemma 4 31B, Gemma 4 26B, DeepSeek V4.1 Flash and Llama 4 Maverick.

- `lib/models.js` `ALLOWED_MODELS` is the one list. `/api/chat`, `/api/chat-voice` and `/api/chat-search` serve only these; any other model id (an old saved pick, a crafted request, admin included) is answered by the free Gemma 4 31B. The Models tab shows the same 9, and a saved pick of a removed model switches to Gemma 4 31B.
- Helper endpoints (CRAG grading, analyze, code agent, research/learn agents, running agent, Prompt Lab, analytics insights, dark-web check, career agent, navigator, eval judge) now call Claude Haiku 5.5 with thinking off, except the code agent's Python/SQL/debug paths (Claude Opus 5.5) and its JavaScript path and the image-prompt step (ChatGPT 5.5). `anthropicWithFallback()` refuses any Claude id outside the 9.
- Fallbacks stay inside the 9: Opus 5.5 → Haiku 5.5, ChatGPT 6.3 Astra → ChatGPT 5.5. Nothing else falls back.
- No longer read: `ANTHROPIC_FAST_MODEL`, `ANTHROPIC_INSIGHTS_MODEL`, `OPENAI_INSIGHTS_MODEL`, `AGENT_TOOLS_MODEL`, `PROMPT_LAB_MODEL`. `DEFAULT_CHAT_MODEL` / `DEFAULT_SEARCH_MODEL` are honored only if they name one of the 9.
- Not chat models, so not covered by the cut: TTS (`gpt-4o-mini-tts`, `tts-1`), image generation (`gpt-image-2`), embeddings (`text-embedding-3-small`) and Grok voice tokens.
- `tests/models-sync.test.js` fails if the Models tab, the chat APIs, a default, a fallback or any hard-coded model id leaves the 9.

The Oct 27 notes below are kept as history; the models they add beyond the 9 are gone.

### 🧠 Model catalog refresh (Oct 27, 2026)

`lib/models.js` is the new single source of truth. It adds these to every chat registry (`api/chat.js`, `api/chat-voice.js`, `api/chat-search.js`) and to the Models tab in `index.html`:

| Provider | Added | Fallback if the account can't access it |
|---|---|---|
| Anthropic | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` | → `claude-opus-5` / `claude-sonnet-5` / Haiku 4.5 |
| Anthropic (Nov 11) | `claude-fable-5-2` (released Nov 9), `claude-opus-4-8`, `claude-haiku-4-5` | → `claude-opus-5-5` / `claude-sonnet-4-6` / — |
| OpenAI | `gpt-6.1-terra` (Oct 26), `gpt-6.1-sol`, `gpt-6-sol`, `gpt-6-luna`, `gpt-5.4-nano` | → one step down, then `gpt-5.5` |
| OpenAI (Dec 14) | `gpt-6.3-astra`, `gpt-6.2-astra`, `gpt-6.2-sol` (both released Nov 17) | → `gpt-6.2-astra` / `gpt-6-astra` / `gpt-6.1-sol`, then `gpt-5.5` |
| Google | `gemini-4-carbon` (replaced `gemini-4-argon`, Dec 2026), `gemini-3.6-flash`, `gemini-3.5-flash-lite` | → `gemini-3.8-flash` / `gemini-3.5-flash` |
| xAI | `grok-4.7`, `grok-4.6` | → `grok-4.5` |

Every provider branch in chat, voice and search now retries one step down on a model-access error (404/403/`model_not_found`) instead of surfacing a 502. Nothing was removed — the existing entries stay.

Env overrides (all optional, defaults unchanged):

| Var | Default | Purpose |
|---|---|---|
| `DEFAULT_CHAT_MODEL` | `gpt-5.5` | chat + voice default |
| `DEFAULT_SEARCH_MODEL` | `claude-opus-5` | web-search chat default |
| `ANTHROPIC_FAST_MODEL` | `claude-haiku-4-5-20251001` | CRAG grading, reranking, analyze, code-agent, agent-learn/research, navigate — set `claude-haiku-5-5` to upgrade |
| `ANTHROPIC_INSIGHTS_MODEL` | `claude-sonnet-5-5` | Strava analytics coaching insights (falls back to `claude-sonnet-5`) |
| `PROMPT_LAB_MODEL` | `claude-sonnet-4-6` | Prompt Lab |
| `TTS_DEFAULT_MODEL` | `tts-1` | `gpt-4o-mini-tts` is the newest OpenAI TTS id |

Knowledge refresh in the same change: the chatbot, voice, search, analytics, running agent and analyzer prompts carry a dated **Oct 2026 running update** (Austin move, Apple Watch Ultra 4). Since Dec 2026 the site doesn't name upcoming races or goal times. `api/ingest.mjs` has a new `currentChunks` knowledge base (20 chunks) ingested with dense **and** sparse vectors so hybrid RAG gets sparse hits; the old chunks stay as `legacyChunks` (ingest with `INCLUDE_LEGACY=1`). Re-run `npm run ingest` after merging (the script now lives in `scripts/ingest.mjs`).

Two syntax errors found by `node --check` were fixed on the way: `api/prompt-lab.js` (`}),` → `});`) and `api/darkweb.js` (stray `}`), both of which had broken those functions.

---

## Features

### 🛰️ Live Flight Tracker
- Real-time geospatial ingestion — live aircraft on an interactive Leaflet map with plane icons
- Flight cards with altitude, speed, heading, climb rate
- Click any card to locate the aircraft on the map
- Auto-refreshes on an interval to conserve API quota

### 🛩️ Flight Log (hobby)
- Real-aircraft logbook summary — total time, dual received, landings, types flown
- **Infinite Flight simulator stats** pulled live from the [IF Live API v2](https://infiniteflight.com) — grade, flight time, online flights, landings, XP, ATC operations
- Served by `/api/if-profile`, which proxies the Live API server-side so the key never touches the browser, caches at the edge for an hour to respect IF's polling guidance, and falls back to last-known-good so the card always renders

### 🤖 AI Chatbot (HoodaAgents)
- Powered by **Claude (Anthropic)**, **GPT (OpenAI)**, **Gemini (Google)**, **Grok (xAI)** and **DeepSeek** with plug-and-switch model routing; the shared catalog and per-provider fallback chains live in `lib/models.js`
- **RAG** (Retrieval Augmented Generation) via Upstash Vector — hybrid retrieval with RRF fusion, CRAG grading, and cross-encoder reranking
- **Persistent memory** via Upstash Redis — remembers past conversations per session (30 days)
- **Voice input** via Web Speech API + **voice output** via OpenAI TTS (nova voice)
- **Page control workflows** — bot can scroll to sections, open links, read live stats aloud
- **Chat history** — save, load, and delete past conversations
- **Secure AI Gateway** — 7-layer security architecture (see Security section)
- Agent routing — specialist modes for engineering deep-dives, running coaching, and career advice

### 🏃 Live Training Dashboard
- **Live Training Feed** — last 30 Strava activities with interactive route maps (Leaflet.js), pace, HR, suffer score, kudos
- **Strava Intelligence** — CTL/ATL/Form score, 8-week mileage bar chart, pace zone donut chart, predicted race times (Mile, 5K, 10K, Half, Marathon via Riegel formula), AI Coach insights generated by Claude
- Weekly mileage resets every Monday, counts only Run activities

### 🌤️ Weather Widget
- Live weather for visitor's current location via **Open-Meteo API** (no API key required)
- Reverse geocoding via Nominatim (OpenStreetMap)
- Shows temp, feels like, humidity, wind speed/direction, precipitation

### 🌡️ ClimatePulse — Live Climate Dashboard
- **57 years (1970–present)** of NOAA daily station data across **14 cities** — Houston (IAH), Austin (AUS), Newark (EWR), Dallas (DAL), Denver (DEN), London (LHR), Chicago (ORD), Helsinki (HEL), Paris (CDG), Amsterdam (AMS), Rome (FCO), Brussels (BRU), Los Angeles (LAX), and Delhi (DEL)
- **Bronze → Silver → Gold medallion pipeline** in a separate [`climatepulse`](https://github.com/yashhooda1/climatepulse) repo, refreshed **daily** via a GitHub Actions cron (every day at 04:00 UTC) that computes the gold layer and pushes `public_data_climate_gold.json` into this repo
- **Incremental caching** — per-station parquet files mean each run pulls only new data, reducing NOAA API calls from 741 to 13 per run
- **Four interactive tabs** — Annual Trend (with linear-regression trend lines, °F/decade), Seasonal climatology, Heat Days (≥ 80°F), and Winter Lows
- **City-compare toggles** and a KPI strip showing per-station warming slopes
- Served by `/api/climate` with a last-known-good SEED fallback, so the dashboard always renders

### 🌀 Hurricane Analytics — Warmer Water, Stronger Storms
- Atlantic-basin dashboard correlating hurricane activity with the ocean and atmosphere it forms in
- **Data sources** — NOAA **HURDAT2** best-track (1851–present, latest season auto-discovered), NOAA **TNA** tropical-North-Atlantic SST anomaly, and NASA **GISTEMP** global temperature
- **Per-season metrics** — named storms, hurricanes, major hurricanes (Cat 3+), Accumulated Cyclone Energy (ACE), and rapid-intensification counts (≥ 30 kt gain in 24 h)
- **Pearson correlations** (ACE / major / rapid-intensification vs. SST, and ACE vs. global temperature) computed over a 1950+ window
- **Three interactive tabs** — Activity & SST timeline, Correlation scatter with a least-squares fit, and Rapid Intensification
- Built as an **honest analytics piece**: the UI states plainly that these coefficients show *association, not attribution* (annual activity is modulated by ENSO and the AMO)
- Shares the `climatepulse` pipeline; served by `/api/hurricanes` with a SEED fallback

### 🌊 Rising Seas — Coastal Risk, Ice-Melt & 2100 Outlook
- **Four interactive tabs** — global mean sea level since 1993 (satellite altimetry), an interactive U.S. coastal-risk map, ice-sheet melt scenarios, and a 2100 forecast
- **U.S. risk map** — a Leaflet map (CartoDB Dark tiles) marking five hot-spots sized by local rise rate and colored by risk tier, each with its NOAA station and the reason it's at risk: New Orleans/Grand Isle (+9.1 mm/yr, highest in the U.S.), Houston/Galveston (+6.6), Miami/Virginia Key (+4.0), New York/The Battery (+2.9), and San Francisco Bay–Delta (+2.0)
- **Ice-melt scenarios** — how far seas would ultimately climb per reservoir: West Antarctica (~5 m), Greenland (7.4 m), full Antarctica (58.3 m), all land ice (~65.7 m / ~216 ft)
- **2100 outlook** — a projection fan of the five NOAA 2022 Interagency SLR scenarios keyed to their 2100 global targets above 2000: Low (+0.3 m), Intermediate-Low (+0.5 m), Intermediate (+1.0 m), Intermediate-High (+1.5 m), High (+2.0 m); trajectories anchored to today's observed level and rate, reproducing NOAA's published Intermediate path (~0.28 m by 2050, 1.0 m by 2100)
- **Honest framing** — the ice bars are labeled as multi-century-to-millennial ceilings, not a 2100 forecast; the outlook tab shows the actionable near-term range and makes the key point that paths stay close through ~2050 (largely locked in) and diverge only after mid-century
- **Data** — NASA/NOAA satellite altimetry, NOAA Tides & Currents tide-gauge trends, USGS/NSIDC ice sea-level equivalents, and the NOAA 2022 Sea Level Rise Technical Report scenarios; curated reference dataset served by `/api/sealevel` (no pipeline required)

### 🖥️ Data Centers — The AI Boom & Its Footprint
- **Four interactive tabs** — global data-center power demand, a U.S. hotspot map, the water footprint, and energy-per-query & efficiency
- **Growth & AI demand** — global data-center electricity roughly doubling from ~415 TWh in 2024 (~1.5% of world power) to ~945 TWh by 2030 (~3%), out to ~1,200 TWh in 2035, observed vs projected, with AI as the primary driver (IEA Energy & AI 2025)
- **U.S. hotspots** — a Leaflet map (CartoDB Dark tiles) of the eight largest markets sized by power capacity: Northern Virginia (~4,040 MW, the world's largest — ~50% of U.S. data centers are in VA, ~26% of the state's electricity), Dallas, Phoenix, Atlanta, Chicago, Silicon Valley, NY/NJ, and Hillsboro
- **Water footprint** — a log-scale reframe placing an AI prompt (~0.5 L) beside everyday items (a burger ~1,650 L, a T-shirt ~2,650 L), plus hyperscaler withdrawals (Google 6.4 B gal in 2023)
- **Energy & efficiency** — per-query energy shown as ranges (web search ~0.3 Wh, 2025 LLM median ~0.24–0.3 Wh, 2024 ChatGPT ~2.9 Wh, AI image, 5-sec AI video ~700–1,200 Wh) and the efficiency paradox (excellent hyperscaler PUE, yet absolute consumption still soaring)
- **Honest framing** — contested per-query figures shown as ranges and placed in context; the real strain is the aggregate load and its geographic concentration on grids and watersheds
- **Data** — IEA Energy & AI (2025), LBNL 2024, CBRE market data, and company sustainability reports; curated reference dataset served by `/api/datacenters` (no pipeline required)

### 🍎 Apple Silicon Lab
- **Local LLM Benchmark Lab** — one fixed prompt suite against Ollama, MLX and llama.cpp on the same MacBook Pro: generation and prompt-processing speed, time to first token, memory, optional power draw, and what the same tokens would cost on a cloud API
- **RunOS** — streams an Apple Health export through Bronze → Silver → Gold: dedupes runs recorded twice, rejects GPS glitches, and publishes weekly mileage, training load, pace by temperature and marathon readiness; raw health data stays on the Mac
- **Siri + Shortcuts career agent** — a private, token-protected endpoint (`/api/career-agent`) that turns dictated job leads and recruiter emails into a structured tracker
- **Two SwiftUI apps** — a ClimatePulse companion and a hobby flight logbook, both with on-device summaries
- **No seeded numbers** — `/api/apple-lab` serves only what was measured; until the tooling in [`apple/`](apple) has been run, the dashboards show an empty state

### 🔍 Network Analyzer
- **DNS Lookup** — A, AAAA, MX, TXT, NS, CNAME records
- **WHOIS** — domain registration, registrar, dates, nameservers via RDAP
- **Ping** — host reachability and response time simulation
- **Traceroute** — network path mapping
- **HTTP Headers** — response headers + security analysis (HSTS, CSP, X-Frame-Options, etc.)
- Terminal-style green-on-black output

### ❄️ Snow Album
- Categorized Texas snow photos and NYC Blizzard photos (Historic February 2026 Nor'easter)
- Fullscreen lightbox with keyboard navigation (← → Esc)
- Snow highlight reel video

### 🏔️ Hike Journal
- Morning Hike around Lake Monarch — Granby, CO (Arapaho National Forest)
- Route map, 3D view, activity summary, photo journal

### 🛫 Infinite Flight (`/#infinite-flight`)
- Simulator pilot stats and grade, the current or last flight live from the Infinite Flight Live API, the last five logbook entries, and a minute-by-minute replay with altitude and ground speed

### 🌪️ METAR Stream (`/#metar`)
- Live US airspace snapshot from the [`metar-stream`](https://github.com/yashhooda1/metar-stream) pipeline (Kafka → Spark Structured Streaming → Delta Lake): stations reporting, FAA flight categories, strongest gusts, active alerts
- **Preflight Brief agent** — enter a route and minimums, get a go/no-go from a deterministic METAR/TAF/NOTAM rules engine, written up in pilot shorthand

### ⚡ ERCOT Grid (`/#ercot`)
- Texas grid demand, generation mix and prices joined to METAR weather from six Texas airports, with Houston as the home view; same pipeline as METAR Stream

### 🗳️ US Elections 2000–2026 (`/#elections`)
- House, Senate, governor and president results with nationwide → state → county drill-down, built on a bronze/silver/gold pipeline with a CI gate against certified totals

### ⌚ Watches + HoodaRun (`/#watches`, `/#hoodarun`)
- Why I switched from COROS and Garmin to the Apple Watch Ultra 4, and HoodaRun, my app for building a workout and running it on Apple Watch

### 🧳 Travel Log (`/#travel`)
- Trips and photos, with race cards for the half marathons I ran along the way; data-driven from `js/travel.js`

---

## Project Structure

```
/
├── index.html                          ← Main portfolio page (single-page app)
├── vercel.json                         ← Vercel routing, edge config, headers
├── sitemap.xml                         ← Google Search Console sitemap
├── robots.txt                          ← Search engine crawl rules
├── public_data_climate_gold.json       ← ClimatePulse gold data (auto-refreshed daily)
├── public_data_hurricanes_gold.json    ← Hurricane analytics gold data (auto-refreshed)
├── api/
│   ├── chat.js                 ← AI chatbot — multi-model router (Anthropic, OpenAI, Gemini, Grok, DeepSeek)
│   ├── flights.js              ← Live flight tracker
│   ├── if-profile.js           ← Infinite Flight Live API v2 profile stats (SEED fallback)
│   ├── strava.js               ← Live Strava activity feed + weekly mileage
│   ├── analytics.js            ← Training analytics — CTL/ATL/form/predictions/AI insights
│   ├── tts.js                  ← OpenAI TTS voice output
│   ├── network.js              ← Network analysis tools (DNS/WHOIS/ping/traceroute/headers)
│   ├── climate.js              ← ClimatePulse gold data API (SEED fallback)
│   ├── hurricanes.js           ← Hurricane analytics API (SEED fallback)
│   ├── sealevel.js             ← Rising seas / coastal risk / ice-melt API (curated SEED)
│   ├── datacenters.js          ← Data-center growth & environmental-impact API (curated SEED)
│   └── history.js              ← Chat history persistence
└── images/
    ├── snow/
    │   ├── texas/              ← Texas snow photos (texas1.jpg ... texasN.jpg)
    │   └── nyc/                ← NYC blizzard photos (nyc1.jpg ... nycN.jpg)
    └── [hike photos]           ← Granby CO hike photos
```

> **Climate data pipeline** — the Bronze→Silver→Gold ETL that produces the two `*_gold.json` files lives in a separate repo, [`yashhooda1/climatepulse`](https://github.com/yashhooda1/climatepulse). A daily GitHub Actions workflow runs the pipeline and commits fresh gold data into this repo, which Vercel then serves.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Vanilla HTML/CSS/JS, Leaflet.js, Chart.js |
| Hosting | Vercel (serverless functions) |
| AI Models | 9 models (Dec 27, 2026): Claude Opus 5.5 & Haiku 5.5, ChatGPT 6.3 Astra & 5.5, Grok 4.7, Gemma 4 31B & 26B, DeepSeek V4.1 Flash, Llama 4 Maverick — `ALLOWED_MODELS` in `lib/models.js` |
| Vector DB | Upstash Vector (RAG) |
| Cache/Memory | Upstash Redis |
| Training Data | Strava API |
| Weather | Open-Meteo API (free, no key) |
| Flights | AviationStack API |
| Simulator | Infinite Flight Live API v2 |
| Aviation Weather | NOAA METAR (separate [`metar-stream`](https://github.com/yashhooda1/metar-stream) pipeline) |
| Climate Data | NOAA GHCN-Daily (13 stations, 1970–present) |
| Hurricane Data | NOAA HURDAT2 · NOAA PSL TNA SST · NASA GISTEMP |
| Sea Level Data | NASA/NOAA satellite altimetry · NOAA tide-gauge trends · USGS/NSIDC ice equivalents · NOAA 2022 SLR scenarios |
| Data Center Data | IEA Energy & AI (2025) · LBNL 2024 · CBRE market data · company sustainability reports |
| Analytics Pipeline | Python (pandas, scikit-learn) · GitHub Actions cron · Bronze→Silver→Gold medallion |
| Maps | Leaflet.js + CartoDB Dark tiles |
| TTS | OpenAI TTS (nova voice) |
| STT | Web Speech API |

---

## Environment Variables

Add these to Vercel → Settings → Environment Variables:

```
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
DEEPSEEK_API_KEY=sk-...        # DeepSeek V4.1 Flash in the model picker (platform.deepseek.com)
STRAVA_CLIENT_ID=...
STRAVA_CLIENT_SECRET=...
STRAVA_REFRESH_TOKEN=...
UPSTASH_VECTOR_REST_URL=...
UPSTASH_VECTOR_REST_TOKEN=...
UPSTASH_REDIS_REST_URL=...
UPSTASH_REDIS_REST_TOKEN=...
AVIATIONSTACK_API_KEY=...
INFINITE_FLIGHT_API_KEY=...
```

> **ClimatePulse, Hurricane Analytics & Rising Seas need no site-side keys.** ClimatePulse and Hurricane Analytics are served from committed gold JSON (the NOAA API token `NOAA_TOKEN` and the cross-repo push token `YASHHOODA_PAT` live as secrets on the [`climatepulse`](https://github.com/yashhooda1/climatepulse) pipeline repo, not here). Rising Seas ships a curated reference dataset in `/api/sealevel` — no token and no pipeline at all. The Data Centers dashboard works the same way via `/api/datacenters`.

---

## Deployment

### 1. Clone and push to GitHub
```bash
git clone https://github.com/yashhooda1/yashhooda
cd yashhooda
git add .
git commit -m "your message"
git push
```
Vercel auto-redeploys on every push to `main`.

### 2. Add environment variables
Go to [vercel.com/dashboard](https://vercel.com/dashboard) → your project → **Settings** → **Environment Variables** → add each key above.

### 3. Local development
```bash
npm install -g vercel
vercel dev
```
Create a `.env.local` file (never commit this):
```
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
# ... rest of keys
```

---

## API Architecture

```
Browser
  │
  ├── POST /api/chat        → Multi-model AI router (Anthropic / OpenAI)
  │                              ↓ RAG (Upstash Vector)
  │                              ↓ Memory (Upstash Redis)
  │                              ↓ Security layers
  │
  ├── GET  /api/flights     → Live flights (interactive map)
  ├── GET  /api/if-profile  → Infinite Flight profile stats (edge-cached 1h, SEED fallback)
  ├── GET  /api/strava      → Strava OAuth + activity shaping
  ├── GET  /api/analytics   → Training analytics + Claude AI insights
  ├── POST /api/tts         → OpenAI TTS audio stream
  ├── POST /api/network     → DNS/WHOIS/ping/traceroute/headers
  ├── GET  /api/climate     → ClimatePulse gold data (13-city NOAA analytics)
  ├── GET  /api/hurricanes  → Hurricane analytics (HURDAT2 × SST × GISTEMP correlation)
  ├── GET  /api/sealevel    → Rising seas + U.S. coastal risk + ice-melt scenarios
  ├── GET  /api/datacenters → Data-center growth + U.S. hotspots + water/energy footprint
  └── GET/POST /api/history → Chat history (Upstash Redis)
```

---

## Security Architecture

The chatbot implements a **7-layer secure AI gateway**, built in response to sustained real-world attack traffic:

| Layer | Description |
|-------|-------------|
| 1 — Input Validation | Rejects malformed messages, oversized inputs, invalid roles |
| 2 — Jailbreak Prevention | 25+ regex patterns detect prompt injection, DAN attacks, persona hijacking, system prompt extraction |
| 3 — RAG Sanitization | Strips injected instructions from vector DB chunks before they reach the model |
| 4 — Output Filtering | Scans every reply for API keys, tokens, env vars before sending to user |
| 5 — Tool Permission Boundaries | RAG, memory, image tools each have explicit permission checks and configurable limits |
| 6 — Rate Limiting | 20 requests/minute per session — prevents abuse and API cost attacks |
| 7 — Instruction Hierarchy | SYSTEM PROMPT > RAG CONTEXT > MEMORY > USER INPUT — user messages can never override system rules |

The chatbot's persona is professional and composed: it declines out-of-scope or inappropriate requests calmly and redirects, rather than threatening users.

---

## Cost Estimate

| Traffic | Estimated Monthly Cost |
|---------|----------------------|
| 100 chats/month | ~$0.15 |
| 1,000 chats/month | ~$1.50 |
| 10,000 chats/month | ~$15.00 |

Set a spend limit at [console.anthropic.com](https://console.anthropic.com) → **Settings** → **Limits**.

AviationStack free tier: 100 requests/month (auto-refresh interval set to conserve quota).

ClimatePulse, Hurricane Analytics, Rising Seas & Data Centers add **no marginal API cost** — the dashboards read pre-computed gold JSON (or, for Rising Seas and Data Centers, a curated static dataset), and the daily climate pipeline runs on free GitHub Actions minutes against no-cost NOAA/NASA data.

---

## About

**Yash Hooda** — Software Engineer | Runner | Aviation

I build production data and AI systems — pipelines that run unattended, retrieval that actually retrieves, and gateways that hold under attack. BS Computer Science, UT Dallas. Databricks Certified Data Engineer Associate. This is my personal site, so most of it follows whatever I'm into at the time.

Two things outside the terminal drive most of what's in here. I run as a hobby — that's where the Strava intelligence and training dashboards come from. And I fly small planes as a hobby, working toward a private pilot certificate at my own pace — that's where the flight tracker, the METAR streaming pipeline (Kafka → Spark Structured Streaming → Delta Lake), and the Infinite Flight tooling come from. The domain interest came first; the engineering followed it.

[yashhooda.ai](https://www.yashhooda.ai) · [github.com/yashhooda1](https://github.com/yashhooda1) · [yash.hooda6@gmail.com](mailto:yash.hooda6@gmail.com)
