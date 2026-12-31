import { ResolvedLocale } from '../../../i18n';
import { FrozenGraphAsymptote, FrozenGraphMarker, FrozenGraphModel } from '../core/analysisAdapter';
import { formatSmartCoord, PeriodicTrigMeta } from '../core/periodicTrig';
import { formatDecimalCompact, PlotPointItem } from '../core/pointsAndIntersections';
import { Polyline2D, sampleExplicitFunction } from '../core/sampler';
import { GraphTheme, GraphViewport, ImplicitRenderResult, Mode1OverlayOptions } from '../core/types';
import { worldToScreen } from '../core/viewport';

export interface StudioPlotDrawable {
  id: string;
  color: string;
  lineStyle: 'solid' | 'dashed';
  polylines: Polyline2D[];
  implicit?: ImplicitRenderResult;
  evalY?: (x: number) => number;
  periodicMeta?: PeriodicTrigMeta;
  asymptoteXs?: number[];
}

export interface PlotLayersParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  viewport: GraphViewport;
  theme: GraphTheme;
  mode: 'sync' | 'studio';
  frozenModel: FrozenGraphModel;
  mode1Overlays: Mode1OverlayOptions;
  mode1Polylines: Polyline2D[];
  studioDrawables: StudioPlotDrawable[];
  studioSpecialPoints?: PlotPointItem[];
  intersectionPoints?: PlotPointItem[];
  selectedPointIds?: string[];
  hoveredPointId?: string | null;
  locale?: ResolvedLocale;
}

interface LabelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
}

function tryPlaceLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  px: number,
  py: number,
  width: number,
  height: number,
  placed: LabelBox[],
  forceDraw = false
): { lx: number; ly: number } | null {
  const tw = ctx.measureText(text).width;
  const th = 13;
  const pad = 3;
  const candidates = [
    { dx: 7, dy: -7 },
    { dx: 7, dy: 16 },
    { dx: -tw - 7, dy: -7 },
    { dx: -tw - 7, dy: 16 },
    { dx: -tw / 2, dy: -20 },
    { dx: -tw / 2, dy: 28 },
  ];

  for (const c of candidates) {
    const lx = Math.max(4, Math.min(width - tw - 4, px + c.dx));
    const ly = Math.max(th + 2, Math.min(height - 20, py + c.dy));
    const box: LabelBox = {
      x1: lx - pad,
      y1: ly - th - pad,
      x2: lx + tw + pad,
      y2: ly + pad,
    };
    if (forceDraw || placed.every((b) => !boxesOverlap(b, box))) {
      placed.push(box);
      return { lx, ly };
    }
  }
  return null;
}

