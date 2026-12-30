// lib/alerts.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// ALERTS TO YASH (Dec 28, 2026)
// Flagged HoodaAgents content, sign-ups, payments and failures reach him by:
//   • email  — Resend (already used for sign-up and reset mail)
//   • push   — ntfy (free iPhone app; the site already pushed failures there)
//   • text   — Twilio if he sets it up, or an email-to-text address
//
// Nothing personal is in the code. Set these in Vercel:
//   ALERT_EMAIL        where alert and digest emails go
//   ALERT_FROM         optional sender, default 'HoodaAgents Alerts <noreply@yashhooda.ai>'
//   NTFY_TOPIC         a long random topic name; push is off without it
//   NTFY_SERVER        optional, default https://ntfy.sh
//   NTFY_TOKEN         optional access token for a protected topic
//   PUSH_EVENTS        which events push: 'moderation,signup,billing,failure' (default), 'all' or 'none'
//   ALERT_PHONE        his number in +1XXXXXXXXXX form, for Twilio texts
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM   Twilio texts (paid; off until all set)
//   ALERT_SMS_EMAIL    alternative to Twilio: a carrier email-to-text address
//   ALERT_MAX_PER_HOUR immediate flag alerts per hour before the rest wait for the digest (default 6)
//   ALERT_DIGEST       'daily' (default) or 'off'
//
// Push and text carry no chat text, email address or IP: ntfy.sh topics are readable
// by anyone who knows the name, and texts sit on the phone's lock screen. The full
// details go only to email.
// ══════════════════════════════════════════════════════════════════════════════

const IMMEDIATE_SEVERITIES = new Set(['zero_tolerance', 'high']);
const CSAM_CATEGORIES      = new Set(['csam']);
const DEDUPE_SECONDS       = 30 * 60;
const EVENTS_KEY           = 'mod:events';   // last 500 flags, for review
const PENDING_KEY          = 'mod:pending';  // flags since the last digest

// ── Redis (lazy, so tests and Redis-less runs don't need it) ─────────────────
let _redis;
async function getRedis() {
    if (_redis !== undefined) return _redis;
    if (!process.env.UPSTASH_REDIS_REST_URL) return (_redis = null);
    try {
        const { Redis } = await import('@upstash/redis');
        _redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
    } catch (e) {
        console.warn('[ALERTS] Redis unavailable:', e.message);
        _redis = null;
    }
    return _redis;
}
export function _setRedisForTests(r) { _redis = r; }

// ── Senders (never throw) ─────────────────────────────────────────────────────
let _fetch = (...a) => fetch(...a);
export function _setFetchForTests(f) { _fetch = f; }

export async function sendEmail({ subject, text, to = process.env.ALERT_EMAIL, from }) {
    const key = process.env.RESEND_API_KEY;
    if (!key || !to) return false;
    try {
        const r = await _fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                from: from || process.env.ALERT_FROM || 'HoodaAgents Alerts <noreply@yashhooda.ai>',
                to, subject, text,
            }),
        });
        if (!r.ok) console.error('[ALERTS] Email rejected:', r.status, (await r.text()).slice(0, 200));
        return r.ok;
    } catch (e) {
        console.error('[ALERTS] Email failed:', e.message);
        return false;
    }
}

const latin1 = s => String(s || '').replace(/[^\x00-\xFF]/g, '?');

export async function sendPush({ title, body, priority = 'default', tags = '' }) {
    const topic = process.env.NTFY_TOPIC;
    if (!topic) return false;
    const server = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
    const headers = { Title: latin1(title), Priority: priority };
    if (tags) headers.Tags = tags;
    if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
    try {
        const r = await _fetch(`${server}/${encodeURIComponent(topic)}`, { method: 'POST', headers, body: latin1(body) });
        if (!r.ok) console.error('[ALERTS] Push rejected:', r.status);
        return r.ok;
    } catch (e) {
        console.error('[ALERTS] Push failed:', e.message);
        return false;
    }
}

