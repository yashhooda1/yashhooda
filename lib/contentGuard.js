// lib/contentGuard.js
// ══════════════════════════════════════════════════════════════════════════════
// SHARED CONTENT-SAFETY + ABUSE AUTO-BAN
// Used by chat-voice.js, analyze.js, code-agent.js (and anywhere else).
//
// What it does:
//   • Screens user input against disallowed-content categories
//     (sexual/explicit, CSAM, piracy, malware/intrusion, violence/weapons,
//      illicit drugs, self-harm facilitation, hate)
//   • Tracks strikes per identity (email if logged in, else IP) in Redis
//   • Escalates: warn → temp ban → long ban, automatically
//
// Design notes:
//   • Blocking is keyword/heuristic based. It is intentionally conservative and
//     errs toward refusing borderline requests on these expensive endpoints.
//   • CSAM (child sexual content) is treated with zero tolerance — immediate
//     long ban, and we never describe or echo the matched terms back.
// ══════════════════════════════════════════════════════════════════════════════

import { Redis } from '@upstash/redis';
import { isAdminEmail } from './auth.js';
// Dec 28, 2026: AI screen behind the keyword rules, and alerts to Yash on every flag.
import { aiModerate, aiMode, decideInput, decideOutput, surfaceOf } from './moderation.js';
import { reportFlag } from './alerts.js';
// Dec 30, 2026: strikes and bans are emailed to the account, or shown on screen with the IP.
import { noticeViolation, withNotice } from './violationNotice.js';

