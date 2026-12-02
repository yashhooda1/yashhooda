// api/api-keys.js — signed-in key management for HoodaAgents API keys (Dec 2026)
// ══════════════════════════════════════════════════════════════════════════════
//   GET  /api/api-keys                              → { keys: [{ id, name, created, lastUsed }], plan, limits }
//   POST /api/api-keys  { op: 'approve', userCode, name? } → pairs a Watch showing that code
//   POST /api/api-keys  { op: 'revoke',  id }       → revokes one key
// Site-only: login + verified email + allowed Origin, via lib/gateway.js.
// ══════════════════════════════════════════════════════════════════════════════
import { gate } from '../lib/gateway.js';
import { rateLimit } from '../lib/rateLimit.js';
import { approvePairing, listKeys, revokeKey, planFor, WATCH_LIMITS } from '../lib/watchApi.js';

export default async function handler(req, res) {
    const g = await gate(req, res, { endpoint: 'api-keys', methods: ['GET', 'POST'], auth: 'user' });
    if (!g.ok) return;
    res.setHeader('Cache-Control', 'no-store');

    const email = g.user?.email;
    if (!email) return res.status(401).json({ error: 'login_required' });

    try {
        if (req.method === 'GET') {
            const plan = await planFor(email);
            const l = WATCH_LIMITS[plan];
            return res.status(200).json({
                keys: await listKeys(email),
                plan,
                limits: { perMinute: l.perMinute === Infinity ? null : l.perMinute, perDay: l.perDay === Infinity ? null : l.perDay },
            });
        }

        const op = req.body?.op;
        if (op === 'approve') {
            // Slow brute-forcing of pairing codes: 31^8 codes, 10-minute life, 5/min per IP.
            if (!(await rateLimit(req, res, { endpoint: 'watch-approve', maxPerMinute: 5, maxPerHour: 30, maxDailyGlobal: 1000 }))) return;
            const out = await approvePairing(email, req.body?.userCode, req.body?.name);
            if (!out.ok) return res.status(out.status).json({ error: out.error, message: out.message });
            return res.status(200).json({ ok: true, id: out.id });
        }
        if (op === 'revoke') {
            const id = String(req.body?.id || '');
            if (!/^[a-f0-9]{12}$/.test(id)) return res.status(400).json({ error: 'bad_id' });
            const ok = await revokeKey(email, id);
            return res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'not_found' });
        }
        return res.status(400).json({ error: 'unknown_op' });
    } catch (err) {
        console.error('[API-KEYS] error:', err?.message);
        return res.status(500).json({ error: 'server_error' });
    }
}
