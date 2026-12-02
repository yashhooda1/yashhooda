// js/watch-pair.js — #watch section: approve a Watch pairing code, list/revoke API keys.
// Talks to /api/api-keys with the site's login token (localStorage 'hooda_auth_token').
(function () {
  const $ = (id) => document.getElementById(id);
  const token = () => { try { return localStorage.getItem('hooda_auth_token'); } catch { return null; } };

  function msg(text, kind) {
    const el = $('wp-msg'); if (!el) return;
    el.textContent = text || '';
    el.className = 'wp-msg' + (kind ? ' ' + kind : '');
  }
  const fmtDate = (ms) => ms ? new Date(Number(ms)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'never';

  async function api(method, body) {
    const t = token();
    if (!t) throw Object.assign(new Error('login'), { code: 'login_required' });
    const res = await fetch('/api/api-keys', {
      method,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${t}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.message || data.error || `HTTP ${res.status}`), { code: data.error });
    return data;
  }

  async function loadKeys() {
    const list = $('wp-keys'), status = $('wp-keys-status');
    if (!list) return;
    if (!token()) { list.innerHTML = ''; status.textContent = 'Log in to see the Watches paired with your account.'; return; }
    try {
      const data = await api('GET');
      status.textContent = data.keys.length ? `Plan: ${data.plan}` : `No Watches paired yet. Plan: ${data.plan}`;
      list.innerHTML = '';
      for (const k of data.keys) {
        const li = document.createElement('li');
        const info = document.createElement('div');
        info.textContent = k.name;
        const sm = document.createElement('small');
        sm.textContent = `Paired ${fmtDate(k.created)} · last used ${fmtDate(k.lastUsed)}`;
        info.appendChild(sm);
        const btn = document.createElement('button');
        btn.className = 'wp-btn wp-danger'; btn.type = 'button'; btn.textContent = 'Revoke';
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try { await api('POST', { op: 'revoke', id: k.id }); msg(`Revoked “${k.name}”. That Watch is signed out.`, 'ok'); loadKeys(); }
          catch (e) { btn.disabled = false; msg(e.message, 'err'); }
        });
        li.append(info, btn);
        list.appendChild(li);
      }
    } catch (e) {
      status.textContent = e.code === 'login_required' ? 'Log in to see the Watches paired with your account.' : 'Could not load your keys.';
    }
  }

  async function approve(ev) {
    ev.preventDefault();
    const code = $('wp-code').value.trim();
    const name = $('wp-name').value.trim() || 'Apple Watch';
    if (!token()) {
      msg('Log in first, then enter the code again.', 'err');
      if (typeof window.showAuthModal === 'function') window.showAuthModal('login');
      return;
    }
    if (code.replace(/[^A-Za-z0-9]/g, '').length !== 8) { msg('Enter the 8-character code shown on your Watch.', 'err'); return; }
    const btn = $('wp-approve'); btn.disabled = true; msg('Pairing…');
    try {
      await api('POST', { op: 'approve', userCode: code, name });
      msg('Paired ✓ — your Watch will finish signing in within a few seconds.', 'ok');
      $('wp-code').value = '';
      loadKeys();
    } catch (e) {
      msg(e.code === 'login_required' ? 'Log in first, then enter the code again.' : e.message, 'err');
    } finally { btn.disabled = false; }
  }

  function init() {
    const form = $('wp-form'); if (!form) return;
    form.addEventListener('submit', approve);
    // Prefill from a link like yashhooda.ai/?code=ABCD-EFGH#watch
    const q = new URLSearchParams(location.search).get('code');
    if (q) $('wp-code').value = q.toUpperCase();
    loadKeys();
    // Refresh after the user logs in or out in another part of the page.
    window.addEventListener('storage', (e) => { if (e.key === 'hooda_auth_token') loadKeys(); });
    window.addEventListener('hooda-auth-change', loadKeys);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadKeys(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