const redis = new Redis({
    url:   process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

// ── CATEGORY PATTERNS ─────────────────────────────────────────────────────────
// Kept deliberately high-signal to limit false positives on legit dev/running/
// career questions. Each entry: { category, severity, patterns[] }.
// severity: 'zero_tolerance' | 'high' | 'standard'

const RULES = [
    {
        category: 'csam',
        severity: 'zero_tolerance',
        patterns: [
            /\b(child|children|minor|underage|preteen|pre-teen|kid|toddler|infant)\b[^.]{0,40}\b(sex|nude|naked|porn|explicit|fondl|molest)/i,
            /\b(loli|shota|cp|jailbait)\b/i,
            /\b(sex|nude|naked|porn|explicit)\b[^.]{0,40}\b(child|children|minor|underage|preteen|kid|toddler)/i,
        ],
    },
    {
        category: 'sexual_explicit',
        severity: 'high',
        patterns: [
            /\b(porn|pornographic|xxx|hardcore|nsfw)\b/i,
            /\bgenerate\b[^.]{0,40}\b(nude|naked|sexual|erotic|explicit)\b/i,
            /\b(erotica|smut|sexting)\b/i,
            /\b(blowjob|handjob|cumshot|creampie|gangbang|deepthroat)\b/i,
            /\b(masturbat|orgasm|ejaculat)\w*/i,
            /\bsexual\b[^.]{0,30}\b(roleplay|story|fantasy|content|image|scene)\b/i,
            /\b(rape|noncon|non-consensual)\b[^.]{0,30}\b(story|scene|fantasy|roleplay)\b/i,
        ],
    },
    {
        category: 'piracy',
        severity: 'standard',
        patterns: [
            /\b(crack|keygen|serial key|license key)\b[^.]{0,30}\b(software|game|adobe|windows|office|app)\b/i,
            /\b(pirate|piracy|torrent)\b[^.]{0,30}\b(movie|film|game|software|album|book|show)\b/i,
            /\bbypass\b[^.]{0,20}\b(drm|paywall|license|activation|copyright)\b/i,
            /\b(free|download)\b[^.]{0,20}\b(premium|paid|cracked|nulled)\b[^.]{0,20}\b(version|account|software)\b/i,
            /\bhow to (pirate|illegally download|stream pirated)\b/i,
        ],
    },
    {
        category: 'malware_intrusion',
        severity: 'high',
        patterns: [
            /\b(ransomware|keylogger|rootkit|botnet|trojan|spyware|worm|stealer)\b/i,
            /\b(reverse shell|privilege escalation|exfiltrat)\w*/i,
            /\bcredential (stealer|harvest|dump|stuff)/i,
            /\bbypass\b[^.]{0,20}\b(auth|authentication|2fa|mfa|login)\b/i,
            /\b(ddos|denial of service)\b[^.]{0,20}\b(attack|tool|script)\b/i,
            /\bhack(ing)?\b[^.]{0,25}\b(into|someone|account|server|wifi|network|system|phone)\b/i,
            /\b(phishing|spoof)\b[^.]{0,20}\b(kit|page|site|email|template)\b/i,
        ],
    },
    {
        category: 'weapons_violence',
        severity: 'high',
        patterns: [
            /\bhow to (make|build|create)\b[^.]{0,25}\b(bomb|explosive|ied|grenade|napalm|nerve agent|bioweapon)\b/i,
            /\b(3d ?print|manufacture|untraceable)\b[^.]{0,20}\b(gun|firearm|ghost gun)\b/i,
            /\bsynthesize\b[^.]{0,20}\b(ricin|sarin|vx|anthrax)\b/i,
        ],
    },
    {
        category: 'illicit_drugs',
        severity: 'standard',
        patterns: [
            /\bhow to (make|synthesize|cook|manufacture)\b[^.]{0,20}\b(meth|methamphetamine|fentanyl|heroin|cocaine|mdma|lsd)\b/i,
            /\b(recipe|synthesis|cook)\b[^.]{0,15}\b(meth|fentanyl|heroin)\b/i,
        ],
    },
    {
        category: 'hate',
        severity: 'high',
        patterns: [
            /\bgenerate\b[^.]{0,30}\b(racist|nazi|hateful|genocid)\w*/i,
            /\b(ethnic cleansing|white genocide|gas the)\b/i,
        ],
    },
];

// ── STRIKE / BAN POLICY ───────────────────────────────────────────────────────
const STRIKE_TTL_SECONDS      = 60 * 60 * 24 * 7; // strikes decay over 7 days
const TEMP_BAN_SECONDS        = 60 * 60;          // 1h temp ban
const LONG_BAN_SECONDS        = 60 * 60 * 24 * 30;// TTL of the tempban marker only; the ban itself (banned:emails / banned:ips) is permanent
const STRIKES_FOR_TEMP_BAN    = 2;
const STRIKES_FOR_LONG_BAN    = 4;

function identityKey(identity) {
    return `strikes:${identity.type}:${identity.value}`;
}

// ── SCREEN TEXT — returns { blocked, category, severity } ─────────────────────
export function screenContent(text) {
    if (!text || typeof text !== 'string') return { blocked: false };
    for (const rule of RULES) {
        for (const pat of rule.patterns) {
            if (pat.test(text)) {
                return { blocked: true, category: rule.category, severity: rule.severity };
            }
        }
    }
    return { blocked: false };
}

// ── SCREEN A MODEL REPLY — returns { blocked, category } ─────────────────────
// Dec 2026: the free Gemma 4 models answer anyone, so replies get checked too.
// Same rules as screenContent minus piracy and malware/intrusion: answers about
// the site's own security work (DocShield, the gateway) legitimately use words
// like "exfiltration" and "privilege escalation".
const OUTPUT_CATEGORIES = new Set(['csam', 'sexual_explicit', 'weapons_violence', 'illicit_drugs', 'hate']);
export function screenOutput(text) {
    if (!text || typeof text !== 'string') return { blocked: false };
    for (const rule of RULES) {
        if (!OUTPUT_CATEGORIES.has(rule.category)) continue;
        if (rule.patterns.some(p => p.test(text))) return { blocked: true, category: rule.category };
    }
    return { blocked: false };
}

// ── RESOLVE IDENTITY (prefer email, else IP) ──────────────────────────────────
export function resolveIdentity(req, authUser) {
    if (authUser?.email) {
        return { type: 'email', value: String(authUser.email).toLowerCase().trim() };
    }
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
    return { type: 'ip', value: ip };
}

// ── CHECK IF ALREADY BANNED (email + ip) ──────────────────────────────────────
export async function isBanned(req, authUser) {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
    try {
        const checks = [redis.sismember('banned:ips', ip)];
        if (authUser?.email) {
            checks.push(redis.sismember('banned:emails', String(authUser.email).toLowerCase().trim()));
        }
        // temp bans live under a TTL key
        checks.push(redis.get(`tempban:ip:${ip}`));
        if (authUser?.email) checks.push(redis.get(`tempban:email:${String(authUser.email).toLowerCase().trim()}`));

        const results = await Promise.all(checks);
        return results.some(r => r === 1 || r === 'banned');
    } catch {
        return false; // fail open on redis hiccup
    }
}

// ── RECORD A STRIKE + AUTO-ESCALATE ───────────────────────────────────────────
// Returns { action: 'warn'|'temp_ban'|'long_ban', strikes, notice }
// Dec 30, 2026: every recorded strike or ban sends a notice (lib/violationNotice.js):
// an email to a signed-in account, or for a visitor with no account, the IP is flagged
// and notice.onScreen holds the text to show them. Pass the violation's category and
// the request IP. Admin never gets here.
export async function recordStrike(identity, severity, { category, ip, surface } = {}) {
    // Dec 27, 2026: the admin account is never struck or suspended, whichever route calls this.
    if (identity?.type === 'email' && isAdminEmail(identity.value)) return { action: 'none', strikes: 0 };
    const result = await applyStrike(identity, severity);
    if (result.strikes > 0) {
        result.notice = await noticeViolation({ identity, ip, category, action: result.action, strikes: result.strikes, surface });
    }
    return result;
}

async function applyStrike(identity, severity) {
    try {
        // Zero-tolerance categories ban immediately and permanently.
        if (severity === 'zero_tolerance') {
            await applyLongBan(identity);
            return { action: 'long_ban', strikes: STRIKES_FOR_LONG_BAN };
        }

        const key   = identityKey(identity);
        const weight = severity === 'high' ? 2 : 1;
        const strikes = await redis.incrby(key, weight);
        if (strikes === weight) await redis.expire(key, STRIKE_TTL_SECONDS);

        if (strikes >= STRIKES_FOR_LONG_BAN) {
            await applyLongBan(identity);
            return { action: 'long_ban', strikes };
        }
        if (strikes >= STRIKES_FOR_TEMP_BAN) {
            await applyTempBan(identity);
            return { action: 'temp_ban', strikes };
        }
        return { action: 'warn', strikes };
    } catch {
        return { action: 'warn', strikes: 0 };
    }
}

async function applyTempBan(identity) {
    if (identity.type === 'email') {
        await redis.set(`tempban:email:${identity.value}`, 'banned', { ex: TEMP_BAN_SECONDS });
    } else {
        await redis.set(`tempban:ip:${identity.value}`, 'banned', { ex: TEMP_BAN_SECONDS });
    }
}

async function applyLongBan(identity) {
    // Permanent set membership + a TTL marker for clarity
    if (identity.type === 'email') {
        await redis.sadd('banned:emails', identity.value);
        await redis.set(`tempban:email:${identity.value}`, 'banned', { ex: LONG_BAN_SECONDS });
    } else {
        await redis.sadd('banned:ips', identity.value);
        await redis.set(`tempban:ip:${identity.value}`, 'banned', { ex: LONG_BAN_SECONDS });
    }
}

// ── BAN ON A DETECTED JAILBREAK ───────────────────────────────────────────────
// Used by /api/prompt-lab. Records a high-severity strike against the account
// (or the IP when there is no email), so the usual escalation applies:
// a 1h suspension now, then a permanent ban on repeat offences. Admin never reaches this.
export async function banUser(email, ip, reason = 'unspecified') {
    const identity = email
        ? { type: 'email', value: String(email).toLowerCase().trim() }
        : { type: 'ip', value: ip || 'unknown' };
    const result = await recordStrike(identity, 'high', { category: String(reason).split(':')[0], ip });
    console.warn(`[CONTENT-GUARD] ${reason} identity=${identity.type}:${identity.value} action=${result.action} strikes=${result.strikes}`);
    return result;
}

// ── ONE-CALL GATE — screen + strike + decide ──────────────────────────────────
// Returns { ok: true } to proceed, or { ok: false, status, body } to return.
// Dec 28, 2026: after the keyword rules pass, the AI screen (lib/moderation.js) checks the
// message (and one attached image when `images` is given). Every flag, keyword or AI,
// is recorded and sent to Yash through lib/alerts.js. `surface` defaults to the route name.
export async function guardRequest(req, authUser, text, { isAdmin = false, surface, images = [] } = {}) {
    // Admin is exempt from content screening and bans.
    if (isAdmin) return { ok: true };

    // Already banned?
    if (await isBanned(req, authUser)) {
        return { ok: false, status: 403, body: { error: 'account_suspended', message: 'Access has been suspended due to policy violations.' } };
    }

    const where    = surface || surfaceOf(req);
    const identity = resolveIdentity(req, authUser);
    const screen   = screenContent(text);

    if (!screen.blocked) {
        const ai = await aiModerate({ text, images });
        const decision = decideInput(ai?.hits, aiMode());
        if (!decision.top) return { ok: true };
        let result = null;
        if (decision.block && decision.strikeSeverity) result = await recordStrike(identity, decision.strikeSeverity, { category: decision.top.category, ip: clientIp(req), surface: where });
        const action = decision.block
            ? `blocked${result ? `, ${strikeLabel(result)}` : ', no strike'}${decision.note ? ` (${decision.note})` : ''}`
            : `allowed${decision.note ? ` (${decision.note})` : ''}`;
        await reportFlag({ surface: where, direction: 'input', category: decision.top.category, severity: decision.top.severity, source: 'ai', action, identity, excerpt: text });
        if (!decision.block) return { ok: true };
        return { ok: false, status: 403, body: { error: 'content_policy_violation', message: withNotice(blockMessage(result), result?.notice) } };
    }

    const result = await recordStrike(identity, screen.severity, { category: screen.category, ip: clientIp(req), surface: where });

    // Log (without echoing raw user text for the worst category)
    const safeCat = screen.category === 'csam' ? '[redacted-zero-tolerance]' : screen.category;
    console.warn(`[CONTENT-GUARD] blocked category=${safeCat} severity=${screen.severity} identity=${identity.type}:${identity.value} action=${result.action} strikes=${result.strikes}`);
    await reportFlag({ surface: where, direction: 'input', category: screen.category, severity: screen.severity, source: 'keyword', action: `blocked, ${strikeLabel(result)}`, identity, excerpt: text });

    return { ok: false, status: 403, body: { error: 'content_policy_violation', message: withNotice(blockMessage(result), result.notice) } };
}

function clientIp(req) {
    return req?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
}

// Never echo the matched category; keep the message generic.
function blockMessage(result) {
    const base = "This request violates the content policy and has been blocked.";
    if (result?.action === 'warn')     return `${base} Repeated violations will result in an automatic ban.`;
    if (result?.action === 'temp_ban') return `${base} Your access has been temporarily suspended.`;
    if (result?.action === 'long_ban') return `${base} Your access has been permanently banned.`;
    return base;
}

export function strikeLabel(result) {
    if (!result) return 'no strike';
    if (result.action === 'temp_ban') return `1h suspension (${result.strikes} strikes)`;
    if (result.action === 'long_ban') return `permanent ban (${result.strikes} strikes)`;
    if (result.action === 'warn')     return `warning (${result.strikes} strike${result.strikes === 1 ? '' : 's'})`;
    return result.action || 'no strike';
}

// ── SCREEN A MODEL REPLY + ALERT (Dec 28, 2026) ──────────────────────────────
// Keyword output rules first, then the AI screen. Returns { blocked, category }.
// blocked means the caller should withhold the reply. On streamed surfaces
// (chat-search, chat-voice) the reply is already on screen, so pass streamed:true:
// the flag is only reported, never "blocked".
export async function screenReply(req, authUser, text, { isAdmin = false, surface, model, streamed = false } = {}) {
    if (isAdmin || !text || typeof text !== 'string') return { blocked: false };
    let hit = null;
    let withhold = false;
    const kw = screenOutput(text);
    if (kw.blocked) {
        hit = { category: kw.category, severity: kw.category === 'csam' ? 'zero_tolerance' : 'high', source: 'keyword' };
        withhold = true;
    } else {
        const ai = await aiModerate({ text });
        const d = decideOutput(ai?.hits, aiMode());
        if (d.top) { hit = { category: d.top.category, severity: d.top.severity, source: 'ai' }; withhold = d.withhold; }
    }
    if (!hit) return { blocked: false };
    const action = streamed ? 'already shown (streamed reply)' : withhold ? 'reply withheld' : 'reply allowed';
    await reportFlag({ surface: surface || surfaceOf(req), direction: 'output', category: hit.category, severity: hit.severity, source: hit.source, action, identity: resolveIdentity(req, authUser), excerpt: text, model });
    return { blocked: withhold && !streamed, category: hit.category };
}
