import { GraphViewport } from '../core/types';
import { FrozenDomainSpan } from './analysisAdapter';

export interface Polyline2D {
  points: Array<{ x: number; y: number }>;
}

const MAX_SUBDIV_DEPTH = 5;
const MAX_TOTAL_POINTS = 4000;
const EDGE_BISECT_ITERS = 50;

export interface SampleOptions {
  coarse?: boolean;
}

/**
 * Finds the domain edge between a finite point xIn and an undefined (NaN/Inf) point xOut.
 * Returns the closest finite sample on the valid side, or null if the edge looks like a pole.
 */
function bisectDomainBoundary(
  evalY: (x: number) => number,
  xIn: number,
  yIn: number,
  xOut: number,
  ySpan: number,
  iters = EDGE_BISECT_ITERS
): { x: number; y: number } | null {
  let lo = xIn;
  let hi = xOut;
  let lastValidX = xIn;
  let lastValidY = yIn;

  for (let i = 0; i < iters; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid === lo || mid === hi) break;
    const ym = evalY(mid);
    if (Number.isFinite(ym)) {
      lo = mid;
      lastValidX = mid;
      lastValidY = ym;
    } else {
      hi = mid;
    }
  }

  // Guard against vertical asymptotes shooting to extreme magnitude
  const maxAllowed = Math.max(20, ySpan * 4);
  if (!Number.isFinite(lastValidY) || Math.abs(lastValidY - yIn) > maxAllowed) {
    return null;
  }

  // Snap near-exact simple decimal/integer edges (e.g. ±3 for sqrt(9-x^2)) only if truly valid
  const nearInt = Math.round(lastValidX);
  if (Math.abs(lastValidX - nearInt) < 1e-10) {
    const yInt = evalY(nearInt);
    if (Number.isFinite(yInt) && Math.abs(yInt - lastValidY) < Math.max(0.15, ySpan * 0.08)) {
      return { x: nearInt, y: yInt };
    }
  }

  return { x: lastValidX, y: lastValidY };
}

