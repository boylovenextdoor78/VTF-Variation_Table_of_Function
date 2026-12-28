import { ResolvedLocale } from '../../../i18n';
import { FrozenDomainSpan, FrozenGraphModel } from './analysisAdapter';
import { evalStudioAst, ParsedStudioExpr } from './expression';
import {
  BigD,
  BigDValue,
  bisectDomainEdgeDecimal,
  bisectRootDecimal,
  evalStudioAstDecimal,
  formatSigDigits25,
  goldenSectionMinDecimal,
  isBigDFiniteReasonable,
  verifyExactCleanX,
} from './highPrecision';
import { GraphViewport, StudioCurveItem } from './types';

export type PlotPointKind =
  | 'local_max'
  | 'local_min'
  | 'x_intercept'
  | 'y_intercept'
  | 'endpoint_closed'
  | 'endpoint_open'
  | 'removable_hole'
  | 'inflection_numeric'
  | 'intersection'
  | 'tangent_intersection';

export interface PlotPointItem {
  id: string;
  kind: PlotPointKind;
  x: number;
  y: number;
  xExactText?: string;
  yExactText?: string;
  xApproxText: string;
  yApproxText: string;
  isApprox: boolean;
  color: string;
  curveIds: string[];
  curveLabels: string[];
  secondaryKinds?: PlotPointKind[];
  detail?: string;
}

export interface IntersectionPairNotice {
  curveIds: [string, string];
  curveLabels: [string, string];
  status: 'infinite_coincident' | 'unsupported';
  message: string;
}

export interface GraphAnalysisOverlay {
  specialPoints: PlotPointItem[];
  intersectionPoints: PlotPointItem[];
  notices: IntersectionPairNotice[];
  outsideViewportCount: number;
}

const MATH_SCAN_WIDE_LO = -40;
const MATH_SCAN_WIDE_HI = 40;
const MATH_SCAN_CORE_LO = -12;
const MATH_SCAN_CORE_HI = 12;
const PHI_INV = (Math.sqrt(5) - 1) / 2;

const SNAP_ZERO = (n: number): number => (Math.abs(n) < 1e-11 ? 0 : n);

export function formatDecimalCompact(n: number, maxDecimals = 4): string {
  if (!Number.isFinite(n)) return '—';
  const clean = SNAP_ZERO(n);
  if (clean === 0) return '0';
  const abs = Math.abs(clean);
  if (abs >= 1e6 || abs < 1e-5) {
    return clean.toExponential(3).replace('-', '−');
  }
  const nearInt = Math.round(clean);
  if (Math.abs(clean - nearInt) < 1e-9) {
    return String(nearInt).replace('-', '−');
  }
  return Number(clean.toFixed(maxDecimals)).toString().replace('-', '−');
}

export function formatCopyPair(pt: PlotPointItem): string {
  const toAscii = (s: string) => s.replace(/−/g, '-');
  const xTxt = pt.xExactText && !pt.isApprox ? pt.xExactText : toAscii(pt.xApproxText);
  const yTxt = pt.yExactText && !pt.isApprox ? pt.yExactText : toAscii(pt.yApproxText);
  return `(${xTxt}; ${yTxt})`;
}

export function getPlotPointKindLabel(kind: PlotPointKind, locale: ResolvedLocale): string {
  const isEn = locale === 'en';
  switch (kind) {
    case 'local_max':
      return isEn ? 'Local maximum' : 'Cực đại';
    case 'local_min':
      return isEn ? 'Local minimum' : 'Cực tiểu';
    case 'x_intercept':
      return isEn ? 'x-intercept (Ox)' : 'Giao Ox';
    case 'y_intercept':
      return isEn ? 'y-intercept (Oy)' : 'Giao Oy';
    case 'endpoint_closed':
      return isEn ? 'Domain endpoint' : 'Đầu mút (đóng)';
    case 'endpoint_open':
      return isEn ? 'Open boundary' : 'Đầu mút (mở)';
    case 'removable_hole':
      return isEn ? 'Removable hole' : 'Lỗ gián đoạn khử được';
    case 'inflection_numeric':
      return isEn ? 'Inflection (num.)' : 'Điểm uốn (số)';
    case 'intersection':
      return isEn ? 'Intersection' : 'Giao điểm';
    case 'tangent_intersection':
      return isEn ? 'Tangent point' : 'Tiếp điểm (tiếp xúc)';
  }
}

/**
 * Generates a non-uniform mathematical grid independent of screen pixels/viewport:
 * dense on [-12, 12] and wider out to [-40, 40].
 */
function buildMathScanGrid(extraXs?: number[]): number[] {
  const xs: number[] = [];
  const addRange = (lo: number, hi: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      xs.push(lo + ((hi - lo) * i) / steps);
    }
  };
  addRange(MATH_SCAN_WIDE_LO, MATH_SCAN_CORE_LO, 280);
  addRange(MATH_SCAN_CORE_LO, MATH_SCAN_CORE_HI, 1200);
  addRange(MATH_SCAN_CORE_HI, MATH_SCAN_WIDE_HI, 280);
  if (extraXs) {
    for (const ex of extraXs) {
      if (Number.isFinite(ex) && ex >= MATH_SCAN_WIDE_LO && ex <= MATH_SCAN_WIDE_HI) {
        xs.push(ex);
      }
    }
  }
  xs.sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of xs) {
    if (out.length === 0 || v - out[out.length - 1] > 1e-10) {
      out.push(v);
    }
  }
  return out;
}

function isFiniteReasonable(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) < 1e7;
}