export async function sendSms(text) {
    const body = String(text || '').slice(0, 300);
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: tok, TWILIO_FROM: from, ALERT_PHONE: to, ALERT_SMS_EMAIL: gateway } = process.env;
    if (sid && tok && from && to) {
        try {
            const r = await _fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${Buffer.from(`${sid}:${tok}`).toString('base64')}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({ To: to, From: from, Body: body }).toString(),
            });
            if (!r.ok) console.error('[ALERTS] Text rejected:', r.status, (await r.text()).slice(0, 200));
            return r.ok;
        } catch (e) {
            console.error('[ALERTS] Text failed:', e.message);
            return false;
        }
    }
    if (gateway) return sendEmail({ to: gateway, subject: 'HoodaAgents', text: body });
    return false;
}

// ── Site events → iPhone push ─────────────────────────────────────────────────
export function pushEnabled(kind, env = process.env) {
    const list = String(env.PUSH_EVENTS || 'moderation,signup,billing,failure').toLowerCase();
    if (list === 'none') return false;
    if (list === 'all') return true;
    return list.split(',').map(s => s.trim()).includes(kind);
}

// kind: 'signup' | 'billing' | 'failure' | 'moderation' | anything else for PUSH_EVENTS=all
export async function notifyEvent({ kind, title, body = '', priority = 'default', tags = '' }) {
    if (!pushEnabled(kind)) return false;
    return sendPush({ title, body, priority, tags });
}

// ── Flags ─────────────────────────────────────────────────────────────────────
export function safeExcerpt(category, text, max = 200) {
    if (CSAM_CATEGORIES.has(category)) return '[withheld: zero-tolerance category]';
    const flat = String(text || '').replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

const centralTime = iso => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }) + ' Central';
const who = ev => ev.identity ? `${ev.identity.type === 'email' ? 'account' : 'IP'} ${ev.identity.value}` : 'unknown';
const dirLabel = ev => ev.direction === 'output' ? 'model reply' : 'visitor message';

export function buildAlertEmail(ev) {
    const lines = [
        `Category:   ${ev.category}`,
        `Severity:   ${ev.severity}`,
        `Where:      ${ev.surface} (${dirLabel(ev)})${ev.model ? `, model ${ev.model}` : ''}`,
        `Action:     ${ev.action}`,
        `Who:        ${who(ev)}`,
        `When:       ${centralTime(ev.ts)}`,
        `Caught by:  ${ev.source}`,
        `Excerpt:    ${ev.excerpt || '(none)'}`,
    ];
    if (ev.category === 'csam') {
        lines.push('', 'Content sexualizing minors must be reported to NCMEC\'s CyberTipline (https://report.cybertip.org). The site does not file that report for you.');
    }
    if (ev.category === 'self_harm') {
        lines.push('', 'This visitor may be at risk. They were not blocked or struck.');
    }
    return { subject: `[HoodaAgents] ${ev.severity} flag: ${ev.category} on ${ev.surface}`, text: lines.join('\n') };
}

export function buildDigest(events) {
    const byCat = {};
    for (const e of events) byCat[e.category] = (byCat[e.category] || 0) + 1;
    const counts = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => `  ${c}: ${n}`);
    const shown = events.slice(0, 50).map(e =>
        `- ${centralTime(e.ts)} | ${e.severity} ${e.category} | ${e.surface} ${dirLabel(e)} | ${who(e)} | ${e.action}${e.alerted ? ' | alerted' : ''}\n    ${e.excerpt || '(none)'}`);
    const more = events.length > 50 ? [`…and ${events.length - 50} more (GET /api/moderation-digest?view=recent as admin).`] : [];
    return {
        subject: `[HoodaAgents] Daily moderation digest: ${events.length} flag${events.length === 1 ? '' : 's'}`,
        text: [`${events.length} flag${events.length === 1 ? '' : 's'} since the last digest.`, '', 'By category:', ...counts, '', ...shown, ...more].join('\n'),
    };
}