function sampleInterval1D(
  evalY: (x: number) => number,
  xStart: number,
  xEnd: number,
  viewport: GraphViewport,
  widthPx: number,
  options?: SampleOptions
): Polyline2D[] {
  if (!(xEnd > xStart) || widthPx <= 0) return [];

  const coarse = options?.coarse === true;
  const maxSubdivDepth = coarse ? 2 : MAX_SUBDIV_DEPTH;
  const maxTotalPoints = coarse ? Math.min(700, MAX_TOTAL_POINTS) : MAX_TOTAL_POINTS;
  const edgeIters = coarse ? 18 : EDGE_BISECT_ITERS;

  const ySpan = Math.max(1e-9, viewport.yMax - viewport.yMin);
  const viewFrac = Math.min(1, (xEnd - xStart) / Math.max(1e-9, viewport.xMax - viewport.xMin));
  const widthCap = coarse
    ? Math.max(48, Math.min(260, Math.round(widthPx * 0.35)))
    : Math.max(64, Math.min(1600, Math.round(widthPx * 1.15)));
  const baseSteps = Math.max(
    coarse ? 36 : 48,
    Math.min(widthCap, Math.round(widthPx * viewFrac * (coarse ? 0.35 : 1.0)))
  );
  const dx = (xEnd - xStart) / baseSteps;

  const segments: Polyline2D[] = [];
  let current: Array<{ x: number; y: number }> = [];
  let totalPoints = 0;

  const flush = () => {
    if (current.length >= 2) segments.push({ points: current });
    current = [];
  };

  const pushPoint = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const last = current[current.length - 1];
    if (last && Math.abs(last.x - x) < 1e-14 && Math.abs(last.y - y) < 1e-14) return;
    current.push({ x, y });
    totalPoints++;
  };

  const refineSegment = (x0: number, y0: number, x1: number, y1: number, depth: number) => {
    if (totalPoints >= maxTotalPoints) {
      pushPoint(x1, y1);
      return;
    }

    const xm = 0.5 * (x0 + x1);
    const ym = evalY(xm);

    if (!Number.isFinite(ym)) {
      // Interior gap / undefined point strictly between two valid samples (x0, x1):
      // bisect BOTH sides so each branch reaches right up to its domain boundary.
      const leftEdge = bisectDomainBoundary(evalY, x0, y0, xm, ySpan, edgeIters);
      if (leftEdge) {
        if (depth < maxSubdivDepth - 1 && Math.abs(leftEdge.x - x0) > dx * 1e-4) {
          const midL = 0.5 * (x0 + leftEdge.x);
          const yMidL = evalY(midL);
          if (Number.isFinite(yMidL)) {
            refineSegment(x0, y0, midL, yMidL, depth + 1);
            pushPoint(leftEdge.x, leftEdge.y);
          } else {
            pushPoint(leftEdge.x, leftEdge.y);
          }
        } else {
          pushPoint(leftEdge.x, leftEdge.y);
        }
      }
      flush();

      const rightEdge = bisectDomainBoundary(evalY, x1, y1, xm, ySpan, edgeIters);
      if (rightEdge) {
        pushPoint(rightEdge.x, rightEdge.y);
        if (depth < maxSubdivDepth - 1 && Math.abs(x1 - rightEdge.x) > dx * 1e-4) {
          const midR = 0.5 * (rightEdge.x + x1);
          const yMidR = evalY(midR);
          if (Number.isFinite(yMidR)) {
            refineSegment(rightEdge.x, rightEdge.y, midR, yMidR, depth + 1);
            refineSegment(midR, yMidR, x1, y1, depth + 1);
          } else {
            pushPoint(x1, y1);
          }
        } else {
          pushPoint(x1, y1);
        }
      } else {
        pushPoint(x1, y1);
      }
      return;
    }

    const yJump01 = Math.abs(y1 - y0);
    const yMidLinear = 0.5 * (y0 + y1);
    const bend = Math.abs(ym - yMidLinear);

    // Detect asymptotic sign-flip jump where midpoint leaps past huge span or away from linear chord
    const isSteepJump = yJump01 > ySpan * 0.85;
    const isOppositePole =
      isSteepJump &&
      ((y0 > viewport.yMax && y1 < viewport.yMin) ||
        (y0 < viewport.yMin && y1 > viewport.yMax) ||
        Math.abs(ym - y0) > ySpan * 2 ||
        Math.abs(y1 - ym) > ySpan * 2);

    if (depth >= maxSubdivDepth) {
      if (isOppositePole || yJump01 > ySpan * 1.45) {
        flush();
      }
      pushPoint(x1, y1);
      return;
    }

    const bothOutOfView =
      (y0 > viewport.yMax + ySpan * 0.5 && y1 > viewport.yMax + ySpan * 0.5 && ym > viewport.yMax + ySpan * 0.5) ||
      (y0 < viewport.yMin - ySpan * 0.5 && y1 < viewport.yMin - ySpan * 0.5 && ym < viewport.yMin - ySpan * 0.5);

    if (!bothOutOfView && (bend > ySpan * (coarse ? 0.018 : 0.006) || isSteepJump)) {
      refineSegment(x0, y0, xm, ym, depth + 1);
      if (current.length === 0) pushPoint(xm, ym);
      refineSegment(xm, ym, x1, y1, depth + 1);
    } else {
      pushPoint(x1, y1);
    }
  };

  let prevX = xStart;
  let prevY = evalY(prevX);
  if (Number.isFinite(prevY)) {
    pushPoint(prevX, prevY);
  }

  for (let i = 1; i <= baseSteps; i++) {
    const x = i === baseSteps ? xEnd : xStart + i * dx;
    const y = evalY(x);
    if (!Number.isFinite(y)) {
      if (Number.isFinite(prevY)) {
        // Leaving domain: bisect right up to the exact right endpoint before flushing
        const edge = bisectDomainBoundary(evalY, prevX, prevY, x, ySpan, edgeIters);
        if (edge && Math.abs(edge.x - prevX) > 1e-13) {
          refineSegment(prevX, prevY, edge.x, edge.y, 1);
        }
        flush();
      }
      prevX = x;
      prevY = y;
      continue;
    }
    if (!Number.isFinite(prevY)) {
      // Entering domain: bisect back to the exact left endpoint before starting branch
      const edge = bisectDomainBoundary(evalY, x, y, prevX, ySpan, edgeIters);
      if (edge) {
        pushPoint(edge.x, edge.y);
        if (Math.abs(x - edge.x) > 1e-13) {
          refineSegment(edge.x, edge.y, x, y, 1);
        } else {
          pushPoint(x, y);
        }
      } else {
        pushPoint(x, y);
      }
      prevX = x;
      prevY = y;
      continue;
    }
    refineSegment(prevX, prevY, x, y, 0);
    prevX = x;
    prevY = y;
  }

  flush();
  return segments;
}