function goldenSectionMinimize(fn: (x: number) => number, lo: number, hi: number, iters = 58): { x: number; v: number } | null {
  let a = lo;
  let b = hi;
  let c = b - PHI_INV * (b - a);
  let d = a + PHI_INV * (b - a);
  let fc = fn(c);
  let fd = fn(d);
  if (!isFiniteReasonable(fc) || !isFiniteReasonable(fd)) return null;

  for (let i = 0; i < iters; i++) {
    if (b - a < 1e-13) break;
    if (fc <= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - PHI_INV * (b - a);
      fc = fn(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + PHI_INV * (b - a);
      fd = fn(d);
    }
    if (!isFiniteReasonable(fc) || !isFiniteReasonable(fd)) return null;
  }

  const xMid = 0.5 * (a + b);
  const vMid = fn(xMid);
  if (!isFiniteReasonable(vMid)) return null;
  if (fc <= vMid && fc <= fd) return { x: c, v: fc };
  if (fd <= vMid && fd <= fc) return { x: d, v: fd };
  return { x: xMid, v: vMid };
}

/**
 * Bisects a sign-change bracket for h(x) = 0, explicitly rejecting vertical asymptotes
 * and jump discontinuities where |h| diverges or fails residual checks.
 */
function bisectRootValidated(
  hFn: (x: number) => number,
  f1: (x: number) => number,
  f2: (x: number) => number,
  aInit: number,
  bInit: number
): number | null {
  let a = aInit;
  let b = bInit;
  let fa = hFn(a);
  let fb = hFn(b);
  if (!isFiniteReasonable(fa) || !isFiniteReasonable(fb)) return null;
  if (Math.abs(fa) < 1e-11) return isRootGenuine(a, hFn, f1, f2) ? a : null;
  if (Math.abs(fb) < 1e-11) return isRootGenuine(b, hFn, f1, f2) ? b : null;
  if (fa * fb > 0) return null;

  let prevAbsSpan = Math.max(Math.abs(fa), Math.abs(fb));
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (a + b);
    if (mid === a || mid === b) break;
    const fm = hFn(mid);
    if (!isFiniteReasonable(fm)) {
      return null; // Hit undefined point / pole inside bracket
    }
    // Pole guard: if midpoint magnitude explodes compared to endpoints, abort immediately
    if (Math.abs(fm) > Math.max(100, prevAbsSpan * 4)) {
      return null;
    }
    if (Math.abs(fm) < 1e-12) {
      return isRootGenuine(mid, hFn, f1, f2) ? mid : null;
    }
    if (fa * fm <= 0) {
      b = mid;
      fb = fm;
    } else {
      a = mid;
      fa = fm;
    }
    prevAbsSpan = Math.max(Math.abs(fa), Math.abs(fb));
  }

  const xr = 0.5 * (a + b);
  return isRootGenuine(xr, hFn, f1, f2) ? xr : null;
}

function isRootGenuine(
  xr: number,
  hFn: (x: number) => number,
  f1: (x: number) => number,
  f2: (x: number) => number
): boolean {
  const y1 = f1(xr);
  const y2 = f2(xr);
  if (!isFiniteReasonable(y1) || !isFiniteReasonable(y2)) return false;
  const h0 = hFn(xr);
  if (!isFiniteReasonable(h0)) return false;
  const scale = Math.max(1, Math.abs(y1), Math.abs(y2));
  if (Math.abs(h0) > 1e-4 * scale) return false;
  if (Math.abs(y1 - y2) > 1e-4 * scale) return false;

  // Reject jump discontinuities / poles where one-sided limits diverge around xr
  const eps = 1e-6;
  const hl = hFn(xr - eps);
  const hr = hFn(xr + eps);
  if (isFiniteReasonable(hl) && Math.abs(hl) > 0.25 * scale) return false;
  if (isFiniteReasonable(hr) && Math.abs(hr) > 0.25 * scale) return false;
  if (!isFiniteReasonable(hl) && !isFiniteReasonable(hr)) return false;

  return true;
}

function snapNearClean(x: number): number {
  if (Math.abs(x) < 1e-6) return 0;
  const nearInt = Math.round(x);
  if (Math.abs(x - nearInt) < 1e-6) return nearInt;
  const nearHalf = Math.round(x * 2) / 2;
  if (Math.abs(x - nearHalf) < 1e-7) return nearHalf;
  return SNAP_ZERO(x);
}

function snapExtremumX(x: number, y: number, evalY: (t: number) => number, isMax: boolean): { x: number; y: number } {
  const cand = snapNearClean(x);
  if (cand !== x) {
    const yc = evalY(cand);
    if (isFiniteReasonable(yc)) {
      const improvesOrMatches = isMax ? yc >= y - 1e-11 : yc <= y + 1e-11;
      if (improvesOrMatches) {
        return { x: cand, y: snapNearClean(yc) };
      }
    }
  }
  return { x: SNAP_ZERO(x), y: SNAP_ZERO(y) };
}

function bisectDomainEdgeMath(fn: (x: number) => number, xIn: number, xOut: number): { x: number; y: number } | null {
  let lo = xIn;
  let hi = xOut;
  let lastX = xIn;
  let lastY = fn(xIn);
  if (!isFiniteReasonable(lastY)) return null;

  for (let i = 0; i < 54; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid === lo || mid === hi) break;
    const ym = fn(mid);
    if (isFiniteReasonable(ym)) {
      lo = mid;
      lastX = mid;
      lastY = ym;
    } else {
      hi = mid;
    }
  }

  // Reject vertical asymptote edge where |y| blows up
  const yStart = fn(xIn);
  if (Math.abs(lastY) > 1e4 || (isFiniteReasonable(yStart) && Math.abs(lastY - yStart) > 500)) {
    return null;
  }
  const xClean = snapNearClean(lastX);
  const yAtClean = fn(xClean);
  if (isFiniteReasonable(yAtClean) && Math.abs(yAtClean - lastY) < 0.25) {
    return { x: xClean, y: snapNearClean(yAtClean) };
  }
  return { x: SNAP_ZERO(lastX), y: SNAP_ZERO(lastY) };
}

