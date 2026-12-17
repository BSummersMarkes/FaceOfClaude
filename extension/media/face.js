// Claude face - the murmuration.
// Every bird belongs to something real: a core flock per live Claude Code
// session, and a share of the body for each project or file in the history.
// Movement comes only from the snapshot the extension sends.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  const tip = document.getElementById('tip');
  const statusEl = document.getElementById('status');

  const BODY_BIRDS = 620;
  const CORE_BIRDS = 140;
  let W = 0, H = 0, S = 1, dpr = window.devicePixelRatio || 1;
  let snap = { points: [], sessions: [], totals: {} };
  let birds = [];
  const anchors = new Map();
  const cores = new Map();
  let mouse = null;

  function resize() {
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    S = Math.min(W, H - 20) * 0.62;
  }
  window.addEventListener('resize', resize);
  resize();

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 100000) / 100000;
  }
  const light = () => document.body.classList.contains('vscode-light') || document.body.classList.contains('vscode-high-contrast-light');
  function palette() {
    return light()
      ? { body: '15,110,86', core: '4,52,44', knot: '186,117,23', dim: '94,94,94' }
      : { body: '93,202,165', core: '225,245,238', knot: '239,159,39', dim: '135,135,135' };
  }

  function newBird(pid, x, y) {
    return { pid, ph: Math.random() * 6.283, rnd: Math.sqrt(Math.random()), spd: 0.2 + Math.random() * 0.5, x: x || W / 2, y: y || H / 2, vx: 0, vy: 0, scatter: 0 };
  }

  function sessionCoreIds() {
    const live = snap.sessions.slice().sort((a, b) => (a.start || 0) - (b.start || 0));
    return live.length ? live.map(s => 'core:' + s.sid) : ['core:home'];
  }

  function rebuild() {
    const pts = snap.points.filter(p => p.w > 0.002);
    const maxW = Math.max(0.001, ...pts.filter(p => p.kind === 'project').map(p => p.w), 0.001);
    const sumW = pts.reduce((a, p) => a + Math.sqrt(p.w), 0) || 1;
    const want = new Map();
    for (const p of pts) want.set(p.id, Math.max(3, Math.round(BODY_BIRDS * Math.sqrt(p.w) / sumW)));
    const coreIds = sessionCoreIds();
    const perCore = Math.round(CORE_BIRDS / Math.sqrt(coreIds.length));
    for (const c of coreIds) want.set(c, perCore);

    for (const p of pts) {
      const a = anchors.get(p.id) || { x: 0, y: 0, glow: 0 };
      a.p = p;
      if (p.kind === 'project') {
        a.ang = hash(p.id) * 6.283;
        a.rad = 0.18 + 0.5 * (1 - Math.sqrt(p.w / maxW));
      } else {
        a.parent = 'p:' + p.project;
        a.ang = hash(p.id) * 6.283;
        a.rad = 0.1 + 0.12 * (1 - Math.min(1, p.w / 3));
      }
      anchors.set(p.id, a);
    }
    for (const id of [...anchors.keys()]) if (!want.has(id)) anchors.delete(id);
    for (const c of [...cores.keys()]) if (!coreIds.includes(c)) cores.delete(c);
    coreIds.forEach((c, i) => {
      const k = cores.get(c) || { x: 0, y: 0 };
      const n = coreIds.length;
      k.hx = n === 1 ? 0 : Math.cos(i / n * 6.283 - 1.57) * 0.2;
      k.hy = n === 1 ? 0 : Math.sin(i / n * 6.283 - 1.57) * 0.2;
      k.session = snap.sessions.find(s => 'core:' + s.sid === c) || null;
      cores.set(c, k);
    });

    const groups = new Map();
    for (const b of birds) { if (!groups.has(b.pid)) groups.set(b.pid, []); groups.get(b.pid).push(b); }
    const next = [];
    for (const [id, n] of want) {
      const have = groups.get(id) || [];
      for (let i = 0; i < n; i++) next.push(have[i] || newBird(id));
      groups.delete(id);
    }
    birds = next;
    updateStatus();
  }

  function phaseOf(s, now) {
    if (!s) return snap.sessions.length ? 'idle' : 'resting';
    if (s.errAt && now - s.errAt < 6000) return 'unsure';
    if (s.phase === 'waiting' && now - s.phaseAt > 180000) return 'resting';
    if (s.phase === 'working' && now - s.phaseAt > 120000) return 'thinking';
    return s.phase || 'idle';
  }

  const PH = {
    resting:  { spread: 1.0, swirl: 0.15, jit: 0.03, dim: 0.45, sink: 0.05 },
    idle:     { spread: 1.0, swirl: 0.25, jit: 0.03, dim: 0.7,  sink: 0 },
    thinking: { spread: 0.55, swirl: 2.2, jit: 0.01, dim: 1,    sink: 0 },
    working:  { spread: 0.8, swirl: 0.6, jit: 0.015, dim: 1,    sink: 0 },
    waiting:  { spread: 0.7, swirl: 0.1, jit: 0.008, dim: 0.85, sink: 0.16 },
    asking:   { spread: 0.65, swirl: 0.1, jit: 0.008, dim: 1,   sink: 0.2 },
    unsure:   { spread: 1.7, swirl: 0.3, jit: 0.09, dim: 0.75,  sink: 0 },
    ended:    { spread: 1.0, swirl: 0.15, jit: 0.03, dim: 0.45, sink: 0 }
  };

  function updateStatus() {
    const now = Date.now();
    const live = snap.sessions;
    if (!snap.points.length && !live.length) { statusEl.textContent = 'Waiting for Claude Code activity'; return; }
    if (!live.length) { statusEl.textContent = 'Resting · ' + snap.points.length + ' things remembered'; return; }
    const parts = live.map(s => {
      const ph = phaseOf(s, now);
      if (ph === 'working') {
        const a = anchors.get(s.target);
        return (s.tool || 'working') + (a && a.p ? ' ' + a.p.label : '');
      }
      return { thinking: 'thinking', waiting: 'your turn', asking: 'needs you', unsure: 'something failed', resting: 'resting', idle: 'idle' }[ph] || ph;
    });
    statusEl.textContent = (live.length > 1 ? live.length + ' sessions · ' : '') + parts.join(' · ');
  }

  let t = 0, lastTs = performance.now(), rot = 0;
  function frame(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000); lastTs = ts; t += dt;
    const now = Date.now();
    const pal = palette();
    const cx = W / 2, cy = (H - 20) / 2;
    ctx.clearRect(0, 0, W, H);

    let busy = 0;
    for (const k of cores.values()) { const ph = phaseOf(k.session, now); k.ph = ph; k.cfg = PH[ph] || PH.idle; if (ph !== 'resting' && ph !== 'idle') busy = 1; }
    rot += dt * (busy ? 0.05 : 0.02);

    for (const a of anchors.values()) {
      if (a.p.kind === 'project' || !anchors.get(a.parent)) {
        a.tx = Math.cos(a.ang + rot) * a.rad; a.ty = Math.sin(a.ang + rot) * a.rad * 0.8;
      }
    }
    for (const a of anchors.values()) {
      const par = a.parent && anchors.get(a.parent);
      if (par) { a.tx = par.tx + Math.cos(a.ang + rot * 2) * a.rad; a.ty = par.ty + Math.sin(a.ang + rot * 2) * a.rad * 0.8; }
    }
    for (const k of cores.values()) {
      k.tx = k.hx; k.ty = k.hy + k.cfg.sink;
      const s = k.session;
      if (s && k.ph === 'working') {
        const a = anchors.get(s.target);
        if (a) { a.pull = Math.min(1, (a.pull || 0) + dt * 2); a.glow = 1; }
      }
      k.x += (k.tx - k.x) * 0.04; k.y += (k.ty - k.y) * 0.04;
    }
    for (const a of anchors.values()) {
      let gx = a.tx, gy = a.ty;
      if (a.pull > 0.01) { gx = a.tx * (1 - 0.55 * a.pull); gy = a.ty * (1 - 0.55 * a.pull); }
      a.pull = Math.max(0, (a.pull || 0) - dt * 0.4);
      a.glow = Math.max(0, (a.glow || 0) - dt * 0.3);
      a.x += (gx - a.x) * 0.03; a.y += (gy - a.y) * 0.03;
      if (a.p.knots && snap.sessions.some(s => s.corrAt && now - s.corrAt < 4000 && s.lastTarget === a.p.id)) a.burst = 1;
      a.burst = Math.max(0, (a.burst || 0) - dt * 0.5);
    }

    const maxW = Math.max(0.001, ...snap.points.map(p => p.w));
    const wave = busy ? 0.6 : 1;
    for (const b of birds) {
      let tx, ty, alpha, size, rgb;
      if (b.pid.startsWith('core:')) {
        const k = cores.get(b.pid); if (!k) continue;
        const c = k.cfg;
        let ox = k.x, oy = k.y;
        const s = k.session;
        if (s && k.ph === 'working') {
          const a = anchors.get(s.target);
          if (a && b.rnd > 0.55) { const f = (b.rnd - 0.55) / 0.45; ox = k.x + (a.x - k.x) * f; oy = k.y + (a.y - k.y) * f; }
        }
        const ang = b.ph + t * b.spd * c.swirl * (1.5 - b.rnd);
        const rr = 0.17 * c.spread * b.rnd;
        tx = cx + (ox + Math.cos(ang) * rr) * S;
        ty = cy + (oy + Math.sin(ang) * rr * 0.85) * S;
        const j = c.jit * S;
        tx += Math.sin(t * 1.3 + b.ph * 3) * j; ty += Math.cos(t * 1.1 + b.ph * 5) * j;
        alpha = (0.55 + 0.45 * (1 - b.rnd)) * c.dim;
        if (k.ph === 'asking') alpha *= 0.6 + 0.4 * Math.abs(Math.sin(t * 2.5));
        if (k.ph === 'unsure') alpha *= 0.4 + 0.6 * Math.abs(Math.sin(t * 7 + b.ph * 5));
        size = 2; rgb = pal.core;
      } else {
        const a = anchors.get(b.pid); if (!a) continue;
        const wN = Math.sqrt(a.p.w / maxW);
        const ang = b.ph + t * b.spd * 0.4 * (a.p.kind === 'project' ? 0.5 : 1);
        const rr = (a.p.kind === 'project' ? 0.17 : 0.09) * b.rnd * (1 + a.burst * 2);
        tx = cx + (a.x + Math.cos(ang) * rr) * S + Math.sin(t * 0.6 + b.ph * 2) * 4;
        ty = cy + (a.y + Math.sin(ang) * rr * 0.85) * S + Math.cos(t * 0.5 + b.ph * 3) * 4;
        const age = (now - a.p.last) / 86400000;
        alpha = Math.min(0.95, 0.12 + 0.55 * wN + 0.5 * a.glow) * (age > 30 ? 0.6 : 1);
        size = 1.5; rgb = age > 60 ? pal.dim : pal.body;
      }
      const wx = Math.sin((ty - cy) * 0.018 + t * 0.7) * S * 0.06 * wave, wy = Math.cos((tx - cx) * 0.014 + t * 0.55) * S * 0.045 * wave;
      tx += wx; ty += wy;
      b.vx += (tx - b.x) * 0.035; b.vy += (ty - b.y) * 0.035;
      b.vx *= 0.86; b.vy *= 0.86; b.x += b.vx; b.y += b.vy;
      ctx.fillStyle = 'rgba(' + rgb + ',' + alpha.toFixed(2) + ')';
      ctx.fillRect(b.x - size / 2, b.y - size / 2, size, size);
    }

    for (const a of anchors.values()) {
      const n = Math.min(6, a.p.knots || 0);
      for (let k = 0; k < n; k++) {
        const kx = cx + a.x * S + Math.cos(k * 1.9 + hash(a.p.id) * 6) * 9;
        const ky = cy + a.y * S + Math.sin(k * 1.9 + hash(a.p.id) * 6) * 7;
        for (let d = 0; d < 5; d++) {
          const da = d / 5 * 6.283 + t * 1.4;
          ctx.fillStyle = 'rgba(' + pal.knot + ',0.85)';
          ctx.fillRect(kx + Math.cos(da) * 2.6 - 0.8, ky + Math.sin(da) * 2.6 - 0.8, 1.6, 1.6);
        }
      }
    }

    if (mouse) {
      let best = null, bd = 22;
      for (const a of anchors.values()) {
        const d = Math.hypot(cx + a.x * S - mouse.x, cy + a.y * S - mouse.y);
        if (d < bd) { bd = d; best = a; }
      }
      if (best) {
        const p = best.p;
        const days = Math.round((now - p.last) / 86400000);
        tip.textContent = p.label + (p.kind !== 'project' ? '  ·  ' + p.project : '') + '  ·  ' + (days ? days + 'd ago' : 'today') + (p.knots ? '  ·  ' + p.knots + ' correction' + (p.knots > 1 ? 's' : '') : '');
        tip.style.display = 'block';
        tip.style.left = Math.min(W - tip.offsetWidth - 4, mouse.x + 10) + 'px';
        tip.style.top = Math.max(2, mouse.y - 24) + 'px';
      } else tip.style.display = 'none';
    }
    requestAnimationFrame(frame);
  }

  cv.addEventListener('mousemove', e => { const r = cv.getBoundingClientRect(); mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; });
  cv.addEventListener('mouseleave', () => { mouse = null; tip.style.display = 'none'; });

  window.addEventListener('message', e => {
    const m = e.data;
    if (m && m.type === 'snapshot') { snap = m.data; rebuild(); }
  });
  setInterval(updateStatus, 2000);
  rebuild();
  requestAnimationFrame(frame);
  vscode.postMessage({ type: 'ready' });
})();