export function sampleExplicitFunction(
  evalY: (x: number) => number,
  viewport: GraphViewport,
  widthPx: number,
  domainSpans?: readonly FrozenDomainSpan[],
  options?: SampleOptions
): Polyline2D[] {
  if (!domainSpans || domainSpans.length === 0) {
    return sampleInterval1D(evalY, viewport.xMin, viewport.xMax, viewport, widthPx, options);
  }

  const all: Polyline2D[] = [];
  for (const sp of domainSpans) {
    if (sp.isSinglePoint) continue;
    const eps = 1e-9 * Math.max(1, viewport.xMax - viewport.xMin);
    const lo = Math.max(viewport.xMin, sp.leftInclusive ? sp.left : sp.left + eps);
    const hi = Math.min(viewport.xMax, sp.rightInclusive ? sp.right : sp.right - eps);
    if (hi > lo) {
      const segs = sampleInterval1D(evalY, lo, hi, viewport, widthPx, options);
      // Guarantee exact closed domain endpoint coordinates are included when inside viewport
      if (segs.length > 0 && sp.leftInclusive && Number.isFinite(sp.left) && sp.left >= viewport.xMin && sp.left <= viewport.xMax) {
        const yL = evalY(sp.left);
        if (Number.isFinite(yL)) {
          const first = segs[0].points[0];
          if (first && Math.abs(first.x - sp.left) > 1e-12 && Math.abs(first.x - sp.left) < (viewport.xMax - viewport.xMin) * 0.1) {
            segs[0].points.unshift({ x: sp.left, y: yL });
          }
        }
      }
      if (segs.length > 0 && sp.rightInclusive && Number.isFinite(sp.right) && sp.right >= viewport.xMin && sp.right <= viewport.xMax) {
        const yR = evalY(sp.right);
        if (Number.isFinite(yR)) {
          const lastSeg = segs[segs.length - 1];
          const last = lastSeg.points[lastSeg.points.length - 1];
          if (last && Math.abs(last.x - sp.right) > 1e-12 && Math.abs(sp.right - last.x) < (viewport.xMax - viewport.xMin) * 0.1) {
            lastSeg.points.push({ x: sp.right, y: yR });
          }
        }
      }
      all.push(...segs);
    }
  }
  return all;
}

export function sampleExplicitInY(
  evalX: (y: number) => number,
  viewport: GraphViewport,
  heightPx: number,
  options?: SampleOptions
): Polyline2D[] {
  const swappedVp: GraphViewport = {
    xMin: viewport.yMin,
    xMax: viewport.yMax,
    yMin: viewport.xMin,
    yMax: viewport.xMax,
  };
  const segs = sampleInterval1D(evalX, viewport.yMin, viewport.yMax, swappedVp, heightPx, options);
  return segs.map((s) => ({
    points: s.points.map((p) => ({ x: p.y, y: p.x })),
  }));
}

export function samplePolarCurve(
  evalR: (theta: number) => number,
  thetaMin = 0,
  thetaMax = Math.PI * 2,
  steps = 720
): Polyline2D[] {
  const segments: Polyline2D[] = [];
  let current: Array<{ x: number; y: number }> = [];
  const dTheta = (thetaMax - thetaMin) / steps;

  for (let i = 0; i <= steps; i++) {
    const th = thetaMin + i * dTheta;
    const r = evalR(th);
    if (!Number.isFinite(r) || Math.abs(r) > 1e5) {
      if (current.length >= 2) segments.push({ points: current });
      current = [];
      continue;
    }
    current.push({ x: r * Math.cos(th), y: r * Math.sin(th) });
  }
  if (current.length >= 2) segments.push({ points: current });
  return segments;
}