function pushOrMergePoint(list: PlotPointItem[], candidate: PlotPointItem, tol = 1e-4): void {
  const existing = list.find(
    (p) =>
      Math.abs(p.x - candidate.x) <= tol &&
      Math.abs(p.y - candidate.y) <= tol &&
      p.curveIds.join(',') === candidate.curveIds.join(',')
  );
  if (!existing) {
    list.push(candidate);
    return;
  }
  // Prefer local_max/local_min/endpoint over intercept, keep secondary tag
  const rank: Record<PlotPointKind, number> = {
    tangent_intersection: 10,
    intersection: 9,
    local_max: 8,
    local_min: 8,
    removable_hole: 7,
    endpoint_closed: 6,
    endpoint_open: 6,
    x_intercept: 4,
    y_intercept: 4,
    inflection_numeric: 3,
  };
  const mergedKinds = new Set<PlotPointKind>([
    existing.kind,
    ...(existing.secondaryKinds ?? []),
    candidate.kind,
    ...(candidate.secondaryKinds ?? []),
  ]);
  if (rank[candidate.kind] > rank[existing.kind]) {
    mergedKinds.delete(candidate.kind);
    existing.kind = candidate.kind;
  } else {
    mergedKinds.delete(existing.kind);
  }
  existing.secondaryKinds = Array.from(mergedKinds);
  if (!existing.xExactText && candidate.xExactText) existing.xExactText = candidate.xExactText;
  if (!existing.yExactText && candidate.yExactText) existing.yExactText = candidate.yExactText;
  existing.isApprox = existing.isApprox && candidate.isApprox;
}

/**
 * Finds all special points (smooth & non-differentiable extrema, Ox/Oy intercepts,
 * and closed domain endpoints) for a single explicit y = f(x) function on its math domain.
 * When evalYDec is supplied, every point is refined in 64-digit Decimal.js and rounded
 * from the 26th significant digit to the 25th significant digit.
 */
