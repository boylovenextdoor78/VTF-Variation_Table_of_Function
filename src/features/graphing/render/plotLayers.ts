import { FrozenGraphAsymptote, FrozenGraphMarker, FrozenGraphModel } from '../core/analysisAdapter';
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

function drawAsymptotes(
  ctx: CanvasRenderingContext2D,
  asymptotes: readonly FrozenGraphAsymptote[],
  vp: GraphViewport,
  width: number,
  height: number,
  theme: GraphTheme
) {
  const color = theme === 'dark' ? 'rgba(245, 158, 11, 0.72)' : 'rgba(180, 83, 9, 0.75)';
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 5]);

  for (const asym of asymptotes) {
    if (asym.type === 'vertical' && typeof asym.xConst === 'number') {
      const sx = worldToScreen(asym.xConst, 0, vp, width, height).x;
      if (sx < -4 || sx > width + 4) continue;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
      ctx.stroke();
    } else if (asym.evalY) {
      const sideMin = asym.side === 'right' ? Math.max(vp.xMin, 0) : vp.xMin;
      const sideMax = asym.side === 'left' ? Math.min(vp.xMax, 0) : vp.xMax;
      if (sideMax <= sideMin) continue;
      const segs = sampleExplicitFunction(
        asym.evalY,
        { ...vp, xMin: sideMin, xMax: sideMax },
        width
      );
      strokePolylines(ctx, segs, vp, width, height, color, 1.4, true);
    }
  }
  ctx.restore();
}

function drawMarkers(
  ctx: CanvasRenderingContext2D,
  markers: readonly FrozenGraphMarker[],
  showInflections: boolean,
  selectedIds: Set<string>,
  vp: GraphViewport,
  width: number,
  height: number,
  theme: GraphTheme
) {
  const bg = theme === 'dark' ? '#090d16' : '#ffffff';
  ctx.save();
  ctx.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';

  for (const m of markers) {
    if (m.kind === 'inflection_numeric' && !showInflections) continue;
    const p = worldToScreen(m.x, m.y, vp, width, height);
    if (p.x < -12 || p.x > width + 12 || p.y < -12 || p.y > height + 12) continue;

    const isSelected = selectedIds.has(`m1_${m.id}`);
    const isHollow = m.kind === 'removable_hole' || m.kind === 'endpoint_open';
    const color =
      m.kind === 'local_max'
        ? '#34d399'
        : m.kind === 'local_min'
          ? '#fb7185'
          : m.kind === 'x_intercept' || m.kind === 'y_intercept'
            ? '#38bdf8'
            : m.kind === 'inflection_numeric'
              ? '#c084fc'
              : '#fbbf24';

    if (isSelected) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = theme === 'dark' ? 'rgba(56, 189, 248, 0.22)' : 'rgba(2, 132, 199, 0.18)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = theme === 'dark' ? '#7dd3fc' : '#0284c7';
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

    const lx = Math.min(width - 70, p.x + 7);
    const ly = Math.max(16, p.y - 6);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = bg;
    ctx.strokeText(m.label, lx, ly);
    ctx.fillStyle = theme === 'dark' ? '#e2e8f0' : '#0f172a';
    ctx.fillText(m.label, lx, ly);
  }
  ctx.restore();
}

