import { RefObject, useEffect } from 'react';

interface DelaunayFrameOverlayProps {
  frameRef: RefObject<HTMLDivElement | null>;
  clockRef: RefObject<HTMLTimeElement | null>;
}

interface StraightSeg {
  len: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  a?: undefined;
}

interface ArcSeg {
  len: number;
  cx: number;
  cy: number;
  a: number;
}

type PathSeg = StraightSeg | ArcSeg;

interface MeshNode {
  u: number;
  base: number;
  amp: number;
  w: number;
  ph: number;
  s: number;
  v: number;
  x: number;
  y: number;
  heat: number;
  hand: number;
}

declare global {
  interface Window {
    vtfBorder?: {
      flush: () => void;
      triangles: number;
    };
  }
}

export function DelaunayFrameOverlay({ frameRef, clockRef }: DelaunayFrameOverlayProps) {
  useEffect(() => {
    const cv = document.getElementById('vtf-border') as HTMLCanvasElement | null;
    const frameEl = frameRef.current;
    const clockEl = clockRef.current;
    if (!cv || !frameEl || !clockEl) return;

    const g = cv.getContext('2d');
    if (!g) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const PERIOD = 120;
    const FLUSH = 3.6;
    const BINS = 1024;
    const WINDOW = 10;
    const SPEED = 230;
    const COLORS = ['214,148,52', '255,196,80'];
    const ALPHA: Array<[number, number]> = [
      [0.07, 0.38],
      [0.2, 0.7],
      [0.34, 0.95],
    ];

    let W = 0;
    let H = 0;
    let VW = 0;
    let VH = 0;
    let dpr = 1;
    let T = 13;
    let gap = 6;
    let R = 24;
    let r = 16;
    let L = 1;
    let segs: PathSeg[] = [];
    let N = 80;
    let nodes: MeshNode[] = [];
    let clip: Path2D = new Path2D();

    let phase = 0;
    let last = 0;
    let forced = -1;
    let lastCycle = Math.floor(Date.now() / 1000 / PERIOD);
    const handS = [0];
    let clockAt = 0;
    let regrow = 1;
    let rafId = 0;
    let disposed = false;

    const cdf = new Float64Array(BINS + 1);

    function buildPath() {
      const a = gap + T / 2;
      const x0 = a;
      const y0 = a;
      const x1 = Math.max(a + 40, W - a);
      const y1 = Math.max(a + 40, H - a);
      r = Math.max(R - T / 2, T * 0.75);
      const w = Math.max(1, x1 - x0 - 2 * r);
      const h = Math.max(1, y1 - y0 - 2 * r);
      const q = (Math.PI * r) / 2;
      const P = Math.PI;
      segs = [
        { len: w, x: x0 + r, y: y0, dx: 1, dy: 0 },
        { len: q, cx: x1 - r, cy: y0 + r, a: -P / 2 },
        { len: h, x: x1, y: y0 + r, dx: 0, dy: 1 },
        { len: q, cx: x1 - r, cy: y1 - r, a: 0 },
        { len: w, x: x1 - r, y: y1, dx: -1, dy: 0 },
        { len: q, cx: x0 + r, cy: y1 - r, a: P / 2 },
        { len: h, x: x0, y: y1 - r, dx: 0, dy: -1 },
        { len: q, cx: x0 + r, cy: y0 + r, a: P },
      ];
      L = 2 * (w + h) + 4 * q;
    }

    function place(s: number, v: number, out: { x: number; y: number }): { x: number; y: number } {
      let rem = ((s % L) + L) % L;
      for (const p of segs) {
        if (rem > p.len) {
          rem -= p.len;
          continue;
        }
        if (p.a === undefined) {
          out.x = p.x + p.dx * rem + p.dy * v;
          out.y = p.y + p.dy * rem - p.dx * v;
        } else {
          const t = p.a + rem / r;
          out.x = p.cx + Math.cos(t) * (r + v);
          out.y = p.cy + Math.sin(t) * (r + v);
        }
        return out;
      }
      return place(0, v, out);
    }

    function updateClock() {
      const d = new Date();
      const m = d.getMinutes() + d.getSeconds() / 60;
      const two = (n: number) => String(n).padStart(2, '0');
      clockEl!.textContent = `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}  ·  ${[
        d.getHours(),
        d.getMinutes(),
        d.getSeconds(),
      ]
        .map(two)
        .join(':')}`;
      const tmp = { x: 0, y: 0 };
      [m * 6].forEach((deg, k) => {
        const t = (deg * Math.PI) / 180;
        const ux = Math.sin(t);
        const uy = -Math.cos(t);
        let best = -2;
        for (let s = 0; s < L; s += 3) {
          place(s, 0, tmp);
          const x = tmp.x - W / 2;
          const y = tmp.y - H / 2;
          const hyp = Math.hypot(x, y) || 1;
          const c = (x * ux + y * uy) / hyp;
          if (c > best) {
            best = c;
            handS[k] = s;
          }
        }
      });
    }

    const around = (a: number, b: number) => {
      const d = Math.abs(a - b) % L;
      return d > L / 2 ? L - d : d;
    };
    const bell = (d: number, w: number) => Math.exp((-d * d) / (w * w));

    function flushState(now: number) {
      const cycle = Math.floor(Date.now() / 1000 / PERIOD);
      if (cycle !== lastCycle) {
        lastCycle = cycle;
        forced = now;
      }
      if (forced < 0) return null;
      const t = (now - forced) / 1000 / FLUSH;
      if (t >= 1) {
        forced = -1;
        regrow = 0;
        return null;
      }
      return { front: t * t * (3 - 2 * t) * L * 1.35, env: Math.sin(Math.PI * t) };
    }

    function updateDensity(fl: { front: number; env: number } | null) {
      const centers = handS.slice();
      const weight = [regrow];
      if (fl) {
        const past = fl.front - handS[0];
        weight[0] = 1;
        if (past > 0) {
          centers[0] = fl.front % L;
          weight[0] = Math.max(0, 1 - past / (L * 0.45));
        }
      }
      const sigma = Math.min(90, L * 0.035);
      for (let i = 0; i < BINS; i++) {
        const s = ((i + 0.5) / BINS) * L;
        cdf[i + 1] = cdf[i] + 1 + 2.4 * weight[0] * bell(around(s, centers[0]), sigma);
      }
      return { centers, weight, sigma };
    }

    function invert(p: number) {
      const target = p * cdf[BINS];
      let lo = 0;
      let hi = BINS;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (cdf[m] <= target) lo = m;
        else hi = m;
      }
      return ((lo + (target - cdf[lo]) / (cdf[hi] - cdf[lo] || 1)) / BINS) * L;
    }

    function triangulate(P: MeshNode[]) {
      const n = N;
      const tris: number[] = [];
      const X = (i: number) => P[(i + n) % n].s + (i >= n ? L : i < 0 ? -L : 0);
      const at = (i: number) => P[(i + n) % n];
      for (let i = 0; i < n; i++) {
        const A = P[i];
        const ax = A.s;
        const ay = A.v;
        for (let j = i + 1; j < i + WINDOW; j++) {
          const bx = X(j) - ax;
          const by = at(j).v - ay;
          if (bx > 48) break;
          for (let k = j + 1; k <= i + WINDOW; k++) {
            const cx = X(k) - ax;
            const cy = at(k).v - ay;
            if (cx > 48) break;
            const D = 2 * (bx * cy - by * cx);
            if (Math.abs(D) < 1e-6) continue;
            const b2 = bx * bx + by * by;
            const c2 = cx * cx + cy * cy;
            const ux = (cy * b2 - by * c2) / D;
            const uy = (bx * c2 - cx * b2) / D;
            const rr = ux * ux + uy * uy;
            const rad = Math.sqrt(rr);
            const ox = ax + ux;
            const oy = ay + uy;
            let empty = true;
            for (let dir = -1; dir <= 1 && empty; dir += 2) {
              for (let m = dir < 0 ? i - 1 : i + 1; Math.abs(m - i) < n / 2; m += dir) {
                const mx = X(m);
                if (dir < 0 ? mx < ox - rad : mx > ox + rad) break;
                if (m === j || m === k) continue;
                const dx = mx - ox;
                const dy = at(m).v - oy;
                if (dx * dx + dy * dy < rr - 1e-7) {
                  empty = false;
                  break;
                }
              }
            }
            if (empty) tris.push(i, j % n, k % n);
          }
        }
      }
      return tris;
    }

    function ring(path: Path2D | CanvasRenderingContext2D, inset: number, radius: number) {
      const rw = Math.max(4, W - 2 * inset);
      const rh = Math.max(4, H - 2 * inset);
      path.roundRect(inset, inset, rw, rh, Math.max(2, radius));
    }

    function buildClip() {
      clip = new Path2D();
      ring(clip, gap, R);
      ring(clip, gap + T, R - T);
    }

    function rims() {
      if (!g) return;
      const spec: Array<[number, number, number]> = [
        [gap, 1.4, 0.45],
        [gap + T, 1, 0.3],
        [gap + 3, 0.5, 0.18],
      ];
      for (const [inset, lw, a] of spec) {
        g.lineWidth = lw;
        g.strokeStyle = `rgba(220,242,255,${a})`;
        g.beginPath();
        ring(g, inset, R - (inset - gap));
        g.stroke();
      }
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      VW = window.innerWidth;
      VH = window.innerHeight;
      W = frameEl!.clientWidth;
      H = frameEl!.offsetHeight;
      const small = VW <= 640;
      T = small ? 8 : 13;
      gap = small ? 4 : 6;
      R = small ? 16 : 24;
      cv!.width = Math.max(1, Math.floor(VW * dpr));
      cv!.height = Math.max(1, Math.floor(VH * dpr));
      buildPath();
      buildClip();
      N = Math.min(900, Math.max(80, Math.round(L / (T > 10 ? 10 : 12))));
      nodes = Array.from({ length: N }, (_, i) => ({
        u: (i + 0.2 + Math.random() * 0.6) / N,
        base: ((i % 3) - 1) * 0.42 * T + (Math.random() - 0.5) * 0.18 * T,
        amp: T * (0.08 + Math.random() * 0.17),
        w: 1 + Math.random() * 2.2,
        ph: Math.random() * 6.283,
        s: 0,
        v: 0,
        x: 0,
        y: 0,
        heat: 0,
        hand: 0,
      }));
      updateClock();
    }

    const api = {
      flush() {
        forced = performance.now();
      },
      triangles: 0,
    };
    window.vtfBorder = api;

    function frame(ms: number) {
      if (disposed || !g) return;
      const dt = Math.min(0.05, (ms - last) / 1000 || 0);
      last = ms;
      if (ms - clockAt > 1000) {
        clockAt = ms;
        updateClock();
      }
      const fl = flushState(ms);
      if (!fl) regrow = Math.min(1, regrow + dt / 2.5);
      const den = updateDensity(fl);
      const speed =
        SPEED * (reduce.matches ? 0.1 : 1) * (fl && !reduce.matches ? 1 + 4.5 * fl.env : 1);
      phase = (phase + (speed * dt) / L) % 1;

      const t = ms / 1000;
      for (const p of nodes) {
        p.s = invert((p.u + phase) % 1);
        p.v = p.base + p.amp * Math.sin(t * p.w + p.ph);
        if (fl && !reduce.matches) {
          const near = bell(around(p.s, fl.front % L), 130) * fl.env;
          p.v += near * T * 0.55 * Math.sin((p.s - fl.front) / 17 + p.ph * 0.3);
        }
        p.heat = den.weight[0] * bell(around(p.s, den.centers[0]), den.sigma);
        p.hand = 1;
        place(p.s, p.v, p);
      }
      nodes.sort((a, b) => a.s - b.s);
      const tris = triangulate(nodes);

      const fills: Path2D[] = [];
      const lines: Path2D[] = [];
      for (let k = 0; k < 6; k++) {
        fills.push(new Path2D());
        lines.push(new Path2D());
      }
      for (let i = 0; i < tris.length; i += 3) {
        const a = nodes[tris[i]];
        const b = nodes[tris[i + 1]];
        const c = nodes[tris[i + 2]];
        const top = a.heat > b.heat ? (a.heat > c.heat ? a : c) : b.heat > c.heat ? b : c;
        const level = top.heat > 0.55 ? 2 : top.heat > 0.18 ? 1 : 0;
        const key = (level ? top.hand : 0) * 3 + level;
        for (const path of [fills[key], lines[key]]) {
          path.moveTo(a.x, a.y);
          path.lineTo(b.x, b.y);
          path.lineTo(c.x, c.y);
          path.closePath();
        }
      }

      const rect = frameEl!.getBoundingClientRect();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cv!.width, cv!.height);
      g.setTransform(dpr, 0, 0, dpr, rect.left * dpr, rect.top * dpr);
      g.fillStyle = 'rgba(255,184,76,.06)';
      g.fill(clip, 'evenodd');
      g.save();
      g.clip(clip, 'evenodd');
      g.lineWidth = 0.8;
      for (let k = 0; k < 6; k++) {
        const color = COLORS[(k / 3) | 0];
        const [fa, la] = ALPHA[k % 3];
        g.fillStyle = `rgba(${color},${fa})`;
        g.fill(fills[k]);
        g.strokeStyle = `rgba(${color},${la})`;
        g.stroke(lines[k]);
      }
      for (const p of nodes) {
        const hot = p.heat > 0.18;
        g.fillStyle = `rgb(${COLORS[hot ? p.hand : 0]})`;
        const d = hot ? 2.6 : 1.5;
        g.fillRect(p.x - d / 2, p.y - d / 2, d, d);
      }
      g.restore();
      rims();
      api.triangles = tris.length / 3;
      rafId = requestAnimationFrame(frame);
    }

    const ro = new ResizeObserver(resize);
    ro.observe(frameEl);
    window.addEventListener('resize', resize);
    resize();
    rafId = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      ro.disconnect();
      if (window.vtfBorder === api) delete window.vtfBorder;
    };
  }, [frameRef, clockRef]);

  return <canvas id="vtf-border" aria-hidden="true" />;
}