export function computeExplicitSpecialPoints(
  evalY: (x: number) => number,
  curveId: string,
  curveLabel: string,
  color: string,
  domainSpans?: readonly FrozenDomainSpan[],
  extraHintXs?: number[],
  evalYDec?: (x: BigDValue) => BigDValue | null
): PlotPointItem[] {
  const grid = buildMathScanGrid(extraHintXs);
  const ys = grid.map((x) => evalY(x));
  const out: PlotPointItem[] = [];
  let seq = 0;

  const makePoint = (
    kind: PlotPointKind,
    xVal: BigDValue | number,
    yVal: BigDValue | number,
    isApprox = true
  ): PlotPointItem => {
    const xNum = xVal instanceof BigD ? SNAP_ZERO(xVal.toNumber()) : SNAP_ZERO(xVal);
    const yNum = yVal instanceof BigD ? SNAP_ZERO(yVal.toNumber()) : SNAP_ZERO(yVal);
    return {
      id: `${curveId}_${kind}_${seq++}`,
      kind,
      x: xNum,
      y: yNum,
      xApproxText: formatSigDigits25(xVal),
      yApproxText: formatSigDigits25(yVal),
      isApprox,
      color,
      curveIds: [curveId],
      curveLabels: [curveLabel],
    };
  };

  const refineZeroDec = (a: number, b: number, fallbackX: number): { x: BigDValue | number; exact: boolean } => {
    if (!evalYDec) return { x: fallbackX, exact: false };
    const r = bisectRootDecimal(evalYDec, a, b);
    if (!r) return { x: fallbackX, exact: false };
    const exactX = verifyExactCleanX(r, (c) => {
      const v = evalYDec(c);
      return isBigDFiniteReasonable(v) && v.abs().lt('1e-45');
    });
    if (exactX) return { x: exactX, exact: true };
    return { x: r, exact: false };
  };

  const refineExtremumDec = (
    lo: number,
    hi: number,
    fallbackX: number,
    fallbackY: number,
    isMax: boolean
  ): { x: BigDValue | number; y: BigDValue | number; exact: boolean } => {
    if (!evalYDec) return { x: fallbackX, y: fallbackY, exact: false };
    const obj = isMax
      ? (t: BigDValue) => {
          const v = evalYDec(t);
          return v ? v.neg() : null;
        }
      : evalYDec;
    const best = goldenSectionMinDecimal(obj, lo, hi);
    if (!best) return { x: fallbackX, y: fallbackY, exact: false };
    const rawY = evalYDec(best.x);
    if (!isBigDFiniteReasonable(rawY)) return { x: fallbackX, y: fallbackY, exact: false };

    // Only treat a clean integer/half/zero as exact if it strictly improves or matches to 45 digits!
    const exactX = verifyExactCleanX(best.x, (c) => {
      const vc = evalYDec(c);
      if (!isBigDFiniteReasonable(vc)) return false;
      const d = isMax ? vc.minus(rawY) : rawY.minus(vc);
      return d.gte('-1e-45');
    });
    if (exactX) {
      const yc = evalYDec(exactX);
      if (isBigDFiniteReasonable(yc)) {
        const yClean = yc.abs().lt('1e-45') ? new BigD(0) : yc;
        return { x: exactX, y: yClean, exact: true };
      }
    }
    return { x: best.x, y: rawY, exact: false };
  };

  const refineEdgeDec = (xIn: number, xOut: number, fallback: { x: number; y: number }): { x: BigDValue | number; y: BigDValue | number; exact: boolean } => {
    if (!evalYDec) return { x: fallback.x, y: fallback.y, exact: false };
    const edge = bisectDomainEdgeDecimal(evalYDec, xIn, xOut);
    if (!edge) return { x: fallback.x, y: fallback.y, exact: false };
    const exactX = verifyExactCleanX(edge.x, (c) => {
      const vc = evalYDec(c);
      if (!isBigDFiniteReasonable(vc)) return false;
      // Verify the side beyond c is genuinely outside domain
      const dir = xOut > xIn ? new BigD('1e-30') : new BigD('-1e-30');
      const vOut = evalYDec(c.plus(dir));
      return vOut === null || !vOut.isFinite();
    });
    if (exactX) {
      const yc = evalYDec(exactX);
      if (isBigDFiniteReasonable(yc)) {
        const yClean = yc.abs().lt('1e-45') ? new BigD(0) : yc;
        return { x: exactX, y: yClean, exact: true };
      }
    }
    return { x: edge.x, y: edge.y, exact: false };
  };

  // Domain endpoints from explicit spans if provided
  if (domainSpans && domainSpans.length > 0) {
    for (const sp of domainSpans) {
      if (Number.isFinite(sp.left)) {
        const yL = evalYDec ? evalYDec(new BigD(sp.left)) : null;
        const yLNum = evalY(sp.left);
        if (isBigDFiniteReasonable(yL)) {
          pushOrMergePoint(out, makePoint(sp.leftInclusive ? 'endpoint_closed' : 'endpoint_open', new BigD(sp.left), yL, false));
        } else if (isFiniteReasonable(yLNum)) {
          pushOrMergePoint(out, makePoint(sp.leftInclusive ? 'endpoint_closed' : 'endpoint_open', sp.left, yLNum, false));
        }
      }
      if (Number.isFinite(sp.right)) {
        const yR = evalYDec ? evalYDec(new BigD(sp.right)) : null;
        const yRNum = evalY(sp.right);
        if (isBigDFiniteReasonable(yR)) {
          pushOrMergePoint(out, makePoint(sp.rightInclusive ? 'endpoint_closed' : 'endpoint_open', new BigD(sp.right), yR, false));
        } else if (isFiniteReasonable(yRNum)) {
          pushOrMergePoint(out, makePoint(sp.rightInclusive ? 'endpoint_closed' : 'endpoint_open', sp.right, yRNum, false));
        }
      }
    }
  }

  for (let i = 0; i < grid.length; i++) {
    const x = grid[i];
    const y = ys[i];
    const valid = isFiniteReasonable(y);

    // Detect domain boundaries when no explicit spans were given
    if (!domainSpans || domainSpans.length === 0) {
      if (i > 0) {
        const prevValid = isFiniteReasonable(ys[i - 1]);
        if (!prevValid && valid) {
          const edge = bisectDomainEdgeMath(evalY, x, grid[i - 1]);
          if (edge) {
            const ref = refineEdgeDec(x, grid[i - 1], edge);
            const yNum = ref.y instanceof BigD ? ref.y.toNumber() : ref.y;
            pushOrMergePoint(out, makePoint('endpoint_closed', ref.x, ref.y, !ref.exact));
            if (Math.abs(yNum) < 1e-6) {
              pushOrMergePoint(out, makePoint('x_intercept', ref.x, 0, !ref.exact));
            }
          }
        } else if (prevValid && !valid) {
          const edge = bisectDomainEdgeMath(evalY, grid[i - 1], x);
          if (edge) {
            const ref = refineEdgeDec(grid[i - 1], x, edge);
            const yNum = ref.y instanceof BigD ? ref.y.toNumber() : ref.y;
            pushOrMergePoint(out, makePoint('endpoint_closed', ref.x, ref.y, !ref.exact));
            if (Math.abs(yNum) < 1e-6) {
              pushOrMergePoint(out, makePoint('x_intercept', ref.x, 0, !ref.exact));
            }
          }
        }
      }
    }

    // Intercept with Ox: y = 0
    if (i > 0 && isFiniteReasonable(ys[i - 1]) && valid) {
      const yPrev = ys[i - 1];
      if (Math.abs(y) < 1e-9) {
        if (isRootGenuine(x, evalY, evalY, () => 0)) {
          const ref = evalYDec
            ? (() => {
                const v = evalYDec(new BigD(x));
                return isBigDFiniteReasonable(v) && v.abs().lt('1e-45')
                  ? { x: new BigD(x), exact: true }
                  : refineZeroDec(grid[i - 1], grid[Math.min(grid.length - 1, i + 1)], x);
              })()
            : { x, exact: false };
          pushOrMergePoint(out, makePoint('x_intercept', ref.x, 0, !ref.exact));
        }
      } else if (yPrev * y < 0) {
        const xr = bisectRootValidated(evalY, evalY, () => 0, grid[i - 1], x);
        if (xr !== null) {
          const ref = refineZeroDec(grid[i - 1], x, xr);
          pushOrMergePoint(out, makePoint('x_intercept', ref.x, 0, !ref.exact));
        }
      }
    }

    // Local extrema (BOTH smooth f'=0 AND non-differentiable cusps like |x^2 - 4| at ±2!)
    if (i > 0 && i < grid.length - 1 && valid && isFiniteReasonable(ys[i - 1]) && isFiniteReasonable(ys[i + 1])) {
      const yL = ys[i - 1];
      const yR = ys[i + 1];
      const xL = grid[i - 1];
      const xR = grid[i + 1];

      // Guard against vertical asymptote spikes
      const isJumpSpike = Math.abs(y - yL) > 50 || Math.abs(yR - y) > 50;
      if (!isJumpSpike) {
        const isCandMax = y >= yL && y >= yR && (y > yL + 1e-12 || y > yR + 1e-12);
        const isCandMin = y <= yL && y <= yR && (y < yL - 1e-12 || y < yR - 1e-12);

        if (isCandMax) {
          const best = goldenSectionMinimize((t) => -evalY(t), xL, xR);
          if (best) {
            const rawBest = evalY(best.x);
            const snapped = snapExtremumX(best.x, rawBest, evalY, true);
            const vL = evalY(xL);
            const vR = evalY(xR);
            if (isFiniteReasonable(snapped.y) && isFiniteReasonable(vL) && isFiniteReasonable(vR)) {
              if (snapped.y > Math.max(vL, vR) + 1e-7) {
                const ref = refineExtremumDec(xL, xR, snapped.x, snapped.y, true);
                pushOrMergePoint(out, makePoint('local_max', ref.x, ref.y, !ref.exact));
              }
            }
          }
        } else if (isCandMin) {
          const best = goldenSectionMinimize(evalY, xL, xR);
          if (best) {
            const rawBest = evalY(best.x);
            const snapped = snapExtremumX(best.x, rawBest, evalY, false);
            const vL = evalY(xL);
            const vR = evalY(xR);
            if (isFiniteReasonable(snapped.y) && isFiniteReasonable(vL) && isFiniteReasonable(vR)) {
              if (snapped.y < Math.min(vL, vR) - 1e-7) {
                const ref = refineExtremumDec(xL, xR, snapped.x, snapped.y, false);
                const yRefNum = ref.y instanceof BigD ? ref.y.toNumber() : ref.y;
                pushOrMergePoint(out, makePoint('local_min', ref.x, ref.y, !ref.exact));
                if (Math.abs(yRefNum) < 1e-6) {
                  pushOrMergePoint(out, makePoint('x_intercept', ref.x, 0, !ref.exact));
                }
              }
            }
          }
        }
      }
    }
  }

  // High-precision y-intercept (0, f(0))
  const y0 = evalY(0);
  if (isFiniteReasonable(y0)) {
    const hl = evalY(-1e-8);
    const hr = evalY(1e-8);
    if (isFiniteReasonable(hl) || isFiniteReasonable(hr)) {
      const y0Dec = evalYDec ? evalYDec(new BigD(0)) : null;
      if (isBigDFiniteReasonable(y0Dec)) {
        pushOrMergePoint(out, makePoint('y_intercept', new BigD(0), y0Dec, false));
      } else {
        pushOrMergePoint(out, makePoint('y_intercept', 0, y0, true));
      }
    }
  }

  return out;
}

