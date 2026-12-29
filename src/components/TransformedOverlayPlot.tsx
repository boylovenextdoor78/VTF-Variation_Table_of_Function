import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { formatNumCompact } from '../engine/intersection_engine';
import { ResolvedXRoot } from '../engine/intersection_groups_ad';
import { parseExpression } from '../engine/m1_parser';
import { SvgThemeMode } from '../engine/m13_svg_renderer';
import { AsymptoteInfo } from '../engine/types';
import { compileEngineAstFloat64 } from '../features/graphing/core/expression';
import { formatSmartCoord, PeriodicTrigMeta } from '../features/graphing/core/periodicTrig';
import { pickPeriodicPiStep, piText } from '../features/graphing/core/ticks';
import { ResolvedLocale } from '../i18n';

interface TransformedOverlayPlotProps {
  evalOriginal: ((x: number) => number) | null;
  evalTransformed: ((x: number) => number) | null;
  transformedLabel: string;
  targetY: number | null;
  targetYText?: string;
  evalAuxCurve?: ((x: number) => number) | null;
  auxCurveLabel?: string;
  plotRootsAtOwnY?: boolean;
  xRoots: ResolvedXRoot[];
  asymptotes?: AsymptoteInfo[];
  periodicMeta?: PeriodicTrigMeta;
  theme: SvgThemeMode;
  locale: ResolvedLocale;
}

interface PlotBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

const SVG_W = 760;
const SVG_H = 340;
const PAD_L = 48;
const PAD_R = 26;
const PAD_T = 30;
const PAD_B = 34;

function niceStep(range: number, targetTicks: number): number {
  const rough = Math.max(range, 1e-6) / Math.max(targetTicks, 2);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm < 1.5) return mag;
  if (norm < 3.5) return 2 * mag;
  if (norm < 7.5) return 5 * mag;
  return 10 * mag;
}

function buildCurvePaths(
  fn: (x: number) => number,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  toPxX: (x: number) => number,
  toPxY: (y: number) => number,
  samples: number
): string[] {
  const ySpan = Math.max(1e-6, yMax - yMin);
  const yClipLo = yMin - ySpan * 0.45;
  const yClipHi = yMax + ySpan * 0.45;
  const paths: string[] = [];
  let current: string[] = [];
  let prevY: number | null = null;
  let prevFinite = false;

  for (let i = 0; i <= samples; i++) {
    const x = xMin + ((xMax - xMin) * i) / samples;
    let y: number;
    try {
      y = fn(x);
    } catch {
      y = NaN;
    }

    if (!Number.isFinite(y) || Math.abs(y) > 1e6) {
      if (current.length > 1) paths.push(current.join(' '));
      current = [];
      prevY = null;
      prevFinite = false;
      continue;
    }

    const jumped =
      prevFinite &&
      prevY !== null &&
      Math.abs(y - prevY) > ySpan * 0.8 &&
      (y * prevY < 0 || Math.abs(y) > yMax + ySpan * 0.25 || Math.abs(prevY) > yMax + ySpan * 0.25);

    const outBoth =
      prevFinite &&
      prevY !== null &&
      ((y < yClipLo && prevY < yClipLo) || (y > yClipHi && prevY > yClipHi));

    if (jumped || outBoth) {
      if (current.length > 1) paths.push(current.join(' '));
      current = [];
    }

    const px = toPxX(x);
    const py = toPxY(Math.max(yClipLo, Math.min(yClipHi, y)));
    const cmd = current.length === 0 ? 'M' : 'L';
    current.push(`${cmd}${px.toFixed(1)},${py.toFixed(1)}`);
    prevY = y;
    prevFinite = true;
  }

  if (current.length > 1) paths.push(current.join(' '));
  return paths;
}

