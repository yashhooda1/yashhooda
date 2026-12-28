// api/moderation-digest.js
// ══════════════════════════════════════════════════════════════════════════════
// HOODAAGENTS MODERATION DIGEST (Dec 28, 2026)
//   GET by Vercel Cron (Authorization: Bearer $CRON_SECRET), daily at 13:00 UTC
//   (7 AM Central in winter, 8 AM in summer): emails Yash every flag since the
//   last digest, then clears that list. Sends nothing on a day with no flags.
//   GET ?view=recent as admin: the last 100 flags as JSON.
// ══════════════════════════════════════════════════════════════════════════════

import { getAuthUser, isAdminRequest } from '../lib/auth.js';
import { runDigest, recentFlags } from '../lib/alerts.js';

export default async function handler(req, res) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    res.setHeader('Cache-Control', 'no-store');

    const secret = process.env.CRON_SECRET;
    const fromCron = !!secret && req.headers.authorization === `Bearer ${secret}`;
    const isAdmin = !fromCron && isAdminRequest(req, getAuthUser(req));

    if (req.query?.view === 'recent') {
        if (!isAdmin) return res.status(403).json({ error: 'admin_required' });
        const limit = Math.min(500, Math.max(1, parseInt(req.query.limit || '100', 10) || 100));
        return res.status(200).json({ flags: await recentFlags(limit) });
    }

    if (!fromCron && !isAdmin) return res.status(403).json({ error: 'Forbidden.' });
    try {
        const result = await runDigest();
        return res.status(200).json({ ok: true, ...result });
    } catch (e) {
        console.error('[MODERATION-DIGEST] failed:', e.message);
        return res.status(500).json({ error: 'digest_failed' });
    }
}
