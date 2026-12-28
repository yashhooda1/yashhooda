// node --test tests/whois.test.js — WHOIS fallbacks for the Network Analyzer (no network)
import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupWhois, parseWhoisText, WhoisError, _resetWhoisCache } from '../lib/whois.js';

const BOOT = { services: [[['ai'], ['https://rdap.identitydigital.services/rdap/']], [['com', 'net'], ['https://rdap.verisign.com/com/v1/']]] };
const RDAP_AI = {
  ldhName: 'YASHHOODA.AI',
  status: ['client transfer prohibited'],
  entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Example Registrar LLC']]] }],
  events: [{ eventAction: 'registration', eventDate: '2025-01-02T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-01-02T00:00:00Z' }],
  nameservers: [{ ldhName: 'NS1.VERCEL-DNS.COM' }],
};
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    for (const [prefix, resp] of routes) if (url.startsWith(prefix)) return typeof resp === 'function' ? resp(url) : resp;
    throw new Error('unexpected ' + url);
  };
  fn.calls = calls;
  return fn;
}
const noTcp = async () => { throw new Error('tcp off'); };

test('.ai goes to the registry RDAP server from the IANA bootstrap', async () => {
  _resetWhoisCache();
  const f = fakeFetch([['https://data.iana.org', json(200, BOOT)], ['https://rdap.identitydigital.services/rdap/domain/yashhooda.ai', json(200, RDAP_AI)]]);
  const r = await lookupWhois('yashhooda.ai', { fetchFn: f, queryFn: noTcp });
  assert.equal(r.registrar, 'Example Registrar LLC');
  assert.equal(r.name, 'YASHHOODA.AI');
  assert.deepEqual(r.nameservers, ['ns1.vercel-dns.com']);
  assert.ok(!f.calls.some(u => u.includes('rdap.org')));
});

test('falls back to rdap.org when the registry server errors', async () => {
  _resetWhoisCache();
  const f = fakeFetch([['https://data.iana.org', json(200, BOOT)], ['https://rdap.identitydigital.services', json(503, {})], ['https://rdap.org/domain/yashhooda.ai', json(200, RDAP_AI)]]);
  const r = await lookupWhois('yashhooda.ai', { fetchFn: f, queryFn: noTcp });
  assert.equal(r.source, 'rdap');
});

test('falls back to port-43 WHOIS when both RDAP routes fail', async () => {
  _resetWhoisCache();
  const f = fakeFetch([['https://data.iana.org', json(500, {})], ['https://rdap.org', json(429, {})]]);
  const q = async (server, query) => {
    if (server === 'whois.iana.org') return `domain: AI\nrefer: whois.nic.ai\n`;
    assert.equal(server, 'whois.nic.ai');
    assert.equal(query, 'yashhooda.ai');
    return `Domain Name: yashhooda.ai\nRegistrar: Example Registrar LLC\nCreation Date: 2025-01-02T00:00:00Z\nRegistry Expiry Date: 2027-01-02T00:00:00Z\nName Server: NS1.VERCEL-DNS.COM\nDomain Status: clientTransferProhibited https://icann.org/epp#clientTransferProhibited\n`;
  };
  const r = await lookupWhois('yashhooda.ai', { fetchFn: f, queryFn: q });
  assert.equal(r.source, 'whois');
  assert.equal(r.registrar, 'Example Registrar LLC');
  assert.equal(r.expires, '2027-01-02T00:00:00.000Z');
  assert.deepEqual(r.status, ['clienttransferprohibited']);
});

test('www. subdomain is retried as the registered domain', async () => {
  _resetWhoisCache();
  const f = fakeFetch([['https://data.iana.org', json(200, BOOT)], ['https://rdap.identitydigital.services/rdap/domain/www.yashhooda.ai', json(404, {})], ['https://rdap.identitydigital.services/rdap/domain/yashhooda.ai', json(200, RDAP_AI)]]);
  const q = async (server) => (server === 'whois.iana.org' ? 'refer: whois.nic.ai\n' : 'No Object Found\nnot found\n');
  const r = await lookupWhois('www.yashhooda.ai', { fetchFn: f, queryFn: q });
  assert.equal(r.registrar, 'Example Registrar LLC');
});

test('an unregistered domain says so plainly', async () => {
  _resetWhoisCache();
  const f = fakeFetch([['https://data.iana.org', json(200, BOOT)], ['https://rdap.verisign.com', json(404, {})]]);
  const q = async (server) => (server === 'whois.iana.org' ? 'refer: whois.verisign-grs.com\n' : 'No match for "ZZZ-NOT-REAL-123.COM".\n');
  await assert.rejects(lookupWhois('zzz-not-real-123.com', { fetchFn: f, queryFn: q }), (e) => e instanceof WhoisError && e.status === 404 && /No registration found/.test(e.message));
});

test('total outage gives a reason, not a bare failure', async () => {
  _resetWhoisCache();
  const f = fakeFetch([['https://', async () => { throw new Error('timeout'); }]]);
  await assert.rejects(lookupWhois('yashhooda.ai', { fetchFn: f, queryFn: noTcp }), (e) => e instanceof WhoisError && e.status === 502 && /yashhooda\.ai/.test(e.message) && /Try again/.test(e.message));
});

test('parseWhoisText reads common field names', () => {
  const r = parseWhoisText('Domain Name: EXAMPLE.COM\nRegistrar: RESERVED-Internet Assigned Numbers Authority\nCreation Date: 1995-08-14T04:00:00Z\nName Server: A.IANA-SERVERS.NET\nName Server: B.IANA-SERVERS.NET\n', 'example.com');
  assert.equal(r.name, 'example.com');
  assert.equal(r.nameservers.length, 2);
  assert.equal(r.created, '1995-08-14T04:00:00.000Z');
});
