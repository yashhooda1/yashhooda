/**
 * scripts/ingest.mjs
 * Run ONCE locally to (re)seed your Upstash Vector index with Yash's portfolio content.
 * Aviation-forward: leads with the pilot journey, engineering as the foundation.
 *
 * Oct 2026 UPDATE: the chunks that get ingested are now `currentChunks` (engineering-
 * forward, Houston-based again as of Nov 2026; Dec 2026: no upcoming races or goal times). The original
 * `legacyChunks` below are kept verbatim for history and are ONLY ingested when
 * INCLUDE_LEGACY=1 — several of them (airline-pilot framing, Boulderthon) contradict
 * the current facts and would poison retrieval. Each chunk is upserted with BOTH a
 * dense OpenAI embedding and the same hashed sparse vector api/chat.js queries with,
 * so hybrid (dense + sparse, RRF) retrieval actually gets sparse hits now.
 *
 * Usage (easiest — pulls the same keys production uses):
 *   vercel env pull .env.local     # once; .env.* is git-ignored
 *   npm run ingest
 *
 * Or pass the keys inline:
 *   OPENAI_API_KEY=sk-... \
 *   UPSTASH_VECTOR_REST_URL=https://... \
 *   UPSTASH_VECTOR_REST_TOKEN=... \
 *   node scripts/ingest.mjs
 *
 * NOTE: this script RESETS the index first (clears old/stale chunks) and then
 * re-ingests everything below. To skip the reset (pure upsert), set SKIP_RESET=1.
 */

import { Index } from "@upstash/vector";