/**
 * Solves h(x) = f1(x) - f2(x) = 0 on the mathematical domain, catching:
 * - normal sign-change crossings (verified continuous, never across vertical asymptotes)
 * - tangent/touching intersections via local minima of |h(x)| / h'(x) = 0
 * - coincident / infinite-solution segments
 * When f1Dec / f2Dec are provided, every intersection is refined in 64-digit Decimal.js
 * and rounded from the 26th significant digit to the 25th significant digit.
 */
export function solveExplicitIntersections(
  f1: (x: number) => number,
  f2: (x: number) => number,
  meta1: { id: string; label: string; color: string },
  meta2: { id: string; label: string; color: string },
  options?: {
    locale?: ResolvedLocale;
    isApprox?: boolean;
    extraHintXs?: number[];
    f1Dec?: (x: BigDValue) => BigDValue | null;
    f2Dec?: (x: BigDValue) => BigDValue | null;
  }
): { points: PlotPointItem[]; notice?: IntersectionPairNotice } {
  const locale = options?.locale ?? 'vi';
  const isEn = locale === 'en';
  const defaultApprox = options?.isApprox ?? true;
  const f1Dec = options?.f1Dec;
  const f2Dec = options?.f2Dec;
  const hDec =
    f1Dec && f2Dec
      ? (x: BigDValue): BigDValue | null => {
          const y1 = f1Dec(x);
          const y2 = f2Dec(x);
          if (!isBigDFiniteReasonable(y1) || !isBigDFiniteReasonable(y2)) return null;
          return y1.minus(y2);
        }
      : null;

  const hFn = (x: number) => {
    const y1 = f1(x);
    const y2 = f2(x);
    if (!isFiniteReasonable(y1) || !isFiniteReasonable(y2)) return NaN;
    return y1 - y2;
  };

  const grid = buildMathScanGrid(options?.extraHintXs);
  const hs = grid.map((x) => hFn(x));

  // Coincident check: detect continuous spans where |h(x)| is identically ~0
  let totalValid = 0;
  let totalZero = 0;
  let maxZeroRun = 0;
  let curZeroRun = 0;
  for (let i = 0; i < hs.length; i++) {
    if (Number.isFinite(hs[i])) {
      totalValid++;
      const scale = Math.max(1, Math.abs(f1(grid[i])), Math.abs(f2(grid[i])));
      if (Math.abs(hs[i]) < 1e-7 * scale) {
        totalZero++;
        curZeroRun++;
        if (curZeroRun > maxZeroRun) maxZeroRun = curZeroRun;
      } else {
        curZeroRun = 0;
      }
    } else {
      curZeroRun = 0;
    }
  }

  if (totalValid > 0 && (totalZero / totalValid > 0.88 || maxZeroRun >= 40)) {
    return {
      points: [],
      notice: {
        curveIds: [meta1.id, meta2.id],
        curveLabels: [meta1.label, meta2.label],
        status: 'infinite_coincident',
        message: isEn
          ? `Infinitely many intersections: "${meta1.label}" and "${meta2.label}" coincide.`
          : `Vô số giao điểm: "${meta1.label}" và "${meta2.label}" trùng nhau.`,
      },
    };
  }

  const found: Array<{ xNum: number; yNum: number; xText: string; yText: string; tangent: boolean; isApprox: boolean }> = [];
  const addFound = (
    xVal: BigDValue | number,
    yVal: BigDValue | number,
    tangent: boolean,
    isApprox: boolean
  ) => {
    const xNum = xVal instanceof BigD ? SNAP_ZERO(xVal.toNumber()) : SNAP_ZERO(xVal);
    const yNum = yVal instanceof BigD ? SNAP_ZERO(yVal.toNumber()) : SNAP_ZERO(yVal);
    const existing = found.find((p) => Math.abs(p.xNum - xNum) < 1e-4 && Math.abs(p.yNum - yNum) < 1e-4);
    if (existing) {
      if (tangent) existing.tangent = true;
      if (!isApprox) {
        existing.isApprox = false;
        existing.xNum = xNum;
        existing.yNum = yNum;
        existing.xText = formatSigDigits25(xVal);
        existing.yText = formatSigDigits25(yVal);
      }
      return;
    }
    found.push({
      xNum,
      yNum,
      xText: formatSigDigits25(xVal),
      yText: formatSigDigits25(yVal),
      tangent,
      isApprox,
    });
  };

  const resolveExactOrRefined = (xRaw: BigDValue): { x: BigDValue; y: BigDValue; isApprox: boolean } | null => {
    if (!hDec || !f1Dec || !f2Dec) return null;
    const exactX = verifyExactCleanX(xRaw, (c) => {
      const hv = hDec(c);
      return isBigDFiniteReasonable(hv) && hv.abs().lt('1e-45');
    });
    if (exactX) {
      const y1 = f1Dec(exactX);
      if (isBigDFiniteReasonable(y1)) {
        const yClean = y1.abs().lt('1e-45') ? new BigD(0) : y1;
        return { x: exactX, y: yClean, isApprox: false };
      }
    }
    const y1 = f1Dec(xRaw);
    const y2 = f2Dec(xRaw);
    if (!isBigDFiniteReasonable(y1) || !isBigDFiniteReasonable(y2)) return null;
    const yAvg = y1.plus(y2).div(2);
    return { x: xRaw, y: yAvg.abs().lt('1e-45') ? new BigD(0) : yAvg, isApprox: true };
  };

  for (let i = 0; i < grid.length; i++) {
    const x = grid[i];
    const h = hs[i];
    if (!Number.isFinite(h)) continue;

    // 1. Direct exact sample hit
    if (Math.abs(h) < 1e-9 && isRootGenuine(x, hFn, f1, f2)) {
      const hl = hFn(x - 1e-4);
      const hr = hFn(x + 1e-4);
      const isTan = Number.isFinite(hl) && Number.isFinite(hr) && hl * hr >= 0;
      if (hDec) {
        const xD = new BigD(x);
        const hv = hDec(xD);
        if (isBigDFiniteReasonable(hv) && hv.abs().lt('1e-45')) {
          const ref = resolveExactOrRefined(xD);
          if (ref) addFound(ref.x, ref.y, isTan, ref.isApprox);
          continue;
        }
        const lo = grid[Math.max(0, i - 1)];
        const hi = grid[Math.min(grid.length - 1, i + 1)];
        const refined = isTan
          ? goldenSectionMinDecimal((t) => { const v = hDec(t); return v ? v.abs() : null; }, lo, hi)?.x
          : bisectRootDecimal(hDec, lo, hi);
        if (refined) {
          const ref = resolveExactOrRefined(refined);
          if (ref) addFound(ref.x, ref.y, isTan, ref.isApprox);
          continue;
        }
      }
      addFound(x, 0.5 * (f1(x) + f2(x)), isTan, defaultApprox);
    }

    // 2. Sign-change crossing on [grid[i-1], grid[i]]
    if (i > 0 && Number.isFinite(hs[i - 1]) && hs[i - 1] * h < 0) {
      const xr = bisectRootValidated(hFn, f1, f2, grid[i - 1], x);
      if (xr !== null) {
        if (hDec) {
          const rD = bisectRootDecimal(hDec, grid[i - 1], x);
          if (rD) {
            const ref = resolveExactOrRefined(rD);
            if (ref) {
              addFound(ref.x, ref.y, false, ref.isApprox);
              continue;
            }
          }
        }
        addFound(xr, 0.5 * (f1(xr) + f2(xr)), false, defaultApprox);
      }
    }

    // 3. Domain boundary intersection (e.g., sqrt(9 - x^2) touching another curve right at x = ±3)
    if (i > 0 && Number.isFinite(hs[i - 1]) !== Number.isFinite(h)) {
      const xIn = Number.isFinite(h) ? x : grid[i - 1];
      const xOut = Number.isFinite(h) ? grid[i - 1] : x;
      const edge = bisectDomainEdgeMath(hFn, xIn, xOut);
      if (edge && Math.abs(edge.y) < 1e-5) {
        if (hDec) {
          const edgeD = bisectDomainEdgeDecimal(hDec, xIn, xOut);
          if (edgeD) {
            const ref = resolveExactOrRefined(edgeD.x);
            if (ref) {
              addFound(ref.x, ref.y, false, ref.isApprox);
              continue;
            }
          }
        }
        const yEdge = f1(edge.x);
        if (isFiniteReasonable(yEdge)) {
          addFound(edge.x, yEdge, false, defaultApprox);
        }
      }
    }

    // 4. Local extremum of h(x) (catches tangent roots where h'=0 and h never changes sign, e.g. x^2 = 2x - 1!)
    if (i > 0 && i < grid.length - 1 && Number.isFinite(hs[i - 1]) && Number.isFinite(hs[i + 1])) {
      const absH = Math.abs(h);
      if (absH < 0.8 && absH <= Math.abs(hs[i - 1]) && absH <= Math.abs(hs[i + 1])) {
        const best = goldenSectionMinimize((t) => Math.abs(hFn(t)), grid[i - 1], grid[i + 1]);
        if (best && isRootGenuine(best.x, hFn, f1, f2)) {
          const xStar = best.x;
          const hL = hFn(xStar - 1e-4);
          const hR = hFn(xStar + 1e-4);
          const isTan = Number.isFinite(hL) && Number.isFinite(hR) && hL * hR > -1e-12;
          if (hDec) {
            const bestD = goldenSectionMinDecimal(
              (t) => {
                const v = hDec(t);
                return v ? v.abs() : null;
              },
              grid[i - 1],
              grid[i + 1]
            );
            if (bestD) {
              const ref = resolveExactOrRefined(bestD.x);
              if (ref) {
                addFound(ref.x, ref.y, isTan, ref.isApprox);
                continue;
              }
            }
          }
          addFound(xStar, 0.5 * (f1(xStar) + f2(xStar)), isTan, defaultApprox);
        }
      }
    }
  }

  // Sort left-to-right
  found.sort((a, b) => a.xNum - b.xNum);

  const points: PlotPointItem[] = found.map((p, idx) => ({
    id: `ix_${meta1.id}_${meta2.id}_${idx}`,
    kind: p.tangent ? 'tangent_intersection' : 'intersection',
    x: p.xNum,
    y: p.yNum,
    xApproxText: p.xText,
    yApproxText: p.yText,
    isApprox: p.isApprox,
    color: p.tangent ? '#fbbf24' : '#f43f5e',
    curveIds: [meta1.id, meta2.id],
    curveLabels: [meta1.label, meta2.label],
  }));

  return { points };
}

