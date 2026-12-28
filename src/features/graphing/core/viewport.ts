import { GraphViewport } from './types';

export const MIN_AXIS_SPAN = 1e-8;
export const MAX_AXIS_SPAN = 1e8;

export const DEFAULT_VIEWPORT: GraphViewport = {
  xMin: -10,
  xMax: 10,
  yMin: -6.5,
  yMax: 6.5,
};

export function createDefaultViewport(width: number, height: number): GraphViewport {
  if (width <= 0 || height <= 0) {
    return { ...DEFAULT_VIEWPORT };
  }
  const halfX = 10;
  const halfY = Math.max(2, halfX * (height / width));
  return {
    xMin: -halfX,
    xMax: halfX,
    yMin: -halfY,
    yMax: halfY,
  };
}

export function isValidViewport(vp: unknown): vp is GraphViewport {
  if (!vp || typeof vp !== 'object') return false;
  const v = vp as Record<string, unknown>;
  return (
    typeof v.xMin === 'number' &&
    typeof v.xMax === 'number' &&
    typeof v.yMin === 'number' &&
    typeof v.yMax === 'number' &&
    Number.isFinite(v.xMin) &&
    Number.isFinite(v.xMax) &&
    Number.isFinite(v.yMin) &&
    Number.isFinite(v.yMax) &&
    v.xMax - v.xMin >= MIN_AXIS_SPAN &&
    v.yMax - v.yMin >= MIN_AXIS_SPAN &&
    v.xMax - v.xMin <= MAX_AXIS_SPAN &&
    v.yMax - v.yMin <= MAX_AXIS_SPAN
  );
}

export function sanitizeViewport(vp: GraphViewport): GraphViewport {
  if (!isValidViewport(vp)) {
    return { ...DEFAULT_VIEWPORT };
  }
  return {
    xMin: vp.xMin,
    xMax: vp.xMax,
    yMin: vp.yMin,
    yMax: vp.yMax,
  };
}

export function enforceAspectRatio(
  vp: GraphViewport,
  width: number,
  height: number
): GraphViewport {
  if (width <= 0 || height <= 0) return vp;
  const xSpan = vp.xMax - vp.xMin;
  if (!(xSpan > 0)) return vp;
  const targetYSpan = clampSpan(xSpan * (height / width));
  const yCenter = (vp.yMin + vp.yMax) * 0.5;
  return {
    xMin: vp.xMin,
    xMax: vp.xMax,
    yMin: yCenter - targetYSpan * 0.5,
    yMax: yCenter + targetYSpan * 0.5,
  };
}

export function worldToScreen(
  wx: number,
  wy: number,
  vp: GraphViewport,
  width: number,
  height: number
): { x: number; y: number } {
  const xSpan = vp.xMax - vp.xMin;
  const ySpan = vp.yMax - vp.yMin;
  const x = ((wx - vp.xMin) / xSpan) * width;
  const y = ((vp.yMax - wy) / ySpan) * height;
  return { x, y };
}

export function screenToWorld(
  sx: number,
  sy: number,
  vp: GraphViewport,
  width: number,
  height: number
): { x: number; y: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const x = vp.xMin + (sx / safeW) * (vp.xMax - vp.xMin);
  const y = vp.yMax - (sy / safeH) * (vp.yMax - vp.yMin);
  return { x, y };
}

export function panViewport(
  vp: GraphViewport,
  dxPx: number,
  dyPx: number,
  width: number,
  height: number
): GraphViewport {
  if (width <= 0 || height <= 0) return vp;
  const dxWorld = (dxPx / width) * (vp.xMax - vp.xMin);
  const dyWorld = (dyPx / height) * (vp.yMax - vp.yMin);
  return {
    xMin: vp.xMin - dxWorld,
    xMax: vp.xMax - dxWorld,
    yMin: vp.yMin + dyWorld,
    yMax: vp.yMax + dyWorld,
  };
}