// ── KNOWLEDGE CHUNKS ──
// Each chunk is an independent piece of knowledge the chatbot can retrieve.
// Add, edit, or remove chunks here freely — the script resets + re-ingests, so
// removals actually take effect (no stale leftovers).
const legacyChunks = [
  {
    id: "bio",
    text: "Yash Hooda is a 24-year-old training to become an airline pilot, based in the Houston area (Richmond, Texas). He is enrolled in ATP Flight School's Airline Career Pilot Program at Sugar Land Regional Airport (SGR), working toward his Private Pilot Certificate, with the goal of flying for United Airlines through the Aviate program. He came to aviation from a career as an AI & Data Engineer (BS Computer Science, UT Dallas) — the engineering work funds his flight training and remains a genuine strength. Lifelong interests: aviation, weather, running, astronomy, hiking, and travel.",
  },
  {
    id: "aviation-journey",
    text: "Aviation status (accurate — do not overstate): Yash is a student pilot at the very start of training. About 1 flight hour logged; formal training begins August 3, 2026 at ATP Flight School (Sugar Land Regional, SGR) in the Airline Career Pilot Program. He is currently working toward his Private Pilot Certificate (PPL). Rating roadmap: PPL → Instrument → Commercial → Multi-Engine → CFI → CFII/MEI → build to 1,500 hours / ATP → regional airline First Officer → major airline. Target: United Airlines via the United Aviate program. Through ATP's Career Track to United, he can interview with Aviate once he earns his PPL, and acceptance brings a conditional First Officer offer. He is NOT yet accepted into Aviate — it is the goal, not a current status. The first-class medical certificate is the gating health check on this path.",
  },
  {
    id: "aviation-why",
    text: "Why aviation: Yash has a lifelong pull toward flight and weather. He sees the cockpit as rewarding the same instincts as engineering — discipline, systems thinking, checklists, and reliability under real constraints. His weather and climate work is a genuine asset, since reading weather (METARs, TAFs, winds aloft, density altitude, convective weather) is a core pilot skill. He also builds aviation tools, including the Infinite Flight Live Tracker and a live flight tracker on his website.",
  },
  {
    id: "infinite-flight",
    text: "Infinite Flight simulator profile (flight-sim experience, NOT real logged flight hours): Yash flies as 'Yash_Hooda' on Infinite Flight's Expert Server, a member since 2019. Stats: Grade 3, about 1,367 hours of simulator flight time, 653 online flights, 242 landings, 859,750 XP. This is simulator time — not real logged flight time — but the airmanship, procedures, and live ATC communications carry over to real training.",
  },
  {
    id: "engineering-foundation",
    text: "Engineering background (the foundation funding the flying): Yash is an AI & Data Engineer. Data Engineering: PySpark, Databricks, Microsoft Fabric, SQL, Delta Lake, ETL/ELT, medallion architecture. AI/ML: OpenAI & Anthropic APIs, LangChain, RAG, vector databases, prompt engineering, model fine-tuning, FastAPI. Primary language Python. He has built full-stack AI and data systems that run in production on real traffic.",
  },
  {
    id: "certifications",
    text: "Yash holds 5 certifications: Databricks Certified Data Engineer Associate, IBM AI Engineering Professional Certificate, IBM Data Science Professional Certificate, Vanderbilt University AI Prompt Engineering Professional Certificate, and Microsoft Certified Power Platform Fundamentals.",
  },
  {
    id: "project-if-tracker",
    text: "Infinite Flight Live Tracker: a real-time flight tracker for the Infinite Flight simulator. Live map of every aircraft on a server (coloured by flight phase), origin→destination cards with live ETAs, arrival weather + 5-day forecast, satellite/day-night layers, ATC frequencies, and pilot logbooks. A FastAPI backend proxies and caches the Live API so keys never touch the browser. Tech: Python, FastAPI, Leaflet, OpenWeather, Render. GitHub: github.com/yashhooda1/IF-Flight-Tracker.",
  },
  {
    id: "project-climatepulse",
    text: "ClimatePulse: a 56-year (1970–2026) NOAA climate analytics pipeline across 13 global cities (Houston, Newark, Dallas, Denver, London, Helsinki, Amsterdam, Brussels, Paris, Rome, Chicago, Los Angeles, Delhi). Bronze→Silver→Gold medallion architecture with automated daily refresh via GitHub Actions. Headline finding: Houston warming about +0.77°F/decade. Denver is included for Boulderthon marathon race-planning context. Tech: Python, pandas, scikit-learn, NOAA API, GitHub Actions. GitHub: github.com/yashhooda1/climatepulse. Weather/climate work also supports his aviation goals.",
  },
  {
    id: "project-hoodaroutes",
    text: "HoodaRoutes (routes.yashhooda.ai): a worldwide running-route generator. Road-snapped loops calibrated to a target distance via OpenRouteService, personalized to a runner's Strava history, with one-tap push to Garmin and a companion Connect IQ watch app sideloaded onto a Forerunner 970. Tech: Next.js/Vercel, Node, FastAPI, Strava OAuth, Upstash Redis, Railway, Garmin Connect IQ.",
  },
  {
    id: "project-garmin-mcp",
    text: "Garmin MCP Server (mcp-garmin): a Model Context Protocol server that lets Claude read Garmin activities and build and schedule structured workouts and full training plans straight to a Garmin watch. Reverse-engineered Garmin's workout-service schema into a typed, LLM-friendly spec, with garth SSO auth, a bearer-secured HTTP transport, an offline test suite, and CI, packaged for Docker/Railway. Tech: Python, MCP, FastMCP, Pydantic, garminconnect/garth, Docker. GitHub: github.com/yashhooda1/mcp-garmin.",
  },
  {
    id: "project-hoodahiring",
    text: "hoodahiring.ai: an LLM resume-intelligence app that parses resumes into structured candidate data and scores fit against a live job description. Containerized and deployed on Railway with a custom domain. Tech: Python, Docker, multi-provider LLM (OpenAI/Anthropic).",
  },
  {
    id: "running-prs",
    text: "Yash's running personal records: Mile — 4:58; 5K — 18:15 (2025 Women's Quarter Marathon, Houston, ~5:53/mi); 5-Mile — 30:22 (2025 Sugar Land Turkey Trot, ~6:04/mi); 8K — 29:48 (2025 Sugar Land Turkey Trot, ~5:59/mi); Half Marathon — 1:24:31 (2025 Aramco Houston Half, ~6:27/mi). Last race: 2026 NYCRuns Brooklyn Experience Half in 1:27:41. Marathon PR: TBD, currently in training.",
  },
  {
    id: "running-training",
    text: "Yash runs about 30–40 miles per week, training for the 2026 Boulderthon Marathon (Boulder, CO, September 27, 2026) and targeting a sub-3:00 marathon and a big PR at the 2027 Chevron Houston Marathon (January 17, 2027). He trains using the 80/20 rule (80% easy, 20% hard: tempo, intervals, long runs) and manages high volume in the Houston heat.",
  },
  {
    id: "career-aviation-path",
    text: "Aviation career path advice: the fastest structured route is an accelerated program like ATP's Airline Career Pilot Program — roughly zero time to Commercial + CFI in 9–12 months, then instruct to build hours toward the 1,500-hour ATP minimum. Ratings order: PPL → Instrument → Commercial → Multi-Engine → CFI/CFII/MEI → build hours instructing → R-ATP/ATP → regional First Officer → major airline. Airline pipelines like United Aviate let you interview after earning your PPL for a conditional offer. Get a first-class medical EARLY — it is the true gate; clear it before committing large money. Budget realistically (accelerated training runs well into six figures) and plan a financial runway. Network with CFIs and airline recruiters and keep a clean logbook.",
  },
  {
    id: "career-engineering-path",
    text: "Engineering career advice (Yash's foundation): You do not need a master's to break into AI/Data Engineering — certifications + deployed projects + consistency win. Data path: SQL → Python → one cloud → Spark/Databricks; learn dbt, Airflow, Kafka, Delta Lake. AI path: Python → ML basics → deep learning → LLMs + RAG + prompt engineering → agents → deployment (FastAPI). Build in public (GitHub + LinkedIn), get one real project deployed, and freelance (Upwork, Alignerr) to build a track record.",
  },
  {
    id: "weather-climate",
    text: "Weather & climate: Yash is deeply interested in weather and climate, which dovetails with aviation since weather is central to flight planning and safety. His site has a live weather widget (Open-Meteo) and several climate/weather dashboards: ClimatePulse (13-city climate pipeline), Atlantic hurricane analytics, a rising-seas / coastal-risk dashboard, and an AI-data-center energy & water footprint dashboard — all with honest, sourced framing.",
  },
  {
    id: "life-balance",
    text: "Yash balances flight training, engineering work, running 30–40 miles/week, and time with family and friends. Strategies: protect run time like a meeting (morning or evening), treat weekend long runs as non-negotiable, Sunday meal prep, match hardest efforts to highest-energy days, 30–60 min/day of focused building over sporadic marathon sessions, and 8–9 hours of sleep as the #1 performance lever. Recovery and true rest days prevent burnout.",
  },
  {
    id: "contact",
    text: "Contact Yash: Email yash.hooda6@gmail.com, LinkedIn linkedin.com/in/yash-hooda-384430242, GitHub github.com/yashhooda1, Upwork upwork.com/freelancers/~01d69d754fc4bf488e, YouTube youtube.com/@hoodarunner, Linktree linktr.ee/hooda_yash1, Strava strava.com/athletes/89409717.",
  },
];