function isInsideViewport(pt: { x: number; y: number }, vp: GraphViewport): boolean {
  return pt.x >= vp.xMin && pt.x <= vp.xMax && pt.y >= vp.yMin && pt.y <= vp.yMax;
}

/**
 * Computes full Mode 1 (synced variation table) special points + optional y = m intersections.
 */
export function buildMode1OverlayPoints(
  frozenModel: FrozenGraphModel,
  showLineM: boolean,
  mValue: number,
  viewport: GraphViewport,
  locale: ResolvedLocale
): GraphAnalysisOverlay {
  const mainColor = '#22d3ee';
  const curveLabel = `y = ${frozenModel.formulaUnicode}`;

  const specialPoints: PlotPointItem[] = frozenModel.markers.map((m) => {
    const isExact = !m.label.includes('≈') && m.kind !== 'inflection_numeric';
    const pairMatch = /^\(([^;]+);\s*([^)]+)\)$/.exec(m.label.trim());
    const xExactText = isExact && pairMatch ? pairMatch[1].trim() : undefined;
    const yExactText = isExact && pairMatch ? pairMatch[2].trim() : undefined;

    const xApproxText = m.xDecimal ? formatSigDigits25(m.xDecimal) : formatSigDigits25(m.x);
    const yApproxText = m.yDecimal
      ? formatSigDigits25(m.yDecimal)
      : frozenModel.evalYDecimal && m.xDecimal
        ? (() => {
            try {
              const yd = frozenModel.evalYDecimal(new BigD(m.xDecimal));
              return isBigDFiniteReasonable(yd) ? formatSigDigits25(yd) : formatSigDigits25(m.y);
            } catch {
              return formatSigDigits25(m.y);
            }
          })()
        : formatSigDigits25(m.y);

    return {
      id: `m1_${m.id}`,
      kind: m.kind,
      x: m.x,
      y: m.y,
      xExactText,
      yExactText,
      xApproxText,
      yApproxText,
      isApprox: !isExact || !m.xDecimal,
      color: mainColor,
      curveIds: ['mode1'],
      curveLabels: [curveLabel],
      detail: m.detail,
    };
  });

  const intersectionPoints: PlotPointItem[] = [];
  const notices: IntersectionPairNotice[] = [];

  if (showLineM && Number.isFinite(mValue) && frozenModel.evalY) {
    const mDec = new BigD(mValue);
    const mLabel = `y = ${formatDecimalCompact(mValue, 4)}`;
    const hintXs = frozenModel.markers.map((mk) => mk.x);
    const res = solveExplicitIntersections(
      frozenModel.evalY,
      () => mValue,
      { id: 'mode1', label: curveLabel, color: mainColor },
      { id: 'line_m', label: mLabel, color: '#f97316' },
      {
        locale,
        isApprox: true,
        extraHintXs: hintXs,
        f1Dec: frozenModel.evalYDecimal ?? undefined,
        f2Dec: () => mDec,
      }
    );
    intersectionPoints.push(...res.points);
    if (res.notice) notices.push(res.notice);
  }

  const outsideViewportCount = intersectionPoints.filter((p) => !isInsideViewport(p, viewport)).length;

  return { specialPoints, intersectionPoints, notices, outsideViewportCount };
}

