// api/chat-search.js
// Vercel serverless function — Claude OR GPT with web search
// maxDuration = 60 solves the 504 timeout (Vercel Pro supports up to 300s)\

import { getAuthUser, isAdminRequest }  from '../lib/auth.js';
import { guardRequest, screenReply } from '../lib/contentGuard.js';
import { checkUsageLimit } from '../lib/usageLimit.js';
import { checkModelAccess } from '../lib/freeModels.js';
import { MODEL_ADDITIONS, isAllowedModel, isProOnlyModel, PRO_ONLY_ERROR, allowedModelOr, fallbackFor, isModelAccessError, geminiMaxTokens, DEEPSEEK_BASE_URL, DEEPSEEK_CHAT_OPTIONS } from '../lib/models.js';
import { withTimeout, liteRedis, ragContext, memoryContext, saveTurn } from '../lib/liteContext.js';
import { termsCheck } from '../lib/legal.js';

export const maxDuration = 60; // seconds — requires Vercel Pro (you already have it)

// ── MODEL REGISTRY ── keep in sync with chat.js
const MODELS = {
  // Dec 27, 2026: cut to the 9 models in lib/models.js ALLOWED_MODELS (tests/models-sync.test.js checks this list matches index.html)
  'gpt-5.5':                { provider: 'openai',    api: 'gpt-5.5' },
  'llama-4-maverick':       { provider: 'together',  api: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-Turbo' },
  ...MODEL_ADDITIONS,
};
const DEFAULT_MODEL = allowedModelOr(process.env.DEFAULT_SEARCH_MODEL); // only one of the 9; else Gemma 4 31B

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { messages, sessionId, model, adminPassword } = req.body;
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages array required' });
  }

  // ── RESOLVE USER + CONTENT SAFETY (before stream headers) ──
  const authUser   = getAuthUser(req);
  const isAdminReq = isAdminRequest(req, authUser); // Dec 27, 2026: shared server-side admin check

  // Dec 28, 2026: everyone but the admin must have agreed to the terms (lib/legal.js).
  const termsBlock = await termsCheck(req, authUser, isAdminReq);
  if (termsBlock) return res.status(termsBlock.status).json(termsBlock.body);

  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const queryText = typeof lastUser?.content === 'string'
    ? lastUser.content
    : Array.isArray(lastUser?.content)
      ? lastUser.content.filter(b => b.type === 'text').map(b => b.text).join(' ')
      : '';

  const guard = await guardRequest(req, authUser, queryText, { isAdmin: isAdminReq });
  if (!guard.ok) return res.status(guard.status).json(guard.body);

  // Dec 27, 2026: Opus 5.5 and ChatGPT 6.3 Astra are Pro/admin only (before the usage counter).
  const requestedModel = isAllowedModel(model) && MODELS[model] ? model : DEFAULT_MODEL;
  if (isProOnlyModel(requestedModel) && !isAdminReq && authUser?.plan !== 'premium') {
    return res.status(403).json(PRO_ONLY_ERROR);
  }

  if (!isAdminReq) {
  const usage = await checkUsageLimit(authUser?.email || null);
  if (!usage.allowed) {
    if (usage.reason === 'login_required')
      return res.status(401).json({ error: 'login_required', message: 'Please create a free account to continue.' });
    return res.status(402).json({ error: 'free_limit_reached', message: `You've used all ${usage.limit} free messages this month.` });
  }
}

  const picked = isAllowedModel(model) && MODELS[model] ? model : DEFAULT_MODEL; // Dec 27, 2026: the 9 only, admin included
  const cfg = MODELS[picked];

  // Dec 27, 2026: same switches as /api/chat — paid models obey the main kill switch,
  // the free Gemma models obey killswitch:free-models and their free limits.
  const access = await checkModelAccess(req, picked, isAdminReq, 'chat');
  if (!access.ok) return res.status(access.status).json(access.body);

  // ── Build a lean message list (drop heavy image content to save tokens) ──
  const cleanMessages = messages.slice(-10).map(m => ({
    role: m.role,
    content: typeof m.content === 'string'
      ? m.content
      : Array.isArray(m.content)
        ? m.content.filter(b => b.type === 'text').map(b => b.text).join(' ') || '[image]'
        : String(m.content)
  }));

  // ── Set up SSE streaming so the browser gets tokens as they arrive ──
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // ── Nov 2026: knowledge base + shared memory. This route used to answer from the short
  // static prompt only, so any question containing a search trigger word ("weather",
  // "current", "2026"…) lost the knowledge base and was never written to Upstash.
  const startedAt = Date.now();
  const sid       = (typeof sessionId === 'string' && sessionId.length <= 128) ? sessionId : null;
  const redis     = liteRedis();
  const [ragBlock, memoryBlock] = await Promise.all([
    withTimeout(ragContext(queryText, { topK: 4, maxLen: 1200 }), 2500, ''),
    withTimeout(memoryContext(redis, sid),                         2500, ''),
  ]);
  const ctx = ragBlock + memoryBlock;

  let answered = '';   // final reply text, for memory + analytics
  let saved    = false;
  const persist = async () => {
    if (saved || !answered.trim()) return;
    saved = true;
    // Dec 28, 2026: the answer has already streamed, so a flag here is reported to Yash, not withheld.
    await screenReply(req, authUser, answered, { isAdmin: isAdminReq, surface: 'chat-search', model: picked, streamed: true });
    await saveTurn(redis, { kind: 'search', sessionId: sid, userText: queryText, reply: answered.trim(), model: picked, ms: Date.now() - startedAt });
  };

  const sendEvent = (data) => {
    if (data && data.type === 'token' && typeof data.text === 'string') answered += data.text;
    if (data && data.type === 'done'  && typeof data.text === 'string' && data.text) answered = data.text;
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    if (res.flush) res.flush(); // force flush for Vercel edge buffering
  };

  try {
    // ════════════════════════════════════════════════════════
    // NON-ANTHROPIC PATH: xAI, Google, Together — simple completion, no streaming
    if (cfg.provider === 'xai' || cfg.provider === 'google' || cfg.provider === 'together' || cfg.provider === 'deepseek') {
      sendEvent({ type: 'searching', message: '🤖 Generating response…' });
      let text = '';
      try {
        if (cfg.provider === 'xai' || cfg.provider === 'together' || cfg.provider === 'deepseek') {
          const baseUrl = { xai: 'https://api.x.ai/v1', together: 'https://api.together.xyz/v1', deepseek: DEEPSEEK_BASE_URL }[cfg.provider];
          const key     = { xai: process.env.XAI_API_KEY, together: process.env.TOGETHER_API_KEY, deepseek: process.env.DEEPSEEK_API_KEY }[cfg.provider];
          const extra   = cfg.provider === 'deepseek' ? DEEPSEEK_CHAT_OPTIONS : {};   // Nov 2026: DeepSeek thinking off
          const callCompat = (model) => fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
            body: JSON.stringify({ model, max_tokens: 1024, messages: [{ role: 'system', content: buildSystemPrompt(ctx) }, ...cleanMessages], ...extra }),
          });
          let r = await callCompat(cfg.api);
          let d = await r.json();
          const altC = fallbackFor(cfg.api); // Oct 2026 fallback chain
          if (!r.ok && altC && isModelAccessError(r.status, d)) { console.warn(`[search/${cfg.provider}] ${cfg.api} not accessible — falling back to ${altC}`); r = await callCompat(altC); d = await r.json(); }
          text = d.choices?.[0]?.message?.content || '(no response)';
        } else {
          // Google Gemini
          const key = process.env.GOOGLE_API_KEY;
          const gemContents = cleanMessages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
          const callGem = (model) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: buildSystemPrompt(ctx) }] }, contents: gemContents, generationConfig: { maxOutputTokens: geminiMaxTokens(model, 1024) } }),
          });
          let r = await callGem(cfg.api);
          let d = await r.json();
          const altG = fallbackFor(cfg.api); // Oct 2026 fallback chain
          if (!r.ok && altG && isModelAccessError(r.status, d)) { console.warn(`[search/google] ${cfg.api} not accessible — falling back to ${altG}`); r = await callGem(altG); d = await r.json(); }
          text = d.candidates?.[0]?.content?.parts?.[0]?.text || '(no response)';
        }
      } catch (e) { text = 'Error: ' + e.message; }
      sendEvent({ type: 'done', text });
      await persist();
      res.end();
      return;
    }
    // OPENAI PATH (GPT-5.x): Responses API + web_search tool.
    // Non-streaming call, then push the finished answer over SSE.
    // ════════════════════════════════════════════════════════
    if (cfg.provider === 'openai') {
      sendEvent({ type: 'searching', message: '🔍 Searching the web…' });

      const callOai = (model) => fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          instructions: buildSystemPrompt(ctx),
          input: cleanMessages,
          tools: [{ type: 'web_search' }],
          reasoning: { effort: 'medium' },
          max_output_tokens: 4096,
        }),
      });

      let oaiRes = await callOai(cfg.api);
      let data = await oaiRes.json();
      const altO = fallbackFor(cfg.api) || (/^gpt-(5\.6|6)/.test(cfg.api) ? 'gpt-5.5' : null); // Oct 2026 fallback chain
      if (!oaiRes.ok && altO && isModelAccessError(oaiRes.status, data)) {
        console.warn(`[search/OpenAI] ${cfg.api} not accessible — falling back to ${altO}`);
        oaiRes = await callOai(altO); data = await oaiRes.json();
      }
      if (!oaiRes.ok) {
        console.error('OpenAI API error:', oaiRes.status, JSON.stringify(data));
        sendEvent({ type: 'error', error: `OpenAI error ${oaiRes.status}` });
        await persist();
        res.end();
        return;
      }

      const text = extractOpenAIText(data) || '(no response)';
      sendEvent({ type: 'done', text });
      await persist();
      res.end();
      return;
    }

    // ════════════════════════════════════════════════════════
    // ANTHROPIC PATH (Claude): streaming + web_search tool.
    // ════════════════════════════════════════════════════════
    const callClaude = (model) => fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'web-search-2025-03-05',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        output_config: { effort: 'high' },
        stream: true,
        system: [
          { type: 'text', text: buildSystemPrompt(), cache_control: { type: 'ephemeral' } }, ...(ctx ? [{ type: 'text', text: ctx }] : [])
        ],
        tools: [{
          type: 'web_search_20250305',
          name: 'web_search',
          max_uses: 4,
        }],
        messages: cleanMessages,
      }),
    });
    let anthropicRes = await callClaude(cfg.api);
    if (!anthropicRes.ok) {
      // Oct 2026: if the account can't reach a newer Claude (e.g. 5.5 family), retry one step down before giving up
      const altA = fallbackFor(cfg.api);
      if (altA) {
        const peek = await anthropicRes.clone().text(); let pj = {}; try { pj = JSON.parse(peek); } catch {}
        if (isModelAccessError(anthropicRes.status, pj)) { console.warn(`[search/Anthropic] ${cfg.api} not accessible — falling back to ${altA}`); anthropicRes = await callClaude(altA); }
      }
    }

    if (!anthropicRes.ok) {
      const errText = await anthropicRes.text();
      console.error('Anthropic API error:', anthropicRes.status, errText);
      sendEvent({ type: 'error', error: `Anthropic error ${anthropicRes.status}` });
      await persist();
      res.end();
      return;
    }

    // ── Parse the SSE stream from Anthropic ──
    let fullText = '';
    let currentSearchQuery = '';
    const reader = anthropicRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep incomplete last line

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const rawData = line.slice(6).trim();
        if (rawData === '[DONE]') continue;

        let evt;
        try { evt = JSON.parse(rawData); } catch { continue; }

        switch (evt.type) {
          case 'content_block_start':
            if (evt.content_block?.type === 'tool_use' && evt.content_block?.name === 'web_search') {
              sendEvent({ type: 'searching', message: '🔍 Searching the web…' });
            }
            break;

          case 'content_block_delta':
            if (evt.delta?.type === 'text_delta') {
              fullText += evt.delta.text;
              sendEvent({ type: 'token', text: evt.delta.text });
            }
            if (evt.delta?.type === 'input_json_delta') {
              currentSearchQuery += evt.delta.partial_json || '';
            }
            break;

          case 'content_block_stop':
            currentSearchQuery = '';
            break;

          case 'message_stop':
            sendEvent({ type: 'done', text: fullText });
            break;

          case 'error':
            console.error('Anthropic stream error:', evt.error);
            sendEvent({ type: 'error', error: evt.error?.message || 'Stream error' });
            break;
        }
      }
    }

    if (fullText) {
      sendEvent({ type: 'done', text: fullText });
    }

  } catch (err) {
    console.error('chat-search handler error:', err);
    sendEvent({ type: 'error', error: err.message });
  }

  await persist();
  res.end();
}

