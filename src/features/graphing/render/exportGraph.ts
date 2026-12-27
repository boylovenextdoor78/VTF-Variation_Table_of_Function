import { FrozenGraphModel } from '../core/analysisAdapter';
import { Polyline2D, sampleExplicitFunction } from '../core/sampler';
import { generateAxisTicks } from '../core/ticks';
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
  const gridMinor = isDark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.06)';
  const gridMajor = isDark ? 'rgba(148,163,184,0.2)' : 'rgba(15,23,42,0.16)';
  const axisCol = isDark ? '#94a3b8' : '#1e293b';
  const labelCol = isDark ? '#cbd5e1' : '#334155';

  const xTicks = generateAxisTicks(viewport.xMin, viewport.xMax, width, { targetSpacingPx: 82, trigPi: axisOptions.trigTicks });
  const yTicks = generateAxisTicks(viewport.yMin, viewport.yMax, height, { targetSpacingPx: 72 });
  const origin = worldToScreen(0, 0, viewport, width, height);

  const els: string[] = [];
  els.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:${bg};font-family:'IBM Plex Mono',monospace">`);
  els.push(`<defs><clipPath id="vpClip"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath></defs>`);
  els.push(`<rect width="${width}" height="${height}" fill="${bg}"/>`);

  if (axisOptions.showGrid) {
    if (axisOptions.showMinorGrid) {
      for (const xv of xTicks.minor) {
        const sx = worldToScreen(xv, 0, viewport, width, height).x.toFixed(1);
        els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="${gridMinor}" stroke-width="1"/>`);
      }
      for (const yv of yTicks.minor) {
        const sy = worldToScreen(0, yv, viewport, width, height).y.toFixed(1);
        els.push(`<line x1="0" y1="${sy}" x2="${width}" y2="${sy}" stroke="${gridMinor}" stroke-width="1"/>`);
      }
    }
    for (const t of xTicks.major) {
      const sx = worldToScreen(t.value, 0, viewport, width, height).x.toFixed(1);
      els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="${gridMajor}" stroke-width="1"/>`);
    }
    for (const t of yTicks.major) {
      const sy = worldToScreen(0, t.value, viewport, width, height).y.toFixed(1);
      els.push(`<line x1="0" y1="${sy}" x2="${width}" y2="${sy}" stroke="${gridMajor}" stroke-width="1"/>`);
    }
  }

  if (axisOptions.showAxes) {
    if (origin.y >= 0 && origin.y <= height) {
      els.push(`<line x1="0" y1="${origin.y.toFixed(1)}" x2="${width}" y2="${origin.y.toFixed(1)}" stroke="${axisCol}" stroke-width="1.5"/>`);
    }
    if (origin.x >= 0 && origin.x <= width) {
      els.push(`<line x1="${origin.x.toFixed(1)}" y1="0" x2="${origin.x.toFixed(1)}" y2="${height}" stroke="${axisCol}" stroke-width="1.5"/>`);
    }
  }

  if (axisOptions.showLabels) {
    const xLabelY = origin.y >= 0 && origin.y <= height ? Math.min(height - 14, origin.y + 15) : height - 10;
    for (const t of xTicks.major) {
      if (t.isZero) continue;
      const sx = worldToScreen(t.value, 0, viewport, width, height).x;
      if (sx < 22 || sx > width - 22) continue;
      els.push(`<text x="${sx.toFixed(1)}" y="${xLabelY.toFixed(1)}" fill="${labelCol}" font-size="11" text-anchor="middle">${escXml(t.label)}</text>`);
    }
    const yLabelX = origin.x >= 0 && origin.x <= width ? Math.max(32, origin.x - 8) : 34;
    for (const t of yTicks.major) {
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
