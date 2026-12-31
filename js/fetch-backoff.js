// js/fetch-backoff.js — retry a "slow down" answer politely (Dec 31, 2026)
// ══════════════════════════════════════════════════════════════════════════════
// When the server answers 429 (or 503) WITH a short Retry-After, wait that long plus
// an exponential backoff with random jitter, then try again, at most `retries` times.
// The jitter spreads retries out, so many open tabs that hit a limit together don't
// all come back in the same instant (a retry storm).
// Answers with no Retry-After, or one longer than maxWaitSec (hourly/daily caps, bans,
// "free limit reached"), are returned straight away for the page to show.
// Loaded as a plain script (window.fetchWithBackoff); tests import it in Node.
// ══════════════════════════════════════════════════════════════════════════════
(function (root) {
    'use strict';

    // Wait before retry number `attempt` (0-based): the server's Retry-After, plus a random
    // share of baseMs * 2^attempt, capped at capMs.
    function backoffDelayMs(retryAfterSec, attempt, opts) {
        var o = opts || {};
        var base = o.baseMs != null ? o.baseMs : 500;
        var cap = o.capMs != null ? o.capMs : 8000;
        var random = o.random || Math.random;
        var expo = Math.min(cap, base * Math.pow(2, attempt));
        return Math.max(0, retryAfterSec) * 1000 + Math.floor(random() * expo);
    }

    async function fetchWithBackoff(url, init, opts) {
        var o = opts || {};
        var retries = o.retries != null ? o.retries : 2;
        var maxWaitSec = o.maxWaitSec != null ? o.maxWaitSec : 20;
        var doFetch = o.fetch || root.fetch.bind(root);
        var sleep = o.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

        for (var attempt = 0; ; attempt++) {
            var res = await doFetch(url, init);
            if ((res.status !== 429 && res.status !== 503) || attempt >= retries) return res;
            var ra = parseInt((res.headers && res.headers.get('Retry-After')) || '', 10);
            if (!isFinite(ra) || ra < 0 || ra > maxWaitSec) return res;
            await sleep(backoffDelayMs(ra, attempt, o));
        }
    }

    root.fetchWithBackoff = fetchWithBackoff;
    root.backoffDelayMs = backoffDelayMs;
})(typeof window !== 'undefined' ? window : globalThis);
