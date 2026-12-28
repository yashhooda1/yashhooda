// lib/legal.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// TERMS + PRIVACY AGREEMENT (Dec 28, 2026)
//
// Everyone except the admin must agree to the HoodaAgents Terms of Use and
// Privacy Policy (/hoodaagents/terms, /hoodaagents/privacy) before using it.
//
//   - Signed-in accounts: the agreement is stored per account email in Redis
//     (terms:email:<email> → { version, at, ip }). It is taken at Create Account
//     or, for older accounts, the first time they use HoodaAgents after this.
//   - Signed-out visitors (free Gemma chat): the browser sends the version it
//     agreed to in the X-Terms-Version header, and /api/terms-accept logs the
//     agreement per browser ID (terms:browser:<sessionId>, kept 400 days).
//   - Changing TERMS_VERSION makes everyone agree again. Bump it whenever the
//     terms or privacy policy change in a way people must accept, and update
//     the "Last updated" date on both pages. index.html reads the version from
//     GET /api/terms-accept, so it needs no change.
// ══════════════════════════════════════════════════════════════════════════════

import { Redis } from '@upstash/redis';

export const TERMS_VERSION = '2026-12-28';

const BROWSER_RECORD_TTL = 60 * 60 * 24 * 400;

function legalRedis() {
    if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) return null;
    return new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
}

const normEmail = (e) => String(e).toLowerCase().trim();

export const TERMS_REQUIRED_BODY = {
    error:   'terms_required',
    version: TERMS_VERSION,
    message: 'Please agree to the HoodaAgents Terms of Use and Privacy Policy to continue.',
};

function clientIp(req) {
    return req?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
}

// The version a signed-out browser says it agreed to (header first, then body).
function browserVersion(req) {
    const h = req?.headers?.['x-terms-version'];
    if (typeof h === 'string' && h) return h;
    const b = req?.body?.termsVersion;
    return typeof b === 'string' ? b : null;
}

export async function accountAgreedVersion(email) {
    if (!email) return null;
    const redis = legalRedis();
    if (!redis) return null;
    const raw = await redis.get(`terms:email:${normEmail(email)}`);
    if (!raw) return null;
    const rec = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return rec?.version || null;
}

// null when the request may go ahead; otherwise { status, body } to send back.
// Admin is always exempt. If Redis can't be read the request goes ahead, the same
// way the usage limits fail open, and a warning is logged.
export async function termsCheck(req, authUser, isAdmin) {
    if (isAdmin) return null;
    try {
        if (authUser?.email) {
            const v = await accountAgreedVersion(authUser.email);
            return v === TERMS_VERSION ? null : { status: 403, body: TERMS_REQUIRED_BODY };
        }
        return browserVersion(req) === TERMS_VERSION ? null : { status: 403, body: TERMS_REQUIRED_BODY };
    } catch (err) {
        console.warn('[TERMS] check failed (fail open):', err.message);
        return null;
    }
}

export async function recordAccountAgreement(email, req) {
    const redis = legalRedis();
    if (!redis || !email) return;
    await redis.set(`terms:email:${normEmail(email)}`, JSON.stringify({
        version: TERMS_VERSION, at: new Date().toISOString(), ip: clientIp(req),
    }));
}

export async function recordBrowserAgreement(sessionId, req) {
    const redis = legalRedis();
    if (!redis || !sessionId) return;
    await redis.set(`terms:browser:${String(sessionId).slice(0, 100)}`, JSON.stringify({
        version: TERMS_VERSION, at: new Date().toISOString(), ip: clientIp(req),
    }), { ex: BROWSER_RECORD_TTL });
}
