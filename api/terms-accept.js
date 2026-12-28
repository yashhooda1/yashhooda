// api/terms-accept.js
// ══════════════════════════════════════════════════════════════════════════════
// TERMS AGREEMENT (Dec 28, 2026) — see lib/legal.js
//   GET  → { version, accepted }   accepted: this account (or admin) has agreed
//   POST { sessionId, version } → records the agreement for the signed-in
//        account, or for this browser when signed out
// ══════════════════════════════════════════════════════════════════════════════

import { getAuthUser, isAdminRequest } from '../lib/auth.js';
import { rateLimit } from '../lib/rateLimit.js';
import {
    TERMS_VERSION, accountAgreedVersion, recordAccountAgreement, recordBrowserAgreement,
} from '../lib/legal.js';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();

    let authUser = null;
    try { authUser = getAuthUser(req); } catch { authUser = null; }
    const isAdmin = isAdminRequest(req, authUser);

    if (req.method === 'GET') {
        let accepted = isAdmin;
        if (!accepted && authUser?.email) {
            try { accepted = (await accountAgreedVersion(authUser.email)) === TERMS_VERSION; }
            catch { accepted = false; }
        }
        return res.status(200).json({ version: TERMS_VERSION, accepted });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const allowed = await rateLimit(req, res, {
        maxPerMinute: 10, maxPerHour: 60, maxDailyGlobal: 5000, endpoint: 'terms-accept',
    });
    if (!allowed) return;

    const { sessionId, version } = req.body || {};
    if (version !== TERMS_VERSION) {
        return res.status(409).json({ error: 'terms_changed', version: TERMS_VERSION, message: 'The terms were updated. Please read and agree again.' });
    }

    try {
        if (authUser?.email) {
            await recordAccountAgreement(authUser.email, req);
        } else {
            if (!sessionId || typeof sessionId !== 'string') {
                return res.status(400).json({ error: 'sessionId is required' });
            }
            await recordBrowserAgreement(sessionId, req);
        }
        return res.status(200).json({ ok: true, version: TERMS_VERSION });
    } catch (err) {
        console.error('[TERMS] record failed:', err.message);
        return res.status(500).json({ error: 'Could not save your agreement. Please try again.' });
    }
}
