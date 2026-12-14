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
import { MODEL_ADDITIONS, FALLBACKS } from '../lib/models.js';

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
    const ok  = (id) => api.has(id) || /^claude-haiku-4-5-\d{8}$/.test(id); // Haiku 4.5 snapshot id
    assert.deepEqual(Object.entries(FALLBACKS).filter(([, to]) => !ok(to)), []);
});
