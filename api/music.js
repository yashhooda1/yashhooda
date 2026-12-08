// api/music.js — ES Module (package.json has "type":"module")
//
//   GET /api/music           → SoundPulse gold (public_data_music_gold.json)
//   GET /api/music?view=now  → what's playing right now
//
// The gold file is written by github.com/yashhooda1/soundpulse's hourly
// GitHub Actions run. Like api/co2.js there is no SEED: if the file is
// missing, return 503 and the section shows its "pipeline warming up" state
// instead of numbers that didn't come from the pipeline.
//
// Now playing tries Spotify (currently-playing, then the last recently-played
// track), then Last.fm. Each upstream is optional. The answer is cached in
// Redis for 30s, so a page full of visitors costs Spotify at most two calls a
// minute. Env: SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET / SPOTIFY_REFRESH_TOKEN,
// LASTFM_API_KEY / LASTFM_USER.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Redis } from '@upstash/redis';

const redis = (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
  ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
  : null;

const NOW_KEY = 'music:now:v1';
const SPOTIFY_TOKEN_KEY = 'music:spotify-token:v1';

async function spotifyToken() {
  const { SPOTIFY_CLIENT_ID: id, SPOTIFY_CLIENT_SECRET: secret, SPOTIFY_REFRESH_TOKEN: refresh } = process.env;
  if (!id || !secret || !refresh) return null;
  if (redis) { try { const t = await redis.get(SPOTIFY_TOKEN_KEY); if (t) return t; } catch {} }
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }),
  });
  if (!r.ok) return null;
  const j = await r.json();
  // Access tokens last an hour; cache for 50 minutes.
  if (redis) { try { await redis.set(SPOTIFY_TOKEN_KEY, j.access_token, { ex: 3000 }); } catch {} }
  return j.access_token;
}

function shapeSpotifyTrack(t) {
  if (!t) return null;
  return {
    track: t.name,
    artist: (t.artists || []).map(a => a.name).join(', '),
    album: t.album?.name || null,
    art: t.album?.images?.[1]?.url || t.album?.images?.[0]?.url || null,
    url: t.external_urls?.spotify || null,
    duration_ms: t.duration_ms ?? null,
  };
}

async function fromSpotify() {
  const token = await spotifyToken();
  if (!token) return null;
  const auth = { Authorization: `Bearer ${token}` };
  const cur = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: auth });
  if (cur.status === 200) {
    const j = await cur.json();
    if (j?.item && j.currently_playing_type === 'track') {
      return { source: 'spotify', playing: !!j.is_playing, progress_ms: j.progress_ms ?? null,
               ...shapeSpotifyTrack(j.item), at: new Date().toISOString() };
    }
  }
  const rec = await fetch('https://api.spotify.com/v1/me/player/recently-played?limit=1', { headers: auth });
  if (rec.ok) {
    const j = await rec.json();
    const it = j?.items?.[0];
    if (it) return { source: 'spotify', playing: false, ...shapeSpotifyTrack(it.track), at: it.played_at };
  }
  return null;
}

async function fromLastfm() {
  const { LASTFM_API_KEY: key, LASTFM_USER: user } = process.env;
  if (!key || !user) return null;
  const u = new URL('https://ws.audioscrobbler.com/2.0/');
  u.search = new URLSearchParams({ method: 'user.getrecenttracks', user, api_key: key, format: 'json', limit: '1' });
  const r = await fetch(u);
  if (!r.ok) return null;
  const t = (await r.json())?.recenttracks?.track?.[0];
  if (!t) return null;
  const art = (t.image || []).find(i => i.size === 'large')?.['#text'] || null;
  return {
    source: 'lastfm',
    playing: t['@attr']?.nowplaying === 'true',
    track: t.name,
    artist: t.artist?.['#text'] || t.artist?.name || null,
    album: t.album?.['#text'] || null,
    art: art || null,
    url: t.url || null,
    at: t.date?.uts ? new Date(Number(t.date.uts) * 1000).toISOString() : new Date().toISOString(),
  };
}

async function nowPlaying(res) {
  if (redis) {
    try {
      const hit = await redis.get(NOW_KEY);
      if (hit) { res.setHeader('Cache-Control', 'public, s-maxage=15'); return res.status(200).json(hit); }
    } catch {}
  }
  let out = null;
  for (const src of [fromSpotify, fromLastfm]) {
    try { out = await src(); } catch { out = null; }
    if (out) break;
  }
  if (!out) {
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    return res.status(200).json({ configured: false });
  }
  if (redis) { try { await redis.set(NOW_KEY, out, { ex: 30 }); } catch {} }
  res.setHeader('Cache-Control', 'public, s-maxage=15');
  return res.status(200).json(out);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed' }); return; }

  if (req.query?.view === 'now') return nowPlaying(res);

  try {
    const d = JSON.parse(readFileSync(join(process.cwd(), 'public_data_music_gold.json'), 'utf-8'));
    if (!d || d.schema_version !== 1 || !d.kpis?.total_plays) throw new Error('music gold incomplete');
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=600');
    return res.status(200).json(d);
  } catch {
    res.setHeader('Cache-Control', 'public, s-maxage=300');
    return res.status(503).json({ error: 'music data unavailable' });
  }
}