function strokePolylines(
  ctx: CanvasRenderingContext2D,
  polylines: Polyline2D[],
  vp: GraphViewport,
  width: number,
  height: number,
  color: string,
  lineWidth: number,
  dashed = false
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (dashed) ctx.setLineDash([6, 5]);

  ctx.beginPath();
  for (const poly of polylines) {
    if (poly.points.length < 2) continue;
    let started = false;
    for (const pt of poly.points) {
      const p = worldToScreen(pt.x, pt.y, vp, width, height);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        started = false;
        continue;
      }
      const cy = Math.max(-height * 3, Math.min(height * 4, p.y));
      if (!started) {
        ctx.moveTo(p.x, cy);
        started = true;
      } else {
        ctx.lineTo(p.x, cy);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws the exact 3-layer periodic trigonometric curve from vtfs-mau-do-thi_5076a6ce.html:
 * - Layer 3: orange vertical asymptotes (#f57c00, 3.75px, dash [10, 6])
 * - Layer 1: solid purple (#8e44c9, 4.5px) across entire visible x-axis
 * - Layer 2: per-cycle dashed blue ([6, 5], 1.25px), k = ±1, ±2... (no k=0),
 *   fading darker outside [−π; π], vertical divider (#9bbbd8, 1px, dash [2, 6]), and cycle labels.
 */
function drawPeriodicCurve3Layer(
  ctx: CanvasRenderingContext2D,
  evalY: (x: number) => number,
  periodT: number,
  hasAsymptotes: boolean,
  asymptoteRules: readonly { x0: number; step: number }[],
  showAsymptotes: boolean,
  vp: GraphViewport,
  width: number,
  height: number,
  drawCycleLabels: boolean,
  isEn = false,
  curveColor = '#8e44c9',
  curveDash?: number[]
) {
  const X = (x: number) => ((x - vp.xMin) / (vp.xMax - vp.xMin)) * width;
  const Y = (y: number) => height - ((y - vp.yMin) / (vp.yMax - vp.yMin)) * height;
  const span = vp.yMax - vp.yMin;

  const drawSegmentCurve = (lo: number, hi: number, col: string, lw: number, dash?: number[]) => {
    const cLo = Math.max(lo, vp.xMin);
    const cHi = Math.min(hi, vp.xMax);
    if (cHi <= cLo) return;
    const n = Math.min(4000, Math.max(2, Math.ceil((X(cHi) - X(cLo)) * 3)));
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash(dash ?? []);
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    let prev = NaN;
    for (let i = 0; i <= n; i++) {
      const x = cLo + ((cHi - cLo) * i) / n;
      let y: number;
      try {
        y = evalY(x);
      } catch {
        y = NaN;
      }
      const pole = hasAsymptotes && Number.isFinite(prev) && Number.isFinite(y) && Math.abs(y - prev) > span && y * prev < 0;
      const clampedY = Number.isFinite(y) ? Math.max(vp.yMin - span, Math.min(vp.yMax + span, y)) : NaN;
      const px = X(x);
      const py = Y(clampedY);
      if (!Number.isFinite(y) || pole || !Number.isFinite(prev)) {
        if (Number.isFinite(py)) ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
      prev = y;
    }
    ctx.stroke();
    ctx.restore();
  };

  // Layer 3: Vertical asymptotes (orange #f57c00, width 3.75, dash [10, 6])
  if (showAsymptotes && asymptoteRules.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#f57c00';
    ctx.lineWidth = 3.75;
    ctx.setLineDash([10, 6]);
    for (const rule of asymptoteRules) {
      const kStart = Math.ceil((vp.xMin - rule.x0) / rule.step);
      let drawn = 0;
      for (let k = kStart; rule.x0 + k * rule.step <= vp.xMax && drawn < 120; k++, drawn++) {
        const px = X(rule.x0 + k * rule.step);
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Layer 1: Main solid curve (purple #8e44c9 in Mode 1, item.color in Studio), width 4.5
  drawSegmentCurve(vp.xMin, vp.xMax, curveColor, 4.5, curveDash);

  // Layer 2: Per-cycle dashed blue [6, 5], width 1.25; k>0 right of Oy, k<0 left of Oy, no k=0
  const maxCycles = 80;
  const iStart = Math.floor(vp.xMin / periodT);
  const iEnd = Math.ceil(vp.xMax / periodT);
  if (iEnd - iStart <= maxCycles) {
    for (let i = iStart; i * periodT < vp.xMax; i++) {
      const k = i >= 0 ? i + 1 : i;
      const lo = i * periodT;
      const hi = lo + periodT;
      const gap = Math.max(lo - Math.PI, -Math.PI - hi, 0);
      const far = lo >= Math.PI - 1e-9 || hi <= -Math.PI + 1e-9 ? Math.floor(gap / periodT + 1e-9) + 1 : 0;
      const sat = Math.max(55, 100 - far * 12);
      const light = Math.max(18, 62 - far * 14);
      const col = `hsl(207 ${sat}% ${light}%)`;
      drawSegmentCurve(lo, hi, col, 1.25, [6, 5]);

      // Vertical dotted cycle divider (#9bbbd8, width 1, dash [2, 6])
      const divX = X(lo);
      if (divX >= -2 && divX <= width + 2) {
        ctx.save();
        ctx.strokeStyle = '#9bbbd8';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 6]);
        ctx.beginPath();
        ctx.moveTo(divX, 0);
        ctx.lineTo(divX, height);
        ctx.stroke();
        ctx.restore();
      }

      if (drawCycleLabels) {
        const w = X(hi) - X(lo);
        const mid = (Math.max(lo, vp.xMin) + Math.min(hi, vp.xMax)) / 2;
        if (w > 60) {
          const sideTxt = isEn
            ? (k > 0 ? 'right of Oy' : 'left of Oy')
            : (k > 0 ? 'phải Oy' : 'trái Oy');
          const lbl = `k = ${k > 0 ? '+' : '−'}${Math.abs(k)}` + (w > 155 ? ` (${sideTxt})` : '');
          ctx.save();
          ctx.font = '15px "Times New Roman", Times, serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#ffffff';
          ctx.strokeText(lbl, X(mid), height - 8);
          ctx.fillStyle = col;
          ctx.fillText(lbl, X(mid), height - 8);
          ctx.restore();
        }
      }
    }
  }
}

function drawAsymptotes(
  ctx: CanvasRenderingContext2D,
  asymptotes: readonly FrozenGraphAsymptote[],
  vp: GraphViewport,
  width: number,
  height: number
) {
  ctx.save();
  for (const asym of asymptotes) {
    if (asym.type === 'vertical' && typeof asym.xConst === 'number') {
      const sx = worldToScreen(asym.xConst, 0, vp, width, height).x;
      if (sx < -6 || sx > width + 6) continue;
      ctx.strokeStyle = '#f57c00';
      ctx.lineWidth = 3.75;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
      ctx.stroke();
    } else if (asym.evalY) {
      const sideMin = asym.side === 'right' ? Math.max(vp.xMin, 0) : vp.xMin;
      const sideMax = asym.side === 'left' ? Math.min(vp.xMax, 0) : vp.xMax;
      if (sideMax <= sideMin) continue;
      const segs = sampleExplicitFunction(asym.evalY, { ...vp, xMin: sideMin, xMax: sideMax }, width);
      strokePolylines(ctx, segs, vp, width, height, '#f57c00', 2.0, true);
    }
  }
  ctx.restore();
}

function expandMarkersForPeriod(
  markers: readonly FrozenGraphMarker[],
  periodT: number | undefined,
  vp: GraphViewport
): FrozenGraphMarker[] {
  if (!periodT || !Number.isFinite(periodT) || periodT <= 1e-6) {
    return [...markers];
  }
  const out: FrozenGraphMarker[] = [];
  const seen: Array<{ x: number; y: number }> = [];
  const kSpan = Math.ceil((vp.xMax - vp.xMin) / periodT) + 2;
  if (kSpan > 24) return [...markers]; // Avoid cluttering zoomed-out view

  for (const m of markers) {
    if (m.kind === 'y_intercept' || m.kind === 'endpoint_closed' || m.kind === 'endpoint_open') {
      out.push(m);
      continue;
    }
    const kMin = Math.floor((vp.xMin - m.x) / periodT) - 1;
    const kMax = Math.ceil((vp.xMax - m.x) / periodT) + 1;
    for (let k = kMin; k <= kMax; k++) {
      const rx = m.x + k * periodT;
      if (rx < vp.xMin - 0.5 || rx > vp.xMax + 0.5) continue;
      if (seen.some((s) => Math.abs(s.x - rx) < 1e-4 && Math.abs(s.y - m.y) < 1e-4)) continue;
      seen.push({ x: rx, y: m.y });
      const xStr = formatSmartCoord(rx, true, 3);
      const yStr = formatSmartCoord(m.y, false, 3);
      out.push({
        ...m,
        id: k === 0 ? m.id : `${m.id}_k${k}`,
        x: rx,
        label: `(${xStr}; ${yStr})`,
        detail: `x = ${xStr}, y = ${yStr}`,
      });
    }
  }
  return out;
}

function drawMarkers(
  ctx: CanvasRenderingContext2D,
  markers: readonly FrozenGraphMarker[],
  showInflections: boolean,
  selectedIds: Set<string>,
  hoveredId: string | null | undefined,
  vp: GraphViewport,
  width: number,
  height: number,
  placed: LabelBox[]
) {
  const bg = '#ffffff';
  ctx.save();
  ctx.font = '13px "Times New Roman", Times, serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const visibleMarkers = markers.filter((m) => {
    if (m.kind === 'inflection_numeric' && !showInflections) return false;
    const p = worldToScreen(m.x, m.y, vp, width, height);
    return p.x >= -12 && p.x <= width + 12 && p.y >= -12 && p.y <= height + 12;
  });
  const denseZoomOut = visibleMarkers.length > 14;

  for (const m of visibleMarkers) {
    const p = worldToScreen(m.x, m.y, vp, width, height);
    const fullId = `m1_${m.id}`;
    const isSelected = selectedIds.has(fullId);
    const isHovered = hoveredId === fullId;
    const isHollow = m.kind === 'removable_hole' || m.kind === 'endpoint_open';
    const color =
      m.kind === 'local_max'
        ? '#059669'
        : m.kind === 'local_min'
          ? '#e11d48'
          : m.kind === 'x_intercept' || m.kind === 'y_intercept'
            ? '#0284c7'
            : m.kind === 'inflection_numeric'
              ? '#7c3aed'
              : '#d97706';

    if (isSelected || isHovered) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(142, 68, 201, 0.16)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#8e44c9';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.3, 0, Math.PI * 2);
    if (isHollow) {
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = bg;
      ctx.stroke();
    }

    // Hide excess labels when zoomed out/crowded; always reveal on hover or selection
    const shouldShowLabel = isSelected || isHovered || !denseZoomOut || m.kind === 'y_intercept' || m.kind === 'endpoint_closed';
    if (!shouldShowLabel) continue;

    const pos = tryPlaceLabel(ctx, m.label, p.x, p.y, width, height, placed, isSelected || isHovered);
    if (pos) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = bg;
      ctx.strokeText(m.label, pos.lx, pos.ly);
      ctx.fillStyle = '#111111';
      ctx.fillText(m.label, pos.lx, pos.ly);
    }
  }
  ctx.restore();
}

function drawPlotPoints(
  ctx: CanvasRenderingContext2D,
  points: readonly PlotPointItem[],
  selectedIds: Set<string>,
  hoveredId: string | null | undefined,
  vp: GraphViewport,
  width: number,
  height: number,
  placed: LabelBox[],
  options?: { drawCompactLabels?: boolean; isIntersection?: boolean; preferPi?: boolean }
) {
  const bg = '#ffffff';
  const drawLabels = options?.drawCompactLabels ?? false;
  const isIx = options?.isIntersection ?? false;
  const preferPi = options?.preferPi ?? false;

  ctx.save();
  if (drawLabels) {
    ctx.font = '12.5px "Times New Roman", Times, serif';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  }

  for (const pt of points) {
    const p = worldToScreen(pt.x, pt.y, vp, width, height);
    if (p.x < -14 || p.x > width + 14 || p.y < -14 || p.y > height + 14) continue;

    const isSelected = selectedIds.has(pt.id);
    const isHovered = hoveredId === pt.id;
    const isHollow = pt.kind === 'removable_hole' || pt.kind === 'endpoint_open';
    const isTangent = pt.kind === 'tangent_intersection';
    const r = isIx ? 4.8 : 3.9;

    if (isSelected || isHovered) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(142, 68, 201, 0.16)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#8e44c9';
      ctx.stroke();
    }

    if (isTangent) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#d97706';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    if (isHollow) {
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 1.9;
      ctx.strokeStyle = pt.color;
      ctx.stroke();
    } else {
      ctx.fillStyle = pt.color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = bg;
      ctx.stroke();
    }

    if ((drawLabels && isIx) || isSelected || isHovered) {
      const prefix = pt.isApprox ? '≈' : '';
      const xTxt = preferPi ? formatSmartCoord(pt.x, true, 4) : `${prefix}${formatDecimalCompact(pt.x, 6)}`;
      const yTxt = `${prefix}${formatDecimalCompact(pt.y, 6)}`;
      const lbl = `(${xTxt}; ${yTxt})`;
      const pos = tryPlaceLabel(ctx, lbl, p.x, p.y, width, height, placed, isSelected || isHovered);
      if (pos) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = bg;
        ctx.strokeText(lbl, pos.lx, pos.ly);
        ctx.fillStyle = '#111111';
        ctx.fillText(lbl, pos.lx, pos.ly);
      }
    }
  }
  ctx.restore();
}

export function renderPlotLayers(params: PlotLayersParams): void {
  const {
    ctx,
    width,
    height,
    dpr,
    viewport,
    mode,
    frozenModel,
    mode1Overlays,
    mode1Polylines,
    studioDrawables,
    studioSpecialPoints,
    intersectionPoints,
    selectedPointIds,
    hoveredPointId,
    locale,
  } = params;
  if (width <= 0 || height <= 0) return;

  const isEn = locale === 'en';
  const selectedSet = new Set(selectedPointIds ?? []);
  const placedLabels: LabelBox[] = [];

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (mode === 'sync') {
    if (frozenModel.isTruePeriodicTrig && frozenModel.evalY && frozenModel.periodNumeric) {
      drawPeriodicCurve3Layer(
        ctx,
        frozenModel.evalY,
        frozenModel.periodNumeric,
        frozenModel.periodicAsymptotes.length > 0,
        frozenModel.periodicAsymptotes,
        mode1Overlays.showAsymptotes,
        viewport,
        width,
        height,
        true,
        isEn
      );
    } else {
      if (mode1Overlays.showAsymptotes) {
        drawAsymptotes(ctx, frozenModel.asymptotes, viewport, width, height);
      }
      strokePolylines(ctx, mode1Polylines, viewport, width, height, '#8e44c9', 2.8, false);
    }

    if (mode1Overlays.showLineM && Number.isFinite(mode1Overlays.mValue)) {
      const sy = worldToScreen(0, mode1Overlays.mValue, viewport, width, height).y;
      if (sy >= -4 && sy <= height + 4) {
        ctx.save();
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy);
        ctx.stroke();

        // Non-overlapping label for y = m
        const mLbl = `y = ${formatSmartCoord(mode1Overlays.mValue, false, 4)}`;
        ctx.font = 'italic 14px "Times New Roman", Times, serif';
        const tw = ctx.measureText(mLbl).width;
        const labelY = sy > 24 ? sy - 6 : sy + 16;
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fillRect(width - tw - 16, labelY - 12, tw + 8, 15);
        ctx.fillStyle = '#c2410c';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(mLbl, width - 12, labelY);
        ctx.restore();
      }
    }

    if (mode1Overlays.showMarkers) {
      const expanded = frozenModel.isTruePeriodicTrig
        ? expandMarkersForPeriod(frozenModel.markers, frozenModel.periodNumeric, viewport)
        : frozenModel.markers;
      drawMarkers(
        ctx,
        expanded,
        mode1Overlays.showInflections && !frozenModel.hasTrig,
        selectedSet,
        hoveredPointId,
        viewport,
        width,
        height,
        placedLabels
      );
    }

    if (intersectionPoints && intersectionPoints.length > 0) {
      drawPlotPoints(ctx, intersectionPoints, selectedSet, hoveredPointId, viewport, width, height, placedLabels, {
        isIntersection: true,
        drawCompactLabels: intersectionPoints.length <= 10,
        preferPi: frozenModel.isTruePeriodicTrig,
      });
    }
  } else {
    let drewPeriodicLabels = false;
    for (const item of studioDrawables) {
      if (item.implicit?.ineqRects && item.implicit.ineqRects.length > 0) {
        ctx.save();
        ctx.fillStyle = item.color;
        ctx.globalAlpha = 0.14;
        const arr = item.implicit.ineqRects;
        for (let i = 0; i < arr.length; i += 4) {
          const p0 = worldToScreen(arr[i], arr[i + 1] + arr[i + 3], viewport, width, height);
          const p1 = worldToScreen(arr[i] + arr[i + 2], arr[i + 1], viewport, width, height);
          ctx.fillRect(p0.x, p0.y, Math.max(1, p1.x - p0.x + 0.5), Math.max(1, p1.y - p0.y + 0.5));
        }
        ctx.restore();
      }

      if (item.implicit?.segments && item.implicit.segments.length > 0) {
        ctx.save();
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        if (item.lineStyle === 'dashed') ctx.setLineDash([6, 5]);
        ctx.beginPath();
        const seg = item.implicit.segments;
        for (let i = 0; i < seg.length; i += 4) {
          const a = worldToScreen(seg[i], seg[i + 1], viewport, width, height);
          const b = worldToScreen(seg[i + 2], seg[i + 3], viewport, width, height);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();
        ctx.restore();
      }

      if (item.periodicMeta?.isTruePeriodicTrig && item.periodicMeta.periodNumeric && item.evalY) {
        drawPeriodicCurve3Layer(
          ctx,
          item.evalY,
          item.periodicMeta.periodNumeric,
          item.periodicMeta.asymptotes.length > 0,
          item.periodicMeta.asymptotes,
          true,
          viewport,
          width,
          height,
          !drewPeriodicLabels,
          isEn,
          item.color,
          item.lineStyle === 'dashed' ? [8, 6] : undefined
        );
        drewPeriodicLabels = true;
      } else {
        if (item.asymptoteXs && item.asymptoteXs.length > 0) {
          ctx.save();
          ctx.strokeStyle = '#f57c00';
          ctx.lineWidth = 3.75;
          ctx.setLineDash([10, 6]);
          for (const ax of item.asymptoteXs) {
            const sx = worldToScreen(ax, 0, viewport, width, height).x;
            if (sx < -6 || sx > width + 6) continue;
            ctx.beginPath();
            ctx.moveTo(sx, 0);
            ctx.lineTo(sx, height);
            ctx.stroke();
          }
          ctx.restore();
        }
        if (item.polylines.length > 0) {
          strokePolylines(
            ctx,
            item.polylines,
            viewport,
            width,
            height,
            item.color,
            2.4,
            item.lineStyle === 'dashed'
          );
        }
      }
    }

    if (studioSpecialPoints && studioSpecialPoints.length > 0) {
      drawPlotPoints(ctx, studioSpecialPoints, selectedSet, hoveredPointId, viewport, width, height, placedLabels);
    }

    if (intersectionPoints && intersectionPoints.length > 0) {
      drawPlotPoints(ctx, intersectionPoints, selectedSet, hoveredPointId, viewport, width, height, placedLabels, {
        isIntersection: true,
        drawCompactLabels: intersectionPoints.length <= 10,
      });
    }
  }

  ctx.restore();
}