/**
 * Computes Mode 2 (Studio) per-curve special points and pairwise intersections on the math domain.
 */
export function buildStudioOverlayPoints(
  curves: StudioCurveItem[],
  parsedMap: Record<string, ParsedStudioExpr>,
  viewport: GraphViewport,
  locale: ResolvedLocale
): GraphAnalysisOverlay {
  const isEn = locale === 'en';
  const specialPoints: PlotPointItem[] = [];
  const intersectionPoints: PlotPointItem[] = [];
  const notices: IntersectionPairNotice[] = [];

  const visible = curves.filter((c) => c.visible && parsedMap[c.id]?.ok && parsedMap[c.id].ast);

  // 1. Per-curve special points
  for (const c of visible) {
    const showPts = c.showPoints !== false;
    if (!showPts) continue;
    const p = parsedMap[c.id];
    if (!p.ast) continue;
    const ast = p.ast;
    const label = c.expr.trim();

    if (p.kind === 'explicit_y') {
      const pts = computeExplicitSpecialPoints(
        (x) => evalStudioAst(ast, x, 0, 0),
        c.id,
        label,
        c.color,
        undefined,
        undefined,
        (xD) => evalStudioAstDecimal(ast, xD)
      );
      specialPoints.push(...pts);
    } else if (p.kind === 'explicit_x') {
      // Sample x = g(y) intercepts numerically and refine in 64-digit BigD (marked ≈)
      const evalX = (y: number) => evalStudioAst(ast, 0, y, 0);
      const evalXDec = (yD: BigDValue) => evalStudioAstDecimal(ast, new BigD(0), yD);
      const x0Dec = evalXDec(new BigD(0));
      const x0 = evalX(0);
      if (isBigDFiniteReasonable(x0Dec)) {
        specialPoints.push({
          id: `${c.id}_x0`,
          kind: 'x_intercept',
          x: SNAP_ZERO(x0Dec.toNumber()),
          y: 0,
          xApproxText: formatSigDigits25(x0Dec),
          yApproxText: '0',
          isApprox: true,
          color: c.color,
          curveIds: [c.id],
          curveLabels: [label],
        });
      } else if (isFiniteReasonable(x0)) {
        specialPoints.push({
          id: `${c.id}_x0`,
          kind: 'x_intercept',
          x: SNAP_ZERO(x0),
          y: 0,
          xApproxText: formatSigDigits25(x0),
          yApproxText: '0',
          isApprox: true,
          color: c.color,
          curveIds: [c.id],
          curveLabels: [label],
        });
      }
      const grid = buildMathScanGrid();
      for (let i = 1; i < grid.length; i++) {
        const xA = evalX(grid[i - 1]);
        const xB = evalX(grid[i]);
        if (isFiniteReasonable(xA) && isFiniteReasonable(xB) && xA * xB < 0) {
          const yr = bisectRootValidated(evalX, evalX, () => 0, grid[i - 1], grid[i]);
          if (yr !== null) {
            const yrDec = bisectRootDecimal(evalXDec, grid[i - 1], grid[i]);
            specialPoints.push({
              id: `${c.id}_yint_${i}`,
              kind: 'y_intercept',
              x: 0,
              y: yrDec ? SNAP_ZERO(yrDec.toNumber()) : SNAP_ZERO(yr),
              xApproxText: '0',
              yApproxText: yrDec ? formatSigDigits25(yrDec) : formatSigDigits25(yr),
              isApprox: true,
              color: c.color,
              curveIds: [c.id],
              curveLabels: [label],
            });
          }
        }
      }
    }
  }

  // 2. Pairwise intersections
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const c1 = visible[i];
      const c2 = visible[j];
      const p1 = parsedMap[c1.id];
      const p2 = parsedMap[c2.id];
      if (!p1.ast || !p2.ast) continue;

      const label1 = c1.expr.trim();
      const label2 = c2.expr.trim();

      if (p1.kind === 'explicit_y' && p2.kind === 'explicit_y') {
        const ast1 = p1.ast;
        const ast2 = p2.ast;
        const hintXs = specialPoints
          .filter((sp) => sp.curveIds.includes(c1.id) || sp.curveIds.includes(c2.id))
          .map((sp) => sp.x);
        const res = solveExplicitIntersections(
          (x) => evalStudioAst(ast1, x, 0, 0),
          (x) => evalStudioAst(ast2, x, 0, 0),
          { id: c1.id, label: label1, color: c1.color },
          { id: c2.id, label: label2, color: c2.color },
          {
            locale,
            isApprox: true,
            extraHintXs: hintXs,
            f1Dec: (xD) => evalStudioAstDecimal(ast1, xD),
            f2Dec: (xD) => evalStudioAstDecimal(ast2, xD),
          }
        );
        intersectionPoints.push(...res.points);
        if (res.notice) notices.push(res.notice);
      } else if (
        (p1.kind === 'explicit_y' && p2.kind === 'implicit') ||
        (p1.kind === 'implicit' && p2.kind === 'explicit_y')
      ) {
        // Solve F(x, f(x)) = 0 in 64-digit BigD (marked ≈)
        const expCurve = p1.kind === 'explicit_y' ? { c: c1, ast: p1.ast } : { c: c2, ast: p2.ast };
        const impCurve = p1.kind === 'implicit' ? { c: c1, ast: p1.ast } : { c: c2, ast: p2.ast };
        const fExp = (x: number) => evalStudioAst(expCurve.ast, x, 0, 0);
        const fExpDec = (xD: BigDValue) => evalStudioAstDecimal(expCurve.ast, xD);
        const fRes = (x: number) => {
          const y = fExp(x);
          if (!isFiniteReasonable(y)) return NaN;
          return evalStudioAst(impCurve.ast, x, y, 0);
        };
        const fResDec = (xD: BigDValue) => {
          const yD = fExpDec(xD);
          if (!isBigDFiniteReasonable(yD)) return null;
          return evalStudioAstDecimal(impCurve.ast, xD, yD);
        };
        const res = solveExplicitIntersections(
          fRes,
          () => 0,
          { id: expCurve.c.id, label: expCurve.c.expr.trim(), color: expCurve.c.color },
          { id: impCurve.c.id, label: impCurve.c.expr.trim(), color: impCurve.c.color },
          { locale, isApprox: true, f1Dec: fResDec, f2Dec: () => new BigD(0) }
        );
        // Recompute real y = f(x) in 64-digit BigD for each found x
        const fixedPts: PlotPointItem[] = res.points.map((pt) => {
          const xD = new BigD(pt.xApproxText.replace(/−/g, '-'));
          const yD = fExpDec(xD);
          if (isBigDFiniteReasonable(yD)) {
            return {
              ...pt,
              y: SNAP_ZERO(yD.toNumber()),
              yApproxText: formatSigDigits25(yD),
              isApprox: true,
            };
          }
          const realY = SNAP_ZERO(fExp(pt.x));
          return {
            ...pt,
            y: realY,
            yApproxText: formatSigDigits25(realY),
            isApprox: true,
          };
        });
        intersectionPoints.push(...fixedPts);
        if (res.notice) notices.push(res.notice);
      } else if (p1.kind !== 'inequality' && p2.kind !== 'inequality') {
        notices.push({
          curveIds: [c1.id, c2.id],
          curveLabels: [label1, label2],
          status: 'unsupported',
          message: isEn
            ? `Automatic intersection for "${label1}" × "${label2}" (conic/polar/implicit) is not yet supported.`
            : `Chưa hỗ trợ tìm giao điểm tự động cho cặp "${label1}" × "${label2}" (conic/cực/hàm ẩn).`,
        });
      }
    }
  }

  const outsideViewportCount = intersectionPoints.filter((p) => !isInsideViewport(p, viewport)).length;
  return { specialPoints, intersectionPoints, notices, outsideViewportCount };
}
