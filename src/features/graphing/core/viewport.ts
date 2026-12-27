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
