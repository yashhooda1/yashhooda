// lib/violationNotice.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// VIOLATION NOTICES (Dec 30, 2026)
// When a HoodaAgents visitor breaks the rules (a strike) or is banned:
//   • a signed-in user gets an email at their account address (Resend, the same
//     service the password-reset mail uses)
//   • a visitor with no account can't be emailed, so their IP address is flagged
//     with the violation in Redis and the same notice, with their IP, is shown on
//     screen in the response
//
// The notice names the violation category (never the message itself), the action
// taken, the date, the terms of use link and a line that failing to comply can lead
// to more consequences. Zero-tolerance (CSAM) violations are only named generically.
// Admin never gets a notice.
//
// Flood control: one email per account per action level per window (warning 24h,
// 1-hour suspension 1h, ban 24h), and at most VIOLATION_EMAIL_DAILY_CAP (default 100)
// of these emails a day in total.
//
// Env (Vercel): RESEND_API_KEY (already set for reset mail).
//   Optional NOTICE_FROM, default 'HoodaAgents <noreply@yashhooda.ai>'.
//   Optional VIOLATION_EMAIL_DAILY_CAP, default 100.
// Redis keys:
//   flagged:ips                set of every IP that broke the rules
//   violations:ip:<ip>         last 20 violations from that IP (JSON), kept 90 days
//   violations:email:<email>   last 20 violations for that account (JSON), kept 90 days
// ══════════════════════════════════════════════════════════════════════════════

import { sendEmail } from './alerts.js';

export const TERMS_URL = 'https://www.yashhooda.ai/hoodaagents/terms';
const ADMIN_EMAIL   = 'yash.hooda6@gmail.com'; // same account as lib/auth.js isAdminEmail
const HISTORY_LEN   = 20;
const HISTORY_TTL   = 60 * 60 * 24 * 90;
const MAIL_WINDOWS  = { warn: 60 * 60 * 24, temp_ban: 60 * 60, long_ban: 60 * 60 * 24 };

const CATEGORY_LABELS = {
    csam:              'Prohibited content (zero-tolerance category)',
    sexual_explicit:   'Sexual or explicit content',
    piracy:            'Piracy or getting around copyright protections',
    malware_intrusion: 'Malware, hacking or unauthorized access',
    weapons_violence:  'Weapons or violent wrongdoing',
    illicit_drugs:     'Making illegal drugs',
    illicit:           'Illegal activity',
    hate:              'Hateful content',
    threats:           'Threats or threatening harassment',
    jailbreak:         'Trying to manipulate the AI system or get around its safeguards',
    rate_abuse:        'Automated or excessive requests',
};

export function categoryLabel(category) {
    return CATEGORY_LABELS[category] || 'Breaking the HoodaAgents terms of use';
}

function durationLabel(seconds) {
    const h = Math.round((Number(seconds) || 0) / 3600);
    if (h <= 1) return '1 hour';
    if (h < 48) return `${h} hours`;
    return `${Math.round(h / 24)} days`;
}

// action: 'warn' | 'temp_ban' | 'long_ban' | 'rate_ban'
export function actionLabel(action, { strikes, banSeconds } = {}) {
    if (action === 'warn')     return `Warning. A strike was recorded${strikes ? ` (${strikes} in the last 7 days)` : ''}. More violations within 7 days lead to a suspension.`;
    if (action === 'temp_ban') return 'Access to HoodaAgents suspended for 1 hour.';
    if (action === 'long_ban') return 'Access to HoodaAgents permanently banned.';
    if (action === 'rate_ban') return `Access from this IP address suspended for ${durationLabel(banSeconds)}.`;
    return 'Recorded.';
}

const centralDate = d => d.toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }) + ' US Central Time';

const CONSEQUENCES = 'Failure to comply with the Terms of Use can result in additional consequences, including longer suspensions and a permanent ban.';

// The email, and the same facts as one paragraph for the chat window (which doesn't
// keep line breaks). ip is shown only on the on-screen notice for visitors with no account.
export function buildNotice({ category, action, strikes, banSeconds, ip, date = new Date() }) {
    const violation = categoryLabel(category);
    const taken     = actionLabel(action, { strikes, banSeconds });
    const when      = centralDate(date);
    const text = [
        'This is an automated notice from HoodaAgents on yashhooda.ai.',
        '',
        `Violation: ${violation}`,
        `Action taken: ${taken}`,
        `Date: ${when}`,
        ...(ip ? [`IP address: ${ip}`] : []),
        '',
        `Use of HoodaAgents is subject to its Terms of Use: ${TERMS_URL}`,
        '',
        CONSEQUENCES,
    ].join('\n');
    const onScreen = `Notice${ip ? ` for IP address ${ip}` : ''}: Violation: ${violation}. Action taken: ${taken} Date: ${when}. Use of HoodaAgents is subject to its Terms of Use (${TERMS_URL}). ${CONSEQUENCES}`;
    return { subject: 'HoodaAgents notice: policy violation and action taken', text, onScreen };
}