function drawPlotPoints(
  ctx: CanvasRenderingContext2D,
  points: readonly PlotPointItem[],
  selectedIds: Set<string>,
  vp: GraphViewport,
  width: number,
  height: number,
  theme: GraphTheme,
  options?: { drawCompactLabels?: boolean; isIntersection?: boolean }
) {
  const bg = theme === 'dark' ? '#090d16' : '#ffffff';
  const textCol = theme === 'dark' ? '#f1f5f9' : '#0f172a';
  const drawLabels = options?.drawCompactLabels ?? false;
  const isIx = options?.isIntersection ?? false;

  ctx.save();
  if (drawLabels) {
    ctx.font = '500 10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
  }

  for (const pt of points) {
    const p = worldToScreen(pt.x, pt.y, vp, width, height);
    if (p.x < -14 || p.x > width + 14 || p.y < -14 || p.y > height + 14) continue;

    const isSelected = selectedIds.has(pt.id);
    const isHollow = pt.kind === 'removable_hole' || pt.kind === 'endpoint_open';
    const isTangent = pt.kind === 'tangent_intersection';
    const r = isIx ? 4.8 : 3.9;

    if (isSelected) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = theme === 'dark' ? 'rgba(56, 189, 248, 0.22)' : 'rgba(2, 132, 199, 0.18)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = theme === 'dark' ? '#7dd3fc' : '#0284c7';
      ctx.stroke();
    }

    if (isTangent) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fbbf24';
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

    if (drawLabels && isIx) {
      const prefix = pt.isApprox ? '≈' : '';
      const lbl = `(${prefix}${formatDecimalCompact(pt.x, 8)}; ${formatDecimalCompact(pt.y, 8)})`;
      const lx = Math.min(width - 172, Math.max(4, p.x + 7));
      const ly = Math.max(14, p.y - 6);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = bg;
      ctx.strokeText(lbl, lx, ly);
      ctx.fillStyle = textCol;
      ctx.fillText(lbl, lx, ly);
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
    theme,
    mode,
    frozenModel,
    mode1Overlays,
    mode1Polylines,
    studioDrawables,
    studioSpecialPoints,
    intersectionPoints,
    selectedPointIds,
  } = params;
  if (width <= 0 || height <= 0) return;

  const selectedSet = new Set(selectedPointIds ?? []);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (mode === 'sync') {
    if (mode1Overlays.showAsymptotes) {
      drawAsymptotes(ctx, frozenModel.asymptotes, viewport, width, height, theme);
    }

    const mainColor = theme === 'dark' ? '#22d3ee' : '#0284c7';
    strokePolylines(ctx, mode1Polylines, viewport, width, height, mainColor, 2.3, false);

    if (mode1Overlays.showLineM && Number.isFinite(mode1Overlays.mValue)) {
      const sy = worldToScreen(0, mode1Overlays.mValue, viewport, width, height).y;
      if (sy >= -4 && sy <= height + 4) {
        ctx.save();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (mode1Overlays.showMarkers) {
      drawMarkers(
        ctx,
        frozenModel.markers,
        mode1Overlays.showInflections,
        selectedSet,
        viewport,
        width,
        height,
        theme
      );
    }

    if (intersectionPoints && intersectionPoints.length > 0) {
      drawPlotPoints(ctx, intersectionPoints, selectedSet, viewport, width, height, theme, {
        isIntersection: true,
        drawCompactLabels: intersectionPoints.length <= 8,
      });
    }
  } else {
    for (const item of studioDrawables) {
      if (item.implicit?.ineqRects && item.implicit.ineqRects.length > 0) {
        ctx.save();
        ctx.fillStyle = item.color;
        ctx.globalAlpha = theme === 'dark' ? 0.16 : 0.14;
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
        ctx.lineWidth = 2.1;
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

      if (item.polylines.length > 0) {
        strokePolylines(
          ctx,
          item.polylines,
          viewport,
          width,
          height,
          item.color,
          2.2,
          item.lineStyle === 'dashed'
        );
      }
    }

    if (studioSpecialPoints && studioSpecialPoints.length > 0) {
      drawPlotPoints(ctx, studioSpecialPoints, selectedSet, viewport, width, height, theme);
    }

    if (intersectionPoints && intersectionPoints.length > 0) {
      drawPlotPoints(ctx, intersectionPoints, selectedSet, viewport, width, height, theme, {
        isIntersection: true,
        drawCompactLabels: intersectionPoints.length <= 8,
      });
    }
  }

  ctx.restore();
}
