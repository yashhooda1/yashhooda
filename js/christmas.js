/* ═══════════════════════════════════════════════════════════════════════════
   yashhooda.ai — MERRY CHRISTMAS & HAPPY HOLIDAYS 2026
   (js/christmas.js + css/christmas.css)
   ───────────────────────────────────────────────────────────────────────────
   Turns on a holiday look (red and green banner, frosted name) and gentle
   snowfall behind the page for exactly 48 hours: 12:00 AM US Eastern on
   Dec 24, 2026 until 12:00 AM US Eastern on Dec 26, 2026. Eastern is on
   standard time (UTC-5) in December, so the window is 05:00 UTC Dec 24 →
   05:00 UTC Dec 26. No pop-up.

   Works like js/new-year.js: the decision is made in the browser from the
   current UTC time, so a page built or cached earlier still switches on, and
   a tab left open across midnight switches on (and later off) by itself
   within a few seconds. The two windows never overlap (tests/christmas.test.js).

   An inline snippet in index.html's <head> sets html.yh-xmas before first
   paint (no flash); this file adds the banner and the snow, and keeps
   checking the clock so the theme turns off on time.

   Snow: a canvas fixed behind the header and content (same layer as the
   site's particle canvas), never catches clicks, fewer and smaller flakes on
   phones, pauses in background tabs, and is drawn once without motion for
   visitors who prefer reduced motion.

   Preview before Dec 24 (nothing is saved):
     ?christmas=1                         force on
     ?christmas=0                         force off
     ?xmas_now=2026-12-24T00:00:00-05:00  pretend it is that time (the pretend
                                          clock keeps ticking from there)
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const START = Date.UTC(2026, 11, 24, 5, 0, 0); // Dec 24 2026 00:00 America/New_York
  const END   = Date.UTC(2026, 11, 26, 5, 0, 0); // Dec 26 2026 00:00 America/New_York

  /** Read the preview parameters from a query string. */
  function parsePreview(search) {
    const p = new URLSearchParams(search || '');
    const force = p.get('christmas');
    const at = p.get('xmas_now');
    const atMs = at ? Date.parse(at) : NaN;
    return {
      force: force === '1' || force === 'on' ? 'on' : force === '0' || force === 'off' ? 'off' : null,
      offset: Number.isFinite(atMs) ? atMs - Date.now() : 0,
      preview: force != null || Number.isFinite(atMs),
    };
  }

  /** Is the holiday theme on at this moment (ms since epoch)? */
  function isActive(nowMs, force) {
    if (force === 'on') return true;
    if (force === 'off') return false;
    return nowMs >= START && nowMs < END;
  }

  const api = { START, END, isActive, parsePreview };
  root.YHChristmas = api;
  if (typeof document === 'undefined') return; // loaded by tests

  /* ── Browser part ─────────────────────────────────────────────────────── */
  const html = document.documentElement;
  const opts = parsePreview(location.search);
  const now = () => Date.now() + opts.offset;
  const reduceMotionQuery = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduceMotion = () => !!(reduceMotionQuery && reduceMotionQuery.matches);

  let banner = null;

  function addBanner() {
    if (banner) return;
    const header = document.querySelector('header');
    if (!header) return;
    banner = document.createElement('div');
    banner.className = 'xmas-banner';
    banner.setAttribute('role', 'note');
    banner.innerHTML = '<span class="xmas-flake" aria-hidden="true">❄</span>' +
      '<span class="xmas-banner-text">Merry Christmas <span class="xmas-amp">&amp;</span> Happy Holidays</span>' +
      '<span class="xmas-flake" aria-hidden="true">❄</span>';
    header.insertBefore(banner, header.firstChild);
  }

  /* ── Snowfall ─────────────────────────────────────────────────────────── */
  const snow = {
    canvas: null, ctx: null, flakes: [], raf: 0, dpr: 1, color: '255,255,255', alpha: 0.85,

    start() {
      if (this.canvas) return;
      const c = document.createElement('canvas');
      c.id = 'xmas-snow';
      c.setAttribute('aria-hidden', 'true');
      const particles = document.getElementById('particles');
      if (particles && particles.parentNode) particles.parentNode.insertBefore(c, particles.nextSibling);
      else document.body.insertBefore(c, document.body.firstChild);
      const ctx = c.getContext('2d');
      if (!ctx) { c.remove(); return; }
      this.canvas = c; this.ctx = ctx;
      this.onResize = () => this.resize();
      this.onTheme = () => this.readColor();
      this.onMotion = () => this.restart();
      addEventListener('resize', this.onResize);
      addEventListener('yh:themechange', this.onTheme);
      if (reduceMotionQuery && reduceMotionQuery.addEventListener) reduceMotionQuery.addEventListener('change', this.onMotion);
      this.readColor();
      this.resize();
      this.restart();
    },

    stop() {
      if (!this.canvas) return;
      cancelAnimationFrame(this.raf); this.raf = 0;
      removeEventListener('resize', this.onResize);
      removeEventListener('yh:themechange', this.onTheme);
      if (reduceMotionQuery && reduceMotionQuery.removeEventListener) reduceMotionQuery.removeEventListener('change', this.onMotion);
      this.canvas.remove();
      this.canvas = null; this.ctx = null; this.flakes = [];
    },

    /* White snow on dark themes; a soft blue-grey on Daylight and Paper so it
       still shows on a light background. */
    readColor() {
      const light = html.getAttribute('data-scheme') === 'light';
      this.color = light ? '120,144,176' : '255,255,255';
      this.alpha = light ? 0.55 : 0.8;
      if (reduceMotion()) this.draw();
    },

    resize() {
      const c = this.canvas; if (!c) return;
      const w = innerWidth, h = innerHeight;
      const small = w < 768;
      this.dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
      c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr);
      // Density by screen area, capped: ~35 flakes on a phone, up to 110 on a big screen.
      const target = Math.round(Math.min(small ? 40 : 110, Math.max(25, (w * h) / 14000)));
      while (this.flakes.length < target) this.flakes.push(this.makeFlake(true));
      if (this.flakes.length > target) this.flakes.length = target;
      if (reduceMotion()) this.draw();
    },

    makeFlake(anywhere) {
      const W = this.canvas.width, H = this.canvas.height, d = this.dpr;
      const depth = Math.random(); // 0 = far (small, slow, faint), 1 = near
      return {
        x: Math.random() * W,
        y: anywhere ? Math.random() * H : -10 * d,
        r: (0.8 + depth * 2.2) * d,
        vy: (0.35 + depth * 0.9) * d,
        sway: (0.3 + Math.random() * 0.7) * d,
        phase: Math.random() * Math.PI * 2,
        spin: 0.004 + Math.random() * 0.01,
        a: 0.35 + depth * 0.65,
      };
    },

    draw() {
      const ctx = this.ctx; if (!ctx) return;
      const W = this.canvas.width, H = this.canvas.height;
      ctx.clearRect(0, 0, W, H);
      for (const f of this.flakes) {
        ctx.globalAlpha = f.a * this.alpha;
        ctx.fillStyle = 'rgb(' + this.color + ')';
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },

    step() {
      const W = this.canvas.width, H = this.canvas.height;
      for (let i = 0; i < this.flakes.length; i++) {
        const f = this.flakes[i];
        f.phase += f.spin;
        f.y += f.vy;
        f.x += Math.sin(f.phase) * f.sway * 0.5;
        if (f.y > H + f.r) this.flakes[i] = this.makeFlake(false);
        else if (f.x < -f.r) f.x = W + f.r;
        else if (f.x > W + f.r) f.x = -f.r;
      }
    },

    restart() {
      if (!this.canvas) return;
      cancelAnimationFrame(this.raf); this.raf = 0;
      if (reduceMotion()) { this.draw(); return; } // still snow, no motion
      let last = 0;
      const frame = t => {
        if (!this.canvas) return;
        // ~40 fps is plenty for snow and keeps phones cool
        if (t - last >= 24) { last = t; this.step(); this.draw(); }
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    },
  };

  let on = null;
  function sync() {
    const active = isActive(now(), opts.force);
    if (active === on) return;
    on = active;
    html.classList.toggle('yh-xmas', active);
    if (active) {
      addBanner();
      snow.start();
    } else {
      if (banner) { banner.remove(); banner = null; }
      snow.stop();
    }
  }

  function start() {
    sync();
    setInterval(sync, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(typeof window !== 'undefined' ? window : globalThis);
