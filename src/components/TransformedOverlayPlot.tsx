import React, { useMemo, useState } from 'react';
import { formatNumCompact } from '../engine/intersection_engine';
import { ResolvedXRoot } from '../engine/intersection_groups_ad';
import { SvgThemeMode } from '../engine/m13_svg_renderer';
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
  theme: SvgThemeMode;
  locale: ResolvedLocale;
}

const SVG_W = 760;
const SVG_H = 310;
const PAD_L = 46;
const PAD_R = 26;
const PAD_T = 32;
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
  const yClipLo = yMin - ySpan * 0.4;
  const yClipHi = yMax + ySpan * 0.4;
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
      Math.abs(y - prevY) > ySpan * 0.75 &&
      (y * prevY < 0 || Math.abs(y) > yMax + ySpan * 0.2 || Math.abs(prevY) > yMax + ySpan * 0.2);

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
  theme,
  locale,
}: TransformedOverlayPlotProps) {
  const isEn = locale === 'en';
  const isDark = theme === 'dark';
  const [selectedRootIdx, setSelectedRootIdx] = useState<number | null>(null);

  const plotData = useMemo(() => {
    const plotW = SVG_W - PAD_L - PAD_R;
    const plotH = SVG_H - PAD_T - PAD_B;

    // Pick smart x bounds that include roots cleanly without zooming out too wildly on periodic curves
    const finiteRoots = xRoots.filter((r) => Number.isFinite(r.xNum));
    let xMin = -5.5;
    let xMax = 5.5;
    if (finiteRoots.length > 0) {
      const compactRoots = finiteRoots.filter((r) => Math.abs(r.xNum) <= 18);
      const refRoots = compactRoots.length > 0 ? compactRoots : finiteRoots;
      const rLo = Math.min(...refRoots.map((r) => r.xNum));
      const rHi = Math.max(...refRoots.map((r) => r.xNum));
      const pad = Math.max(1.5, (rHi - rLo) * 0.25);
      xMin = Math.max(-20, Math.min(xMin, rLo - pad));
      xMax = Math.min(20, Math.max(xMax, rHi + pad));
      // If all roots are far out on one side, center around them
      if (compactRoots.length === 0 && refRoots.length > 0) {
        xMin = rLo - Math.max(2, (rHi - rLo) * 0.35);
        xMax = rHi + Math.max(2, (rHi - rLo) * 0.35);
      }
    }
    if (xMax - xMin < 2) {
      const c = 0.5 * (xMin + xMax);
      xMin = c - 2.5;
      xMax = c + 2.5;
    }

    // Collect representative y samples for vertical framing
    const ys: number[] = [];
    if (targetY !== null && Number.isFinite(targetY) && Math.abs(targetY) < 1e4) {
      ys.push(targetY);
    }
    const sampleN = 260;
    for (let i = 0; i <= sampleN; i++) {
      const x = xMin + ((xMax - xMin) * i) / sampleN;
      if (evalTransformed) {
        const yt = evalTransformed(x);
        if (Number.isFinite(yt) && Math.abs(yt) < 60) ys.push(yt);
      }
      if (evalOriginal) {
        const yo = evalOriginal(x);
        if (Number.isFinite(yo) && Math.abs(yo) < 40) ys.push(yo);
      }
      if (evalAuxCurve) {
        const ya = evalAuxCurve(x);
        if (Number.isFinite(ya) && Math.abs(ya) < 40) ys.push(ya);
      }
    }
    ys.push(0);

    let yMin = -4;
    let yMax = 4;
    if (ys.length > 0) {
      const sorted = ys.slice().sort((a, b) => a - b);
      // Use robust percentiles so single spikes near poles don't flatten the curve
      const qLo = sorted[Math.floor(sorted.length * 0.03)];
      const qHi = sorted[Math.floor(sorted.length * 0.97)];
      yMin = Math.min(qLo, 0, targetY !== null && Number.isFinite(targetY) ? targetY : 0);
      yMax = Math.max(qHi, 0, targetY !== null && Number.isFinite(targetY) ? targetY : 0);
      const span = Math.max(1.5, yMax - yMin);
      const padY = span * 0.16;
      yMin -= padY;
      yMax += padY;
    }
    if (yMax - yMin < 2) {
      const cy = 0.5 * (yMin + yMax);
      yMin = cy - 2;
      yMax = cy + 2;
    }

    const toPxX = (x: number) => PAD_L + ((x - xMin) / (xMax - xMin)) * plotW;
    const toPxY = (y: number) => PAD_T + ((yMax - y) / (yMax - yMin)) * plotH;

    const xStep = niceStep(xMax - xMin, 8);
    const yStep = niceStep(yMax - yMin, 6);
    const xTicks: number[] = [];
    for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax + 1e-9; x += xStep) {
      xTicks.push(Math.abs(x) < 1e-10 ? 0 : Number(x.toFixed(6)));
    }
    const yTicks: number[] = [];
    for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax + 1e-9; y += yStep) {
      yTicks.push(Math.abs(y) < 1e-10 ? 0 : Number(y.toFixed(6)));
    }

    const origPaths = evalOriginal
      ? buildCurvePaths(evalOriginal, xMin, xMax, yMin, yMax, toPxX, toPxY, 420)
      : [];
    const transPaths = evalTransformed
      ? buildCurvePaths(evalTransformed, xMin, xMax, yMin, yMax, toPxX, toPxY, 560)
      : [];
    const auxPaths = evalAuxCurve
      ? buildCurvePaths(evalAuxCurve, xMin, xMax, yMin, yMax, toPxX, toPxY, 420)
      : [];

    const visibleRoots = finiteRoots.filter((r) => r.xNum >= xMin - 1e-6 && r.xNum <= xMax + 1e-6);
    const hiddenRootsCount = finiteRoots.length - visibleRoots.length;

    return {
      xMin,
      xMax,
      yMin,
      yMax,
      toPxX,
      toPxY,
      xTicks,
      yTicks,
      origPaths,
      transPaths,
      auxPaths,
      visibleRoots,
      hiddenRootsCount,
      axisXIn: yMin <= 0 && yMax >= 0,
      axisYIn: xMin <= 0 && xMax >= 0,
    };
  }, [evalOriginal, evalTransformed, evalAuxCurve, targetY, xRoots]);

  const bg = isDark ? '#090d16' : '#ffffff';
  const gridCol = isDark ? '#1e293b' : '#e2e8f0';
  const axisCol = isDark ? '#64748b' : '#475569';
  const tickCol = isDark ? '#94a3b8' : '#475569';
  const origCol = isDark ? '#94a3b8' : '#64748b';
  const transCol = isDark ? '#22d3ee' : '#0284c7';
  const targetCol = '#f97316';
  const dotFill = '#f97316';
  const dotStroke = isDark ? '#090d16' : '#ffffff';

  const clipId = 'vtfs-overlay-plot-clip';
  const oxPx = plotData.toPxY(0);
  const oyPx = plotData.toPxX(0);
  const targetPx =
    targetY !== null && Number.isFinite(targetY) ? plotData.toPxY(targetY) : null;
  const showTargetLine =
    targetPx !== null && targetPx >= PAD_T - 2 && targetPx <= SVG_H - PAD_B + 2;

  return (
    <div
      className={`rounded-md border overflow-hidden ${
        isDark ? 'border-slate-800 bg-[#090d16]' : 'border-slate-200 bg-white'
      }`}
    >
      {/* Compact legend header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] font-mono ${
          isDark
            ? 'border-slate-800 bg-slate-900/70 text-slate-300'
            : 'border-slate-200 bg-slate-50 text-slate-700'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 opacity-75">
            <span
              className="inline-block w-5 border-t-2 border-dashed"
              style={{ borderColor: origCol }}
            />
            {isEn ? 'Original f(x)' : 'Gốc f(x)'}
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <span
              className="inline-block w-5 h-0.5 rounded-full"
              style={{ backgroundColor: transCol }}
            />
            {transformedLabel}
          </span>
          {targetY !== null && Number.isFinite(targetY) && (
            <span className="inline-flex items-center gap-1.5 text-orange-400 break-all">
              <span
                className="inline-block w-5 border-t-2 border-dashed shrink-0"
                style={{ borderColor: targetCol }}
              />
              y = {targetYText ?? formatNumCompact(targetY, locale)}
            </span>
          )}
          {evalAuxCurve && auxCurveLabel && (
            <span className="inline-flex items-center gap-1.5 text-orange-400">
              <span
                className="inline-block w-5 border-t-2 border-dashed"
                style={{ borderColor: targetCol }}
              />
              {auxCurveLabel}
            </span>
          )}
        </div>
        {plotData.hiddenRootsCount > 0 && (
          <span className="text-[10px] text-amber-400">
            {isEn
              ? `+${plotData.hiddenRootsCount} root(s) outside plot window`
              : `+${plotData.hiddenRootsCount} nghiệm nằm ngoài khung vẽ`}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className="w-full h-auto block"
        style={{ backgroundColor: bg }}
        role="img"
        aria-label={isEn ? 'Transformed curve overlay plot' : 'Đồ thị biến đổi so với đồ thị gốc'}
      >
        <defs>
          <clipPath id={clipId}>
            <rect
              x={PAD_L}
              y={PAD_T}
              width={SVG_W - PAD_L - PAD_R}
              height={SVG_H - PAD_T - PAD_B}
            />
          </clipPath>
        </defs>

        {/* Grid lines */}
        {plotData.xTicks.map((x) => {
          const px = plotData.toPxX(x);
          return (
            <line
              key={`gx-${x}`}
              x1={px}
              y1={PAD_T}
              x2={px}
              y2={SVG_H - PAD_B}
              stroke={gridCol}
              strokeWidth="0.9"
            />
          );
        })}
        {plotData.yTicks.map((y) => {
          const py = plotData.toPxY(y);
          return (
            <line
              key={`gy-${y}`}
              x1={PAD_L}
              y1={py}
              x2={SVG_W - PAD_R}
              y2={py}
              stroke={gridCol}
              strokeWidth="0.9"
            />
          );
        })}

        {/* Main axes */}
        {plotData.axisXIn && (
          <line
            x1={PAD_L}
            y1={oxPx}
            x2={SVG_W - PAD_R}
            y2={oxPx}
            stroke={axisCol}
            strokeWidth="1.25"
          />
        )}
        {plotData.axisYIn && (
          <line
            x1={oyPx}
            y1={PAD_T}
            x2={oyPx}
            y2={SVG_H - PAD_B}
            stroke={axisCol}
            strokeWidth="1.25"
          />
        )}

        {/* Plot border */}
        <rect
          x={PAD_L}
          y={PAD_T}
          width={SVG_W - PAD_L - PAD_R}
          height={SVG_H - PAD_T - PAD_B}
          fill="none"
          stroke={gridCol}
          strokeWidth="1"
        />

        {/* Tick labels */}
        {plotData.xTicks.map((x) => (
          <text
            key={`tx-${x}`}
            x={plotData.toPxX(x)}
            y={SVG_H - PAD_B + 15}
            textAnchor="middle"
            fill={tickCol}
            fontFamily="'IBM Plex Mono', monospace"
            fontSize="10"
          >
            {formatNumCompact(x, locale)}
          </text>
        ))}
        {plotData.yTicks.map((y) => (
          <text
            key={`ty-${y}`}
            x={PAD_L - 7}
            y={plotData.toPxY(y) + 3.5}
            textAnchor="end"
            fill={tickCol}
            fontFamily="'IBM Plex Mono', monospace"
            fontSize="10"
          >
            {formatNumCompact(y, locale)}
          </text>
        ))}

        {/* Clipped curves and intersection markers */}
        <g clipPath={`url(#${clipId})`}>
          {/* Original f(x) faded & dashed */}
          {plotData.origPaths.map((d, idx) => (
            <path
              key={`orig-${idx}`}
              d={d}
              fill="none"
              stroke={origCol}
              strokeWidth="1.45"
              strokeDasharray="6 4"
              opacity="0.34"
              strokeLinecap="round"
            />
          ))}

          {/* Transformed curve bold & clear */}
          {plotData.transPaths.map((d, idx) => (
            <path
              key={`trans-${idx}`}
              d={d}
              fill="none"
              stroke={transCol}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

          {/* Target horizontal cut line */}
          {showTargetLine && targetPx !== null && (
            <line
              x1={PAD_L}
              y1={targetPx}
              x2={SVG_W - PAD_R}
              y2={targetPx}
              stroke={targetCol}
              strokeWidth="1.8"
              strokeDasharray="7 4"
            />
          )}

          {/* Optional auxiliary line/curve (e.g. mx+n, tangent, h(x)+m) */}
          {plotData.auxPaths.map((d, idx) => (
            <path
              key={`aux-${idx}`}
              d={d}
              fill="none"
              stroke={targetCol}
              strokeWidth="1.9"
              strokeDasharray="7 4"
              strokeLinecap="round"
            />
          ))}

          {/* Root dots + subtle projection lines */}
          {plotData.visibleRoots.map((r, idx) => {
            const px = plotData.toPxX(r.xNum);
            const yVal =
              plotRootsAtOwnY || targetY === null || !Number.isFinite(targetY)
                ? Number.isFinite(r.yTransformedNum)
                  ? r.yTransformedNum
                  : 0
                : targetY;
            const py = plotData.toPxY(yVal);
            return (
              <g key={`rt-${idx}`}>
                {plotData.axisXIn && (
                  <line
                    x1={px}
                    y1={py}
                    x2={px}
                    y2={oxPx}
                    stroke="#38bdf8"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                    opacity="0.65"
                  />
                )}
                <circle
                  cx={px}
                  cy={py}
                  r={selectedRootIdx === idx ? 6.5 : 4.8}
                  fill={dotFill}
                  stroke={selectedRootIdx === idx ? '#38bdf8' : dotStroke}
                  strokeWidth={selectedRootIdx === idx ? 2.2 : 1.6}
                  className="cursor-pointer"
                  onClick={() => setSelectedRootIdx(selectedRootIdx === idx ? null : idx)}
                >
                  <title>{`(${r.isApprox ? '≈' : ''}${r.xText25}; ${targetYText && !plotRootsAtOwnY ? targetYText : formatNumCompact(yVal, locale)})`}</title>
                </circle>
              </g>
            );
          })}
        </g>

        {/* Right-edge tag for target line */}
        {showTargetLine && targetPx !== null && targetY !== null && (() => {
          const fullTxt = targetYText ?? formatNumCompact(targetY, locale);
          const tagTxt = fullTxt.length > 10 ? fullTxt.slice(0, 9) + '…' : fullTxt;
          return (
            <g>
              <title>{`y = ${fullTxt}`}</title>
              <rect
                x={SVG_W - PAD_R - 86}
                y={Math.max(PAD_T + 2, Math.min(SVG_H - PAD_B - 18, targetPx - 9))}
                width="84"
                height="17"
                rx="3"
                fill="#ea580c"
                opacity="0.92"
              />
              <text
                x={SVG_W - PAD_R - 44}
                y={Math.max(PAD_T + 10.5, Math.min(SVG_H - PAD_B - 9.5, targetPx - 0.5))}
                textAnchor="middle"
                dominantBaseline="central"
                fill="#ffffff"
                fontFamily="'IBM Plex Mono', monospace"
                fontSize="9.5"
                fontWeight="700"
              >
                y={tagTxt}
              </text>
            </g>
          );
        })()}
      </svg>

      {selectedRootIdx !== null && plotData.visibleRoots[selectedRootIdx] && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 font-mono text-[11px] ${
            isDark
              ? 'border-slate-800 bg-slate-900/80 text-cyan-200'
              : 'border-slate-200 bg-slate-50 text-sky-900'
          }`}
        >
          <span className="break-all">
            x = {plotData.visibleRoots[selectedRootIdx].isApprox ? '≈ ' : ''}
            {plotData.visibleRoots[selectedRootIdx].xText25}
            {targetYText && !plotRootsAtOwnY ? ` · y = ${targetYText}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setSelectedRootIdx(null)}
            className="text-slate-400 hover:text-white px-1"
            aria-label={isEn ? 'Close readout' : 'Đóng'}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
