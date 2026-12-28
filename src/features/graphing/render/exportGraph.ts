import { FrozenGraphModel } from '../core/analysisAdapter';
import { PlotPointItem } from '../core/pointsAndIntersections';
import { Polyline2D, sampleExplicitFunction } from '../core/sampler';
import { generateAxisSubdivisions } from '../core/ticks';
import { AxisOptions, GraphTheme, GraphViewport, Mode1OverlayOptions } from '../core/types';
import { worldToScreen } from '../core/viewport';
import { renderCoordinatePlane } from './canvasRenderer';
import { renderPlotLayers, StudioPlotDrawable } from './plotLayers';

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function polylinesToPathD(
  polylines: Polyline2D[],
  vp: GraphViewport,
  width: number,
  height: number
): string {
  const parts: string[] = [];
  for (const poly of polylines) {
    if (poly.points.length < 2) continue;
    let first = true;
    for (const pt of poly.points) {
      const p = worldToScreen(pt.x, pt.y, vp, width, height);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        first = true;
        continue;
      }
      const cy = Math.max(-height * 2, Math.min(height * 3, p.y));
      parts.push(`${first ? 'M' : 'L'}${p.x.toFixed(2)},${cy.toFixed(2)}`);
      first = false;
    }
  }
  return parts.join(' ');
}

export interface ExportGraphArgs {
  width: number;
  height: number;
  viewport: GraphViewport;
  axisOptions: AxisOptions;
  theme: GraphTheme;
  mode: 'sync' | 'studio';
  frozenModel: FrozenGraphModel;
  mode1Overlays: Mode1OverlayOptions;
  mode1Polylines: Polyline2D[];
  studioDrawables: StudioPlotDrawable[];
  studioSpecialPoints?: PlotPointItem[];
  intersectionPoints?: PlotPointItem[];
}