function detectLocalExtrema(
  fn: (x: number) => number,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number
): Array<{ x: number; y: number; kind: 'max' | 'min' }> {
  const N = 260;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= N; i++) {
    const x = xMin + ((xMax - xMin) * i) / N;
    let y = NaN;
    try { y = fn(x); } catch { y = NaN; }
    xs.push(x);
    ys.push(y);
  }
  const ySpan = Math.max(1e-6, yMax - yMin);
  const out: Array<{ x: number; y: number; kind: 'max' | 'min' }> = [];
  for (let i = 1; i < N && out.length < 18; i++) {
    const yL = ys[i - 1];
    const yC = ys[i];
    const yR = ys[i + 1];
    if (!Number.isFinite(yL) || !Number.isFinite(yC) || !Number.isFinite(yR)) continue;
    if (yC < yMin - ySpan * 0.05 || yC > yMax + ySpan * 0.05) continue;
    if (Math.abs(yC - yL) > ySpan * 0.7 || Math.abs(yR - yC) > ySpan * 0.7) continue;
    const isMax = yC >= yL && yC >= yR && (yC > yL || yC > yR);
    const isMin = yC <= yL && yC <= yR && (yC < yL || yC < yR);
    if (!isMax && !isMin) continue;

    // Ternary/golden refinement inside [xs[i-1], xs[i+1]]
    let a = xs[i - 1];
    let b = xs[i + 1];
    for (let it = 0; it < 18; it++) {
      const m1 = a + (b - a) * 0.382;
      const m2 = a + (b - a) * 0.618;
      const f1 = fn(m1);
      const f2 = fn(m2);
      if (!Number.isFinite(f1) || !Number.isFinite(f2)) break;
      if (isMax ? f1 < f2 : f1 > f2) a = m1;
      else b = m2;
    }
    const rx = 0.5 * (a + b);
    const ry = fn(rx);
    if (!Number.isFinite(ry)) continue;
    if (out.some((e) => Math.abs(e.x - rx) < (xMax - xMin) * 0.025)) continue;
    out.push({ x: rx, y: ry, kind: isMax ? 'max' : 'min' });
  }
  return out;
}