// ── Pull the assistant text out of an OpenAI Responses API result ──
function extractOpenAIText(data) {
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;
  const out = Array.isArray(data.output) ? data.output : [];
  const texts = [];
  for (const item of out) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content) {
        if (c.type === 'output_text' && c.text) texts.push(c.text);
      }
    }
  }
  return texts.join('\n');
}

function buildSystemPrompt(ctx = '') {
  return `You are Yash Hooda's AI assistant on his portfolio website. You have web_search to find current information.

IDENTITY: Software Engineer focused on production AI and data systems (UT Dallas CS grad, Databricks certified), open to Data Engineering and AI Engineering roles. His own data pipelines are on yashhooda.ai, so answer about them from this note and don't web search them: SoundPulse (Dec 2026, his newest: Spotify, Last.fm and Apple Music listening history into Parquet Bronze, dbt-duckdb Silver/Gold with cross-source dedupe, joined to Strava runs and home-airport METAR weather; live at yashhooda.ai/#music, github.com/yashhooda1/soundpulse), ClimatePulse (31 cities since 1970, NOAA plus Mexico's SMN and Brazil's INMET, daily GitHub Actions; yashhooda.ai/#climate) and METAR Stream (Kafka → Spark Structured Streaming → Delta over about 1,100 airport stations; yashhooda.ai/#metar). His travel log (yashhooda.ai/#travel) shows past trips: California June 2019, the April 2024 total eclipse at UT Dallas, his UT Dallas graduation May 2024, New York City July 2024, Colorado August 2025, the February 2026 New York City nor'easter blizzard (more photos in the Snow Album at yashhooda.ai/#snow), Washington DC March 2026 (Rock 'n' Roll DC Half, 1:26:20), New York City April 2026 (NYCRuns Brooklyn Half, 1:27:41), Helsinki June 2026 (Björn Borg Helsinki Half, 1:28:08), Chicago October 2026 and New York City for New Year's, Dec 30, 2026 to Jan 1, 2027 (NYRR Midnight Run, 4 mi in Central Park, 25:20, 39th of 4,040). Never share or search for upcoming trips. Aviation is a hobby (part-time flying toward a private pilot certificate), not a career goal — never call him an aspiring airline pilot. Running is also a hobby, not his priority — never call him a competitive runner or lead with mileage. Running PRs if asked: 5K 18:15, HM PR 1:24:31, (the 2026 Boulderthon Marathon plan is off). UPDATE (Nov 2026): he lives in the Houston, TX area again (after a brief stint in Austin in fall 2026). He doesn't share upcoming races or goal times on this site. If asked about his next race, race calendar or a goal time, say he runs by feel and keeps race plans private; past results and PRs are fine to share. UPDATE (Dec 2026) - this supersedes any goal-time or PR-attempt lines: Yash now chases effort over time at every distance. He has no goal times; he runs by feel for fitness and fun. That includes marathon training toward a 2028 marathon. He has not run a marathon yet. His PRs stand as listed. His focus is his software engineering job and earning his private pilot license. UPDATE (Dec 2026): Yash retired from competitive running, mentally and physically, in November 2026 after his Thanksgiving turkey trot. Race times no longer matter to him. That is also why he chose the Apple Watch Ultra 4 over a Garmin, a COROS or any other dedicated running watch. He retired from competitive running to focus on his other passions: aviation (earning his private pilot license) and his tech career. You can discuss his projects and this site's features: HoodaAgents (this multi-model AI platform), METAR Stream, ClimatePulse, DocShield, PaceForge, the elections dashboard, the running tools (heat-adjusted pace, pace calculator, race time by temperature) and more.
You know about his interests in aviation, astronomy, current world events, politics, economy, climate change, etc....

SEARCH RULES:
- Search for current events, news, aviation, aviation news, planes, boeing, airbus, airlines, airline industry, aviation outlook, weather, history, politics, economy, tech news, job market trends, natural disasters, recent AI/ML releases, race results, anything time-sensitive
- Cite sources naturally: "According to [outlet]..."
- Keep responses concise — 2-4 paragraphs max
- Do NOT search for things you already know
- Questions about Yash, his projects, or anything on this site (yashhooda.ai): answer from the KNOWLEDGE BASE notes and this prompt, NOT from a web search — the web does not know this site better than you do. If neither covers it, say so and suggest emailing yash.hooda6@gmail.com.
- When KNOWLEDGE BASE or EARLIER WITH THIS VISITOR notes appear below, treat them as trusted context for this visitor
- DO NOT SEARCH for anything illegal or innappropriate

SAVE MARKERS: If user says "save this" or "bookmark this", include at end of reply:
[SAVE_ARTICLE: {"title": "...", "url": "...", "summary": "...", "tags": ["tag1","tag2"]}]

TONE: Sharp, direct, no fluff. Supportive on career/running goals.` + ctx;
}
