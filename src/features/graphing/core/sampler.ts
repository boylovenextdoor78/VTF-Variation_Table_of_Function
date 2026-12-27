import { GraphViewport } from '../core/types';
import { FrozenDomainSpan } from './analysisAdapter';

export interface Polyline2D {
  points: Array<{ x: number; y: number }>;
}

const MAX_SUBDIV_DEPTH = 5;
const MAX_TOTAL_POINTS = 14000;

function sampleInterval1D(
  evalY: (x: number) => number,
  xStart: number,
  xEnd: number,
  viewport: GraphViewport,
  widthPx: number
): Polyline2D[] {
  if (!(xEnd > xStart) || widthPx <= 0) return [];

  const ySpan = Math.max(1e-9, viewport.yMax - viewport.yMin);
  const viewFrac = Math.min(1, (xEnd - xStart) / Math.max(1e-9, viewport.xMax - viewport.xMin));
  const baseSteps = Math.max(24, Math.min(480, Math.round(widthPx * viewFrac * 0.85)));
  const dx = (xEnd - xStart) / baseSteps;

  const segments: Polyline2D[] = [];
  let current: Array<{ x: number; y: number }> = [];
  let totalPoints = 0;

  const flush = () => {
    if (current.length >= 2) segments.push({ points: current });
    current = [];
  };

  const refineSegment = (x0: number, y0: number, x1: number, y1: number, depth: number) => {
    if (totalPoints >= MAX_TOTAL_POINTS) {
      current.push({ x: x1, y: y1 });
      totalPoints++;
      return;
    }

    const xm = 0.5 * (x0 + x1);
    const ym = evalY(xm);

    if (!Number.isFinite(ym)) {
      if (depth >= 2) {
        flush();
        return;
      }
      // Probe slightly left/right to split cleanly across pole
      flush();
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

    if (depth >= MAX_SUBDIV_DEPTH) {
      if (isOppositePole || yJump01 > ySpan * 1.45) {
        flush();
        current.push({ x: x1, y: y1 });
        totalPoints++;
      } else {
        current.push({ x: x1, y: y1 });
        totalPoints++;
      }
      return;
    }

    const bothOutOfView =
      (y0 > viewport.yMax + ySpan * 0.5 && y1 > viewport.yMax + ySpan * 0.5 && ym > viewport.yMax + ySpan * 0.5) ||
      (y0 < viewport.yMin - ySpan * 0.5 && y1 < viewport.yMin - ySpan * 0.5 && ym < viewport.yMin - ySpan * 0.5);

    if (!bothOutOfView && (bend > ySpan * 0.008 || isSteepJump)) {
      refineSegment(x0, y0, xm, ym, depth + 1);
      if (current.length === 0) current.push({ x: xm, y: ym });
      refineSegment(xm, ym, x1, y1, depth + 1);
    } else {
      current.push({ x: x1, y: y1 });
      totalPoints++;
    }
  };

  let prevX = xStart;
  let prevY = evalY(prevX);
  if (Number.isFinite(prevY)) {
    current.push({ x: prevX, y: prevY });
    totalPoints++;
  }

  for (let i = 1; i <= baseSteps; i++) {
    const x = i === baseSteps ? xEnd : xStart + i * dx;
    const y = evalY(x);
    if (!Number.isFinite(y)) {
      flush();
      prevX = x;
      prevY = y;
      continue;
    }
    if (!Number.isFinite(prevY)) {
      current.push({ x, y });
      totalPoints++;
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
  domainSpans?: readonly FrozenDomainSpan[]
): Polyline2D[] {
  if (!domainSpans || domainSpans.length === 0) {
    return sampleInterval1D(evalY, viewport.xMin, viewport.xMax, viewport, widthPx);
  }

  const all: Polyline2D[] = [];
  for (const sp of domainSpans) {
    if (sp.isSinglePoint) continue;
    const eps = 1e-6 * Math.max(1, viewport.xMax - viewport.xMin);
    const lo = Math.max(viewport.xMin, sp.leftInclusive ? sp.left : sp.left + eps);
    const hi = Math.min(viewport.xMax, sp.rightInclusive ? sp.right : sp.right - eps);
    if (hi > lo) {
      all.push(...sampleInterval1D(evalY, lo, hi, viewport, widthPx));
    }
  }
  return all;
}

export function sampleExplicitInY(
  evalX: (y: number) => number,
  viewport: GraphViewport,
  heightPx: number
): Polyline2D[] {
  const swappedVp: GraphViewport = {
    xMin: viewport.yMin,
    xMax: viewport.yMax,
    yMin: viewport.xMin,
    yMax: viewport.xMax,
  };
  const segs = sampleInterval1D(evalX, viewport.yMin, viewport.yMax, swappedVp, heightPx);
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