// ── CURRENT KNOWLEDGE CHUNKS (Oct 2026) ──────────────────────────────────────
const currentChunks = [
  { id: "bio-2026", text: "Yash Hooda is a Data Engineer and AI Engineer based in the Houston, Texas area (Richmond, TX — he lived in Austin briefly in fall 2026 and has moved back). BS in Computer Science from the University of Texas at Dallas (May 2024). Databricks Certified Data Engineer Associate. He builds and operates production AI systems and real-time data pipelines, and is open to Data Engineering and AI Engineering roles, full-time or contract. Contact: yash.hooda6@gmail.com. Website: yashhooda.ai." },
  { id: "aviation-hobby-2026", text: "Aviation is a hobby for Yash, not a career path: he flies small planes part-time for fun and is slowly working toward a private pilot certificate, and he flies on the Infinite Flight simulator (Expert Server) as Yash_Hooda. He is NOT training to become an airline pilot. His aviation interest shows up in his engineering work instead: the METAR Stream aviation-weather pipeline, the Infinite Flight live tracker, and the flight log section of his site." },
  { id: "flight-log-2026", text: "Yash's real-aircraft flight log (hobby), as of November 14, 2026, shown at yashhooda.ai/#journey: 8.0 total hours, all of it dual instruction received, across 7 flights in 6 different Cessna 172 airframes from 2 airports. He has not soloed and does not hold a pilot certificate yet; he holds an FAA medical certificate. Flights, newest first: Nov 13, 2026 — 0.7 h in N1317E, local flight from KEDC (Austin Executive, Pflugerville TX), a discovery flight at Above & Beyond Aviation while he was living in the Austin area. In December 2026 he transferred his flight training from Above & Beyond Aviation (KEDC) to Anson Aviation at KSGR (Sugar Land Regional, Sugar Land, TX), his home airport in the Houston area; he no longer flies out of KEDC. As of December 26, 2026 he is back in flight training at Anson Aviation, starting with ground lessons in late December 2026. Anson Aviation is a Part 141 flight school (not Part 61) with pay-as-you-go lessons and flexible scheduling that fit around his weekday software job. Aug 18, 2026 — 1.0 h in N975TH. Aug 7 — 1.1 h in N94631 (3 landings). Aug 5 — 1.4 h in N23134. Aug 4 — 1.2 h in N25188. Aug 3 — 1.6 h in N94631. Jul 24, 2026 — 1.0 h intro flight in N1710K. The July and August flights were local flights from KSGR (Sugar Land Regional, TX) with ATP Flight School, 7.3 h in total. Aircraft: N1317E is a 1978 Cessna 172N Skyhawk II with a 180 hp Lycoming O-320, an analog six-pack panel and a Garmin GNS 430. The ATP aircraft were Cessna 172S Skyhawk SPs with fuel-injected 180 hp Lycoming IO-360-L2A engines and Garmin G1000 glass cockpits. The same section of the site has photos and a short video from the lessons. He keeps the log in LogTen. Flying stays a weekend hobby alongside his software engineering career." },
  { id: "sports-2026", text: "Sports: Yash loves playing and watching sports, and he is a Houston fan. His favorite teams are the Houston Rockets (NBA), the Houston Astros (MLB) and the Houston Texans (NFL). The sports section at yashhooda.ai/#sports has live scores and opens on his Houston teams, with NBA, MLB, MLS, NFL and World Cup scores alongside." },
  { id: "engineering-skills-2026", text: "Yash's engineering stack. Data engineering: PySpark, Databricks, Microsoft Fabric, SQL (T-SQL, Spark SQL), Delta Lake, ETL/ELT, medallion Bronze/Silver/Gold architecture, Spark Structured Streaming, Kafka/Redpanda, watermarking and event-time dedupe, checkpointing, data quality and reconciliation, incremental caching, pipelines scheduled on GitHub Actions. AI engineering: Anthropic and OpenAI APIs, multi-model routing (Claude, GPT, Gemini, Grok, Llama), LangChain/LangGraph, hybrid RAG (dense + sparse, RRF fusion, CRAG grading, cross-encoder reranking), Upstash Vector, FAISS, Chroma, agentic ReAct loops, MCP servers, QLoRA/LoRA fine-tuning, eval harnesses with golden sets, Ollama local inference, Azure OpenAI and Azure Document Intelligence. Platform: Node.js, Python, FastAPI, Vercel serverless, Railway, Render, Docker, Redis/Upstash, Stripe, JWT auth, rate limiting, kill switches. Apple: SwiftUI, watchOS, Siri Shortcuts, Apple Health." },
  { id: "experience-2026", text: "Yash's work experience: multi-unit restaurant franchise — Data Engineer contract, March–July 2026, owned the point-of-sale ingestion pipeline. Healthcare supply chain — built Microsoft Fabric ML models for document extraction on surgical-instrument vendor records. Energy (natural-gas compression) and manufacturing (aerospace-adjacent) — data engineering contracts. AI training-data platform — AI/ML data specialist. 2026: SLTX AI policy-data extractor using Azure OpenAI and Document Intelligence. Since 2025 he has independently built, deployed and operated the systems on yashhooda.ai." },
  { id: "project-hoodaagents-2026", text: "HoodaAgents is the AI platform built into yashhooda.ai: a multi-model agentic assistant (Claude Opus/Sonnet/Haiku 5.5, Claude Fable 5.1, GPT-6.x, GPT-5.x, Gemini 4 and 3.x, Grok 4.x, Llama) with hybrid RAG over Upstash Vector (dense + sparse retrieval, RRF fusion, CRAG grading, cross-encoder reranking), per-session Redis memory, voice input and TTS output, image and file analysis, a code agent, a Prompt Lab for comparing prompting strategies, a running agent with Strava tools, a self-improving agent-learn loop, an offline eval harness with a golden set, Stripe-gated free/Pro tiers, admin kill switches, and a 7-layer security gateway (rate limiting, content guards, jailbreak detection, IP reputation, kill switch, JWT auth, origin checks) that held through a real attack campaign." },
  { id: "project-metar-stream-2026", text: "METAR Stream: Yash's real-time aviation weather pipeline — Kafka (Redpanda) into Spark Structured Streaming writing a Bronze→Silver→Gold Delta Lake medallion over roughly 1,100 North American airport stations, with low-visibility and high-gust alert streams, watermarking, event-time deduplication, per-sink checkpointing and offset-throttled backpressure. Measured over 25.6 hours: 240,997 raw messages, 10,018 observations retained after dedupe, zero duplicate keys, and a 181-second broker outage survived. Lessons: the upstream API silently truncates at 400 results; partitioning silver by station produced 2,364 tiny Parquet files for 38 MB and repartitioning by date cut it to 6; two jobs sharing a checkpoint corrupted the offset log. Live dashboard at yashhooda.ai/#metar; code at github.com/yashhooda1/metar-stream." },
  { id: "project-docshield-2026", text: "DocShield (Oct 2026): Yash's cybersecurity project, a pre-ingestion security gate for AI document pipelines, live at yashhooda.ai/#docshield. It scans a file before it reaches an LLM and returns ALLOW / REVIEW / BLOCK with evidence and OWASP LLM Top 10 (2025), MITRE ATT&CK, MITRE ATLAS and CWE mappings. It detects malicious PDFs (auto-run JavaScript, Launch actions, embedded executables, #hex-obfuscated names, decompression bombs, XFA, incremental updates), disguised and polyglot files (EXE renamed to .pdf, double extensions, RTL-override filenames, ZIP appended after %%EOF), indirect prompt injection hidden from humans (white text, render-mode-3 invisible layers, sub-1pt fonts, off-page text, metadata, Unicode tag 'ASCII smuggling', zero-width splits, homoglyphs, base64), and leaked secrets and PII (cloud/API keys, private keys, connection strings, JWTs, SSNs, Luhn-valid cards) with redacted evidence. Design: zero dependencies and no model in the decision, so it cannot be prompt-injected; a hand-written PDF parser and content-stream interpreter that decodes ToUnicode CMaps and tracks graphics state to separate visible from hidden text; hard budgets against bombs; bounded regexes with a ReDoS test; SARIF 2.1.0 output for GitHub code scanning; a STRIDE threat model; CI with an eval gate. On a 39-document labeled corpus it caught 26/26 attacks versus 2/26 for the site's earlier upload filter (fileGuard), with one documented false positive (an article about prompt injection). Yash is honest that the corpus was written alongside the detector, so it is a regression suite rather than a real-world recall figure. Built from his document-extraction work with Azure Document Intelligence and Azure OpenAI and his interest in moving toward AI/application security." },
  { id: "project-preflight-brief-2026", text: "Preflight Brief agent (Oct 2026): an extension of METAR Stream that turns a route (e.g. KAUS → KHOU) into a pilot-style preflight weather brief with go / caution / no-go flags. It pulls METARs, TAFs and NOTAMs, checks every observation and forecast group against selectable pilot minimums (conservative VFR, basic VFR, IFR with the 1-2-3 alternate rule), and fills missing TAFs with the nearest TAF station within 50 nm. Design choice: a deterministic rules engine owns the verdict and the LLM only writes the narrative, so a model can never talk a pilot into a NO-GO flight. The repo version is a multi-step tool-calling agent written against the raw Anthropic Messages API (no framework) with 18 unit tests; the site version is api/preflight-brief.js in the METAR section at yashhooda.ai/#metar. Not an official briefing; aviation remains a hobby for Yash." },
  { id: "project-soundpulse-2026", text: "SoundPulse (Dec 2026, github.com/yashhooda1/soundpulse, live at yashhooda.ai/#music) is Yash's music data pipeline. It ingests his listening history from Spotify (the extended-streaming-history privacy export plus the Web API's recently-played and top-items endpoints, which survived Spotify's February 2026 Development Mode restrictions), Last.fm scrobbles, and Apple Music (privacy export plus the MusicKit recent-tracks API) into append-only Parquet Bronze, stripping IP addresses at ingest. dbt-duckdb builds Silver and Gold with schema tests: every source is normalised to play-end time, the same listen arriving from two sources (e.g. Spotify scrobbled to Last.fm) is deduped on a normalised title key within 5 minutes, and each listen is joined to his Strava runs, the hourly METAR at his home airport (DuckDB ASOF join, from the Iowa Mesonet ASOS archive) and a listening session. Plays without real durations or timestamps (Last.fm, Apple Music API) are flagged as estimates all the way to the site. Gold drives top artists/tracks by window, a weekday-by-hour heatmap, streaks, genre mix (Last.fm tags), music × running and music × weather, plus a live now-playing card. A GitHub Actions cron runs hourly because recently-played only holds the last 50 plays, and pushes the gold JSON to the site like ClimatePulse does. Stack: Python, DuckDB, dbt, Parquet, GitHub Actions, Vercel." },
  { id: "project-climate-dashboards-2026", text: "Climate and energy dashboards on yashhooda.ai: ClimatePulse (56-year NOAA pipeline, 1970–2026, 13 global cities, Bronze/Silver/Gold with incremental per-station caching that cut each run from 741 API calls to 13, daily GitHub Actions refresh; Houston warming about +0.77°F per decade), Carbon & Warming (CO₂ and TCRE), Hurricane Analytics (HURDAT2, SST anomaly, ACE, rapid intensification, 'association not attribution' framing; counts follow NHC convention and match NHC's official season totals; the current season comes from NHC's operational best track and is marked preliminary — the 2026 season was very quiet, with storm energy far below the 1991–2020 normal; a Houston Storms tab covers three Houston-area hurricanes: Ike 2008, a Category 2 at Galveston whose 15–20 ft surge on Bolivar Peninsula led to the planned 'Ike Dike' (Coastal Texas Project); Harvey 2017's record rainfall, which studies attribute roughly 15–38% to warming, and Beryl 2024, the earliest Atlantic Category 5 on record, which intensified over water that climate change made 100–400 times more likely), Rising Seas (coastal risk and ice sheets, plus a Houston Coast tab with live NOAA tide gauges — Galveston Pier 21 rising about 6.6 mm a year since 1904 and Eagle Point on subsiding west Galveston Bay about 12 mm a year — NOAA 2022 local projections for Galveston, and notes on how rising seas affect Galveston, tidal Buffalo Bayou and the Ship Channel, and Houston itself through surge, compound flooding and subsidence), Data Centers (AI boom energy and water footprint), and ERCOT Grid (live Texas power demand). Houston is the home station for ClimatePulse, compared by default with New York City (the two largest U.S. cities), and the home view for ERCOT Grid, compared with Austin." },
  { id: "project-paceforge-2026", text: "PaceForge is Yash's offline AI running coach: it answers 'am I overtraining?' from his real Garmin and Strava history with training load, injury risk, race predictions and an adaptive 5K plan, with no API keys and no cloud inference. The LLM is the interface, not the reasoning engine: VDOT, Banister TRIMP, acute:chronic workload ratio and periodisation are deterministic, unit-tested functions. Two MCP servers (Garmin with 7 tools including structured-workout writes, Strava with 6 read tools), 289 tests, mypy --strict, CI on Linux/macOS/Windows including a smoke job that runs with no model and no network. github.com/yashhooda1/paceforge." },
  { id: "project-finetuning-2026", text: "Yash's fine-tuning work. Running Coach SFT: a 1,527-example instruction dataset on HuggingFace (hoodarunner/running-coach-sft) where every pace is generated from a VDOT implementation rather than typed; a LoRA fine-tune of Qwen2.5-3B learned the format almost perfectly but the arithmetic barely (off-zone paces 47.3% → 39.3%) — an honest negative result that backs PaceForge's design. Six years of his own Strava data (1,648 runs) replaced invented constants; an OLS regression with year fixed effects (n=462) found about 0.235 s/mi per °F of dew point. PySpark Coding Assistant: a QLoRA fine-tune trained on a free Colab T4 from 191 AST-validated synthetic examples. Offline ReAct Agent: a hand-written reasoning loop over a local Ollama model with six sandboxed tools and CI that runs without a model." },
  { id: "project-mcp-apple-2026", text: "Yash's MCP servers and Apple apps: mcp-garmin builds and schedules structured Garmin training plans from Claude; mcp-apple-workouts is the Apple Watch counterpart; qbo-excel-mcp syncs QuickBooks Online with Excel for finance automation. HoodaRun is a SwiftUI Apple Watch workout builder (Garmin Connect–style calendar) and HoodaRoutes generates running routes anywhere in the world. His Apple Silicon Lab section covers a local LLM benchmark lab, the RunOS Apple Health pipeline, a Siri + Shortcuts career agent, and SwiftUI iOS apps." },
  { id: "project-mcp-apple-workouts-2026", text: "mcp-apple-workouts (github.com/yashhooda1/mcp-apple-workouts) is Yash's Model Context Protocol server that lets Claude, ChatGPT or any MCP client build structured runs, strength sessions and multi-week training plans and put them on an Apple Watch and in Apple Calendar. It is the Apple counterpart to mcp-garmin and uses the same workout spec, so prompts and plans port unchanged. Apple has no cloud API that writes to a Watch — structured workouts only get there through WorkoutKit on the iPhone — so the work is split: the Python server (FastMCP, Pydantic, streamable HTTP) compiles each workout into JSON that maps 1:1 onto WorkoutKit (warmup, interval blocks, cooldown, heart-rate-zone and pace-range alerts), and the HoodaRun iPhone app reads that feed, schedules it to the Watch, and reports back what actually landed. It has 26 tools. Plan generators cover the mile, 5K, 10K, half marathon and marathon for any goal time, sized from current mileage, with a base tier for runners under 18 miles a week. It is Yash's main running-tech focus since he switched from Garmin to an all-Apple setup in October 2026; mcp-garmin stays published and open source." },
  { id: "project-mcp-apple-workouts-features-2026", text: "mcp-apple-workouts features (Nov 2026). Calendar: it serves a private iCalendar (.ics) subscription feed so every planned workout shows up in Apple Calendar, and workouts can be moved, swapped, or a whole plan shifted without duplicating calendar events. Accounts: it is multi-user — each invited runner gets a separate account, workout feed and calendar link, with sign-in by email and password or Sign in with Apple and invite-code sign-up; the server acts as its own OAuth 2.1 authorization server (dynamic client registration, PKCE) so it can be added as a connector in Claude and ChatGPT. Runner profile: a saved profile (weekly mileage, a recent race, run days, hard days, long-run day, usual workout times) shapes every generated week. Closed loop: completed workouts flow back from Apple Health through HoodaRun (opt-in), a weekly review lines planned sessions up against what was actually run, and the plan can ease back after time off, scale volume, or shift paces in place. Workout IDs are scoped per plan so re-planning replaces a plan instead of colliding with another one. Tech: Python, FastMCP, Pydantic, OAuth 2.1 + PKCE, PyJWT, iCalendar, Docker, Railway, pytest (226 tests), ruff, GitHub Actions." },
  { id: "project-hoodarun-2026", text: "HoodaRun is Yash's Apple Watch workout app: a SwiftUI iPhone app with a Garmin Connect–style workout calendar and builder for easy runs, tempos, intervals, mile repeats, fartleks and long runs, built for the Apple Watch Ultra. It schedules structured workouts into the Watch's Workout app through WorkoutKit, with step-by-step pace and heart-rate alerts. Workouts reach it three ways: built in the app, built in the web builder at yashhooda.ai/#hoodarun (sign in with your Apple ID and the workout is saved to your own private iCloud via CloudKit, then HoodaRun picks it up), or generated by Claude or ChatGPT through the mcp-apple-workouts server, which uses the exact same workout format. HoodaRun also syncs planned workouts to Apple Calendar, exposes Siri / App Intents actions, reports back to the server which workouts actually landed on the watch, and can optionally share completed workouts from Apple Health so a plan can be reviewed and adjusted. Finished runs reach Strava through Strava's own Apple Health sync rather than a custom uploader. Status: running on Yash's own iPhone and Apple Watch Ultra 4. He joined the Apple Developer Program and uploaded the first build (0.1.0) to App Store Connect for TestFlight on Dec 1, 2026; testing is internal for now and an App Store release is planned, but it is not on the App Store and there is no public TestFlight link yet. Source: github.com/yashhooda1/HoodaRun. Tech: Swift, SwiftUI, WorkoutKit, HealthKit, CloudKit, EventKit, App Intents." },
  { id: "project-governance-fitcheck-2026", text: "Hooda AI Governance Studio (yashhooda.ai/solutions/ai-governance) turns responsible-AI principles into a decision tool: classify a use case across six risk signals and get one of four governance tiers with concrete human-oversight controls, exportable as a Markdown brief, aligned with NIST AI RMF, OECD and the EU AI Act. To check whether Yash fits a role, paste the job description into the HoodaAgents chat: it lists strengths with the project that proves each one, and states the gaps plainly." },
  { id: "running-tools-2026", text: "Running tools on yashhooda.ai. Heat-Adjusted Pace (yashhooda.ai/#heat-pace) tells a runner how much to slow down in heat: it interpolates temperature plus dew point across standard heat-pace bands and shows a severity gauge. Its weather data is the live airport observation from the NOAA METAR feed — the same source as METAR Stream — fetched by the /api/heat-conditions serverless endpoint and cached in Upstash Redis for 5 minutes; if the feed is unreachable the tool falls back to manual entry. It does not use Open-Meteo. Race Time by Temperature (yashhooda.ai/#heat-equivalent) is the inverse: it strips the heat penalty out of a race result to estimate the cool-weather time, then predicts finishes across a temperature and dew point grid. There is also a pace calculator (yashhooda.ai/#pace-calc) and a VDOT-style race predictor with training paces." },
  { id: "site-features-2026", text: "yashhooda.ai also has: a ⌘K command palette that jumps to any section, an AI navigator, eight color themes (Terminal, Midnight, Aurora, Ember, Cockpit, Rose, Daylight, Paper), a live Strava training feed with route maps and photos, a live Infinite Flight tracker, live weather and radar, a sports dashboard (Astros, Texans, Rockets), a network analyzer, snow and hike photo albums, a travel log (California in June 2019 with Los Angeles, Griffith Observatory and the Golden Gate Bridge in San Francisco, the April 8, 2024 total solar eclipse watched from the UT Dallas campus in the path of totality, his UT Dallas graduation in May 2024 with a BS in Computer Science, New York City in July 2024, Colorado in August 2025, the historic February 2026 nor'easter blizzard in New York City around Times Square and Midtown, including a run along the Hudson River waterfront in the storm (more photos from that trip are in the Snow Album under NYC Blizzard), Washington DC in March 2026 for the Rock 'n' Roll DC Half Marathon in 1:26:20, New York City in April 2026 for the NYCRuns Brooklyn Experience Half Marathon in 1:27:41, and Helsinki, Finland in June 2026 for the Björn Borg Helsinki Half Marathon on June 6 in 1:28:08, 131st overall, plus Senate Square, Suomenlinna and the white nights, and Chicago in October 2026: the Field Museum, the Riverwalk, Michigan Avenue and the Lakefront Trail), a build log, and running calculators: heat-adjusted pace with live METAR conditions, wind and cold adjustment, pace calculator, VDOT race predictor with training paces, and race time by temperature." },
  { id: "project-elections-2026", text: "US Elections 2000–2026 (Nov 2026; 2000–2012 added Dec 2026): a nonpartisan county-level elections dashboard on yashhooda.ai/#elections covering ten elections (2000, 2004, 2008, 2012, 2016, 2020, 2024 presidential; 2018, 2022, 2026 midterms) for all 50 states, DC and 3,100+ counties. Stdlib-Python medallion pipeline: bronze is MIT Election Data + Science Lab precinct returns, certified 2016 county totals, 2020/2024 county returns, OpenElections and hand-entered 2026 statewide results; silver normalizes to county FIPS; gold is compact JSON drawn with vendored D3. Midterms use each state's US Senate race, else governor, else the US House total. Cleaning fixes: duplicate TOTAL rows next to early/election-day/mail breakdowns, fusion-party lines (New York's 2022 Republican Senate vote was 20% short until Conservative-line votes were credited), an election-night 2016 file about 2 million votes short in western states (replaced with certified totals), undervote/overvote rows and mislabeled parties. A GitHub Actions gate checks gold totals against 32 certified statewide and national results within ±1.5% (most within 0.1%). Features: election picker, margin or swing, state and county maps with click-to-drill, a county's full election history with ACS demographics, sortable table, a potential-factors scatter (association, not cause), and a Texas 2016→2026 spotlight: Trump R+13.7 in 2024 to Talarico D+12.1 in the 2026 Senate race (unofficial). Code: github.com/yashhooda1/yashhooda/tree/main/pipelines/elections" },
  { id: "running-prs-2026", text: "Yash's running personal records: Mile 4:58; 5K 18:15 (the 5K race at the 2025 Women's Quarter Marathon event, Houston Running Co — 1st overall male; about 5:53/mi); 5-mile 30:22 and 8K 29:48 (2025 Sugar Land Turkey Trot); Half Marathon 1:24:31 (2025 Aramco Houston Half, about 6:27/mi); Marathon PR: none yet — marathon debut planned for late 2027 or early 2028. The race PRs (5K, 5-mile, 8K, half marathon) were all recorded on a COROS watch, none on a Garmin. The 4:58 mile was timed on a Nike Run Club account he has since lost, before he had a Strava account, so there is no Strava activity for it. Strava: strava.com/athletes/89409717." },
  { id: "running-watches-2026", text: "Yash has owned three kinds of running watches: COROS Pace 2 and Pace 3 (all of his race PRs were recorded on COROS), a Garmin Forerunner 970, and the Apple Watch Ultra 4, which he wears now. The site compares them at yashhooda.ai/#watches. He chose the Apple Watch Ultra 4 for four reasons. 1) Safety: if he's hit by a car, collapses, or takes a hard fall on a run, Fall Detection calls 911 and sends his location to his emergency contacts; Backtrack gets him back if he's lost on a run, hike or walk; Find My helps him find his iPhone and his car; Apple Maps on the watch works just like the iPhone version, and he can ask Siri for directions home without his phone. 2) Apple Pay beats Garmin Pay: Apple Pay works with cards from both of his banks and works almost everywhere, while Garmin Pay wouldn't accept one of his credit cards and he couldn't count on it outside the US. 3) He can answer calls and reply to texts without his phone, and actually type on the watch. 4) Battery: the Ultra 4 lasts much longer than other Apple Watch models — over 2 days for him with all smartwatch features on. His Ultra 4 watch face (shown on the site) is set up for running: weekly running mileage with a day-by-day chart, training load / training status, vitals, current heart rate, Activity rings, daily steps, current local weather, and battery. COROS wins on weight and battery and Garmin on training metrics, but the Ultra 4 puts safety, payments and phone-free connectivity in one watch." },
  { id: "running-goals-2026", text: "Running is a hobby for Yash, not his priority — his priorities are his software engineering career and flight training; he is not a competitive runner. He runs by feel with no goal times and doesn't share upcoming races or race plans on this site; past results and PRs are fine to share. He trains at roughly 30–35 miles per week with structured workouts on his Apple Watch Ultra 4 (he switched from Garmin to an all-Apple setup synced to Strava in October 2026). Speed work is on roads and paths by GPS. He is based in the Houston area." },
  { id: "running-effort-2026-12", text: "Running update (December 2026), superseding earlier goal-time and PR-attempt notes: Yash now chases effort over time across all distances. He has no goal times; he runs by feel for fitness and fun. That includes marathon training for 2028. He has not run a marathon yet. His running PRs still stand. His focus is his software engineering job and earning his private pilot license." },
  { id: "running-retired-2026-11", text: "Yash retired from competitive running, mentally and physically, in November 2026 after his Thanksgiving turkey trot. Race times no longer matter to him; he runs by effort as a hobby. That is also why he chose the Apple Watch Ultra 4 over a Garmin, a COROS or any other dedicated running watch. He retired from competitive running to focus on his other passions: aviation (earning his private pilot license) and his tech career." },
  { id: "race-calendar-private", text: "Yash doesn't share his upcoming races, race calendar or goal times on yashhooda.ai. He runs by feel as a hobby. If someone asks what his next race is or what time he's aiming for, say he keeps race plans private; his past results and PRs are fine to share." },
  { id: "running-coaching-2026", text: "Running advice Yash's assistant can give: to go sub-18 in the 5K from 18:15 — mile repeats near 5:40, weekly tempo at about 10K pace, strides twice a week, race often, taper about 10 days out. Half marathon: the long run is king (15–16 miles), a weekly threshold run, single-leg strength, a gel about every 45 minutes. Marathon: 80/20 easy/hard, 70–80 miles per week at peak for sub-3, goal-pace segments inside long runs, recovery is part of the plan. Heat: slow easy runs 60–90 seconds per mile in Houston or Austin summers, adjust by dew point (his own data shows about 0.235 s/mi per °F), use his heat-adjusted pace calculator. Injury prevention: no more than +10% mileage per week, hip/glute/calf strength, rotate shoes, 8–9 hours of sleep." },
  { id: "weather-climate-2026", text: "Weather and climate are a genuine interest for Yash and the domain where most of his pipeline work lives, because the data is messy, high-volume and public: METAR Stream for aviation weather, ClimatePulse for 56 years of NOAA records, plus hurricane, sea-level, CO₂, data-center and ERCOT grid dashboards. The site shows a visitor's local weather (Open-Meteo) and live radar. When he talks about weather work he connects it to engineering: dead-station handling, freshness checks, validation floors, incremental caching and CI that catches bad data before it lands." },
  { id: "career-engineering-path-2026", text: "Career advice Yash gives for Data and AI Engineering: you do not need a master's to break in — deployed projects, certifications and consistency win. Data path: SQL → Python → one cloud → Spark/Databricks; learn dbt, orchestration (Airflow/Dagster/GitHub Actions), data quality and streaming. AI path: learn the LLM APIs, build a real RAG system with evals, learn agents/MCP, try a small fine-tune and measure it honestly. Ship things that run unattended on real traffic, write post-mortems about what broke, and build in public. Yash is open to Data Engineering and AI Engineering roles — email yash.hooda6@gmail.com." },
  { id: "life-balance-2026", text: "Yash balances engineering work, running 30–40 miles a week, hobby flying, and time with family and friends. His strategies: protect run time like a meeting (morning or evening), treat the weekend long run as non-negotiable, meal prep on Sundays, keep easy days truly easy, sleep 8–9 hours, and stack habits (podcasts on runs, flight-planning as a weather lesson). He also enjoys astronomy, hiking (Lake Monarch near Granby, Colorado), travel, documentaries and Netflix." },
  { id: "certifications-2026", text: "Yash's certifications: Databricks Certified Data Engineer Associate; IBM AI Engineering Professional Certificate; IBM Data Science Professional Certificate; Vanderbilt AI Prompt Engineering; Microsoft Power Platform Fundamentals. His philosophy: real projects that are deployed and maintained beat certificates and coursework." },
  { id: "contact-2026", text: "Contact Yash Hooda: email yash.hooda6@gmail.com; LinkedIn linkedin.com/in/yash-hooda-384430242; GitHub github.com/yashhooda1; Upwork upwork.com/freelancers/~01d69d754fc4bf488e; YouTube youtube.com/@hoodarunner; Strava strava.com/athletes/89409717; HuggingFace hoodarunner; Ollama hoodarunner. Based in Austin, Texas; open to remote and hybrid roles." },
];