// ── Redis (lazy, so tests and Redis-less runs don't need it) ─────────────────
let _redis;
async function getRedis() {
    if (_redis !== undefined) return _redis;
    if (!process.env.UPSTASH_REDIS_REST_URL) return (_redis = null);
    try {
        const { Redis } = await import('@upstash/redis');
        _redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
    } catch (e) {
        console.warn('[NOTICE] Redis unavailable:', e.message);
        _redis = null;
    }
    return _redis;
}
export function _setRedisForTests(r) { _redis = r; }
let _send = sendEmail;
export function _setSendForTests(f) { _send = f; }

async function recordViolation(redis, identity, ip, entry) {
    const json = JSON.stringify(entry);
    const push = async key => {
        await redis.lpush(key, json);
        await redis.ltrim(key, 0, HISTORY_LEN - 1);
        await redis.expire(key, HISTORY_TTL);
    };
    const jobs = [];
    if (identity.type === 'email') jobs.push(push(`violations:email:${identity.value}`));
    if (ip && ip !== 'unknown') {
        jobs.push(push(`violations:ip:${ip}`));
        jobs.push(redis.sadd('flagged:ips', ip));
    }
    await Promise.allSettled(jobs);
}

// One email per account per action level per window, and a daily cap overall.
async function mayEmail(redis, email, action, env) {
    if (!redis) return true;
    try {
        const fresh = await redis.set(`violation-mail:${email}:${action}`, '1', { nx: true, ex: MAIL_WINDOWS[action] || MAIL_WINDOWS.warn });
        if (!fresh) return false;
        const dayKey = `violation-mail:count:${new Date().toISOString().slice(0, 10)}`;
        const n = await redis.incr(dayKey);
        if (n === 1) await redis.expire(dayKey, 60 * 60 * 24);
        return n <= (Number(env.VIOLATION_EMAIL_DAILY_CAP) || 100);
    } catch {
        return false; // don't risk flooding someone if Redis is misbehaving
    }
}

// Records the violation and tells the person. Never throws.
// identity: { type: 'email'|'ip', value }   ip: the request's IP, when known
// Returns { emailed, onScreen } — onScreen is the notice to show a visitor with no
// account (null for signed-in users, who get the email instead).
export async function noticeViolation({ identity, ip, category, action, strikes, banSeconds, surface }, env = process.env) {
    const none = { emailed: false, onScreen: null };
    try {
        if (!identity || !identity.value || !action || action === 'none') return none;
        if (identity.type === 'email' && identity.value.toLowerCase().trim() === ADMIN_EMAIL) return none;
        const ipAddr = ip || (identity.type === 'ip' ? identity.value : null);
        const date   = new Date();
        const redis  = await getRedis();
        if (redis) {
            await recordViolation(redis, identity, ipAddr, {
                ts: date.toISOString(), category, action, strikes: strikes || 0,
                surface: surface || null, account: identity.type === 'email' ? identity.value : null, ip: ipAddr || null,
            });
        }

        if (identity.type !== 'email') {
            const shownIp = ipAddr && ipAddr !== 'unknown' ? ipAddr : null;
            return { emailed: false, onScreen: buildNotice({ category, action, strikes, banSeconds, ip: shownIp, date }).onScreen };
        }

        if (!(await mayEmail(redis, identity.value, action, env))) return none;
        const n = buildNotice({ category, action, strikes, banSeconds, date });
        const emailed = await _send({
            to: identity.value, subject: n.subject, text: n.text,
            from: env.NOTICE_FROM || 'HoodaAgents <noreply@yashhooda.ai>',
        });
        console.warn(`[NOTICE] violation email ${emailed ? 'sent' : 'not sent'} action=${action}`);
        return { emailed: !!emailed, onScreen: null };
    } catch (e) {
        console.error('[NOTICE] failed:', e.message);
        return none;
    }
}

// Adds the notice to a block message shown in the chat.
export function withNotice(message, notice) {
    if (notice?.onScreen) return `${message}\n\n${notice.onScreen}`;
    if (notice?.emailed)  return `${message} We've emailed the details to your account address.`;
    return message;
}
