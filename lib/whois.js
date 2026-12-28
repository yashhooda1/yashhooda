// lib/whois.js — WHOIS for the Network Analyzer (Dec 28, 2026)
//
// The old lookup asked rdap.org only and said "WHOIS lookup failed" whenever that
// one call wasn't a 200, which is what yashhooda.ai (.ai) kept hitting. Now:
//   1. RDAP straight from the TLD's own server, found in IANA's bootstrap file
//      (data.iana.org/rdap/dns.json; .ai → rdap.identitydigital.services).
//   2. rdap.org as a second RDAP route.
//   3. Classic WHOIS on port 43 (whois.iana.org → the TLD's whois server), for
//      TLDs with no RDAP or when both RDAP routes are down.
// A subdomain (www.example.com) is retried as its parent when the registry has
// no record of it. A real miss comes back with a reason, not a bare failure.

import net from 'net';

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;
const RDAP_ACCEPT = 'application/rdap+json, application/json';

let bootstrapCache = { at: 0, map: null };

export class WhoisError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

const isIPv4 = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);

async function loadBootstrap(fetchFn) {
  if (bootstrapCache.map && Date.now() - bootstrapCache.at < BOOTSTRAP_TTL_MS) return bootstrapCache.map;
  const res = await fetchFn(BOOTSTRAP_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`bootstrap ${res.status}`);
  const data = await res.json();
  const map = new Map();
  for (const [tlds, urls] of data.services || []) {
    const base = (urls || []).find(u => u.startsWith('https://')) || urls?.[0];
    if (base) for (const t of tlds) map.set(t.toLowerCase(), base.endsWith('/') ? base : base + '/');
  }
  bootstrapCache = { at: Date.now(), map };
  return map;
}

// Returns { ok, status, json } — never throws on HTTP errors.
async function rdapGet(fetchFn, url) {
  const res = await fetchFn(url, {
    headers: { Accept: RDAP_ACCEPT, 'User-Agent': 'yashhooda.ai network analyzer' },
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, status: res.status, json: await res.json() };
}

function vcardName(entity) {
  const v = entity?.vcardArray?.[1];
  return v?.find(x => x[0] === 'fn')?.[3] || v?.find(x => x[0] === 'org')?.[3] || null;
}

export function formatRdap(rdap, fallbackName) {
  const ev = (a) => rdap.events?.find(e => e.eventAction === a)?.eventDate || null;
  return {
    name: rdap.ldhName || rdap.name || fallbackName,
    status: rdap.status || [],
    registrar: vcardName(rdap.entities?.find(e => e.roles?.includes('registrar'))) || 'Unknown',
    created: ev('registration'),
    expires: ev('expiration'),
    updated: ev('last changed') || ev('last update of RDAP database'),
    nameservers: rdap.nameservers?.map(n => n.ldhName?.toLowerCase()).filter(Boolean) || [],
    source: 'rdap',
  };
}

// ── Port-43 WHOIS ─────────────────────────────────────────────────────────────
export function whoisQuery(server, query, timeoutMs = 7000) {
  return new Promise((resolve, reject) => {
    let data = '';
    const sock = net.createConnection({ host: server, port: 43 });
    sock.setTimeout(timeoutMs);
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(query + '\r\n'));
    sock.on('data', (c) => { data += c; if (data.length > 200000) sock.destroy(); });
    sock.on('end', () => resolve(data));
    sock.on('close', () => resolve(data));
    sock.on('timeout', () => { sock.destroy(); reject(new Error(`whois ${server} timed out`)); });
    sock.on('error', reject);
  });
}

export function parseWhoisText(text, fallbackName) {
  const get = (...keys) => {
    for (const k of keys) {
      const m = text.match(new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, 'im'));
      if (m && m[1].trim()) return m[1].trim();
    }
    return null;
  };
  const all = (k) => [...text.matchAll(new RegExp(`^\\s*${k}\\s*:\\s*(\\S+)`, 'gim'))].map(m => m[1].toLowerCase());
  const toIso = (s) => { if (!s) return null; const d = new Date(s); return isNaN(d) ? null : d.toISOString(); };
  return {
    name: (get('Domain Name', 'domain') || fallbackName).toLowerCase(),
    status: [...new Set(all('Domain Status'))],
    registrar: get('Registrar', 'Sponsoring Registrar', 'registrar') || 'Unknown',
    created: toIso(get('Creation Date', 'Created On', 'created', 'Registered on')),
    expires: toIso(get('Registry Expiry Date', 'Registrar Registration Expiration Date', 'Expiration Date', 'Expiry Date', 'expires')),
    updated: toIso(get('Updated Date', 'Last Updated On', 'changed', 'last-update')),
    nameservers: [...new Set(all('Name Server').concat(all('nserver')))],
    source: 'whois',
  };
}

