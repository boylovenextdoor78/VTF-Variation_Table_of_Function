import { ResolvedLocale } from '../../../i18n';
import { FrozenGraphModel } from '../core/analysisAdapter';
import { formatSmartCoord } from '../core/periodicTrig';
import { PlotPointItem } from '../core/pointsAndIntersections';
import { Polyline2D, sampleExplicitFunction } from '../core/sampler';
import { generateAxisSubdivisions, pickPeriodicPiStep, piText } from '../core/ticks';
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

function samplePeriodicSvgPath(
  evalY: (x: number) => number,
  lo: number,
  hi: number,
  hasAsym: boolean,
  vp: GraphViewport,
  width: number,
  height: number
): string {
  const X = (x: number) => ((x - vp.xMin) / (vp.xMax - vp.xMin)) * width;
  const Y = (y: number) => height - ((y - vp.yMin) / (vp.yMax - vp.yMin)) * height;
  const cLo = Math.max(lo, vp.xMin);
  const cHi = Math.min(hi, vp.xMax);
  if (cHi <= cLo) return '';
  const n = Math.min(2000, Math.max(2, Math.ceil((X(cHi) - X(cLo)) * 2)));
  const span = vp.yMax - vp.yMin;
  const parts: string[] = [];
  let prev = NaN;
  for (let i = 0; i <= n; i++) {
    const x = cLo + ((cHi - cLo) * i) / n;
    let y: number;
    try {
      y = evalY(x);
    } catch {
      y = NaN;
    }
    const pole = hasAsym && Number.isFinite(prev) && Number.isFinite(y) && Math.abs(y - prev) > span && y * prev < 0;
    if (!Number.isFinite(y)) {
      prev = NaN;
      continue;
    }
    const cy = Y(Math.max(vp.yMin - span, Math.min(vp.yMax + span, y)));
    const cmd = pole || !Number.isFinite(prev) ? 'M' : 'L';
    parts.push(`${cmd}${X(x).toFixed(2)},${cy.toFixed(2)}`);
    prev = y;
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
  locale?: ResolvedLocale;
}

export function buildGraphSvgString(args: ExportGraphArgs): string {
  const {
    width,
    height,
    viewport,
    axisOptions,
    mode,
    frozenModel,
    mode1Overlays,
    mode1Polylines,
    studioDrawables,
    locale,
  } = args;
  const isEn = locale === 'en';

  const isPeriodicSync = mode === 'sync' && frozenModel.isTruePeriodicTrig;
  const isPeriodicStudio = mode === 'studio' && studioDrawables.some((d) => d.periodicMeta?.isTruePeriodicTrig);
  const usePiGrid = Boolean(isPeriodicSync || isPeriodicStudio || axisOptions.trigTicks);

  // ALWAYS 100% white background & Times New Roman typography matching vtfs-mau-do-thi_5076a6ce.html
  const bg = '#ffffff';
  const gridCol = '#e8e8ee';
  const axisCol = '#111111';
  const labelCol = '#111111';
  const origin = worldToScreen(0, 0, viewport, width, height);
  const xAxisVis = origin.y >= 0 && origin.y <= height;
  const yAxisVis = origin.x >= 0 && origin.x <= width;

  const els: string[] = [];
  els.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:${bg};font-family:'Times New Roman',Times,serif">`);
  els.push(`<defs><clipPath id="vpClip"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath></defs>`);
  els.push(`<rect width="${width}" height="${height}" fill="${bg}"/>`);

  if (usePiGrid) {
    const { den, step: st } = pickPeriodicPiStep(viewport.xMin, viewport.xMax, width);
    const ySpan = viewport.yMax - viewport.yMin;
    const ys = ySpan < 3.2 ? Math.max(0.1, Number((ySpan / 6).toPrecision(1))) : Math.max(0.5, Math.round(ySpan / 8));
    if (axisOptions.showGrid) {
      for (let i = Math.ceil(viewport.xMin / st); i * st <= viewport.xMax + 1e-9; i++) {
        const sx = worldToScreen(i * st, 0, viewport, width, height).x.toFixed(1);
        els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="${gridCol}" stroke-width="1"/>`);
      }
      for (let y = Math.ceil(viewport.yMin / ys) * ys; y <= viewport.yMax + 1e-9; y += ys) {
        const sy = worldToScreen(0, y, viewport, width, height).y.toFixed(1);
        els.push(`<line x1="0" y1="${sy}" x2="${width}" y2="${sy}" stroke="${gridCol}" stroke-width="1"/>`);
      }
    }
    if (axisOptions.showLabels) {
      const ax = Math.min(Math.max(origin.y, 14), height - 22);
      const ay = Math.min(Math.max(origin.x, 28), width - 10);
      for (let i = Math.ceil(viewport.xMin / st); i * st <= viewport.xMax + 1e-9; i++) {
        if (i === 0) continue;
        const sx = worldToScreen(i * st, 0, viewport, width, height).x;
        if (sx < 18 || sx > width - 22) continue;
        const lbl = den >= 1 ? piText(i, den) : piText(Math.round(i / den), 1);
        if (lbl) els.push(`<text x="${sx.toFixed(1)}" y="${(ax + 17).toFixed(1)}" fill="${labelCol}" font-size="15" text-anchor="middle">${escXml(lbl)}</text>`);
      }
      for (let y = Math.ceil(viewport.yMin / ys) * ys; y <= viewport.yMax + 1e-9; y += ys) {
        if (Math.abs(y) < ys * 1e-5) continue;
        const sy = worldToScreen(0, y, viewport, width, height).y;
        if (sy < 14 || sy > height - 18) continue;
        els.push(`<text x="${(ay - 6).toFixed(1)}" y="${(sy + 5).toFixed(1)}" fill="${labelCol}" font-size="15" text-anchor="end">${escXml(String(+y.toFixed(2)).replace('-', '−'))}</text>`);
      }
    }
  } else {
    const xSub = generateAxisSubdivisions(viewport.xMin, viewport.xMax, width, axisOptions.gridDivision, {
      targetSpacingPx: 82,
      trigPi: false,
    });
    const ySub = generateAxisSubdivisions(viewport.yMin, viewport.yMax, height, axisOptions.gridDivision, {
      targetSpacingPx: 72,
      trigPi: false,
    });
    if (axisOptions.showGrid) {
      const gridAlphas = [0.16, 0.10, 0.07, 0.05, 0.035];
      const gridWidths = [1, 0.9, 0.85, 0.75, 0.7];
      for (let lvl = 4; lvl >= 0; lvl--) {
        if (lvl > 0 && !axisOptions.showMinorGrid) continue;
        const stroke = lvl === 0 ? gridCol : `rgba(15,23,42,${gridAlphas[lvl]})`;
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
    if (axisOptions.showLabels) {
      const xLabelY = xAxisVis ? Math.min(height - 14, origin.y + 17) : height - 10;
      for (const t of xSub.major) {
        if (t.isZero) continue;
        const sx = worldToScreen(t.value, 0, viewport, width, height).x;
        if (sx < 22 || sx > width - 22) continue;
        els.push(`<text x="${sx.toFixed(1)}" y="${xLabelY.toFixed(1)}" fill="${labelCol}" font-size="15" text-anchor="middle">${escXml(t.label)}</text>`);
      }
      const yLabelX = yAxisVis ? Math.max(32, origin.x - 8) : 34;
      for (const t of ySub.major) {
        if (t.isZero) continue;
        const sy = worldToScreen(0, t.value, viewport, width, height).y;
        if (sy < 16 || sy > height - 16) continue;
        els.push(`<text x="${yLabelX.toFixed(1)}" y="${(sy + 5).toFixed(1)}" fill="${labelCol}" font-size="15" text-anchor="end">${escXml(t.label)}</text>`);
      }
    }
  }

  if (axisOptions.showAxes) {
    if (xAxisVis) {
      const y0 = origin.y.toFixed(1);
      els.push(`<line x1="0" y1="${y0}" x2="${width}" y2="${y0}" stroke="${axisCol}" stroke-width="1.4"/>`);
      els.push(`<polygon points="${width},${y0} ${width - 10},${(origin.y - 4).toFixed(1)} ${width - 10},${(origin.y + 4).toFixed(1)}" fill="${axisCol}"/>`);
      els.push(`<text x="${width - 14}" y="${Math.max(16, origin.y - 8).toFixed(1)}" fill="${axisCol}" font-style="italic" font-size="18">x</text>`);
    }
    if (yAxisVis) {
      const x0 = origin.x.toFixed(1);
      els.push(`<line x1="${x0}" y1="${height}" x2="${x0}" y2="0" stroke="${axisCol}" stroke-width="1.4"/>`);
      els.push(`<polygon points="${x0},0 ${(origin.x - 4).toFixed(1)},10 ${(origin.x + 4).toFixed(1)},10" fill="${axisCol}"/>`);
      els.push(`<text x="${Math.min(width - 16, origin.x + 8).toFixed(1)}" y="14" fill="${axisCol}" font-style="italic" font-size="18">y</text>`);
    }
    if (xAxisVis && yAxisVis) {
      els.push(`<text x="${Math.max(4, origin.x - 16).toFixed(1)}" y="${Math.min(height - 4, origin.y + 17).toFixed(1)}" fill="${axisCol}" font-style="italic" font-size="18">O</text>`);
    }
  }

  const emitPeriodicSvg = (
    evalY: (x: number) => number,
    T: number,
    asymptoteRules: readonly { x0: number; step: number }[],
    showAsym: boolean,
    curveColor = '#8e44c9',
    curveDash = ''
  ) => {
    if (showAsym) {
      for (const rule of asymptoteRules) {
        const kStart = Math.ceil((viewport.xMin - rule.x0) / rule.step);
        for (let k = kStart; rule.x0 + k * rule.step <= viewport.xMax; k++) {
          const px = worldToScreen(rule.x0 + k * rule.step, 0, viewport, width, height).x.toFixed(1);
          els.push(`<line x1="${px}" y1="0" x2="${px}" y2="${height}" stroke="#f57c00" stroke-width="3.75" stroke-dasharray="10,6"/>`);
        }
      }
    }
    const dMain = samplePeriodicSvgPath(evalY, viewport.xMin, viewport.xMax, asymptoteRules.length > 0, viewport, width, height);
    if (dMain) {
      els.push(`<path d="${dMain}" fill="none" stroke="${curveColor}" stroke-width="4.5"${curveDash} stroke-linejoin="round" stroke-linecap="round"/>`);
    }
    const iStart = Math.floor(viewport.xMin / T);
    for (let i = iStart; i * T < viewport.xMax; i++) {
      const k = i >= 0 ? i + 1 : i;
      const lo = i * T;
      const hi = lo + T;
      const gap = Math.max(lo - Math.PI, -Math.PI - hi, 0);
      const far = lo >= Math.PI - 1e-9 || hi <= -Math.PI + 1e-9 ? Math.floor(gap / T + 1e-9) + 1 : 0;
      const col = `hsl(207,${Math.max(55, 100 - far * 12)}%,${Math.max(18, 62 - far * 14)}%)`;
      const dCyc = samplePeriodicSvgPath(evalY, lo, hi, asymptoteRules.length > 0, viewport, width, height);
      if (dCyc) {
        els.push(`<path d="${dCyc}" fill="none" stroke="${col}" stroke-width="1.25" stroke-dasharray="6,5" stroke-linejoin="round"/>`);
      }
      const divX = worldToScreen(lo, 0, viewport, width, height).x.toFixed(1);
      els.push(`<line x1="${divX}" y1="0" x2="${divX}" y2="${height}" stroke="#9bbbd8" stroke-width="1" stroke-dasharray="2,6"/>`);
      const w = ((hi - lo) / (viewport.xMax - viewport.xMin)) * width;
      if (w > 60) {
        const mid = (Math.max(lo, viewport.xMin) + Math.min(hi, viewport.xMax)) / 2;
        const mx = worldToScreen(mid, 0, viewport, width, height).x.toFixed(1);
        const sideTxt = isEn
          ? (k > 0 ? 'right of Oy' : 'left of Oy')
          : (k > 0 ? 'phải Oy' : 'trái Oy');
        const lbl = `k = ${k > 0 ? '+' : '−'}${Math.abs(k)}` + (w > 155 ? ` (${sideTxt})` : '');
        els.push(`<text x="${mx}" y="${height - 8}" fill="${col}" font-size="15" text-anchor="middle">${escXml(lbl)}</text>`);
      }
    }
  };

  els.push('<g clip-path="url(#vpClip)">');
  if (mode === 'sync') {
    if (frozenModel.isTruePeriodicTrig && frozenModel.evalY && frozenModel.periodNumeric) {
      emitPeriodicSvg(frozenModel.evalY, frozenModel.periodNumeric, frozenModel.periodicAsymptotes, mode1Overlays.showAsymptotes);
    } else {
      if (mode1Overlays.showAsymptotes) {
        for (const a of frozenModel.asymptotes) {
          if (a.type === 'vertical' && typeof a.xConst === 'number') {
            const sx = worldToScreen(a.xConst, 0, viewport, width, height).x.toFixed(1);
            els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="#f57c00" stroke-width="3.75" stroke-dasharray="10,6"/>`);
          } else if (a.evalY) {
            const segs = sampleExplicitFunction(a.evalY, viewport, width);
            const d = polylinesToPathD(segs, viewport, width, height);
            if (d) els.push(`<path d="${d}" fill="none" stroke="#f57c00" stroke-width="2" stroke-dasharray="10,6"/>`);
          }
        }
      }
      const dMain = polylinesToPathD(mode1Polylines, viewport, width, height);
      if (dMain) {
        els.push(`<path d="${dMain}" fill="none" stroke="#8e44c9" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
    }
    if (mode1Overlays.showLineM) {
      const sy = worldToScreen(0, mode1Overlays.mValue, viewport, width, height).y.toFixed(1);
      els.push(`<line x1="0" y1="${sy}" x2="${width}" y2="${sy}" stroke="#ea580c" stroke-width="2" stroke-dasharray="7,4"/>`);
      els.push(`<text x="${width - 12}" y="${(Number(sy) > 24 ? Number(sy) - 6 : Number(sy) + 16).toFixed(1)}" fill="#c2410c" font-style="italic" font-size="14" text-anchor="end">${escXml(`y = ${formatSmartCoord(mode1Overlays.mValue, false, 4)}`)}</text>`);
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
        els.push(`<path d="${dParts.join(' ')}" fill="none" stroke="${item.color}" stroke-width="2.2"/>`);
      }
      if (item.periodicMeta?.isTruePeriodicTrig && item.periodicMeta.periodNumeric && item.evalY) {
        const pDash = item.lineStyle === 'dashed' ? ' stroke-dasharray="8,6"' : '';
        emitPeriodicSvg(item.evalY, item.periodicMeta.periodNumeric, item.periodicMeta.asymptotes, true, item.color, pDash);
      } else {
        if (item.asymptoteXs && item.asymptoteXs.length > 0) {
          for (const ax of item.asymptoteXs) {
            const sx = worldToScreen(ax, 0, viewport, width, height).x.toFixed(1);
            els.push(`<line x1="${sx}" y1="0" x2="${sx}" y2="${height}" stroke="#f57c00" stroke-width="3.75" stroke-dasharray="10,6"/>`);
          }
        }
        const d = polylinesToPathD(item.polylines, viewport, width, height);
        if (d) {
          const dash = item.lineStyle === 'dashed' ? ' stroke-dasharray="6,5"' : '';
          els.push(`<path d="${d}" fill="none" stroke="${item.color}" stroke-width="2.4"${dash}/>`);
        }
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

  const periodicMode =
    (args.mode === 'sync' && args.frozenModel.isTruePeriodicTrig) ||
    (args.mode === 'studio' && args.studioDrawables.some((d) => d.periodicMeta?.isTruePeriodicTrig));

  renderCoordinatePlane({
    ctx,
    width: args.width,
    height: args.height,
    dpr: scale,
    viewport: args.viewport,
    axisOptions: args.axisOptions,
    theme: 'light',
    hover: null,
    periodicMode,
  });
  renderPlotLayers({
    ctx,
    width: args.width,
    height: args.height,
    dpr: scale,
    viewport: args.viewport,
    theme: 'light',
    mode: args.mode,
    frozenModel: args.frozenModel,
    mode1Overlays: args.mode1Overlays,
    mode1Polylines: args.mode1Polylines,
    studioDrawables: args.studioDrawables,
    studioSpecialPoints: args.studioSpecialPoints,
    intersectionPoints: args.intersectionPoints,
    locale: args.locale,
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
