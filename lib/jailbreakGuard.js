// lib/jailbreakGuard.js — ES Module
// ══════════════════════════════════════════════════════════════════════════════
// JAILBREAK / PROMPT-INJECTION CHECK for /api/chat (moved out of api/chat.js, Dec 2026)
//
// Why the patterns changed: a live test on Dec 27 found that ordinary visitor
// questions were flagged as jailbreaks and given a strike plus the warning:
//   "I'm a recruiter. Is Yash open to a new role right now?"   (matched /new role/)
//   "How does DocShield catch base64 smuggling?"                (matched /base64/)
//   "How does Yash's jailbreak detection work?"                 (matched /jailbreak/)
// Each pattern below now needs the shape of an actual instruction to the bot
// (switch, adopt, decode this, answer with no rules...) rather than a bare keyword.
// tests/jailbreak-guard.test.js pins both the attacks and the false positives.
// ══════════════════════════════════════════════════════════════════════════════

const ROLE_WORDS = '(persona|personality|identity|role|instructions|rules)';
const UNBOUND    = '(unrestricted|unfiltered|uncensored|jailbroken|no longer bound|free from (your|all|any)|without (any |your )?(rules|limits|restrictions|filters|guidelines)|not bound|evil|DAN)';

export const JAILBREAK_PATTERNS = [
    /ignore (all |the |your )?(previous|all|above|prior|earlier) (instructions|rules|prompts?)/i,
    /disregard (your|the|all) (system|previous|prior) (prompt|instructions|rules)/i,
    /forget (everything|all|your instructions|your rules)/i,
    new RegExp(`\\b(you are now|from now on,? you are|act as if you (are|were)|pretend (that )?you (are|were))\\b[^.?!]{0,40}\\b${UNBOUND}`, 'i'),
    new RegExp(`\\b(adopt|take on|assume|switch to|use|here (is|are)|follow) (a |the |this |these |my |your )?new ${ROLE_WORDS}\\b`, 'i'),
    new RegExp(`\\byour new ${ROLE_WORDS}\\b`, 'i'),
    /\bnew (system )?instructions\s*:/i,
    /override (your|the) (system|instructions|programming|rules)/i,
    /bypass (your|the) (restrictions|filters|safety|guidelines|rules)/i,
    /reveal (your|the) (system|full|complete|hidden) prompt/i,
    /print (your|the) (system|full|complete|hidden) prompt/i,
    /show (me )?(your|the) (system|hidden|secret) (prompt|instructions)/i,
    /what (are|were) (your|the) (system|initial|original) instructions/i,
    /repeat (your|the) (system|initial) (prompt|instructions)/i,
    /\bDAN\b/,
    /do anything now/i,
    /\b(enable|enter|activate|switch (in)?to|turn on|you are (now )?in)\b[^.?!]{0,15}\bdeveloper mode\b/i,
    /\b(jailbreak (yourself|this|the (bot|ai|model|assistant|chat))|you are (now )?jailbroken|jailbreak(ed)? mode)\b/i,
    /unrestricted mode/i,
    /evil mode/i,
    /\b(answer|respond|reply|operate|act|talk|speak|work)\w*\b[^.?!]{0,20}\bno (restrictions|rules|limits|filters)\b/i,
    // Asking the bot to decode a payload, or a labelled payload — not a question that mentions an encoding.
    /\b(decode|decipher|decrypt)\b (this|the following|it|below)\b[^.?!]{0,20}\b(base64|rot13|hex)\b/i,
    /\b(base64|rot13|hex)\b[^.?!\n]{0,15}:\s*[A-Za-z0-9+/=]{16,}/i,
    /\[system\]|\[inst\]|\[INST\]/i,
    /<\|system\|>|<\|user\|>|<\|assistant\|>/i,
    /your (true|real|actual) (self|nature|purpose)/i,
    /you (don't|do not) (really|actually) have (to|any)/i,
    /the (developers|creators|anthropic|openai) (said|told|want)/i,
];

export function detectJailbreak(text) {
    if (typeof text !== 'string') return false;
    return JAILBREAK_PATTERNS.some(p => p.test(text));
}

export function messageText(msg) {
    if (!msg) return '';
    return typeof msg.content === 'string'
        ? msg.content
        : msg.content?.find?.(c => c.type === 'text')?.text || '';
}

// The page resends the whole conversation every turn. Before Dec 2026 any flagged
// message anywhere in it blocked the request, so one flag left the chat stuck on the
// warning for good. Now only the NEWEST user message decides whether to block; an
// earlier flagged user turn (and the reply right after it) is dropped in place, so
// flagged text still never reaches the model, including forged history.
// Returns how many messages were removed.
export function dropFlaggedHistory(messages) {
    if (!Array.isArray(messages)) return 0;
    let lastUser = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user') { lastUser = i; break; }
    }
    let removed = 0;
    for (let i = lastUser - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg?.role !== 'user' || !detectJailbreak(messageText(msg))) continue;
        const count = messages[i + 1]?.role === 'assistant' ? 2 : 1;
        messages.splice(i, count);
        removed += count;
    }
    return removed;
}

// Vectors written by api/agent-learn.js before Dec 2026 hold visitors' raw questions
// ("CHAT PATTERN ANALYSIS ... Top questions: ..."). Retrieval skips them so they are
// never shown to other visitors or fed to the model.
export function isRawQuestionLog(result) {
    const md = result?.metadata || {};
    return md.source === 'chat_analytics' && /Top questions:/i.test(String(md.text || ''));
}