const NOT_FOUND_RE = /^\s*(no match|not found|no data found|no entries found|domain not found|status:\s*free|%+\s*no match)/im;

async function port43Lookup(domain, queryFn) {
  const tld = domain.split('.').pop();
  const iana = await queryFn('whois.iana.org', tld);
  const server = iana.match(/^\s*(refer|whois)\s*:\s*(\S+)/im)?.[2];
  if (!server) throw new Error(`no whois server for .${tld}`);
  let text = await queryFn(server, domain);
  if (NOT_FOUND_RE.test(text)) return { notFound: true };
  // Thin registries (.com/.net) point at the registrar's server for the full record.
  const referral = text.match(/^\s*Registrar WHOIS Server\s*:\s*(\S+)/im)?.[1]?.replace(/^https?:\/\//, '');
  if (referral && referral !== server) {
    try { const full = await queryFn(referral, domain); if (full.trim()) text = text + '\n' + full; } catch { /* keep registry data */ }
  }
  const parsed = parseWhoisText(text, domain);
  if (!parsed.registrar || (parsed.registrar === 'Unknown' && !parsed.created && !parsed.nameservers.length)) {
    throw new Error(`unreadable whois reply from ${server}`);
  }
  return { result: parsed };
}

async function lookupOnce(domain, { fetchFn, queryFn }) {
  const tried = [];
  let notFound = false;

  // 1 — RDAP at the TLD's own server
  try {
    const map = await loadBootstrap(fetchFn);
    const base = map.get(domain.split('.').pop());
    if (base) {
      const r = await rdapGet(fetchFn, `${base}domain/${domain}`);
      if (r.ok) return { result: formatRdap(r.json, domain) };
      if (r.status === 404) notFound = true;
      tried.push(`registry RDAP ${r.status}`);
    } else tried.push('no registry RDAP');
  } catch (e) { tried.push(`registry RDAP: ${e.message}`); }

  // 2 — rdap.org
  if (!notFound) {
    try {
      const r = await rdapGet(fetchFn, `https://rdap.org/domain/${domain}`);
      if (r.ok) return { result: formatRdap(r.json, domain) };
      tried.push(`rdap.org ${r.status}`);
    } catch (e) { tried.push(`rdap.org: ${e.message}`); }
  }

  // 3 — port 43
  try {
    const w = await port43Lookup(domain, queryFn);
    if (w.result) return w;
    if (w.notFound) notFound = true;
  } catch (e) { tried.push(`whois: ${e.message}`); }

  return { notFound, tried };
}

export async function lookupWhois(target, { fetchFn = fetch, queryFn = whoisQuery } = {}) {
  if (isIPv4(target)) {
    const r = await rdapGet(fetchFn, `https://rdap.org/ip/${target}`).catch(e => ({ ok: false, status: e.message }));
    if (!r.ok) throw new WhoisError(`WHOIS lookup failed for ${target}: the IP registry didn't answer (${r.status}). Try again in a minute.`);
    const j = r.json;
    return {
      name: j.name || target,
      status: j.status || [],
      registrar: vcardName(j.entities?.find(e => e.roles?.includes('registrant'))) || j.port43 || 'Unknown',
      created: j.events?.find(e => e.eventAction === 'registration')?.eventDate || null,
      expires: null,
      updated: j.events?.find(e => e.eventAction === 'last changed')?.eventDate || null,
      nameservers: [],
      range: j.startAddress && j.endAddress ? `${j.startAddress} – ${j.endAddress}` : null,
      country: j.country || null,
      source: 'rdap',
    };
  }

  const labels = target.split('.').filter(Boolean);
  if (labels.length < 2) throw new WhoisError(`"${target}" isn't a domain name. Try something like example.com.`, 400);

  // Try the name as typed, then its parents when the registry has no record (www.example.com → example.com).
  let last = null;
  for (let i = 0; i <= labels.length - 2; i++) {
    const name = labels.slice(i).join('.');
    const r = await lookupOnce(name, { fetchFn, queryFn });
    if (r.result) return r.result;
    last = r;
    if (!r.notFound) break; // a server problem, not a missing record: parents won't help
  }
  if (last?.notFound) throw new WhoisError(`No registration found for ${target}. The domain may not be registered.`, 404);
  console.warn('[network:whois] all routes failed', target, last?.tried);
  throw new WhoisError(`WHOIS lookup failed for ${target}: the registry didn't answer (${(last?.tried || []).join('; ')}). Try again in a minute.`);
}

export function _resetWhoisCache() { bootstrapCache = { at: 0, map: null }; }