function parseAsymptoteSpecs(asymptotes?: AsymptoteInfo[]) {
  if (!asymptotes || asymptotes.length === 0) return [];
  return asymptotes
    .map((a) => {
      const rhs = a.equationRaw.replace(/^\s*[xy]\s*=\s*/i, '').trim();
      const parsed = parseExpression(rhs, 'en');
      if (!parsed.ok || !parsed.ast) return null;
      const fn = compileEngineAstFloat64(parsed.ast);
      if (a.type === 'vertical') {
        const xConst = fn(0);
        return Number.isFinite(xConst) ? { type: 'vertical' as const, xConst, label: a.equationUnicode } : null;
      }
      return { type: a.type, evalY: fn, side: a.side ?? 'both', label: a.equationUnicode };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
function toSubscript(n: number): string {
  return String(n).split('').map((ch) => SUBSCRIPT_DIGITS[Number(ch)] ?? ch).join('');
}

export function TransformedOverlayPlot({
  evalOriginal,
  evalTransformed,
  transformedLabel,
  targetY,
  targetYText,
  evalAuxCurve,
  auxCurveLabel,
  plotRootsAtOwnY,
  xRoots,
  asymptotes,
  periodicMeta,
  locale,
}: TransformedOverlayPlotProps) {
  const isEn = locale === 'en';
  const [selectedRootIdx, setSelectedRootIdx] = useState<number | null>(null);
  const [customBounds, setCustomBounds] = useState<PlotBounds | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; startBounds: PlotBounds } | null>(null);
  const touchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const parsedAsymptotes = useMemo(() => parseAsymptoteSpecs(asymptotes), [asymptotes]);

  // Reset user pan/zoom when the formula/case changes
  const resetKey = `${transformedLabel}|${periodicMeta?.isTruePeriodicTrig ? 'p' : 'n'}|${asymptotes?.length ?? 0}`;
  useEffect(() => {
    setCustomBounds(null);
    setSelectedRootIdx(null);
  }, [resetKey]);

  const autoBounds = useMemo<PlotBounds>(() => {
    const finiteRoots = xRoots.filter((r) => Number.isFinite(r.xNum));
    let xMin = periodicMeta?.isTruePeriodicTrig ? -2 * Math.PI : -5.5;
    let xMax = periodicMeta?.isTruePeriodicTrig ? 2 * Math.PI : 5.5;

    if (!periodicMeta?.isTruePeriodicTrig && finiteRoots.length > 0) {
      const compactRoots = finiteRoots.filter((r) => Math.abs(r.xNum) <= 20);
      const refRoots = compactRoots.length > 0 ? compactRoots : finiteRoots;
      const rLo = Math.min(...refRoots.map((r) => r.xNum));
      const rHi = Math.max(...refRoots.map((r) => r.xNum));
      const pad = Math.max(1.5, (rHi - rLo) * 0.28);
      if (compactRoots.length > 0) {
        xMin = Math.max(-22, Math.min(xMin, rLo - pad));
        xMax = Math.min(22, Math.max(xMax, rHi + pad));
      } else {
        xMin = rLo - Math.max(2, (rHi - rLo) * 0.35);
        xMax = rHi + Math.max(2, (rHi - rLo) * 0.35);
      }
    }
    if (xMax - xMin < 2) {
      const c = 0.5 * (xMin + xMax);
      xMin = c - 2.5;
      xMax = c + 2.5;
    }

    // Collect representative y samples + extrema + intersections + targetY
    const ys: number[] = [0];
    if (targetY !== null && Number.isFinite(targetY) && Math.abs(targetY) < 1e4) {
      ys.push(targetY);
    }
    const sampleN = 280;
    const rawYs: number[] = [];
    for (let i = 0; i <= sampleN; i++) {
      const x = xMin + ((xMax - xMin) * i) / sampleN;
      if (evalTransformed) {
        const yt = evalTransformed(x);
        if (Number.isFinite(yt) && Math.abs(yt) < 80) rawYs.push(yt);
      }
      if (evalOriginal) {
        const yo = evalOriginal(x);
        if (Number.isFinite(yo) && Math.abs(yo) < 80) rawYs.push(yo);
      }
      if (evalAuxCurve) {
        const ya = evalAuxCurve(x);
        if (Number.isFinite(ya) && Math.abs(ya) < 80) rawYs.push(ya);
      }
    }

    // Smart IQR clipping so vertical asymptote spikes never flatten the curve
    if (rawYs.length > 8) {
      const sorted = rawYs.slice().sort((a, b) => a - b);
      const q1 = sorted[Math.floor(sorted.length * 0.08)];
      const q3 = sorted[Math.floor(sorted.length * 0.92)];
      const iqr = Math.max(1.5, q3 - q1);
      const clipLo = q1 - 1.6 * iqr;
      const clipHi = q3 + 1.6 * iqr;
      for (const v of rawYs) {
        if (v >= clipLo && v <= clipHi) ys.push(v);
      }
    } else {
      ys.push(...rawYs);
    }

    for (const r of finiteRoots) {
      if (r.xNum >= xMin && r.xNum <= xMax && Number.isFinite(r.yTransformedNum) && Math.abs(r.yTransformedNum) < 1e3) {
        ys.push(r.yTransformedNum);
      }
    }

    const sortedFinal = ys.slice().sort((a, b) => a - b);
    let yMin = Math.min(sortedFinal[0], 0, targetY !== null && Number.isFinite(targetY) ? targetY : 0);
    let yMax = Math.max(sortedFinal[sortedFinal.length - 1], 0, targetY !== null && Number.isFinite(targetY) ? targetY : 0);
    const span = Math.max(1.5, yMax - yMin);
    const padY = span * 0.18;
    yMin -= padY;
    yMax += padY;
    if (yMax - yMin < 2) {
      const cy = 0.5 * (yMin + yMax);
      yMin = cy - 2;
      yMax = cy + 2;
    }

    return { xMin, xMax, yMin, yMax };
  }, [evalOriginal, evalTransformed, evalAuxCurve, targetY, xRoots, periodicMeta]);

  const activeBounds = customBounds ?? autoBounds;

  const zoomBy = useCallback((factor: number, cx = SVG_W * 0.5, cy = SVG_H * 0.5) => {
    const plotW = SVG_W - PAD_L - PAD_R;
    const plotH = SVG_H - PAD_T - PAD_B;
    const relX = Math.max(0, Math.min(1, (cx - PAD_L) / plotW));
    const relY = Math.max(0, Math.min(1, (cy - PAD_T) / plotH));
    setCustomBounds((prev) => {
      const b = prev ?? autoBounds;
      const xSpan = Math.max(0.1, Math.min(1e5, (b.xMax - b.xMin) * factor));
      const ySpan = Math.max(0.1, Math.min(1e5, (b.yMax - b.yMin) * factor));
      const anchorX = b.xMin + relX * (b.xMax - b.xMin);
      const anchorY = b.yMax - relY * (b.yMax - b.yMin);
      return {
        xMin: anchorX - relX * xSpan,
        xMax: anchorX + (1 - relX) * xSpan,
        yMin: anchorY - (1 - relY) * ySpan,
        yMax: anchorY + relY * ySpan,
      };
    });
  }, [autoBounds]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = ((e.clientX - rect.left) / rect.width) * SVG_W;
      const sy = ((e.clientY - rect.top) / rect.height) * SVG_H;
      const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      zoomBy(factor, sx, sy);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement)?.closest?.('[data-root-dot="1"]')) return;
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2) {
        const pts = Array.from(touchesRef.current.values());
        pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        dragRef.current = null;
        return;
      }
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startBounds: { ...activeBounds },
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (e.pointerType === 'touch' && touchesRef.current.has(e.pointerId)) {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2) {
        const pts = Array.from(touchesRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const cx = (((pts[0].x + pts[1].x) * 0.5 - rect.left) / rect.width) * SVG_W;
        const cy = (((pts[0].y + pts[1].y) * 0.5 - rect.top) / rect.height) * SVG_H;
        if (pinchDistRef.current && dist > 10) zoomBy(pinchDistRef.current / dist, cx, cy);
        pinchDistRef.current = dist;
        return;
      }
    }
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    const plotW = SVG_W - PAD_L - PAD_R;
    const plotH = SVG_H - PAD_T - PAD_B;
    const dxSvg = ((e.clientX - dragRef.current.startX) / Math.max(1, rect.width)) * SVG_W;
    const dySvg = ((e.clientY - dragRef.current.startY) / Math.max(1, rect.height)) * SVG_H;
    const sb = dragRef.current.startBounds;
    const dxW = (dxSvg / plotW) * (sb.xMax - sb.xMin);
    const dyW = (dySvg / plotH) * (sb.yMax - sb.yMin);
    setCustomBounds({
      xMin: sb.xMin - dxW,
      xMax: sb.xMax - dxW,
      yMin: sb.yMin + dyW,
      yMax: sb.yMax + dyW,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      touchesRef.current.delete(e.pointerId);
      if (touchesRef.current.size < 2) pinchDistRef.current = null;
    }
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
  };

  const plotData = useMemo(() => {
    const plotW = SVG_W - PAD_L - PAD_R;
    const plotH = SVG_H - PAD_T - PAD_B;
    const { xMin, xMax, yMin, yMax } = activeBounds;
    const toPxX = (x: number) => PAD_L + ((x - xMin) / (xMax - xMin)) * plotW;
    const toPxY = (y: number) => PAD_T + ((yMax - y) / (yMax - yMin)) * plotH;

    let xTicks: Array<{ v: number; label: string }> = [];
    if (periodicMeta?.isTruePeriodicTrig) {
      const { den, step: st } = pickPeriodicPiStep(xMin, xMax, plotW);
      for (let i = Math.ceil(xMin / st); i * st <= xMax + 1e-9; i++) {
        if (i === 0) continue;
        const lbl = den >= 1 ? piText(i, den) : piText(Math.round(i / den), 1);
        if (lbl) xTicks.push({ v: i * st, label: lbl });
      }
    } else {
      const xStep = niceStep(xMax - xMin, 8);
      for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax + 1e-9; x += xStep) {
        const val = Math.abs(x) < 1e-10 ? 0 : Number(x.toFixed(6));
        xTicks.push({ v: val, label: formatNumCompact(val, locale) });
      }
    }

    const yStep = niceStep(yMax - yMin, 6);
    const yTicks: number[] = [];
    for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax + 1e-9; y += yStep) {
      yTicks.push(Math.abs(y) < 1e-10 ? 0 : Number(y.toFixed(6)));
    }

    const origPaths = evalOriginal ? buildCurvePaths(evalOriginal, xMin, xMax, yMin, yMax, toPxX, toPxY, 420) : [];
    const transPaths = evalTransformed ? buildCurvePaths(evalTransformed, xMin, xMax, yMin, yMax, toPxX, toPxY, 640) : [];
    const auxPaths = evalAuxCurve ? buildCurvePaths(evalAuxCurve, xMin, xMax, yMin, yMax, toPxX, toPxY, 420) : [];

    const extrema = evalTransformed ? detectLocalExtrema(evalTransformed, xMin, xMax, yMin, yMax) : [];

    const asymLines: Array<{ x1: number; y1: number; x2: number; y2: number; label: string }> = [];
    const asymPaths: Array<{ d: string; label: string }> = [];
    for (const a of parsedAsymptotes) {
      if (a.type === 'vertical') {
        const px = toPxX(a.xConst);
        if (px >= PAD_L - 2 && px <= SVG_W - PAD_R + 2) {
          asymLines.push({ x1: px, y1: PAD_T, x2: px, y2: SVG_H - PAD_B, label: a.label });
        }
      } else {
        const sMin = a.side === 'right' ? Math.max(xMin, 0) : xMin;
        const sMax = a.side === 'left' ? Math.min(xMax, 0) : xMax;
        if (sMax > sMin) {
          const segs = buildCurvePaths(a.evalY, sMin, sMax, yMin, yMax, toPxX, toPxY, 200);
          for (const d of segs) asymPaths.push({ d, label: a.label });
        }
      }
    }
    // Periodic repeating asymptotes if none already listed
    if (periodicMeta?.asymptotes && periodicMeta.asymptotes.length > 0 && asymLines.length === 0) {
      for (const rule of periodicMeta.asymptotes) {
        const kStart = Math.ceil((xMin - rule.x0) / rule.step);
        let cnt = 0;
        for (let k = kStart; rule.x0 + k * rule.step <= xMax && cnt < 40; k++, cnt++) {
          const xVal = rule.x0 + k * rule.step;
          const px = toPxX(xVal);
          if (px >= PAD_L && px <= SVG_W - PAD_R) {
            asymLines.push({ x1: px, y1: PAD_T, x2: px, y2: SVG_H - PAD_B, label: `x = ${formatSmartCoord(xVal, true, 3)}` });
          }
        }
      }
    }

    const finiteRoots = xRoots.filter((r) => Number.isFinite(r.xNum));
    const visibleRoots = finiteRoots.filter((r) => r.xNum >= xMin - 1e-6 && r.xNum <= xMax + 1e-6);
    const hiddenRootsCount = finiteRoots.length - visibleRoots.length;

    return {
      xMin, xMax, yMin, yMax,
      toPxX, toPxY,
      xTicks, yTicks,
      origPaths, transPaths, auxPaths,
      extrema,
      asymLines, asymPaths,
      visibleRoots, hiddenRootsCount,
      axisXIn: yMin <= 0 && yMax >= 0,
      axisYIn: xMin <= 0 && xMax >= 0,
    };
  }, [activeBounds, evalOriginal, evalTransformed, evalAuxCurve, xRoots, parsedAsymptotes, periodicMeta, locale]);

  const clipId = 'vtfs-overlay-plot-clip';
  const oxPx = plotData.toPxY(0);
  const oyPx = plotData.toPxX(0);
  const targetPx = targetY !== null && Number.isFinite(targetY) ? plotData.toPxY(targetY) : null;
  const showTargetLine = targetPx !== null && targetPx >= PAD_T - 2 && targetPx <= SVG_H - PAD_B + 2;

  // Smart non-overlapping y = m label position (keeps away from Ox axis line!)
  let targetLabelY = targetPx !== null ? targetPx - 6 : PAD_T + 14;
  if (targetPx !== null) {
    const nearOx = plotData.axisXIn && Math.abs(targetPx - oxPx) < 18;
    if (nearOx) {
      targetLabelY = targetPx <= oxPx ? targetPx - 14 : targetPx + 16;
    } else if (targetPx < PAD_T + 18) {
      targetLabelY = targetPx + 15;
    }
    targetLabelY = Math.max(PAD_T + 13, Math.min(SVG_H - PAD_B - 6, targetLabelY));
  }

  // Non-overlapping label tracker for root labels x₁, x₂, x₃...
  const rootLabelBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  return (
    <div className="overflow-hidden bg-white text-[#111]" style={{ fontFamily: '"Times New Roman", Times, serif' }}>
      {/* White legend header with zoom/reset controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-white px-3 py-1.5 text-[12px] text-zinc-900">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-zinc-600">
            <span className="inline-block w-5 border-t-2 border-dashed border-slate-500" />
            {isEn ? 'Original f(x)' : 'Gốc f(x)'}
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#6b21a8]">
            <span className="inline-block w-5 h-[3px] rounded-full bg-[#8e44c9]" />
            {transformedLabel}
          </span>
          {targetY !== null && Number.isFinite(targetY) && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#c2410c]">
              <span className="inline-block w-5 border-t-2 border-dashed border-[#ea580c]" />
              y = {targetYText ? (targetYText.length > 10 ? targetYText.slice(0, 9) + '…' : targetYText) : formatNumCompact(targetY, locale)}
            </span>
          )}
          {evalAuxCurve && auxCurveLabel && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#c2410c]">
              <span className="inline-block w-5 border-t-2 border-dashed border-[#ea580c]" />
              {auxCurveLabel}
            </span>
          )}
          {(plotData.asymLines.length > 0 || plotData.asymPaths.length > 0) && (
            <span className="inline-flex items-center gap-1.5 text-[#c2410c]">
              <span className="inline-block w-5 border-t-2 border-dashed border-[#f57c00]" />
              {isEn ? 'Asymptote' : 'Tiệm cận'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {plotData.hiddenRootsCount > 0 && (
            <span className="mr-1.5 text-[11px] text-amber-800">
              {isEn ? `+${plotData.hiddenRootsCount} outside view` : `+${plotData.hiddenRootsCount} nghiệm ngoài khung`}
            </span>
          )}
          <button
            type="button"
            onClick={() => zoomBy(0.75)}
            className="rounded border border-zinc-300 bg-white p-1 text-zinc-800 hover:bg-zinc-100"
            title={isEn ? 'Zoom in' : 'Phóng to'}
            aria-label={isEn ? 'Zoom in' : 'Phóng to'}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.33)}
            className="rounded border border-zinc-300 bg-white p-1 text-zinc-800 hover:bg-zinc-100"
            title={isEn ? 'Zoom out' : 'Thu nhỏ'}
            aria-label={isEn ? 'Zoom out' : 'Thu nhỏ'}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCustomBounds(null)}
            className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-white px-1.5 py-1 text-[11px] text-zinc-800 hover:bg-zinc-100"
            title={isEn ? 'Reset view' : 'Đặt lại'}
          >
            <RotateCcw className="h-3 w-3" />
            {isEn ? 'Reset' : 'Đặt lại'}
          </button>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-auto block bg-white touch-none cursor-grab active:cursor-grabbing select-none"
        style={{ fontFamily: '"Times New Roman", Times, serif' }}
        role="img"
        aria-label={isEn ? 'Interactive intersection plot' : 'Đồ thị tương giao tương tác'}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={PAD_L} y={PAD_T} width={SVG_W - PAD_L - PAD_R} height={SVG_H - PAD_T - PAD_B} />
          </clipPath>
        </defs>

        <rect x="0" y="0" width={SVG_W} height={SVG_H} fill="#ffffff" />

        {/* Grid lines */}
        {plotData.xTicks.map((t, i) => {
          const px = plotData.toPxX(t.v);
          return <line key={`gx-${i}`} x1={px} y1={PAD_T} x2={px} y2={SVG_H - PAD_B} stroke="#e8e8ee" strokeWidth="1" />;
        })}
        {plotData.yTicks.map((y) => {
          const py = plotData.toPxY(y);
          return <line key={`gy-${y}`} x1={PAD_L} y1={py} x2={SVG_W - PAD_R} y2={py} stroke="#e8e8ee" strokeWidth="1" />;
        })}

        {/* Plot border */}
        <rect x={PAD_L} y={PAD_T} width={SVG_W - PAD_L - PAD_R} height={SVG_H - PAD_T - PAD_B} fill="none" stroke="#d4d4dc" strokeWidth="1" />

        {/* Arrowed Ox / Oy axes */}
        {plotData.axisXIn && (
          <g>
            <line x1={PAD_L} y1={oxPx} x2={SVG_W - PAD_R} y2={oxPx} stroke="#111111" strokeWidth="1.4" />
            <polygon points={`${SVG_W - PAD_R},${oxPx} ${SVG_W - PAD_R - 9},${oxPx - 3.8} ${SVG_W - PAD_R - 9},${oxPx + 3.8}`} fill="#111111" />
            <text x={SVG_W - PAD_R + 7} y={oxPx + 4} fill="#111111" fontStyle="italic" fontSize="16">x</text>
          </g>
        )}
        {plotData.axisYIn && (
          <g>
            <line x1={oyPx} y1={SVG_H - PAD_B} x2={oyPx} y2={PAD_T} stroke="#111111" strokeWidth="1.4" />
            <polygon points={`${oyPx},${PAD_T} ${oyPx - 3.8},${PAD_T + 9} ${oyPx + 3.8},${PAD_T + 9}`} fill="#111111" />
            <text x={oyPx + 7} y={PAD_T - 6} fill="#111111" fontStyle="italic" fontSize="16">y</text>
          </g>
        )}
        {plotData.axisXIn && plotData.axisYIn && (
          <text x={oyPx - 14} y={oxPx + 15} fill="#111111" fontStyle="italic" fontSize="15">O</text>
        )}

        {/* Tick labels */}
        {plotData.xTicks.map((t, i) => {
          const px = plotData.toPxX(t.v);
          if (px < PAD_L + 8 || px > SVG_W - PAD_R - 8) return null;
          return (
            <text key={`tx-${i}`} x={px} y={SVG_H - PAD_B + 16} textAnchor="middle" fill="#111111" fontSize="12.5">
              {t.label}
            </text>
          );
        })}
        {plotData.yTicks.map((y) => {
          const py = plotData.toPxY(y);
          if (py < PAD_T + 6 || py > SVG_H - PAD_B - 4) return null;
          return (
            <text key={`ty-${y}`} x={PAD_L - 7} y={py + 4} textAnchor="end" fill="#111111" fontSize="12.5">
              {formatNumCompact(y, locale).replace('-', '−')}
            </text>
          );
        })}

        {/* Clipped curves, asymptotes, extrema, intersections */}
        <g clipPath={`url(#${clipId})`}>
          {/* Asymptotes (vertical / horizontal / oblique) */}
          {plotData.asymLines.map((ln, idx) => (
            <line
              key={`asym-v-${idx}`}
              x1={ln.x1}
              y1={ln.y1}
              x2={ln.x2}
              y2={ln.y2}
              stroke="#f57c00"
              strokeWidth="2.5"
              strokeDasharray="8 5"
            >
              <title>{ln.label}</title>
            </line>
          ))}
          {plotData.asymPaths.map((ap, idx) => (
            <path
              key={`asym-p-${idx}`}
              d={ap.d}
              fill="none"
              stroke="#f57c00"
              strokeWidth="2"
              strokeDasharray="8 5"
            >
              <title>{ap.label}</title>
            </path>
          ))}

          {/* Original f(x) faded & dashed */}
          {plotData.origPaths.map((d, idx) => (
            <path
              key={`orig-${idx}`}
              d={d}
              fill="none"
              stroke="#64748b"
              strokeWidth="1.4"
              strokeDasharray="5 4"
              opacity="0.45"
              strokeLinecap="round"
            />
          ))}

          {/* Transformed curve bold purple */}
          {plotData.transPaths.map((d, idx) => (
            <path
              key={`trans-${idx}`}
              d={d}
              fill="none"
              stroke="#8e44c9"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

          {/* Target horizontal line y = m (distinctly styled from Ox) */}
          {showTargetLine && targetPx !== null && (
            <line
              x1={PAD_L}
              y1={targetPx}
              x2={SVG_W - PAD_R}
              y2={targetPx}
              stroke="#ea580c"
              strokeWidth="2.1"
              strokeDasharray="8 4"
            />
          )}

          {/* Optional auxiliary curve */}
          {plotData.auxPaths.map((d, idx) => (
            <path
              key={`aux-${idx}`}
              d={d}
              fill="none"
              stroke="#ea580c"
              strokeWidth="2"
              strokeDasharray="7 4"
              strokeLinecap="round"
            />
          ))}

          {/* Marked local extrema */}
          {plotData.extrema.map((ex, idx) => {
            const px = plotData.toPxX(ex.x);
            const py = plotData.toPxY(ex.y);
            const col = ex.kind === 'max' ? '#059669' : '#e11d48';
            return (
              <circle
                key={`ext-${idx}`}
                cx={px}
                cy={py}
                r="4"
                fill={col}
                stroke="#ffffff"
                strokeWidth="1.4"
              >
                <title>
                  {`${ex.kind === 'max' ? (isEn ? 'Local max' : 'Cực đại') : (isEn ? 'Local min' : 'Cực tiểu')}: (${formatSmartCoord(ex.x, Boolean(periodicMeta?.isTruePeriodicTrig), 4)}; ${formatSmartCoord(ex.y, false, 4)})`}
                </title>
              </circle>
            );
          })}

          {/* Root dots + projection + x₁, x₂, x₃ non-overlapping labels */}
          {plotData.visibleRoots.map((r, idx) => {
            const px = plotData.toPxX(r.xNum);
            const yVal =
              plotRootsAtOwnY || targetY === null || !Number.isFinite(targetY)
                ? Number.isFinite(r.yTransformedNum) ? r.yTransformedNum : 0
                : targetY;
            const py = plotData.toPxY(yVal);
            const lbl = `x${toSubscript(idx + 1)}`;
            const box = { x1: px - 10, y1: py - 20, x2: px + 14, y2: py - 6 };
            const collides = rootLabelBoxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));
            const ly = collides ? py + 17 : py - 9;
            if (!collides) rootLabelBoxes.push(box);

            return (
              <g key={`rt-${idx}`} data-root-dot="1">
                {plotData.axisXIn && (
                  <line
                    x1={px}
                    y1={py}
                    x2={px}
                    y2={oxPx}
                    stroke="#0284c7"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.6"
                  />
                )}
                <circle
                  cx={px}
                  cy={py}
                  r={selectedRootIdx === idx ? 6.5 : 4.8}
                  fill="#ea580c"
                  stroke={selectedRootIdx === idx ? '#0284c7' : '#ffffff'}
                  strokeWidth={selectedRootIdx === idx ? 2.2 : 1.5}
                  className="cursor-pointer"
                  onClick={() => setSelectedRootIdx(selectedRootIdx === idx ? null : idx)}
                >
                  <title>{`${lbl} = ${r.isApprox ? '≈' : ''}${r.xText25}`}</title>
                </circle>
                {(plotData.visibleRoots.length <= 16 || selectedRootIdx === idx) && (
                  <text
                    x={px}
                    y={Math.max(PAD_T + 11, Math.min(SVG_H - PAD_B - 4, ly))}
                    textAnchor="middle"
                    fill="#111111"
                    fontSize="12"
                    fontStyle="italic"
                    stroke="#ffffff"
                    strokeWidth="3"
                    paintOrder="stroke"
                    className="pointer-events-none"
                  >
                    {lbl}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Non-overlapping y = m label tag */}
        {showTargetLine && targetPx !== null && targetY !== null && (() => {
          const fullTxt = targetYText ?? formatNumCompact(targetY, locale);
          const tagTxt = fullTxt.length > 9 ? fullTxt.slice(0, 8) + '…' : fullTxt;
          return (
            <g className="pointer-events-none">
              <rect
                x={SVG_W - PAD_R - 78}
                y={targetLabelY - 12}
                width="74"
                height="16"
                rx="3"
                fill="#fff7ed"
                stroke="#ea580c"
                strokeWidth="1"
              />
              <text
                x={SVG_W - PAD_R - 41}
                y={targetLabelY - 1}
                textAnchor="middle"
                fill="#c2410c"
                fontSize="11.5"
                fontStyle="italic"
                fontWeight="bold"
              >
                y = {tagTxt}
              </text>
            </g>
          );
        })()}
      </svg>

      {selectedRootIdx !== null && plotData.visibleRoots[selectedRootIdx] && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[12px] text-zinc-900">
          <span className="break-all font-mono">
            x{toSubscript(selectedRootIdx + 1)} = {plotData.visibleRoots[selectedRootIdx].isApprox ? '≈ ' : ''}
            {plotData.visibleRoots[selectedRootIdx].xText25}
            {targetYText && !plotRootsAtOwnY ? ` · y = ${targetYText}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setSelectedRootIdx(null)}
            className="text-zinc-600 hover:text-zinc-950 px-1 font-bold"
            aria-label={isEn ? 'Close readout' : 'Đóng'}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