// Ingest current knowledge; add the legacy chunks only on request.
const chunks = process.env.INCLUDE_LEGACY ? [...currentChunks, ...legacyChunks] : currentChunks;

// Same hashed sparse vector as api/chat.js buildSparseVector(), so sparse queries match.
function tokenize(text) {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(t => t.length > 2);
}
function buildSparseVector(text) {
  const tokens = tokenize(text);
  const freq = {};
  for (const t of tokens) freq[t] = (freq[t] || 0) + 1;
  const indices = [], values = [];
  for (const [term, count] of Object.entries(freq)) {
    let hash = 0;
    for (let i = 0; i < term.length; i++) hash = ((hash << 5) - hash + term.charCodeAt(i)) & 0x7fff;
    indices.push(hash % 30000); values.push(count / tokens.length);
  }
  return { indices, values };
}

// ── EMBED + UPSERT ──
async function embed(text) {
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({ model: "text-embedding-3-small", input: text }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`OpenAI embedding error: ${JSON.stringify(data)}`);
  return data.data[0].embedding;
}

async function main() {
  const requiredEnv = ["OPENAI_API_KEY", "UPSTASH_VECTOR_REST_URL", "UPSTASH_VECTOR_REST_TOKEN"];
  for (const key of requiredEnv) {
    if (!process.env[key]) {
      console.error(`❌ Missing env var: ${key}`);
      process.exit(1);
    }
  }

  const index = new Index({
    url: process.env.UPSTASH_VECTOR_REST_URL,
    token: process.env.UPSTASH_VECTOR_REST_TOKEN,
  });

  // Clear stale (pre-aviation) chunks so removed ids don't linger in retrieval.
  if (!process.env.SKIP_RESET) {
    console.log("🧹 Resetting index to clear stale chunks...");
    await index.reset();
  }

  console.log(`🚀 Ingesting ${chunks.length} chunks into Upstash Vector...\n`);

  for (const chunk of chunks) {
    try {
      const vector = await embed(chunk.text);
      // dense + sparse; if the index was created dense-only, Upstash ignores/rejects sparse → retry dense-only
      try {
        await index.upsert({ id: chunk.id, vector, sparseVector: buildSparseVector(chunk.text), metadata: { text: chunk.text } });
      } catch (e) {
        await index.upsert({ id: chunk.id, vector, metadata: { text: chunk.text } });
      }
      console.log(`✅ ${chunk.id}`);
    } catch (err) {
      console.error(`❌ Failed: ${chunk.id} — ${err.message}`);
    }
  }

  console.log(`\n✨ Done! ${chunks.length} chunks embedded (dense + sparse) and stored in Upstash Vector.`);
  console.log("   HoodaAgents now retrieves the current knowledge base. No redeploy needed.");
}

main();