function clampSpan(span: number): number {
  if (!Number.isFinite(span)) return 20;
  return Math.min(MAX_AXIS_SPAN, Math.max(MIN_AXIS_SPAN, span));
}

export function zoomViewportAt(
  vp: GraphViewport,
  factor: number,
  anchorScreenX: number,
  anchorScreenY: number,
  width: number,
  height: number,
  lockAspectRatio: boolean
): GraphViewport {
  if (width <= 0 || height <= 0 || !Number.isFinite(factor) || factor <= 0) {
    return vp;
  }

  const anchor = screenToWorld(anchorScreenX, anchorScreenY, vp, width, height);
  const relX = anchorScreenX / width;
  const relY = anchorScreenY / height;

  const oldXSpan = vp.xMax - vp.xMin;
  const oldYSpan = vp.yMax - vp.yMin;
  const newXSpan = clampSpan(oldXSpan * factor);
  const newYSpan = lockAspectRatio
    ? clampSpan(newXSpan * (height / width))
    : clampSpan(oldYSpan * factor);

  const xMin = anchor.x - relX * newXSpan;
  const xMax = xMin + newXSpan;
  const yMax = anchor.y + relY * newYSpan;
  const yMin = yMax - newYSpan;

  const candidate: GraphViewport = { xMin, xMax, yMin, yMax };
  return isValidViewport(candidate) ? candidate : vp;
}

export interface FitPoint {
  x: number;
  y: number;
}

/**
 * Computes a viewport that frames all supplied finite points (always including the origin
 * so both coordinate axes remain visible), with comfortable padding and optional 1:1 aspect
 * lock that expands rather than clips.
 */
export function computeFitViewport(
  points: readonly FitPoint[],
  width: number,
  height: number,
  lockAspectRatio: boolean,
  options?: { minSpan?: number; paddingRatio?: number; includeOrigin?: boolean }
): GraphViewport {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const minSpan = options?.minSpan ?? 4;
  const paddingRatio = options?.paddingRatio ?? 0.16;
  const includeOrigin = options?.includeOrigin ?? true;

  let xLo = includeOrigin ? 0 : Infinity;
  let xHi = includeOrigin ? 0 : -Infinity;
  let yLo = includeOrigin ? 0 : Infinity;
  let yHi = includeOrigin ? 0 : -Infinity;
  let validCount = includeOrigin ? 1 : 0;

  for (const pt of points) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    if (Math.abs(pt.x) > 1e5 || Math.abs(pt.y) > 1e5) continue;
    if (pt.x < xLo) xLo = pt.x;
    if (pt.x > xHi) xHi = pt.x;
    if (pt.y < yLo) yLo = pt.y;
    if (pt.y > yHi) yHi = pt.y;
    validCount++;
  }

  if (validCount === 0 || !Number.isFinite(xLo) || !Number.isFinite(yLo)) {
    return createDefaultViewport(safeW, safeH);
  }

  let xSpan = Math.max(minSpan, xHi - xLo);
  let ySpan = Math.max(minSpan, yHi - yLo);
  const xCenter = 0.5 * (xLo + xHi);
  const yCenter = 0.5 * (yLo + yHi);

  xSpan = clampSpan(xSpan * (1 + paddingRatio * 2));
  ySpan = clampSpan(ySpan * (1 + paddingRatio * 2));

  if (lockAspectRatio) {
    const aspect = safeW / safeH;
    if (xSpan / ySpan < aspect) {
      xSpan = clampSpan(ySpan * aspect);
    } else {
      ySpan = clampSpan(xSpan / aspect);
    }
  }

  const candidate: GraphViewport = {
    xMin: xCenter - xSpan * 0.5,
    xMax: xCenter + xSpan * 0.5,
    yMin: yCenter - ySpan * 0.5,
    yMax: yCenter + ySpan * 0.5,
  };
  return isValidViewport(candidate) ? candidate : createDefaultViewport(safeW, safeH);
}

