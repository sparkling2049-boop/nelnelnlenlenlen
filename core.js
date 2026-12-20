// Dual-key PUF core: virtual devices, key extraction, threshold filtering, alignment search.
// Geometry: a "work" canvas is 384x384 px; the sample (1 x 1 cm) is its central 320x320 px.
// Analysis resamples the sample to 128x128 px: Serial Key = 64x64 cells -> 32x32 bits (2x2 diagonal comparison),
// PL Key = 32x32 domains of 4x4 px (4 subdomains) classified by chromaticity into R/G/B.
(function (G) {
  'use strict';
  const W = 384, S = 320, A = 128, N = 32, INSET = 0.9;
  const mk = (w, h) => {
    if (G.__mkCanvas) return G.__mkCanvas(w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  };
  const ctx2 = c => c.getContext('2d', { willReadFrequently: true });

  // ---------- PRNG ----------
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  const randn = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

  // ---------- virtual devices ----------
  // ~7 clusters per 310 um domain, median diameter 44 um (1.4 px at 320 px/cm)
  const cache = new Map();
  function clusters(seed) {
    if (cache.has(seed)) return cache.get(seed);
    const r = rng(seed * 7919 + 13), n = 7168, out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      out[i * 4] = r() * S; out[i * 4 + 1] = r() * S;
      out[i * 4 + 2] = Math.max(0.35, 0.7 * Math.exp(0.45 * randn(r))); // radius px
      out[i * 4 + 3] = 0.55 + 0.45 * r(); // optical density / brightness
    }
    cache.set(seed, out); if (cache.size > 40) cache.delete(cache.keys().next().value);
    return out;
  }
  // spray: stochastic droplets, later droplets overwrite; uncovered clusters stay Br-rich (G)
  function sprayStates(seed, gen) {
    const r = rng(seed * 104729 + gen * 7907 + 1), map = new Uint8Array(S * S).fill(1);
    const nd = 4800;
    for (let k = 0; k < nd; k++) {
      const x = r() * S, y = r() * S, rad = Math.max(1, 2.5 * Math.exp(0.3 * randn(r))), st = r() < 0.5 ? 0 : 2;
      const x0 = Math.max(0, Math.floor(x - rad)), x1 = Math.min(S - 1, Math.ceil(x + rad));
      const y0 = Math.max(0, Math.floor(y - rad)), y1 = Math.min(S - 1, Math.ceil(y + rad));
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) if ((xx - x) ** 2 + (yy - y) ** 2 <= rad * rad) map[yy * S + xx] = st;
    }
    const cl = clusters(seed), n = cl.length / 4, st = new Uint8Array(n);
    for (let i = 0; i < n; i++) st[i] = map[Math.min(S - 1, cl[i * 4 + 1] | 0) * S + Math.min(S - 1, cl[i * 4] | 0)];
    return st;
  }
  const PLC = [[255, 70, 40], [60, 255, 90], [70, 110, 255]];
  // mode: 'vis' | 'uv'; gen: PL generation, or {reset: stateIndex}; jitter: capture perturbation
  function renderVirtual(seed, mode, gen, jitter, jseed) {
    const c = mk(W, W), g = ctx2(c), r = rng(jseed == null ? (Math.random() * 1e9) | 0 : jseed);
    const j = jitter ? { dx: (r() - 0.5) * 12, dy: (r() - 0.5) * 12, rot: (r() - 0.5) * 4 * Math.PI / 180, gain: 0.85 + r() * 0.3, noise: 7 } : { dx: 0, dy: 0, rot: 0, gain: 1, noise: 2 };
    g.fillStyle = mode === 'vis' ? '#c9ced2' : '#07080a'; g.fillRect(0, 0, W, W);
    g.save(); g.translate(W / 2 + j.dx, W / 2 + j.dy); g.rotate(j.rot); g.translate(-S / 2, -S / 2);
    if (mode === 'vis') { g.fillStyle = '#e4e7ea'; g.fillRect(0, 0, S, S); }
    else { g.fillStyle = '#0b0c10'; g.fillRect(0, 0, S, S); }
    const cl = clusters(seed), n = cl.length / 4;
    const st = mode === 'uv' ? (typeof gen === 'object' ? null : sprayStates(seed, gen)) : null;
    for (let i = 0; i < n; i++) {
      const x = cl[i * 4], y = cl[i * 4 + 1], rad = cl[i * 4 + 2], d = cl[i * 4 + 3];
      if (mode === 'vis') { const v = (150 - 90 * d) | 0; g.fillStyle = `rgb(${v},${v + 4},${v + 10})`; }
      else { const s = st ? st[i] : gen.reset, col = PLC[s]; g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.45 + 0.55 * d})`; }
      g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill();
    }
    g.restore();
    const im = g.getImageData(0, 0, W, W), p = im.data, rr = rng((r() * 1e9) | 0);
    for (let i = 0; i < p.length; i += 4) {
      const nz = randn(rr) * j.noise;
      for (let k = 0; k < 3; k++) p[i + k] = Math.max(0, Math.min(255, p[i + k] * j.gain + nz));
    }
    g.putImageData(im, 0, 0);
    return c;
  }

  // ---------- photo -> work canvas ----------
  // crop: {cx, cy, s} in source pixels: square that should contain the 1 cm sample
  function toWork(src, crop) {
    const big = crop.s * W / S;
    let cur = src, sx = crop.cx - big / 2, sy = crop.cy - big / 2, sw = big;
    // halve in steps to avoid aliasing
    while (sw > W * 2) {
      const half = Math.ceil(sw / 2), t = mk(half, half), tg = ctx2(t);
      tg.imageSmoothingQuality = 'high'; tg.fillStyle = '#000'; tg.fillRect(0, 0, half, half);
      tg.drawImage(cur, sx, sy, sw, sw, 0, 0, half, half);
      cur = t; sx = 0; sy = 0; sw = half;
    }
    const w = mk(W, W), wg = ctx2(w); wg.imageSmoothingQuality = 'high'; wg.fillStyle = '#000'; wg.fillRect(0, 0, W, W);
    wg.drawImage(cur, sx, sy, sw, sw, 0, 0, W, W);
    return w;
  }

  // ---------- analysis ----------
  let ac = null, ag = null;
  function analyze(work, t) {
    if (!ac) { ac = mk(A, A); ag = ctx2(ac); }
    t = t || { dx: 0, dy: 0, r: 0, s: 1 };
    ag.setTransform(1, 0, 0, 1, 0, 0); ag.fillStyle = '#000'; ag.fillRect(0, 0, A, A);
    ag.imageSmoothingEnabled = true; ag.imageSmoothingQuality = 'high';
    ag.translate(A / 2, A / 2); ag.rotate(t.r * Math.PI / 180); ag.scale(A / (S * INSET) * t.s, A / (S * INSET) * t.s); ag.translate(-W / 2 - t.dx, -W / 2 - t.dy); // keys come from the central 90%: the outermost 5% on each side is never used
    ag.drawImage(work, 0, 0);
    ag.setTransform(1, 0, 0, 1, 0, 0);
    return ag.getImageData(0, 0, A, A).data;
  }
  function serialKey(px) {
    const c = new Float32Array(64 * 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      let s = 0;
      for (let k = 0; k < 4; k++) { const i = ((2 * y + (k >> 1)) * A + 2 * x + (k & 1)) * 4; s += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; }
      c[y * 64 + x] = s;
    }
    const bits = new Uint8Array(N * N), margin = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const a = c[2 * y * 64 + 2 * x], b = c[2 * y * 64 + 2 * x + 1], cc = c[(2 * y + 1) * 64 + 2 * x], d = c[(2 * y + 1) * 64 + 2 * x + 1];
      const diff = (a + d) - (b + cc); bits[y * N + x] = diff > 0 ? 1 : 0; margin[y * N + x] = Math.abs(diff);
    }
    return { key: bits, margin };
  }
  const DEFREF = [[0.60, 0.27, 0.13], [0.22, 0.60, 0.18], [0.24, 0.24, 0.52]];
  // Domain colours after removing the background level of each channel (black level, ambient
  // light, UV lamp leak): the emitting dots cover a minority of the area, so a low percentile
  // of each channel is the background.
  function domains(px) {
    const bg = [0, 1, 2].map(c => { const v = new Uint8Array(A * A); for (let i = 0; i < A * A; i++) v[i] = px[i * 4 + c]; v.sort(); return v[Math.floor(A * A * 0.3)]; });
    const ch = new Float32Array(N * N * 3), I = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let R = 0, Gg = 0, B = 0;
      for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 4; xx++) { const i = ((4 * y + yy) * A + 4 * x + xx) * 4; R += Math.max(0, px[i] - bg[0]); Gg += Math.max(0, px[i + 1] - bg[1]); B += Math.max(0, px[i + 2] - bg[2]); }
      const s = R + Gg + B + 1e-6, k = y * N + x; ch[k * 3] = R / s; ch[k * 3 + 1] = Gg / s; ch[k * 3 + 2] = B / s; I[k] = s;
    }
    return { ch, I };
  }
  function classify(dm, ref) {
    const n = N * N, key = new Uint8Array(n), margin = new Float32Array(n);
    let mI = 0; for (let k = 0; k < n; k++) mI += dm.I[k]; mI /= n;
    for (let k = 0; k < n; k++) {
      const d = ref.map(r => Math.hypot(dm.ch[k * 3] - r[0], dm.ch[k * 3 + 1] - r[1], dm.ch[k * 3 + 2] - r[2]));
      let b = 0; for (let q = 1; q < 3; q++) if (d[q] < d[b]) b = q;
      const sorted = [...d].sort((p, q) => p - q);
      key[k] = b; margin[k] = dm.I[k] < 0.25 * mI ? 0 : (sorted[1] - sorted[0]) * Math.min(1, dm.I[k] / mI); // empty domains carry no colour
    }
    return { key, margin };
  }
  // k-means calibration of the three emission colours on the enrollment image
  function calibrate(dm, init) {
    let ref = (init || DEFREF).map(r => r.slice());
    const n = N * N; let mI = 0; for (let k = 0; k < n; k++) mI += dm.I[k]; mI /= n;
    for (let it = 0; it < 12; it++) {
      const acc = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      for (let k = 0; k < n; k++) {
        if (dm.I[k] < 0.3 * mI) continue;
        let b = 0, bd = 9;
        for (let q = 0; q < 3; q++) { const dd = Math.hypot(dm.ch[k * 3] - ref[q][0], dm.ch[k * 3 + 1] - ref[q][1], dm.ch[k * 3 + 2] - ref[q][2]); if (dd < bd) { bd = dd; b = q; } }
        for (let c = 0; c < 3; c++) acc[b][c] += dm.ch[k * 3 + c]; acc[b][3]++;
      }
      ref = ref.map((r, q) => acc[q][3] > 5 ? [acc[q][0] / acc[q][3], acc[q][1] / acc[q][3], acc[q][2] / acc[q][3]] : r);
    }
    return ref;
  }
  function plKey(px, ref) { return classify(domains(px), ref || DEFREF); }

  function tfMask(margin, frac) {
    const s = [...margin].sort((a, b) => a - b), th = s[Math.floor(s.length * frac)] ?? -1, m = new Uint8Array(margin.length);
    for (let i = 0; i < m.length; i++) m[i] = margin[i] >= th && margin[i] > 0 ? 1 : 0;
    return m;
  }
  function hd(a, b, mask) {
    let diff = 0, n = 0;
    for (let i = 0; i < a.length; i++) { if (mask && !mask[i]) continue; n++; if (a[i] !== b[i]) diff++; }
    return n ? diff / n : 1;
  }

  function enroll(work, kind, frac) {
    const px = analyze(work);
    if (kind === 'serial') { const k = serialKey(px); return { key: k.key, mask: tfMask(k.margin, frac), margin: k.margin }; }
    const dm = domains(px), ref = calibrate(dm), k = classify(dm, ref);
    return { key: k.key, mask: tfMask(k.margin, frac), ref };
  }

  // ---------- film detection (any quadrilateral) ----------
  const dimsOf = s => [s.naturalWidth || s.videoWidth || s.width, s.naturalHeight || s.videoHeight || s.height];
  function integral(a, w, h) {
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += a[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    return I;
  }
  function boxMean(a, w, h, r) {
    const I = integral(a, w, h), o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      o[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
    return o;
  }
  function otsu(a) {
    let mn = Infinity, mx = -Infinity; for (const v of a) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const H = new Float64Array(256), k = 255 / (mx - mn || 1); for (const v of a) H[((v - mn) * k) | 0]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * H[i];
    let wB = 0, sB = 0, best = 0, th = 128;
    for (let i = 0; i < 256; i++) { wB += H[i]; if (!wB) continue; const wF = a.length - wB; if (!wF) break; sB += i * H[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; th = i; } }
    return mn + th / k;
  }
  function hull(pts) {
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  const tri = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  function maxQuad(H) {
    const n = H.length; let best = null, ba = -1;
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      let a1 = -1, k1 = -1, a2 = -1, k2 = -1;
      for (let k = i + 1; k < j; k++) { const t = tri(H[i], H[k], H[j]); if (t > a1) { a1 = t; k1 = k; } }
      for (let k = j + 1; k < n + i; k++) { const t = tri(H[i], H[k % n], H[j]); if (t > a2) { a2 = t; k2 = k % n; } }
      if (k1 >= 0 && k2 >= 0 && a1 + a2 > ba) { ba = a1 + a2; best = [H[i], H[k1], H[j], H[k2]]; }
    }
    return best;
  }
  function orderQuad(q) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    q = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx)); // clockwise on screen
    let s = 0; for (let i = 1; i < 4; i++) if (q[i][0] + q[i][1] < q[s][0] + q[s][1]) s = i;
    return [0, 1, 2, 3].map(i => q[(s + i) % 4]);
  }
  // Film detection without assumptions about the background: several feature maps
  // (luminance texture, colour texture, brightness, darkness) are segmented, and the
  // candidate whose blob best fills a convex, roughly rectangular quad wins.
  function feat(p, w, h, type, rr) {
    rr = rr || 3;
    const n = w * h, gray = new Float32Array(n);
    for (let i = 0; i < n; i++) gray[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2];
    const tex = a => { const m = boxMean(a, w, h, rr), sq = boxMean(a.map(v => v * v), w, h, rr); return boxMean(m.map((v, i) => Math.sqrt(Math.max(0, sq[i] - v * v))), w, h, rr); };
    if (type === 'tex') return tex(gray);
    if (type === 'ctex') { const c = new Float32Array(n); for (let i = 0; i < n; i++) { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2]; c[i] = Math.max(r, g, b) - Math.min(r, g, b); } return tex(c); }
    if (type === 'dots') { // saturated emitting dots (UV)
      const cs = new Uint8Array(n), mxs = new Uint8Array(n); for (let i = 0; i < n; i++) { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2]; mxs[i] = Math.max(r, g, b); cs[i] = mxs[i] - Math.min(r, g, b); }
      const sorted = cs.slice().sort(), thc = Math.max(12, 0.35 * sorted[Math.floor(n * 0.99)]); // adapts to exposure
      const m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = cs[i] > thc && cs[i] > 0.3 * mxs[i] ? 1 : 0; return boxMean(m, w, h, 2);
    }
    if (type === 'cont') { // local contrast density (dots or clusters on any background)
      const mb = boxMean(gray, w, h, 2), m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = Math.abs(gray[i] - mb[i]) > 14 ? 1 : 0; return boxMean(m, w, h, 2);
    }
    if (type === 'bright') return boxMean(gray, w, h, 2);
    return boxMean(gray.map(v => 255 - v), w, h, 2);
  }
  const polyArea = q => Math.abs(q.reduce((s, p, i) => s + p[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * p[1], 0)) / 2;
  function candidates(f, w, h, rdiv) {
    const th = otsu(f), r = Math.max(1, Math.round(Math.min(w, h) / (rdiv || 60)));
    let bin = new Float32Array(w * h); for (let i = 0; i < w * h; i++) bin[i] = f[i] > th ? 1 : 0;
    bin = boxMean(bin, w, h, r).map(v => v > 0.01 ? 1 : 0); bin = boxMean(bin, w, h, r).map(v => v > 0.99 ? 1 : 0);
    bin = boxMean(bin, w, h, r).map(v => v > 0.99 ? 1 : 0); bin = boxMean(bin, w, h, r).map(v => v > 0.01 ? 1 : 0);
    const lab = new Int32Array(w * h).fill(-1), stack = [], out = [];
    for (let s = 0; s < w * h; s++) {
      if (!bin[s] || lab[s] >= 0) continue;
      lab[s] = s; stack.push(s); let area = 0; const edge = [];
      while (stack.length) {
        const q = stack.pop(), x = q % w, y = (q / w) | 0; area++; let bd = false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) { bd = true; continue; }
          const nq = ny * w + nx; if (!bin[nq]) { bd = true; continue; } if (lab[nq] < 0) { lab[nq] = s; stack.push(nq); }
        }
        if (bd) edge.push([x, y]);
      }
      if (area < 0.012 * w * h || area > 0.92 * w * h) continue;
      let H = hull(edge); if (H.length > 64) { const k = H.length / 64; H = Array.from({ length: 64 }, (_, i) => H[Math.floor(i * k)]); }
      if (H.length < 4) continue;
      const q = maxQuad(H); if (!q) continue;
      const Q = orderQuad(q), qa = polyArea(Q), fill = area / qa;
      const ang = Q.map((p, i) => { const a = Q[(i + 3) % 4], b = Q[(i + 1) % 4], v1 = [a[0] - p[0], a[1] - p[1]], v2 = [b[0] - p[0], b[1] - p[1]]; return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2))))) * 180 / Math.PI; });
      const angPen = ang.every(a => a > 55 && a < 125) ? 1 : 0.15;
      const m = 0.015 * Math.max(w, h), touch = Q.filter(p => p[0] < m || p[1] < m || p[0] > w - m || p[1] > h - m).length;
      const sides = Q.map((p, i) => Math.hypot(p[0] - Q[(i + 1) % 4][0], p[1] - Q[(i + 1) % 4][1])), asp = Math.min(...sides) / Math.max(...sides);
      const cx = Q.reduce((s2, p) => s2 + p[0], 0) / 4, cy = Q.reduce((s2, p) => s2 + p[1], 0) / 4, cen = Math.max(0.2, 1 - Math.hypot(cx - w / 2, cy - h / 2) / Math.hypot(w / 2, h / 2));
      const score = Math.pow(area / (w * h), 0.3) * fill ** 3 * angPen * (touch >= 2 ? 0.1 : touch ? 0.6 : 1) * Math.min(1, asp / 0.45) * cen;
      out.push({ Q, score, fill });
    }
    return out;
  }
  function detectQuad(src, kind, opts) {
    const RES = (opts && opts.res) || 1100;
    const [sw, sh] = dimsOf(src); if (!sw || !sh) return null;
    const sc = Math.min(1, 360 / Math.max(sw, sh)), w = Math.max(8, Math.round(sw * sc)), h = Math.max(8, Math.round(sh * sc));
    const c = mk(w, h), g = ctx2(c); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, w, h);
    const p = g.getImageData(0, 0, w, h).data;
    let bestTex = null, bestSolid = null;
    // fine dots vanish when the frame is shrunk, so 'dots' and 'cont' are measured at high resolution, then pooled
    const pooled = type => { const fm = featureMap(src, type, RES), o = new Float32Array(w * h), cnt = new Float32Array(w * h);
      for (let y = 0; y < fm.h; y++) { const gy = Math.min(h - 1, (y * h / fm.h) | 0); for (let x = 0; x < fm.w; x++) { const gi = gy * w + Math.min(w - 1, (x * w / fm.w) | 0); o[gi] += fm.f[y * fm.w + x]; cnt[gi]++; } }
      for (let i = 0; i < o.length; i++) o[i] /= cnt[i] || 1; return boxMean(o, w, h, 1); };
    for (const type of kind === 'uv' ? ['dots', 'cont', 'ctex', 'tex', 'bright', 'dark'] : ['cont', 'tex', 'ctex', 'dots', 'dark', 'bright']) {
      const isSolid = type === 'bright' || type === 'dark', wt = isSolid ? 1 : kind === 'uv' && type !== 'dots' ? 0.6 : 1;
      const fmap = type === 'dots' || type === 'cont' ? pooled(type) : feat(p, w, h, type);
      for (const rdiv of [60, 160]) for (const cnd of candidates(fmap, w, h, rdiv)) {
        cnd.score *= wt; const c2 = { ...cnd, type };
        if (isSolid) { if (cnd.fill > 0.9 && (!bestSolid || c2.score > bestSolid.score)) bestSolid = c2; }
        else if (!bestTex || c2.score > bestTex.score) bestTex = c2;
      }
    }
    // The film is the textured (dotted) region. A solid square only supplies sharper edges when it
    // encloses that region and is barely larger; a larger square has an empty border that is not film.
    let best = bestTex;
    if (bestSolid && bestTex) {
      const inside = (Q, pt) => Q.every((p0, i) => { const q = Q[(i + 1) % 4]; return (q[0] - p0[0]) * (pt[1] - p0[1]) - (q[1] - p0[1]) * (pt[0] - p0[0]) >= -2; });
      const r = polyArea(bestSolid.Q) / polyArea(bestTex.Q), encl = bestTex.Q.filter(pt => inside(bestSolid.Q, pt)).length >= 3;
      if (encl && r > 0.9 && r < 1.15) best = bestSolid;
      else if (!encl && bestSolid.score > 2.5 * bestTex.score) best = bestSolid;
    } else if (!bestTex) best = bestSolid;
    if (!best || best.score < 0.05) return null;
    const coarse = best.Q.map(([x, y]) => [(x + 0.5) / sc, (y + 0.5) / sc]);
    try { return refineQuad(src, coarse, best.type === 'dark' || best.type === 'bright' ? best.type : kind === 'uv' ? 'dots' : 'cont') || coarse; } catch (e) { return coarse; }
  }
  // edge refinement at higher resolution: find the inside/outside transition along each side's normal,
  // fit a line per side, intersect neighbouring lines
  function featureMap(src, type, maxSide) {
    const [sw, sh] = dimsOf(src), sc = Math.min(1, maxSide / Math.max(sw, sh)), w = Math.round(sw * sc), h = Math.round(sh * sc);
    const c = scaled(src, sc), p = ctx2(c).getImageData(0, 0, w, h).data;
    return { f: feat(p, w, h, type, 1), w, h, sc };
  }
  function refineQuad(src, quad, kind) {
    const { f, w, h, sc } = featureMap(src, kind, 900), Q = quad.map(([x, y]) => [x * sc, y * sc]);
    const at = (x, y) => { if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return NaN; const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0; return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + w] * (1 - fx) + f[i + w + 1] * fx) * fy; };
    const cx = Q.reduce((s, p) => s + p[0], 0) / 4, cy = Q.reduce((s, p) => s + p[1], 0) / 4;
    const lines = [];
    for (let s = 0; s < 4; s++) {
      const a = Q[s], b = Q[(s + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L;
      let nx = -ty, ny = tx; const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; if ((cx - mx) * nx + (cy - my) * ny > 0) { nx = -nx; ny = -ny; } // outward
      const R = Math.max(6, L * 0.04), pts = [];
      for (let k = 0; k < 30; k++) {
        const u = 0.12 + 0.76 * k / 29, px = a[0] + (b[0] - a[0]) * u, py = a[1] + (b[1] - a[1]) * u, prof = [];
        for (let t = -R; t <= R; t += 0.5) prof.push(at(px + nx * t, py + ny * t));
        if (prof.some(Number.isNaN)) continue;
        const n4 = Math.floor(prof.length / 4), inside = prof.slice(0, n4).reduce((x, y) => x + y, 0) / n4, outside = prof.slice(-n4).reduce((x, y) => x + y, 0) / n4;
        if (Math.abs(inside - outside) < 1e-3) continue;
        const mid = (inside + outside) / 2; let bestT = null;
        for (let i = 1; i < prof.length; i++) if ((prof[i - 1] - mid) * (prof[i] - mid) <= 0 && prof[i - 1] !== prof[i]) { const t = -R + (i - 1) * 0.5 + 0.5 * (mid - prof[i - 1]) / (prof[i] - prof[i - 1]); if (bestT == null || Math.abs(t) < Math.abs(bestT)) bestT = t; }
        if (bestT != null) pts.push([px + nx * bestT, py + ny * bestT]);
      }
      if (pts.length < 8) return null;
      let use = pts, line;
      for (let it = 0; it < 3; it++) {
        const mx2 = use.reduce((s, p) => s + p[0], 0) / use.length, my2 = use.reduce((s, p) => s + p[1], 0) / use.length;
        let sxx = 0, sxy = 0, syy = 0; for (const [x, y] of use) { sxx += (x - mx2) ** 2; sxy += (x - mx2) * (y - my2); syy += (y - my2) ** 2; }
        const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), dx = Math.cos(th), dy = Math.sin(th);
        line = { x: mx2, y: my2, dx, dy };
        const res = pts.map(([x, y]) => Math.abs((x - mx2) * dy - (y - my2) * dx)), lim = Math.max(1, [...res].sort((p, q) => p - q)[Math.floor(res.length * 0.7)] * 2);
        use = pts.filter((_, i) => res[i] <= lim); if (use.length < 6) break;
      }
      lines.push(line);
    }
    const out = [];
    for (let s = 0; s < 4; s++) {
      const l1 = lines[(s + 3) % 4], l2 = lines[s], den = l1.dx * l2.dy - l1.dy * l2.dx;
      if (Math.abs(den) < 1e-6) return null;
      const t = ((l2.x - l1.x) * l2.dy - (l2.y - l1.y) * l2.dx) / den, p = [l1.x + l1.dx * t, l1.y + l1.dy * t];
      if (Math.hypot(p[0] - Q[s][0], p[1] - Q[s][1]) > 0.06 * Math.hypot(Q[s][0] - Q[(s + 1) % 4][0], Q[s][1] - Q[(s + 1) % 4][1])) return null;
      out.push([p[0] / sc, p[1] / sc]);
    }
    return out;
  }

  // ---------- perspective warp: quad in source -> square sample in work canvas ----------
  function homog(from, to) { // to = H(from)
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [u, v] = to[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    for (let c = 0; c < 8; c++) {
      let piv = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]];
      for (let r = 0; r < 8; r++) { if (r === c) continue; const k = A[r][c] / A[c][c]; for (let q = c; q < 8; q++) A[r][q] -= k * A[c][q]; b[r] -= k * b[c]; }
    }
    return b.map((v, i) => v / A[i][i]);
  }
  function scaled(src, k) {
    const [sw, sh] = dimsOf(src); let cur = src, cw = sw, ch = sh; const tw = Math.max(1, Math.round(sw * k)), th = Math.max(1, Math.round(sh * k));
    while (cw / 2 >= tw * 1.0001 && cw > 2) { const nw = Math.ceil(cw / 2), nh = Math.ceil(ch / 2), t = mk(nw, nh); ctx2(t).drawImage(cur, 0, 0, nw, nh); cur = t; cw = nw; ch = nh; }
    const o = mk(tw, th), og = ctx2(o); og.imageSmoothingQuality = 'high'; og.drawImage(cur, 0, 0, tw, th); return o;
  }
  function warpToWork(src, quad) {
    const side = (quad.reduce((s, p, i) => s + Math.hypot(p[0] - quad[(i + 1) % 4][0], p[1] - quad[(i + 1) % 4][1]), 0)) / 4;
    const k = Math.min(1, 700 / side), sc = scaled(src, k), sw = sc.width, sh = sc.height;
    const sp = ctx2(sc).getImageData(0, 0, sw, sh).data, O = 2 * W, m = (O - 2 * S) / 2;
    const Hm = homog([[m, m], [O - m, m], [O - m, O - m], [m, O - m]], quad.map(([x, y]) => [x * k, y * k]));
    const out = mk(O, O), og = ctx2(out), im = og.createImageData(O, O), d = im.data;
    for (let y = 0; y < O; y++) for (let x = 0; x < O; x++) {
      const den = Hm[6] * x + Hm[7] * y + 1, X = (Hm[0] * x + Hm[1] * y + Hm[2]) / den, Y = (Hm[3] * x + Hm[4] * y + Hm[5]) / den, o = (y * O + x) * 4;
      d[o + 3] = 255;
      if (X < 0 || Y < 0 || X >= sw - 1 || Y >= sh - 1) continue;
      const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, i = (y0 * sw + x0) * 4, j = i + sw * 4;
      for (let c = 0; c < 3; c++) d[o + c] = (sp[i + c] * (1 - fx) + sp[i + 4 + c] * fx) * (1 - fy) + (sp[j + c] * (1 - fx) + sp[j + 4 + c] * fx) * fy;
    }
    og.putImageData(im, 0, 0);
    const w = mk(W, W), wg = ctx2(w); wg.imageSmoothingQuality = 'high'; wg.drawImage(out, 0, 0, W, W);
    return w;
  }

  // Final edge trim on the straightened image: walk in from each side's midline until the
  // film's dot density is reached, so background outside the film never enters the key.
  function trimWork(work, kind) {
    const g = ctx2(work), p = g.getImageData(0, 0, W, W).data, f = feat(p, W, W, kind === 'uv' ? 'dots' : 'cont', 1);
    const lo = (W - S) / 2, hi = W - lo, c0 = Math.round(W / 2 - S * 0.3), c1 = Math.round(W / 2 + S * 0.3);
    const prof = (side, t) => { let s2 = 0; for (let u = c0; u < c1; u++) { const x = side === 'l' ? t : side === 'r' ? W - 1 - t : u, y = side === 't' ? t : side === 'b' ? W - 1 - t : u; s2 += f[y * W + x]; } return s2 / (c1 - c0); };
    const inner = []; for (let y = c0; y < c1; y += 2) for (let x = c0; x < c1; x += 2) inner.push(f[y * W + x]); inner.sort((a, b) => a - b);
    const lvl = inner[inner.length >> 1]; if (!(lvl > 0)) return work;
    const edge = {};
    for (const sd of ['l', 'r', 't', 'b']) {
      // from 25% inside the nominal edge, step outward until density stays below half the interior level
      let t = Math.round(lo + S * 0.25), run = 0, e = 0;
      for (; t >= 2; t--) { if (prof(sd, t) < 0.5 * lvl) { if (++run >= 3) { e = t + 3; break; } } else run = 0; }
      edge[sd] = e || lo; // nothing found: keep nominal
    }
    const x0 = edge.l, x1 = W - 1 - edge.r, y0 = edge.t, y1 = W - 1 - edge.b, nw = x1 - x0, nh = y1 - y0;
    if (nw < S * 0.75 || nh < S * 0.75 || nw > S * 1.15 || nh > S * 1.15) return work;
    if (Math.abs(x0 - lo) < 1.5 && Math.abs(y0 - lo) < 1.5 && Math.abs(x1 - hi) < 1.5 && Math.abs(y1 - hi) < 1.5) return work;
    const o = mk(W, W), og = ctx2(o); og.fillStyle = '#000'; og.fillRect(0, 0, W, W); og.imageSmoothingQuality = 'high';
    const kx = S / nw, ky = S / nh; // map [x0,x1] -> [lo,hi]
    og.drawImage(work, 0, 0, W, W, lo - x0 * kx, lo - y0 * ky, W * kx, W * ky);
    return o;
  }

  // alignment search over the four 90-degree orientations (a square film has no marked corner),
  // small rotations and shifts, then refinement; returns lowest HD
  function match(work, ref, mask, kind, colRef, opts) {
    // the camera's white balance and exposure differ from enrollment: recalibrate the three
    // emission colours on this photo, starting from the enrolled ones so R, G and B keep their labels
    if (kind !== 'serial') colRef = calibrate(domains(analyze(work)), colRef || DEFREF);
    const f = kind === 'serial' ? px => serialKey(px).key : px => plKey(px, colRef).key;
    let best = { hd: 2 };
    const tryT = t => { const k = f(analyze(work, t)); const h = hd(k, ref, mask); if (h < best.hd) best = { hd: h, t, key: k }; };
    // coarse search uses the central domains only: they barely move when the outline's size is off
    const cmask = Uint8Array.from(mask || new Uint8Array(N * N).fill(1), (v, i) => { const x = i % N, y = (i / N) | 0; return v && x >= 8 && x < 24 && y >= 8 && y < 24 ? 1 : 0; });
    let cands = [];
    const tryC = t => { const k = f(analyze(work, t)); cands.push({ hd: hd(k, ref, cmask), t }); };
    const R = (opts && opts.range) || 9, st = 3;
    const stage = s0 => {
      cands = [];
      for (const o of [0, 90, 180, 270]) for (const r of [-3, 0, 3]) for (let dx = -R; dx <= R; dx += st) for (let dy = -R; dy <= R; dy += st) tryC({ dx, dy, r: o + r, s: s0 });
      // keep the three best first-pass poses, each from a different orientation, and check them with the full key
      cands.sort((a, b) => a.hd - b.hd); const top = [], seen = new Set();
      for (const c of cands) { const o = Math.round(c.t.r / 90) & 3; if (seen.has(o)) continue; seen.add(o); top.push(c); if (top.length === 3) break; }
      for (const c of top) {
        tryT(c.t);
        // the outline can be a few percent too large or small: scan scale too (about +-10%)
        const o = c.t; for (let sc = 0.9; sc <= 1.101; sc += 0.025) for (let dx = -6; dx <= 6; dx += 3) for (let dy = -6; dy <= 6; dy += 3) tryT({ dx: o.dx + dx, dy: o.dy + dy, r: o.r, s: sc });
      }
    };
    stage(1);
    if (best.hd > 0.2) { stage(0.94); stage(1.06); } // poor first result: retry the coarse search at other sizes
    const b0 = best.t;
    for (const r of [-1, 0, 1]) for (const s of [b0.s - 0.012, b0.s, b0.s + 0.012]) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++)
      tryT({ dx: b0.dx + i * 0.75, dy: b0.dy + j * 0.75, r: b0.r + r, s: s });
    if (opts && opts.polish) best = polish(work, best, ref, mask, f);
    return best;
  }
  // residual perspective: move each sample corner a little and keep moves that lower the HD
  function polish(work, best, ref, mask, f) {
    const t = best.t, al = mk(W, W), g = ctx2(al);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, W); g.imageSmoothingQuality = 'high';
    g.translate(W / 2, W / 2); g.rotate(t.r * Math.PI / 180); g.scale(t.s, t.s); g.translate(-W / 2 - t.dx, -W / 2 - t.dy); g.drawImage(work, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
    const src = g.getImageData(0, 0, W, W).data, m = (W - S) / 2, sq = [[m, m], [W - m, m], [W - m, W - m], [m, W - m]];
    const out = mk(W, W), og = ctx2(out), im = og.createImageData(W, W), d = im.data;
    const render = off => {
      const Hm = homog(sq, sq.map((p, i) => [p[0] + off[i * 2], p[1] + off[i * 2 + 1]]));
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        const den = Hm[6] * x + Hm[7] * y + 1, X = (Hm[0] * x + Hm[1] * y + Hm[2]) / den, Y = (Hm[3] * x + Hm[4] * y + Hm[5]) / den, o = (y * W + x) * 4;
        d[o + 3] = 255; if (X < 0 || Y < 0 || X >= W - 1 || Y >= W - 1) { d[o] = d[o + 1] = d[o + 2] = 0; continue; }
        const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, i = (y0 * W + x0) * 4, j = i + W * 4;
        for (let c = 0; c < 3; c++) d[o + c] = (src[i + c] * (1 - fx) + src[i + 4 + c] * fx) * (1 - fy) + (src[j + c] * (1 - fx) + src[j + 4 + c] * fx) * fy;
      }
      og.putImageData(im, 0, 0);
      const k = f(analyze(out)); return { hd: hd(k, ref, mask), key: k };
    };
    let off = new Array(8).fill(0), cur = render(off);
    for (const step of [3, 1.5, 0.75]) for (let pass = 0; pass < 2; pass++) {
      let moved = false;
      for (let p = 0; p < 8; p++) for (const sgn of [1, -1]) {
        const o2 = off.slice(); o2[p] += sgn * step; const r = render(o2);
        if (r.hd < cur.hd) { cur = r; off = o2; moved = true; break; }
      }
      if (!moved) break;
    }
    return cur.hd < best.hd ? { hd: cur.hd, t: best.t, key: cur.key, corners: off } : best;
  }

  const k2s = k => Array.from(k).join('');
  const s2k = s => Uint8Array.from(s, ch => +ch);
  async function sha(str) {
    const buf = await G.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  }

  G.PUF = { W, S, A, N, INSET, mk, rng, renderVirtual, sprayStates, toWork, detectQuad, warpToWork, trimWork, homog, analyze, serialKey, plKey, domains, calibrate, classify, tfMask, hd, enroll, match, k2s, s2k, sha, PLC };
})(typeof window !== 'undefined' ? window : globalThis);