// 'immediate' or 'digest'. Immediate needs severity high or worse, no alert for the
// same person and category in the last 30 min, and the hourly cap not reached
// (zero-tolerance skips the cap).
export async function routeAlert(ev, redis, env = process.env) {
    if (!IMMEDIATE_SEVERITIES.has(ev.severity)) return 'digest';
    if (!redis) return 'immediate';
    try {
        const idKey = ev.identity ? `${ev.identity.type}:${ev.identity.value}` : 'unknown';
        const fresh = await redis.set(`alert:dedupe:${idKey}:${ev.category}:${ev.direction}`, '1', { nx: true, ex: DEDUPE_SECONDS });
        if (!fresh) return 'digest';
        if (ev.severity === 'zero_tolerance') return 'immediate';
        const hourKey = `alert:count:${new Date(ev.ts).toISOString().slice(0, 13)}`;
        const n = await redis.incr(hourKey);
        if (n === 1) await redis.expire(hourKey, 3600);
        return n <= (Number(env.ALERT_MAX_PER_HOUR) || 6) ? 'immediate' : 'digest';
    } catch {
        return 'immediate';
    }
}

// Records a flag and tells Yash. Never throws; admin traffic never reaches this.
// fields: { surface, direction, category, severity, source, action, identity, excerpt, model }
export async function reportFlag(fields) {
    try {
        const ts = new Date().toISOString();
        const ev = {
            id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            ts,
            surface:   fields.surface || 'unknown',
            direction: fields.direction || 'input',
            category:  fields.category || 'other',
            severity:  fields.severity || 'standard',
            source:    fields.source || 'ai',
            action:    fields.action || 'logged',
            identity:  fields.identity || null,
            model:     fields.model || null,
            excerpt:   safeExcerpt(fields.category, fields.excerpt),
        };
        const redis = await getRedis();
        const route = await routeAlert(ev, redis);
        ev.alerted = route === 'immediate';

        if (redis) {
            const json = JSON.stringify(ev);
            await Promise.allSettled([
                redis.lpush(EVENTS_KEY, json).then(() => redis.ltrim(EVENTS_KEY, 0, 499)),
                redis.lpush(PENDING_KEY, json).then(() => redis.ltrim(PENDING_KEY, 0, 999)),
            ]);
        }

        if (ev.alerted) {
            const short = `HoodaAgents: ${ev.severity} flag (${ev.category}) in ${ev.surface}, ${ev.action}. Details in your email.`;
            await Promise.allSettled([
                sendEmail(buildAlertEmail(ev)),
                notifyEvent({ kind: 'moderation', title: `HoodaAgents flag: ${ev.category}`, body: short, priority: ev.severity === 'zero_tolerance' ? 'urgent' : 'high', tags: 'rotating_light' }),
                sendSms(short),
            ]);
        }
        console.warn(`[MODERATION] ${ev.direction} flag category=${ev.category === 'csam' ? '[redacted-zero-tolerance]' : ev.category} severity=${ev.severity} surface=${ev.surface} source=${ev.source} action=${ev.action} alerted=${ev.alerted}`);
        return ev;
    } catch (e) {
        console.error('[ALERTS] reportFlag failed:', e.message);
        return null;
    }
}

// Sends the digest of everything flagged since the last one. Used by /api/moderation-digest.
export async function runDigest(env = process.env) {
    const redis = await getRedis();
    if (!redis) return { sent: false, count: 0, reason: 'no_redis' };
    const sendingKey = `${PENDING_KEY}:sending`;
    try { await redis.rename(PENDING_KEY, sendingKey); } catch { return { sent: false, count: 0 }; }
    const raw = await redis.lrange(sendingKey, 0, -1);
    await redis.del(sendingKey);
    const events = raw.map(r => (typeof r === 'string' ? JSON.parse(r) : r)).filter(Boolean);
    if (!events.length || env.ALERT_DIGEST === 'off') return { sent: false, count: events.length };
    const ok = await sendEmail(buildDigest(events));
    await notifyEvent({ kind: 'moderation', title: 'HoodaAgents daily digest', body: `${events.length} flag${events.length === 1 ? '' : 's'} since yesterday. Details in your email.` });
    return { sent: ok, count: events.length };
}

export async function recentFlags(limit = 100) {
    const redis = await getRedis();
    if (!redis) return [];
    const raw = await redis.lrange(EVENTS_KEY, 0, Math.max(0, Math.min(limit, 500) - 1));
    return raw.map(r => (typeof r === 'string' ? JSON.parse(r) : r));
}
