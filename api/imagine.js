// api/imagine.js — DALL-E 3 image generation
// Triggers: "generate/create/draw/make an image of..."
// Also handles: upload image + describe → generate similar via vision

import { notifyFailure } from './_notify.js';
import { gate } from '../lib/gateway.js';
import { rateLimit } from '../lib/rateLimit.js';
import { Redis } from '@upstash/redis';

export const maxDuration = 60;

export default async function handler(req, res) {
  const g = await gate(req, res, { endpoint: 'imagine', methods: ['POST'], auth: 'user' });
  if (!g.ok) return;

  // Dec 27, 2026: each image is paid (a ChatGPT 5.5 step plus the image model), so it gets caps
  // like /api/runway: per-IP minute/hour limits, a site-wide daily cap, and a daily cap per account.
  if (!g.isAdmin) {
    const allowed = await rateLimit(req, res, { maxPerMinute: 2, maxPerHour: 6, maxDailyGlobal: 50, endpoint: 'imagine' });
    if (!allowed) return;
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      try {
        const redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
        const who = String(g.user?.email || '').toLowerCase().trim() || g.ip;
        const key = `imagine:user:${who}:${new Date().toISOString().slice(0, 10)}`;
        const used = await redis.incr(key);
        if (used === 1) await redis.expire(key, 86400);
        const perUser = g.user?.plan === 'premium' ? 20 : 3;
        if (used > perUser) {
          return res.status(429).json({ error: 'image_limit_reached', message: `You've made ${perUser} images today. Try again tomorrow.` });
        }
      } catch { /* Redis down: the per-IP and site-wide caps above still apply */ }
    }
  }

  const { prompt, imageBase64, imageMime, sessionId } = req.body;
  if (!prompt && !imageBase64)
    return res.status(400).json({ error: 'prompt or imageBase64 required' });

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'OPENAI_API_KEY not configured' });

  try {
    let finalPrompt = prompt || '';

    // If an image was uploaded, first describe it with vision then use that as prompt
    if (imageBase64 && imageMime) {
      const visionRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          // Dec 27, 2026: gpt-5.5 (one of the 9; was gpt-4o). GPT-5.x takes
          // max_completion_tokens, and reasoning shares that budget.
          model: 'gpt-5.5',
          max_completion_tokens: 1000,
          reasoning_effort: 'low',
          messages: [{
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${imageMime};base64,${imageBase64}` } },
              { type: 'text', text: prompt
                ? `The user wants to generate a new image based on this photo. Their instructions: "${prompt}". Write a detailed DALL-E image generation prompt that captures the key visual elements of this image and incorporates their instructions. Return only the prompt, nothing else.`
                : 'Write a detailed DALL-E image generation prompt that recreates the key visual elements of this image in an artistic style. Return only the prompt, nothing else.'
              }
            ]
          }]
        }),
      });
      const visionData = await visionRes.json();
      const described = visionData?.choices?.[0]?.message?.content?.trim();
      if (described) finalPrompt = described;
    }

    // Safety: prepend style guidance so DALL-E doesn't get confused
    const safePrompt = finalPrompt.slice(0, 1000);

    const genRes = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'gpt-image-2',
        prompt: safePrompt,
        n: 1,
        size: '1024x1024',
        quality: 'low',
      }),
    });

    const genData = await genRes.json();

    if (!genRes.ok) {
      console.error('[IMAGINE] DALL-E error:', genData);
      await notifyFailure({ route: '/api/imagine', model: 'gpt-image-2', error: genData?.error?.message || JSON.stringify(genData).slice(0, 200), userMessage: finalPrompt, sessionId });
      return res.status(502).json({ error: genData?.error?.message || 'Image generation failed' });
    }

    const b64    = genData?.data?.[0]?.b64_json;
    const revised = genData?.data?.[0]?.revised_prompt;

    if (!b64) return res.status(502).json({ error: 'No image returned from gpt-image-2' });

    const imageUrl = `data:image/png;base64,${b64}`;
    return res.status(200).json({ imageUrl, revisedPrompt: revised, prompt: safePrompt });

  } catch (err) {
    console.error('[IMAGINE] Error:', err);
    await notifyFailure({ route: '/api/imagine', model: 'gpt-image-2', error: err, userMessage: prompt, sessionId });
    return res.status(500).json({ error: 'Internal server error' });
  }
}
