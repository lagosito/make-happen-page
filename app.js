/* Soft tube lettering for Make Happen GmbH — original implementation.
   Letters are elastic tubes: stroke spines become particle chains that spring
   back to rest, collide with each other and confine to the viewport. */
(() => {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const canvas = document.querySelector('#letters');
  const ctx = canvas.getContext('2d');
  const controls = document.querySelector('#letter-controls');
  const infoButton = document.querySelector('#info');
  const about = document.querySelector('#about');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const WORD = canvas?.dataset?.word || 'MAKEHAPPENGMBH';
  const LABEL = canvas?.dataset?.label || 'MAKE HAPPEN GMBH';

  /* ---------------- stroke shapes (unit box: x ~ ±.3, y ~ ±.35; y negative = up) ---------------- */
  const line = (...pts) => ({ points: pts.map(([x, y]) => ({ x, y })) });
  const oval = (start, end, cx = 0, cy = 0, rx = .32, ry = .36, closed = false) => ({
    closed,
    points: Array.from({ length: 25 }, (_, i) => {
      const a = start + (end - start) * i / 24;
      return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
    }),
  });
  const STROKES = {
    M: [line([-.3, .35], [-.3, -.35], [0, .05], [.3, -.35], [.3, .35])],
    A: [line([-.33, .35], [0, -.35], [.33, .35]), line([-.16, .09], [.16, .09])],
    K: [line([-.3, -.35], [-.3, .35]), line([.3, -.35], [-.3, 0]), line([-.3, 0], [.3, .35])],
    E: [line([-.29, -.35], [-.29, .35]), line([-.29, -.35], [.3, -.35]), line([-.29, 0], [.22, 0]), line([-.29, .35], [.3, .35])],
    H: [line([-.3, -.35], [-.3, .35]), line([.3, -.35], [.3, .35]), line([-.3, 0], [.3, 0])],
    P: [line([-.3, -.35], [-.3, .35]), oval(-Math.PI / 2, Math.PI / 2, -.3, -.15, .6, .2)],
    N: [line([-.3, .35], [-.3, -.35], [.3, .35], [.3, -.35])],
    G: [oval(.2 * Math.PI, 1.75 * Math.PI, 0, 0, .32, .36), line([.3, .1], [.04, .1]), line([.3, .1], [.3, .21])],
    B: [line([-.3, -.35], [-.3, .35]), oval(-Math.PI / 2, Math.PI / 2, -.3, -.155, .5, .195), oval(-Math.PI / 2, Math.PI / 2, -.3, .165, .55, .185)],
  };
  // Target drawn width/height per letter, and each glyph's local x-extent.
  const WH = { M: .95, A: .85, K: .80, E: .62, H: .80, P: .66, N: .82, G: .86, B: .68 };
  let rowScalesOut = [];
  const XEXT = { M: .6, A: .66, K: .6, E: .59, H: .6, P: .6, N: .6, G: .64, B: .55 };
  // Tube fatness relative to pose.h (pose.h = drawn height / .7).
  const RADF = { E: .13, P: .13, B: .13, G: .13, A: .13, K: .13, M: .13, H: .13, N: .13 };
  const radiusFor = (char, w, h) => Math.max(6, Math.min(w * .25, h * (RADF[char] ?? .14)));

  /* ---------------- Glyph ---------------- */
  class Glyph {
    constructor(char, pose) {
      this.char = char;
      this.w = pose.w; this.h = pose.h;
      this.angle = pose.angle || 0;
      this.cx = pose.x; this.cy = pose.y;
      this.radius = radiusFor(char, this.w, this.h);
      this.nodes = []; this.paths = []; this.links = [];
      this.scale = 1; this.z = 0;
      const co = Math.cos(this.angle), si = Math.sin(this.angle);
      for (const stroke of STROKES[char]) {
        const local = stroke.points.map(p => ({ x: p.x * this.w, y: p.y * this.h }));
        const lengths = [0];
        let total = 0;
        for (let i = 1; i < local.length; i++) { total += Math.hypot(local[i].x - local[i - 1].x, local[i].y - local[i - 1].y); lengths.push(total); }
        const count = Math.max(3, Math.ceil(total / (this.radius * .35)));
        const path = [];
        for (let i = 0; i <= count; i++) {
          if (stroke.closed && i === count) break;
          const d = total * i / count;
          let j = 1;
          while (j < lengths.length - 1 && lengths[j] < d) j++;
          const t = (d - lengths[j - 1]) / ((lengths[j] - lengths[j - 1]) || 1);
          const lx = local[j - 1].x + (local[j].x - local[j - 1].x) * t;
          const ly = local[j - 1].y + (local[j].y - local[j - 1].y) * t;
          const isEnd = !stroke.closed && (i === 0 || i === count);
          const reach = this.radius * (isEnd ? 1.1 : .28);
          let node = null, best = reach;
          for (const m of this.nodes) {
            const dd = Math.hypot(m.lx - lx, m.ly - ly);
            if (dd < best) { node = m; best = dd; }
          }
          if (!node) {
            const ox = lx * co - ly * si, oy = lx * si + ly * co;
            node = { body: this, lx, ly, ox, oy, x: this.cx + ox, y: this.cy + oy, vx: 0, vy: 0, rx: this.radius, ry: this.radius };
            this.nodes.push(node);
          }
          if (path.at(-1) !== node) path.push(node);
        }
        for (let i = 1; i < path.length; i++) this.link(path[i - 1], path[i]);
        if (stroke.closed) this.link(path.at(-1), path[0]);
        this.paths.push({ nodes: path, closed: !!stroke.closed });
      }
      // Brace junctions: weldings already hold crossing strokes; braces keep any
      // remaining close-but-distinct node pairs from hinging.
      const owners = new Map(this.nodes.map(n => [n, new Set()]));
      this.paths.forEach(p => p.nodes.forEach(n => owners.get(n).add(p)));
      for (let i = 0; i < this.nodes.length; i++) for (let j = i + 1; j < this.nodes.length; j++) {
        const a = this.nodes[i], b = this.nodes[j];
        const shares = [...owners.get(a)].some(p => owners.get(b).has(p));
        if (!shares && Math.hypot(a.lx - b.lx, a.ly - b.ly) < this.radius * 2.2) this.link(a, b);
      }
      this.update();
    }
    link(a, b) { this.links.push({ a, b, length: Math.hypot(a.lx - b.lx, a.ly - b.ly) }); }
    update() {
      let sx = 0, sy = 0;
      for (const n of this.nodes) { sx += n.x; sy += n.y; }
      this.cx = sx / this.nodes.length; this.cy = sy / this.nodes.length;
    }
    hitTest(p) { return this.nodes.some(n => ((p.x - n.x) ** 2 + (p.y - n.y) ** 2) / ((n.rx + 2) ** 2) <= 1.1); }
  }

  function scaleGlyph(glyph, k) {
    glyph.update();
    glyph.w *= k; glyph.h *= k; glyph.radius *= k;
    for (const n of glyph.nodes) {
      n.ox *= k; n.oy *= k; n.lx *= k; n.ly *= k;
      n.x = glyph.cx + n.ox; n.y = glyph.cy + n.oy;
      n.vx = 0; n.vy = 0;
    }
    for (const n of glyph.nodes) { n.rx *= k; n.ry *= k; }
    for (const l of glyph.links) l.length *= k;
  }

  /* ---------------- World ---------------- */
  class World {
    constructor(width, height, glyphs) {
      this.width = width; this.height = height;
      this.glyphs = glyphs;
      this.nodes = glyphs.flatMap(g => g.nodes);
      this.nodes.forEach((n, i) => { n.id = i; });
      for (const g of glyphs) for (const n of g.nodes) n.body = g;
      this.drag = null;
      this.panel = null;
      this.energy = 1;
      this.returning = 0;
      this.home = null;
      this.reducedMotion = false;
      this.neighbors = new Set();
      for (const g of glyphs) {
        for (let i = 0; i < g.nodes.length; i++) for (let j = i + 1; j < g.nodes.length; j++) {
          const a = g.nodes[i], b = g.nodes[j];
          if (Math.hypot(a.lx - b.lx, a.ly - b.ly) < g.radius * 2.1) this.neighbors.add(Math.min(a.id, b.id) * this.nodes.length + Math.max(a.id, b.id));
        }
        for (const l of g.links) this.neighbors.add(Math.min(l.a.id, l.b.id) * this.nodes.length + Math.max(l.a.id, l.b.id));
      }
      for (let i = 0; i < 25; i++) this.solve();
      for (const g of glyphs) g.update();
      this.sleep();
    }
    get busy() { return this.glyphs.some(g => g.puff) || this.returning > 0; }
    grab(glyph, point) {
      let node = glyph.nodes[0], best = Infinity;
      for (const n of glyph.nodes) { const d = (n.x - point.x) ** 2 + (n.y - point.y) ** 2; if (d < best) { node = n; best = d; } }
      this.drag = { glyph, node, x: point.x, y: point.y, dx: 0, dy: 0 };
    }
    release() { this.drag = null; }
    nudge(index, x, y) { const g = this.glyphs[index]; if (g) for (const n of g.nodes) { n.vx += x; n.vy += y; } }
    sleep() {
      this.drag = null;
      for (const g of this.glyphs) for (const n of g.nodes) { n.vx = 0; n.vy = 0; }
      this.energy = 0;
    }
    saveHome() { if (!(this.returning > 0)) { this.home = this.nodes.map(n => [n.x, n.y]); this.returning = 0; } }
    returnHome() { if (this.home) { this.returning = 180; this.energy = 1; } }
    followHome() {
      if (!(this.returning > 0) || !this.home) return;
      const alpha = .05 * Math.min(1, --this.returning / 60);
      this.nodes.forEach((n, i) => { const h = this.home[i]; if (h) { n.x += (h[0] - n.x) * alpha; n.y += (h[1] - n.y) * alpha; } });
    }
    puff(glyph, target, elastic) {
      if (glyph.puff) { glyph.puff.target = target; glyph.puff.elastic = !!elastic; return; }
      glyph.puff = { target, elastic: !!elastic, v: 0 };
      this.energy = Math.max(this.energy, .5);
    }
    followPuffs() {
      for (const g of this.glyphs) {
        if (!g.puff) continue;
        const { target, elastic } = g.puff;
        const spring = elastic ? { stiffness: 220, damping: 7 } : { stiffness: 260, damping: 32 };
        let s = g.scale, v = g.puff.v;
        for (let i = 0; i < 12; i++) {
          v += ((target - s) * spring.stiffness - v * spring.damping) / 12;
          s += v / 12;
        }
        if (!Number.isFinite(s) || !Number.isFinite(v)) { s = target; v = 0; }
        s = Math.max(.05, s);
        g.puff.v = v;
        const k = s / (g.scale || 1);
        g.scale = s;
        scaleGlyph(g, k);
        if (Math.abs(target - s) < .001 && Math.abs(v) < .02) delete g.puff;
      }
    }
    solve() {
      const nodes = this.nodes, k = .24;
      // Distance constraints along links.
      for (const g of this.glyphs) for (const l of g.links) {
        const a = l.a, b = l.b;
        let nx = b.x - a.x, ny = b.y - a.y;
        const d = Math.hypot(nx, ny) || 1;
        const s = k * (1 - l.length / d);
        nx *= s; ny *= s;
        a.x += nx; a.y += ny; b.x -= nx; b.y -= ny;
      }
      // Path smoothness: each interior node springs toward the midpoint of its
      // stroke neighbours; the distance links keep segment lengths, so this rounds corners.
      for (const g of this.glyphs) {
        for (const stroke of g.paths) {
          const n = stroke.nodes, count = n.length;
          if (count < 3) continue;
          const start = stroke.closed ? 0 : 1, end = stroke.closed ? count : count - 1;
          for (let i = start; i < end; i++) {
            const prev = n[(i - 1 + count) % count], cur = n[i], next = n[(i + 1) % count];
            cur.x += ((prev.x + next.x) / 2 - cur.x) * .18;
            cur.y += ((prev.y + next.y) / 2 - cur.y) * .18;
          }
        }
      }
      // Node-vs-node collisions via a uniform spatial hash.
      let cell = 16;
      for (const n of nodes) cell = Math.max(cell, Math.max(n.rx, n.ry) * 2 + 3);
      const grid = new Map();
      const keyOf = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
      for (const n of nodes) {
        const kx = keyOf(n.x, n.y);
        let bucket = grid.get(kx);
        if (!bucket) grid.set(kx, bucket = []);
        bucket.push(n);
      }
      for (const a of nodes) {
        const cx = Math.floor(a.x / cell), cy = Math.floor(a.y / cell);
        for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iy = cy - 1; iy <= cy + 1; iy++) {
          const bucket = grid.get(`${ix},${iy}`);
          if (!bucket) continue;
          for (const b of bucket) {
            if (b.id <= a.id) continue;
            if (a.body === b.body) {
              const key = Math.min(a.id, b.id) * nodes.length + Math.max(a.id, b.id);
              if (this.neighbors.has(key)) continue;
            }
            let nx = b.x - a.x, ny = b.y - a.y;
            const d2 = nx * nx + ny * ny;
            const ra = Math.hypot(a.rx * nx / (Math.hypot(nx, ny) || 1), a.ry * ny / (Math.hypot(nx, ny) || 1));
            const rb = Math.hypot(b.rx * nx / (Math.hypot(nx, ny) || 1), b.ry * ny / (Math.hypot(nx, ny) || 1));
            const reach = (ra + rb + 1.8) ** 2;
            if (d2 >= reach) continue;
            const d = Math.sqrt(d2) || .001;
            nx /= d; ny /= d;
            const push = (ra + rb + 1.8 - d) * .5;
            a.x -= nx * push; a.y -= ny * push;
            b.x += nx * push; b.y += ny * push;
          }
        }
      }
      this.confineAll();
    }
    confineAll() {
      const { width, height } = this;
      const panel = this.panel;
      const p = this.solveProgress ?? (panel ? panel.progress : 0);
      const dims = panel ? panel.dimensions : null;
      const cx = width / 2, cy = height / 2;
      const hx = dims ? dims.panelWidth * p / 2 : 0, hy = dims ? dims.panelHeight * p / 2 : 0;
      for (const n of this.nodes) {
        if (panel && p > .001) {
          const side = panel.sides.get(n.body);
          if (side < 2 && n.y + n.ry > cy - hy && n.y - n.ry < cy + hy) {
            if (side === 0 && n.x + n.rx > cx - hx) n.x = cx - hx - n.rx - 2;
            else if (side === 1 && n.x - n.rx < cx + hx) n.x = cx + hx + n.rx + 2;
          } else if (side >= 2 && n.x + n.rx > cx - hx && n.x - n.rx < cx + hx) {
            if (side === 2 && n.y + n.ry > cy - hy) n.y = cy - hy - n.ry - 2;
            else if (side === 3 && n.y - n.ry < cy + hy) n.y = cy + hy + n.ry + 2;
          }
        }
        n.x = clamp(n.x, n.rx + 3, width - n.rx - 3);
        n.y = clamp(n.y, n.ry + 3, height - n.ry - 3);
      }
    }
    step() {
      const nodes = this.nodes;
      const previous = nodes.map(n => ({ x: n.x, y: n.y }));
      this.followPuffs();
      this.followHome();
      const panel = this.panel;
      const p = panel ? panel.progress : 0;
      const inset = panel ? (this.width - panel.dimensions.panelWidth) / 2 : 0;
      for (const g of this.glyphs) {
        g.update();
        const side = panel?.sides?.get(g) ?? 2;
        const normal = 1 - .58 * p;
        const sx = side < 2 ? normal : 1, sy = side >= 2 ? normal : 1;
        let meanX = 0, meanY = 0;
        for (const n of g.nodes) { meanX += n.ox; meanY += n.oy; }
        meanX /= g.nodes.length; meanY /= g.nodes.length;
        // The pen thins as the card squeezes a letter against the side.
        let targetRx = g.radius, targetRy = g.radius;
        if (panel && p > .001) {
          const pressed = Math.max(g.radius * .15, Math.min(g.radius * (1 - .35 * p), g.radius + (inset * .4 - g.radius) * p));
          const along = Math.min(g.radius, pressed * 1.35);
          targetRx = side < 2 ? pressed : along;
          targetRy = side >= 2 ? pressed : along;
        }
        for (const n of g.nodes) {
          n.rx += (targetRx - n.rx) * .3;
          n.ry += (targetRy - n.ry) * .3;
          const tx = g.cx + (n.ox - meanX) * sx;
          const ty = g.cy + (n.oy - meanY) * sy;
          n.vx += (tx - n.x) * .03;
          n.vy += (ty - n.y) * .024;
        }
      }
      const drag = this.drag;
      if (drag) {
        drag.x = clamp(drag.x, 5, this.width - 5);
        drag.y = clamp(drag.y, 5, this.height - 5);
        drag.dx = clamp(drag.x + drag.dx - drag.node.x, -60, 60);
        drag.dy = clamp(drag.y + drag.dy - drag.node.y, -60, 60);
        for (const n of drag.glyph.nodes) { n.x += drag.dx * .2; n.y += drag.dy * .2; }
      }
      // More substeps when the motion exceeds what a stroke's width can absorb,
      // so a fast letter tunnels through its neighbours' contact distance, not them.
      let far = Math.max(p - (this.lastPanel ?? 0), 0) * Math.max(this.width, this.height) / 2;
      this.lastPanel = p;
      let thin = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i], o = previous[i];
        far = Math.max(far, Math.hypot(n.x - o.x, n.y - o.y));
        thin = Math.min(thin, n.rx, n.ry);
      }
      if (drag) far = Math.max(far, Math.hypot(drag.x - drag.node.x, drag.y - drag.node.y));
      if (!Number.isFinite(far)) far = 0;
      const steps = clamp(Math.ceil(far / Math.max(3, thin * .5)), 1, 8);
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!Number.isFinite(n.vx) || !Number.isFinite(n.vy)) { n.vx = 0; n.vy = 0; }
        n.x += n.vx * .55; n.y += n.vy * .55;
      }
      for (let s = 0; s < steps; s++) this.solve();
      if (drag) {
        drag.node.x += (drag.x - drag.node.x) * .9;
        drag.node.y += (drag.y - drag.node.y) * .9;
      }
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i], o = previous[i];
        const damp = this.reducedMotion ? .3 : .55;
        n.vx = clamp((n.x - o.x) * damp, -10, 10);
        n.vy = clamp((n.y - o.y) * damp, -10, 10);
      }
      let esum = 0;
      for (const n of nodes) esum += n.vx * n.vx + n.vy * n.vy;
      this.energy = Math.sqrt(esum / Math.max(1, nodes.length));
      this.solveProgress = null;
      for (const g of this.glyphs) g.update();
    }
  }

  /* ---------------- Layout ---------------- */
  // Per-letter [width scale, height scale, rotation, vertical offset] — a scattered composition.
  const profiles = [
    [1.16, 1.20, -.16, -.03],    [.78, .85, .16, .10], [1.02, 1.10, -.22, -.07], [.80, .84, .14, .05],
    [1.12, 1.10, .15, .04], [.88, .84, -.21, -.09], [1.05, 1.14, .12, .03], [1.13, 1.20, -.16, .07],
    [.97, 1.04, .22, -.085], [1.12, 1.14, -.13, .035], [1.22, .96, .24, -.075], [1.45, 1.36, -.15, -.015],
    [.92, .96, .18, .10], [1.08, 1.12, -.11, .02],
  ];
  const splits = [
    ['MAKE HAPPEN GMBH'],
    ['MAKE', 'HAPPEN GMBH'],
    ['MAKE HAPPEN', 'GMBH'],
    ['MAKE', 'HAPPEN', 'GMBH'],
    ['MAK', 'EHA', 'PPE', 'NGM', 'BH'],
  ];

  let width = 0, height = 0, ratio = 1;
  let world = null, field = null, infoOpen = false;
  let infoTransition = null;
  let topZ = 0, focused = -1;
  let quietFrames = 0, raf = 0, previousTime = 0, accumulator = 0;
  let renderDirty = true;
  let rendered = new Set();

  function layoutRows(words) {
    const padding = Math.max(9, Math.min(width, height) * .013);
    const gap = Math.max(3, Math.min(width, height) * .006);
    const innerW = width - padding * 2, innerH = height - padding * 2;
    const bands = words.length === 2 ? [.58, .42] : words.map(() => 1 / words.length);
    const kiss = clamp(Math.min(width, height) * .006, 3, 7);
    let bandTop = padding, gi = 0;
    const rows = [];
    // Phase 1: build row items and measure the scale each row needs.
    for (let row = 0; row < words.length; row++) {
      const bandH = innerH * bands[row];
      const items = [];
      let maxVisualFrac = 0, natural = -kiss;
      for (const ch of words[row]) {
        if (ch === ' ') { items.push({ space: true }); natural += bandH * .3 + gap; continue; }
        const pr = profiles[gi++ % profiles.length];
        const hS = clamp(pr[1], .9, 1.18);
        const drawnH = bandH * hS * .9;
        const drawnW = drawnH * (WH[ch] ?? .7) * (pr[0] / hS);
        const poseH = drawnH / .7, poseW = drawnW / (XEXT[ch] ?? .6);
        const rEst = Math.min(poseW * .25, poseH * (RADF[ch] ?? .13));
        maxVisualFrac = Math.max(maxVisualFrac, (drawnH + 2 * rEst) / bandH);
        const fp = drawnW * Math.cos(pr[2] * .45) + drawnH * Math.abs(Math.sin(pr[2] * .45)) * .8 + 2 * rEst;
        natural += fp - kiss;
        items.push({ ch, pr, drawnH, drawnW, rEst, angle: pr[2] * .45, yOff: pr[3] * .3 });
      }
      rows.push({ bandH, bandTop, items, natural, scaleH: .96 / maxVisualFrac, scaleW: innerW / Math.max(1, natural) });
      bandTop += bandH;
    }
    // One scale for the whole composition → uniform stroke weight across rows.
    // scaleH*1.15 lets rows kiss (small band overflow) so the composition fuses.
    const scale = Math.min(1.18, Math.min(...rows.map(r => Math.min(r.scaleW, r.scaleH * 1.15))));
    // Phase 2: place letters tight; leftover width becomes a small even gap only
    // when there is real slack, capped so letters stay touching.
    const poses = [];
    const scalesOut = [];
    for (const r of rows) {
      scalesOut.push(scale);
      const total2 = Math.max(0, r.natural * scale);
      const spare = Math.max(0, innerW - total2);
      const nItems = r.items.length + 1;
      const extra = Math.min(spare / nItems, kiss * scale * .8);
      let x = padding + Math.max(0, spare - extra * nItems) / 2;
      for (const it of r.items) {
        if (it.space) { x += r.bandH * .3 * scale + gap + extra; continue; }
        const w = it.drawnW * scale, h = it.drawnH * scale, rad = it.rEst * scale, angle = it.angle;
        const footprint = w * Math.cos(angle) + h * Math.abs(Math.sin(angle)) * .8 + 2 * rad;
        const cx = x + footprint / 2;
        const seam = Math.sin(cx / width * Math.PI * 1.65 - .55) * r.bandH * .035;
        const halfPx = (h * Math.cos(angle) + w * Math.abs(Math.sin(angle)) * .55) / 2 + rad;
        const halfFrac = halfPx / r.bandH;
        const maxOff = Math.max(0, .5 - halfFrac - Math.abs(seam) / r.bandH - .01);
        const desiredY = r.bandTop + r.bandH * (.5 + clamp(it.yOff, -maxOff, maxOff)) + seam;
        const y = clamp(desiredY, padding + halfPx, height - padding - halfPx);
        poses.push({ x: cx, y, w: w / (XEXT[it.ch] ?? .6), h: h / .7, angle });
        x += footprint - kiss * scale + extra;
      }
    }
    rowScalesOut = scalesOut;
    return poses;
  }

  function initialLayout() {
    let best = null, bestScore = -1;
    for (const words of splits) {
      const poses = layoutRows(words);
      let score = poses.reduce((sum, pose) => sum + pose.w * pose.h, 0);
      // Balance: penalize rows whose scales diverge a lot (tiny fused rows look broken).
      const rs = rowScalesOut.length ? rowScalesOut : [1];
      score *= Math.min(...rs) / Math.max(...rs);
      if (score > bestScore) { best = poses; bestScore = score; window.__bestSplit = words; window.__bestPoses = poses.map(p => [Math.round(p.x), Math.round(p.y), Math.round(p.w), Math.round(p.h), +p.angle.toFixed(2)]); }
    }
    return best;
  }


  function reset() {
    release();
    if (field) { field.dispose(); field = null; }
    infoOpen = false;
    if (about) { about.hidden = true; about.inert = true; infoButton.textContent = 'Info'; infoButton.setAttribute('aria-expanded', 'false'); }
    const poses = initialLayout();
    const nonSpace = [...WORD].filter(c => c !== ' ');
    const glyphs = nonSpace.map((char, idx) => new Glyph(char, poses[idx]));
    world = new World(width, height, glyphs);
    rendered.clear(); renderDirty = true;
    world.reducedMotion = reduced.matches;
    draw(); wake();
  }

  function resize() {
    const nextWidth = canvas.clientWidth, nextHeight = canvas.clientHeight;
    const nextRatio = Math.min(devicePixelRatio || 1, 2);
    if (width === nextWidth && height === nextHeight && ratio === nextRatio) return;
    release();
    const oldW = width, oldH = height;
    width = Math.max(40, nextWidth); height = Math.max(40, nextHeight); ratio = nextRatio;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    if (world && oldW >= 120 && oldH >= 120) {
      const k = Math.sqrt((width * height) / (oldW * oldH));
      for (const g of world.glyphs) {
        scaleGlyph(g, k);
        for (const n of g.nodes) { n.x = n.x * width / oldW; n.y = n.y * height / oldH; }
      }
      world.width = width; world.height = height;
      world.home = null; world.returning = 0;
      if (field) {
        field.dispose();
        field = infoOpen ? new SpaceField(world) : null;
        if (field) field.setProgress(1);
      }
      renderDirty = true; draw(); wake();
    } else reset();
  }

  /* ---------------- Rendering ---------------- */
  function buildPath(stroke) {
    const nodes = stroke.nodes, count = nodes.length, path = new Path2D();
    const at = n => [n.x, n.y];
    const mid = (a, b) => [(a.x + b.x) / 2, (a.y + b.y) / 2];
    if (stroke.closed) {
      let start = mid(nodes[count - 1], nodes[0]);
      path.moveTo(start[0], start[1]);
      for (let i = 0; i < count; i++) {
        const end = mid(nodes[i], nodes[(i + 1) % count]);
        const a = at(nodes[i]);
        path.quadraticCurveTo(a[0], a[1], end[0], end[1]);
        start = end;
      }
      path.closePath();
    } else {
      const first = at(nodes[0]);
      path.moveTo(first[0], first[1]);
      for (let i = 1; i < count - 1; i++) {
        const end = mid(nodes[i], nodes[i + 1]);
        const a = at(nodes[i]);
        path.quadraticCurveTo(a[0], a[1], end[0], end[1]);
      }
      if (count > 1) { const last = at(nodes[count - 1]); path.lineTo(last[0], last[1]); }
      if (count === 1) path.lineTo(first[0], first[1]);
    }
    return path;
  }

  const wireframe = () => document.documentElement.classList.contains('wireframe');
  function toggleWireframe() {
    document.documentElement.classList.toggle('wireframe');
    renderDirty = true; draw();
  }

  function drawWire(glyph, built) {
    ctx.strokeStyle = '#8e9094';
    ctx.lineWidth = glyph.radius * 2 + 2;
    for (const p of built) ctx.stroke(p);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = Math.max(.5, glyph.radius * 2 - 2);
    for (const p of built) ctx.stroke(p);
    ctx.restore();
    // Control-point markers along the stroke.
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.strokeStyle = '#8e9094';
    for (const stroke of glyph.paths) {
      const n = stroke.nodes;
      for (let i = 0; i < n.length; i += 4) {
        ctx.beginPath();
        ctx.arc(n[i].x, n[i].y, 3.5, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      }
      if (n.length) {
        ctx.beginPath();
        ctx.arc(n[0].x, n[0].y, 4.5, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        const last = n[n.length - 1];
        ctx.beginPath();
        ctx.arc(last.x, last.y, 4.5, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
      }
    }
  }

  function draw() {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.clearRect(0, 0, width, height);
    if (!world) return;
    const halo = clamp(Math.min(width, height) * .0028, 1.6, 3.2);
    const wire = wireframe();
    const ordered = [...world.glyphs].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    if (wire) {
      for (const glyph of ordered) drawWire(glyph, glyph.paths.map(buildPath));
    } else {
      // Interleaved per glyph: each halo cuts a white seam into the neighbour it
      // overlaps, which is what makes the original's letters read as fused.
      for (const glyph of ordered) {
        const built = glyph.paths.map(buildPath);
        const r = (glyph.nodes[0].rx + glyph.nodes[0].ry) / 2;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = r * 2 + halo * 2;
        for (const path of built) ctx.stroke(path);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = r * 2;
        for (const path of built) ctx.stroke(path);
      }
    }
    if (focused >= 0 && world.glyphs[focused]) {
      const g = world.glyphs[focused];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of g.nodes) {
        minX = Math.min(minX, n.x - n.rx); maxX = Math.max(maxX, n.x + n.rx);
        minY = Math.min(minY, n.y - n.ry); maxY = Math.max(maxY, n.y + n.ry);
      }
      ctx.save();
      ctx.strokeStyle = '#888'; ctx.setLineDash([4, 4]);
      ctx.strokeRect(minX - 6, minY - 6, maxX - minX + 12, maxY - minY + 12);
      ctx.restore();
    }
    renderDirty = false;
  }

  /* ---------------- Info panel ---------------- */
  class SpaceField {
    constructor(world) {
      this.world = world;
      this.progress = 0;
      this.sides = new Map();
      const dims = this.dimensions, cx = world.width / 2, cy = world.height / 2;
      for (const g of world.glyphs) {
        g.update();
        const dx = (g.cx - cx) / (dims.panelWidth / 2);
        const dy = (g.cy - cy) / (dims.panelHeight / 2);
        this.sides.set(g, Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 0 : 1) : (dy < 0 ? 2 : 3));
      }
      world.panel = this;
    }
    get dimensions() {
      const { width: w, height: h } = this.world;
      const inset = w + h - Math.sqrt((w + h) ** 2 - .4 * w * h);
      return { panelWidth: Math.max(120, w - inset * 2), panelHeight: Math.max(120, h - inset * 2) };
    }
    geometry() {
      const { width, height } = this.world;
      return { width, height, x: width / 2, y: height / 2, ...this.dimensions };
    }
    setProgress(v) { this.progress = v; }
    dispose() { this.world.panel = null; }
  }

  function toggleInfo(open = !infoOpen) {
    release(); infoOpen = open;
    const label = infoButton.querySelector('span') || infoButton;
    label.textContent = open ? 'Close' : 'Info';
    infoButton.setAttribute('aria-expanded', String(open));
    if (open) {
      world.saveHome();
      if (!field) field = new SpaceField(world);
      about.hidden = false;
    } else {
      world.returnHome();
      about.inert = true;
      infoButton.focus({ preventScroll: true });
    }
    infoTransition = { v: infoTransition?.v || 0, last: null };
    wake();
  }
  // Opening is underdamped (swells past full size, settles with a wobble);
  // closing is critically damped so the card never turns inside out.
  const INFO_OPEN = { stiffness: 190, damping: 16 }, INFO_CLOSE = { stiffness: 220, damping: 30 };
  function stepInfo(time) {
    if (!field) return false;
    const goal = infoOpen ? 1 : 0;
    const wasComplete = field.progress === goal;
    if (infoTransition) {
      const spring = infoOpen ? INFO_OPEN : INFO_CLOSE, s = infoTransition;
      const dt = s.last === null ? 1 / 60 : clamp((time - s.last) / 1000, 0, 1 / 30);
      s.last = time;
      let p = field.progress;
      for (let i = 0; i < 4; i++) {
        s.v += ((goal - p) * spring.stiffness - s.v * spring.damping) * dt / 4;
        p += s.v * dt / 4;
      }
      if (!infoOpen && p < 0) { p = 0; s.v = 0; }
      if (reduced.matches || (Math.abs(goal - p) < .002 && Math.abs(s.v) < .02)) { p = goal; infoTransition = null; }
      field.setProgress(p);
    }
    const g = field.geometry();
    const w = `${g.panelWidth}px`, h = `${g.panelHeight}px`;
    const transform = `translate(${g.x - g.panelWidth / 2}px, ${g.y - g.panelHeight / 2}px)`;
    if (about.style.width !== w) about.style.width = w;
    if (about.style.height !== h) about.style.height = h;
    if (about.style.transform !== transform) about.style.transform = transform;
    about.classList.toggle('shown', infoOpen && field.progress > .5);
    about.inert = !infoOpen || field.progress < .98;
    if (!wasComplete && field.progress === 1 && document.activeElement === infoButton) about.focus({ preventScroll: true });
    if (field.progress === 0 && !infoOpen) {
      field.dispose(); field = null; about.hidden = true;
    }
    return !!field && field.progress !== goal;
  }

  /* ---------------- Hold-to-pop easter egg ---------------- */
  let press = null;
  const HOLD_DELAY = 150, HOLD_GROW = 1100, HOLD_SHAKE = 600, HOLD_SIZE = 2;
  function stepPress(time) {
    if (!press?.live) return;
    press.start ??= time;
    const t = time - press.start - HOLD_DELAY;
    if (t <= 0) return;
    const u = Math.min(1, t / HOLD_GROW);
    const eased = u < .5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2;
    world.puff(press.glyph, 1 + (HOLD_SIZE - 1) * eased);
    const shake = t - HOLD_GROW;
    if (shake > 0 && shake < HOLD_SHAKE) {
      const amount = 2 + 4 * shake / HOLD_SHAKE;
      const dx = Math.sin(shake * .15) * amount, dy = Math.cos(shake * .11) * amount * .6;
      for (const n of press.glyph.nodes) { n.x += dx - press.dx; n.y += dy - press.dy; }
      press.dx = dx; press.dy = dy;
    } else if (shake >= HOLD_SHAKE) {
      world.puff(press.glyph, 1, true);
      popSound(press.glyph);
      press.live = false;
      toggleWireframe();
    }
  }
  // Synthesised pop: a quick pitch drop with a tiny click; bigger letters pop lower.
  let audio = null;
  function wakeAudio() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    audio ??= new Context();
    if (audio.state === 'suspended') audio.resume();
  }
  function popSound(glyph) {
    if (!audio || reduced.matches) return;
    const now = audio.currentTime;
    const average = world.glyphs.reduce((sum, g) => sum + g.radius, 0) / world.glyphs.length;
    const pitch = 760 * Math.sqrt(average / glyph.radius);
    const tone = audio.createOscillator(), level = audio.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(pitch, now);
    tone.frequency.exponentialRampToValueAtTime(pitch * .22, now + .13);
    level.gain.setValueAtTime(.0001, now);
    level.gain.exponentialRampToValueAtTime(.22, now + .006);
    level.gain.exponentialRampToValueAtTime(.0001, now + .2);
    tone.connect(level).connect(audio.destination);
    tone.start(now); tone.stop(now + .22);
    const click = audio.createBuffer(1, Math.round(audio.sampleRate * .012), audio.sampleRate);
    const data = click.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
    const burst = audio.createBufferSource(), filter = audio.createBiquadFilter();
    const clickLevel = audio.createGain();
    burst.buffer = click; filter.type = 'highpass'; filter.frequency.value = 1800;
    clickLevel.gain.value = .06;
    burst.connect(filter).connect(clickLevel).connect(audio.destination);
    burst.start(now);
  }
  function endPress() { if (press?.live) world.puff(press.glyph, 1); press = null; }

  /* ---------------- Frame loop ---------------- */
  function frame(time) {
    raf = 0;
    if (document.hidden || !world) { previousTime = 0; return; }
    accumulator = Math.min(1000 / 60, accumulator + Math.min(time - (previousTime || time - 16.67), 33.34));
    previousTime = time;
    const changingInfo = stepInfo(time);
    if (field || changingInfo) renderDirty = true;
    stepPress(time);
    while (accumulator >= 1000 / 60) {
      world.step();
      renderDirty = true;
      accumulator -= 1000 / 60;
    }
    if (renderDirty) draw();
    const cardOpen = field && field.progress === 1;
    const quiet = !changingInfo && !world.drag && !world.busy && (cardOpen || world.energy < .08);
    quietFrames = quiet ? quietFrames + 1 : 0;
    if (quietFrames < (cardOpen ? 1 : 40)) raf = requestAnimationFrame(frame);
    else { world.sleep(); previousTime = 0; accumulator = 0; }
  }
  function wake() {
    quietFrames = 0;
    if (!raf && !document.hidden) { previousTime = 0; raf = requestAnimationFrame(frame); }
  }

  /* ---------------- Pointer input ---------------- */
  function hit(point) {
    if (!world || !point) return null;
    for (let i = world.glyphs.length - 1; i >= 0; i--) {
      const g = world.glyphs[i];
      if (g.hitTest(point)) return g;
    }
    return null;
  }
  function release() {
    if (world) { endPress(); world.release(); }
    const released = activePointerId;
    activePointerId = null;
    if (released !== null && canvas.hasPointerCapture(released)) canvas.releasePointerCapture(released);
    canvas.classList.remove('grabbing');
  }
  let activePointerId = null;

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || activePointerId !== null || !world) return;
    const point = { x: event.clientX, y: event.clientY };
    const glyph = hit(point);
    if (!glyph) return;
    event.preventDefault();
    activePointerId = event.pointerId;
    try { canvas.setPointerCapture(event.pointerId); } catch (_) {}
    world.grab(glyph, point);
    glyph.z = ++topZ;
    press = { glyph, x: point.x, y: point.y, start: null, live: true, dx: 0, dy: 0 };
    wakeAudio();
    canvas.classList.add('grabbing');
    wake();
  });
  canvas.addEventListener('pointermove', event => {
    if (activePointerId !== null && event.pointerId !== activePointerId) return;
    const point = { x: event.clientX, y: event.clientY };
    if (press?.live && Math.hypot(point.x - press.x, point.y - press.y) > 8) endPress();
    if (world?.drag) {
      world.drag.x = point.x;
      world.drag.y = point.y;
      wake();
    } else canvas.classList.toggle('grabbable', !!hit(point));
  });
  function endPointer(event) { if (event.pointerId === activePointerId) { release(); wake(); } }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('lostpointercapture', endPointer);
  canvas.addEventListener('pointerleave', () => canvas.classList.remove('grabbable'));
  window.addEventListener('blur', () => { release(); wake(); });
  document.addEventListener('visibilitychange', () => {
    release();
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; previousTime = 0; accumulator = 0; }
    else wake();
  });
  infoButton?.addEventListener('click', () => toggleInfo());
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && infoOpen) { event.preventDefault(); toggleInfo(false); }
  });
  reduced.addEventListener('change', () => { if (world) world.reducedMotion = reduced.matches; wake(); });

  /* ---------------- Keyboard accessibility ---------------- */
  [...WORD].forEach((char, index) => {
    if (char === ' ') return;
    const glyphIndex = [...WORD].slice(0, index).filter(c => c !== ' ').length;
    const button = document.createElement('button');
    button.className = 'letter-control';
    button.type = 'button';
    button.setAttribute('aria-label', `${char}, character ${index + 1} of ${LABEL}`);
    button.setAttribute('aria-describedby', 'keyboard-help');
    button.addEventListener('focus', () => { focused = glyphIndex; draw(); });
    button.addEventListener('blur', () => { focused = -1; draw(); });
    button.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); if (infoOpen) toggleInfo(false); else reset(); return; }
      if (event.key === 'Enter' && world) {
        event.preventDefault();
        const g = world.glyphs[glyphIndex];
        if (g) { world.puff(g, 1, true); g.puff.v = 5; wakeAudio(); popSound(g); toggleWireframe(); wake(); }
        return;
      }
      const amount = event.shiftKey ? 5 : 2;
      const directions = { ArrowLeft: [-amount, 0], ArrowRight: [amount, 0], ArrowUp: [0, -amount], ArrowDown: [0, amount] };
      if (!directions[event.key] || !world) return;
      event.preventDefault();
      world.nudge(glyphIndex, ...directions[event.key]);
      wake();
    });
    controls.append(button);
  });

  /* ---------------- Link hover cascade (split into per-letter spans) ---------------- */
  for (const link of document.querySelectorAll?.('.about-content a') || []) {
    const text = link.textContent;
    const letters = document.createElement('span');
    letters.setAttribute('aria-hidden', 'true');
    [...text].forEach((char, i, all) => {
      const letter = document.createElement('span');
      letter.className = 'ch';
      letter.textContent = char;
      letter.style.setProperty('--i', i);
      letter.style.setProperty('--r', all.length - 1 - i);
      letters.append(letter);
    });
    link.setAttribute('aria-label', text);
    link.replaceChildren(letters);
  }

  document.querySelector('#keyboard-help').textContent = 'Focus a letter and use the arrow keys to move it. Hold Shift to move farther. Press Escape to return the letters to their places.';

  resize();
  new ResizeObserver(resize).observe(canvas);
})();
