// tests/models-sync.test.js — the Models tab (index.html AI_MODELS) and the
// chat APIs must offer the same model ids. api/chat.js, api/chat-voice.js and
// api/chat-search.js build their MODELS registry from their own entries plus
// lib/models.js MODEL_ADDITIONS, so this reads each file's text (the handlers
// import Upstash and other packages, which a plain `node --test` run may lack).
// Run: node --test tests/models-sync.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';
import { MODEL_ADDITIONS, PRO_ONLY_MODELS, FALLBACKS, ALLOWED_MODELS, ALLOWED_API_IDS, FAST_MODEL, DEFAULT_MODEL, allowedModelOr } from '../lib/models.js';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(fileURLToPath(new URL(p, root)), 'utf8');

function pickerKeys() {
    const html  = read('index.html');
    const start = html.indexOf('const AI_MODELS = [');
    const end   = html.indexOf('];', start);
    assert.ok(start > -1 && end > start, 'AI_MODELS list not found in index.html');
    return [...html.slice(start, end).matchAll(/key:\s*'([^']+)'/g)].map((m) => m[1]);
}

function registryKeys(file) {
    const src   = read(file);
    const start = src.indexOf('const MODELS = {');
    const end   = src.indexOf('};', start);
    assert.ok(start > -1 && end > start, `MODELS registry not found in ${file}`);
    const body  = src.slice(start, end);
    const keys  = new Set([...body.matchAll(/^\s*'([^']+)':\s*\{\s*provider/gm)].map((m) => m[1]));
    if (body.includes('...MODEL_ADDITIONS')) Object.keys(MODEL_ADDITIONS).forEach((k) => keys.add(k));
    return keys;
}

const picker = pickerKeys();

test('Models tab has no duplicate ids', () => {
    assert.equal(new Set(picker).size, picker.length);
});

for (const file of ['api/chat.js', 'api/chat-voice.js', 'api/chat-search.js']) {
    test(`${file} serves every model in the Models tab, and no others`, () => {
        const api = registryKeys(file);
        assert.deepEqual(picker.filter((k) => !api.has(k)), [], `in index.html but not in ${file}`);
        assert.deepEqual([...api].filter((k) => !picker.includes(k)).sort(), [], `in ${file} but not in index.html`);
    });
}

test('every fallback points at a model the APIs serve', () => {
    const api = registryKeys('api/chat.js');
    assert.deepEqual(Object.entries(FALLBACKS).filter(([, to]) => !api.has(to)), []);
});

// Dec 27, 2026: HoodaAgents is cut to 9 models for everyone, admin included.
test('the Models tab offers exactly the 9 allowed models', () => {
    assert.equal(ALLOWED_MODELS.length, 9);
    assert.deepEqual([...picker].sort(), [...ALLOWED_MODELS].sort());
});

test('defaults, the helper model and fallbacks stay inside the 9', () => {
    assert.ok(ALLOWED_MODELS.includes(DEFAULT_MODEL), `DEFAULT_MODEL ${DEFAULT_MODEL}`);
    assert.ok(ALLOWED_API_IDS.has(FAST_MODEL), `FAST_MODEL ${FAST_MODEL}`);
    for (const [from, to] of Object.entries(FALLBACKS)) {
        assert.ok(ALLOWED_MODELS.includes(from) && ALLOWED_MODELS.includes(to), `${from} → ${to}`);
    }
    assert.equal(allowedModelOr('claude-sonnet-4-6'), 'gemma-4-31b');
    assert.equal(allowedModelOr(undefined), 'gemma-4-31b');
    assert.equal(allowedModelOr('grok-4.7'), 'grok-4.7');
});

// Any chat-model id written into the site's code must be one of the 9. Speech,
// image and embedding models are not chat models and are not covered by the cut.
test('no code names a chat model outside the 9', () => {
    const NON_CHAT = /^(gpt-4o-mini-tts|tts-1(-hd)?|gpt-image-\d|text-embedding-|grok-voice)/;
    const ID = /['"`]((?:claude|gpt|grok|gemini|gemma|deepseek|llama)-[a-z0-9.-]*\d[a-z0-9.-]*)['"`]/g;
    const files = ['index.html',
        ...readdirSync(fileURLToPath(new URL('api', root))).filter((f) => f.endsWith('.js') && f !== 'buildlog.js').map((f) => `api/${f}`), // buildlog.js is dated history, not calls
        ...readdirSync(fileURLToPath(new URL('lib', root))).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`),
        'js/chat-enhanced.js', 'evals/run-evals.js'];
    const allowed = new Set([...ALLOWED_MODELS, ...ALLOWED_API_IDS]);
    const bad = [];
    for (const f of files) {
        for (const [, id] of read(f).matchAll(ID)) {
            if (!allowed.has(id) && !NON_CHAT.test(id)) bad.push(`${f}: ${id}`);
        }
    }
    assert.deepEqual(bad, []);
});

// Dec 2026: Gemma 4 is open to visitors with no account (lib/freeModels.js).
// A fallback would hand that free traffic to a paid model, so none may exist.
test('free public models are served and never fall back to a paid model', () => {
    const src  = read('lib/freeModels.js');
    const list = src.match(/FREE_PUBLIC_MODELS\s*=\s*new Set\(\[([^\]]*)\]/);
    assert.ok(list, 'FREE_PUBLIC_MODELS not found in lib/freeModels.js');
    const free = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(free.length > 0);
    for (const key of free) {
        assert.ok(picker.includes(key), `${key} missing from the Models tab`);
        assert.equal(MODEL_ADDITIONS[key]?.provider, 'google', `${key} should be served by Google`);
        assert.ok(!(key in FALLBACKS) && !(MODEL_ADDITIONS[key].api in FALLBACKS), `${key} must not have a fallback`);
    }
});

test('Pro-only models are among the 9 and never the default or a free model', () => {
    for (const k of PRO_ONLY_MODELS) assert.ok(ALLOWED_MODELS.includes(k), `${k} is not one of the 9`);
    assert.ok(!PRO_ONLY_MODELS.includes(DEFAULT_MODEL), 'the default model must not be Pro-only');
    for (const f of ['api/chat.js', 'api/chat-search.js']) {
        assert.ok(read(f).includes('isProOnlyModel('), `${f} must check isProOnlyModel`);
    }
});