export function buildGraphSvgString(args: ExportGraphArgs): string {
  const {
    width,
    height,
    viewport,
    axisOptions,
    theme,
    mode,
    frozenModel,
    mode1Overlays,
    mode1Polylines,
    studioDrawables,
  } = args;

  const isDark = theme === 'dark';
  const bg = isDark ? '#090d16' : '#ffffff';
  const gridRgb = isDark ? '148,163,184' : '15,23,42';
  const gridAlphas = isDark ? [0.22, 0.15, 0.105, 0.07, 0.048] : [0.19, 0.13, 0.09, 0.06, 0.04];
  const gridWidths = [1, 0.9, 0.85, 0.75, 0.7];
  const tickRgb = isDark ? '203,213,225' : '51,65,85';
  const tickAlphas = isDark ? [0.95, 0.72, 0.55, 0.42, 0.30] : [0.92, 0.70, 0.54, 0.40, 0.28];
  const tickHalfLen = [5.5, 4.2, 3.2, 2.3, 1.6];
  const axisCol = isDark ? '#94a3b8' : '#1e293b';
  const labelCol = isDark ? '#cbd5e1' : '#334155';

  const xSub = generateAxisSubdivisions(viewport.xMin, viewport.xMax, width, axisOptions.gridDivision, {
    targetSpacingPx: 82,
    trigPi: axisOptions.trigTicks,
  });
  const ySub = generateAxisSubdivisions(viewport.yMin, viewport.yMax, height, axisOptions.gridDivision, {
    targetSpacingPx: 72,
    trigPi: false,
  });
  const origin = worldToScreen(0, 0, viewport, width, height);

  const els: string[] = [];
  els.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:${bg};font-family:'IBM Plex Mono',monospace">`);
  els.push(`<defs><clipPath id="vpClip"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath></defs>`);
  els.push(`<rect width="${width}" height="${height}" fill="${bg}"/>`);

  if (axisOptions.showGrid) {
    for (let lvl = 4; lvl >= 0; lvl--) {
      if (lvl > 0 && !axisOptions.showMinorGrid) continue;
      const stroke = `rgba(${gridRgb},${gridAlphas[lvl]})`;
      const sw = gridWidths[lvl];
      for (const t of xSub.ticks) {
        if (t.level !== lvl || (lvl === 0 && t.isZero && axisOptions.showAxes)) continue;
        const sx = worldToScreen(t.value, 0, viewport, width, height).x.toFixed(1);
        els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="${stroke}" stroke-width="${sw}"/>`);
      }
      for (const t of ySub.ticks) {
        if (t.level !== lvl || (lvl === 0 && t.isZero && axisOptions.showAxes)) continue;
        const sy = worldToScreen(0, t.value, viewport, width, height).y.toFixed(1);
        els.push(`<line x1="0" y1="${sy}" x2="${width}" y2="${sy}" stroke="${stroke}" stroke-width="${sw}"/>`);
      }
    }
  }

  if (axisOptions.showAxes) {
    const xAxisVis = origin.y >= 0 && origin.y <= height;
    const yAxisVis = origin.x >= 0 && origin.x <= width;
    if (xAxisVis) {
      els.push(`<line x1="0" y1="${origin.y.toFixed(1)}" x2="${width}" y2="${origin.y.toFixed(1)}" stroke="${axisCol}" stroke-width="1.5"/>`);
    }
    if (yAxisVis) {
      els.push(`<line x1="${origin.x.toFixed(1)}" y1="0" x2="${origin.x.toFixed(1)}" y2="${height}" stroke="${axisCol}" stroke-width="1.5"/>`);
    }
    for (let lvl = 4; lvl >= 0; lvl--) {
      const half = tickHalfLen[lvl];
      const stroke = `rgba(${tickRgb},${tickAlphas[lvl]})`;
      const sw = lvl === 0 ? 1.15 : 0.9;
      if (xAxisVis) {
        for (const t of xSub.ticks) {
          if (t.isZero || t.level !== lvl) continue;
          const sx = worldToScreen(t.value, 0, viewport, width, height).x.toFixed(1);
          els.push(`<line x1="${sx}" y1="${(origin.y - half).toFixed(1)}" x2="${sx}" y2="${(origin.y + half).toFixed(1)}" stroke="${stroke}" stroke-width="${sw}"/>`);
        }
      }
      if (yAxisVis) {
        for (const t of ySub.ticks) {
          if (t.isZero || t.level !== lvl) continue;
          const sy = worldToScreen(0, t.value, viewport, width, height).y.toFixed(1);
          els.push(`<line x1="${(origin.x - half).toFixed(1)}" y1="${sy}" x2="${(origin.x + half).toFixed(1)}" y2="${sy}" stroke="${stroke}" stroke-width="${sw}"/>`);
        }
      }
    }
  }

  if (axisOptions.showLabels) {
    const xLabelY = origin.y >= 0 && origin.y <= height ? Math.min(height - 14, origin.y + 15) : height - 10;
    for (const t of xSub.major) {
      if (t.isZero) continue;
      const sx = worldToScreen(t.value, 0, viewport, width, height).x;
      if (sx < 22 || sx > width - 22) continue;
      els.push(`<text x="${sx.toFixed(1)}" y="${xLabelY.toFixed(1)}" fill="${labelCol}" font-size="11" text-anchor="middle">${escXml(t.label)}</text>`);
    }
    const yLabelX = origin.x >= 0 && origin.x <= width ? Math.max(32, origin.x - 8) : 34;
    for (const t of ySub.major) {
      if (t.isZero) continue;
      const sy = worldToScreen(0, t.value, viewport, width, height).y;
      if (sy < 16 || sy > height - 16) continue;
      els.push(`<text x="${yLabelX.toFixed(1)}" y="${(sy + 4).toFixed(1)}" fill="${labelCol}" font-size="11" text-anchor="end">${escXml(t.label)}</text>`);
    }
  }

  els.push('<g clip-path="url(#vpClip)">');
  if (mode === 'sync') {
    if (mode1Overlays.showAsymptotes) {
      const asymCol = isDark ? '#f59e0b' : '#b45309';
      for (const a of frozenModel.asymptotes) {
        if (a.type === 'vertical' && typeof a.xConst === 'number') {
          const sx = worldToScreen(a.xConst, 0, viewport, width, height).x.toFixed(1);
          els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="${asymCol}" stroke-width="1.4" stroke-dasharray="6,5"/>`);
        } else if (a.evalY) {
          const segs = sampleExplicitFunction(a.evalY, viewport, width);
          const d = polylinesToPathD(segs, viewport, width, height);
          if (d) els.push(`<path d="${d}" fill="none" stroke="${asymCol}" stroke-width="1.4" stroke-dasharray="6,5"/>`);
        }
      }
    }
    const dMain = polylinesToPathD(mode1Polylines, viewport, width, height);
    if (dMain) {
      els.push(`<path d="${dMain}" fill="none" stroke="${isDark ? '#22d3ee' : '#0284c7'}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    if (mode1Overlays.showLineM) {
      const sy = worldToScreen(0, mode1Overlays.mValue, viewport, width, height).y.toFixed(1);
      els.push(`<line x1="0" y1="${sy}" x2="${width}" y2="${sy}" stroke="#f97316" stroke-width="1.8" stroke-dasharray="7,4"/>`);
    }
  } else {
    for (const item of studioDrawables) {
      if (item.implicit?.segments && item.implicit.segments.length > 0) {
        const seg = item.implicit.segments;
        const dParts: string[] = [];
        for (let i = 0; i < seg.length; i += 4) {
          const a = worldToScreen(seg[i], seg[i + 1], viewport, width, height);
          const b = worldToScreen(seg[i + 2], seg[i + 3], viewport, width, height);
          dParts.push(`M${a.x.toFixed(1)},${a.y.toFixed(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)}`);
        }
        els.push(`<path d="${dParts.join(' ')}" fill="none" stroke="${item.color}" stroke-width="2.1"/>`);
      }
      const d = polylinesToPathD(item.polylines, viewport, width, height);
      if (d) {
        const dash = item.lineStyle === 'dashed' ? ' stroke-dasharray="6,5"' : '';
        els.push(`<path d="${d}" fill="none" stroke="${item.color}" stroke-width="2.2"${dash}/>`);
      }
    }
  }
  els.push('</g></svg>');
  return els.join('\n');
}

export function downloadGraphSvg(args: ExportGraphArgs): void {
  const svg = buildGraphSvgString(args);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vtfs-graph-${args.mode}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadGraphPng(args: ExportGraphArgs, scale: 2 | 4): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(args.width * scale);
  canvas.height = Math.round(args.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  renderCoordinatePlane({
    ctx,
    width: args.width,
    height: args.height,
    dpr: scale,
    viewport: args.viewport,
    axisOptions: args.axisOptions,
    theme: args.theme,
    hover: null,
  });
  renderPlotLayers({
    ctx,
    width: args.width,
    height: args.height,
    dpr: scale,
    viewport: args.viewport,
    theme: args.theme,
    mode: args.mode,
    frozenModel: args.frozenModel,
    mode1Overlays: args.mode1Overlays,
    mode1Polylines: args.mode1Polylines,
    studioDrawables: args.studioDrawables,
    studioSpecialPoints: args.studioSpecialPoints,
    intersectionPoints: args.intersectionPoints,
  });

  await new Promise<void>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('PNG encode failed'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vtfs-graph-${args.mode}-${scale}x.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve();
    }, 'image/png');
  });
}
