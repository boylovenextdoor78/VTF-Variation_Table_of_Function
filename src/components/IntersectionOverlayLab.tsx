import { Check, Compass, Copy, Magnet, RotateCcw, SlidersHorizontal } from 'lucide-react';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { buildInteractiveTableScene } from '../engine/coordinate_mapper';
import {
  buildCompositeRulesFromInnerExpr,
  buildCompositeSegments,
  buildSummaryCases,
  compileParametricExpression,
  evaluateExactFAtZero,
  evaluateIntersection,
  extractMonotonicSegmentsFromModel,
  formatNumCompact,
  IntersectionMode,
  MonotonicSegment,
  SummaryIntervalCase,
  transformAbsInner,
  transformAbsOuter,
} from '../engine/intersection_engine';
import { SvgThemeMode } from '../engine/m13_svg_renderer';
import { MathematicalDataModel } from '../engine/types';
import { ResolvedLocale } from '../i18n';

interface IntersectionOverlayLabProps {
  model: MathematicalDataModel;
  svgTheme: SvgThemeMode;
  locale: ResolvedLocale;
}

export function IntersectionOverlayLab({ model, svgTheme, locale }: IntersectionOverlayLabProps) {
  const isEn = locale === 'en';

  const [mode, setMode] = useState<IntersectionMode>('direct_m');
  const [gExprInput, setGExprInput] = useState<string>('m^2 - 2*m');
  const [uExprInput, setUExprInput] = useState<string>('x^2 - 2*x');
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [snappedLabel, setSnappedLabel] = useState<string | null>(null);
  const [copiedTable, setCopiedTable] = useState<boolean>(false);

  // Base monotonic segments extracted directly from the analyzed MathematicalDataModel
  const baseSegments: MonotonicSegment[] = useMemo(
    () => extractMonotonicSegmentsFromModel(model),
    [model]
  );

  const exactF0 = useMemo(() => evaluateExactFAtZero(model), [model]);

  const compiledG = useMemo(() => compileParametricExpression(gExprInput), [gExprInput]);
  const compiledU = useMemo(
    () => (mode === 'composite_u_x' ? buildCompositeRulesFromInnerExpr(uExprInput, locale) : null),
    [mode, uExprInput, locale]
  );

  // Active transformed segments for current IntersectionMode
  const activeSegments: MonotonicSegment[] = useMemo(() => {
    if (mode === 'abs_outer_f') {
      return transformAbsOuter(baseSegments, locale);
    }
    if (mode === 'abs_inner_x') {
      return transformAbsInner(baseSegments, exactF0, locale);
    }
    if (mode === 'composite_u_x') {
      if (compiledU && compiledU.ok && compiledU.rules.length > 0) {
        return buildCompositeSegments(baseSegments, compiledU.rules, locale);
      }
      return [];
    }
    return baseSegments;
  }, [mode, baseSegments, exactF0, compiledU, locale]);

  // Compute safe default initial m and slider bounds from active anchors
  const sliderRange = useMemo(() => {
    if (mode === 'param_expr_gm') {
      return { min: -8, max: 8, step: 0.05 };
    }
    const vals: number[] = [];
    for (const s of activeSegments) {
      if (!s.inDomain) continue;
      if (typeof s.yStart === 'number' && Number.isFinite(s.yStart)) vals.push(s.yStart);
      if (typeof s.yEnd === 'number' && Number.isFinite(s.yEnd)) vals.push(s.yEnd);
    }
    if (vals.length === 0) return { min: -10, max: 10, step: 0.1 };
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = Math.max(2, (hi - lo) * 0.4);
    const min = mode === 'abs_outer_f' ? Math.min(-1.5, lo - 1.5) : lo - pad;
    const max = hi + pad;
    const step = Math.max(0.01, Number(((max - min) / 250).toFixed(3)));
    return { min: Number(min.toFixed(2)), max: Number(max.toFixed(2)), step };
  }, [activeSegments, mode]);

  const [mValue, setMValue] = useState<number>(1);

  // Clamp or keep mValue finite
  const effectiveM = Number.isFinite(mValue) ? mValue : 0;

  // Evaluate intersection
  const evaluation = useMemo(() => {
    if (mode === 'param_expr_gm') {
      if (!compiledG.ok || !compiledG.fn) {
        return evaluateIntersection(NaN, activeSegments, {
          mode,
          mValue: effectiveM,
          locale,
          gExprInvalidReason: isEn
            ? `Invalid expression g(m): ${compiledG.error ?? 'syntax error'}`
            : `Biểu thức g(m) không hợp lệ: ${compiledG.error ?? 'lỗi cú pháp'}`,
        });
      }
      const gVal = compiledG.fn(effectiveM);
      if (!Number.isFinite(gVal)) {
        return evaluateIntersection(NaN, activeSegments, {
          mode,
          mValue: effectiveM,
          locale,
          gExprInvalidReason: isEn
            ? `g(m) is undefined or infinite at m = ${formatNumCompact(effectiveM, locale)} -> 0 roots.`
            : `g(m) không xác định hoặc tiến ra vô cực tại m = ${formatNumCompact(effectiveM, locale)} -> 0 nghiệm.`,
        });
      }
      return evaluateIntersection(gVal, activeSegments, { mode, mValue: effectiveM, locale });
    }
    return evaluateIntersection(effectiveM, activeSegments, { mode, mValue: effectiveM, locale });
  }, [mode, compiledG, activeSegments, effectiveM, locale, isEn]);

  // Summary cases table
  const summaryCases: SummaryIntervalCase[] = useMemo(() => {
    if (mode === 'param_expr_gm') {
      if (!compiledG.ok || !compiledG.fn) return [];
      return buildSummaryCases(activeSegments, mode, compiledG.fn, locale);
    }
    return buildSummaryCases(activeSegments, mode, undefined, locale);
  }, [activeSegments, mode, compiledG, locale]);

  // Build visual SVG scene + CoordinateMapper
  const scene = useMemo(() => {
    const titleLabel =
      mode === 'abs_outer_f'
        ? isEn
          ? 'Transformed table: y = |f(x)|'
          : 'BBT biến đổi: y = |f(x)|'
        : mode === 'abs_inner_x'
          ? isEn
            ? 'Symmetric table: y = f(|x|)'
            : 'BBT đối xứng trục tung: y = f(|x|)'
          : mode === 'composite_u_x'
            ? isEn
              ? `Composite table (axis-stitching): f(${uExprInput})`
              : `BBT ghép trục: f(${uExprInput})`
            : undefined;
    return buildInteractiveTableScene(activeSegments, evaluation, {
      mode,
      theme: svgTheme,
      locale,
      titleLabel,
    });
  }, [activeSegments, evaluation, mode, svgTheme, locale, isEn, uExprInput]);

  // Pointer dragging controller on SVG canvas
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  const updateMFromClientY = useCallback(
    (clientY: number) => {
      const svg = overlaySvgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.height <= 0) return;

      const svgY = ((clientY - rect.top) / rect.height) * scene.height;
      const clampedY = Math.max(scene.plotTopY + 4, Math.min(scene.plotBottomY - 4, svgY));

      let targetCut: number;
      if (snapEnabled) {
        const snap = scene.mapper.findSnapAnchor(clampedY, 8);
        if (snap) {
          targetCut = snap.value;
          setSnappedLabel(snap.label);
        } else {
          targetCut = scene.mapper.visualYToValue(clampedY);
          setSnappedLabel(null);
        }
      } else {
        targetCut = scene.mapper.visualYToValue(clampedY);
        setSnappedLabel(null);
      }

      if (mode === 'param_expr_gm' && compiledG.ok && compiledG.fn) {
        // Find closest m near effectiveM solving g(m) ≈ targetCut
        const fn = compiledG.fn;
        let bestM = effectiveM;
        let bestErr = Infinity;
        for (let mProbe = sliderRange.min; mProbe <= sliderRange.max; mProbe += 0.1) {
          const val = fn(mProbe);
          if (!Number.isFinite(val)) continue;
          const err = Math.abs(val - targetCut) + Math.abs(mProbe - effectiveM) * 0.02;
          if (err < bestErr) {
            bestErr = err;
            bestM = mProbe;
          }
        }
        setMValue(Number(bestM.toFixed(3)));
      } else {
        setMValue(Number(targetCut.toFixed(4)));
      }
    },
    [scene, snapEnabled, mode, compiledG, effectiveM, sliderRange]
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = overlaySvgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const svgY = ((e.clientY - rect.top) / rect.height) * scene.height;
    // Allow dragging anywhere inside the f(x) plot row
    if (svgY >= scene.yRowF0 - 10 && svgY <= scene.yRowF0 + scene.rowFH + 10) {
      draggingRef.current = true;
      svg.setPointerCapture(e.pointerId);
      updateMFromClientY(e.clientY);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    updateMFromClientY(e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      overlaySvgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const isCaseActive = (c: SummaryIntervalCase): boolean => {
    if (c.type === 'point') {
      return typeof c.minBound === 'number' && Math.abs(effectiveM - c.minBound) < 1e-4;
    }
    const loOk =
      c.minBound === '-Inf' ? true : typeof c.minBound === 'number' && effectiveM > c.minBound + 1e-4;
    const hiOk =
      c.maxBound === '+Inf' ? true : typeof c.maxBound === 'number' && effectiveM < c.maxBound - 1e-4;
    return loOk && hiOk;
  };

  const snapPointCases = useMemo(
    () => summaryCases.filter((c) => c.type === 'point' && Number.isFinite(c.sampleM)),
    [summaryCases]
  );

  const studyDomainBadge = model.effectiveDomainDescription?.unicode ?? model.effectiveRangeLabel;
  const functionRangeBadge = model.functionRangeDescription?.unicode;

  const handleCopyDiscussion = useCallback(() => {
    const modeTitle =
      mode === 'param_expr_gm'
        ? `f(x) = ${gExprInput}`
        : mode === 'abs_outer_f'
          ? '|f(x)| = m'
          : mode === 'abs_inner_x'
            ? 'f(|x|) = m'
            : mode === 'composite_u_x'
              ? `f(${uExprInput}) = m`
              : 'f(x) = m';
    const headerLines = [
      `${model.unicodeFormula}  [${modeTitle}]`,
      `${isEn ? 'Effective study domain' : 'Miền khảo sát thực tế'}: ${studyDomainBadge}`,
      ...(functionRangeBadge
        ? [`${isEn ? 'Image range f(D)' : 'Tập giá trị'}: ${functionRangeBadge}`]
        : []),
      '------------------------------------------------------------',
      ...summaryCases.map(
        (c) => `${c.label}  =>  ${c.rootCount === 'Inf' ? '∞' : c.rootCount} (${c.summaryText})`
      ),
    ];
    const txt = headerLines.join('\n');
    try {
      navigator.clipboard?.writeText(txt);
      setCopiedTable(true);
      setTimeout(() => setCopiedTable(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }, [model.unicodeFormula, mode, gExprInput, uExprInput, isEn, studyDomainBadge, functionRangeBadge, summaryCases]);

  const modeButtons: Array<{ id: IntersectionMode; label: string }> = [
    { id: 'direct_m', label: 'f(x) = m' },
    { id: 'param_expr_gm', label: 'f(x) = g(m)' },
    { id: 'abs_outer_f', label: '|f(x)| = m' },
    { id: 'abs_inner_x', label: 'f(|x|) = m' },
    { id: 'composite_u_x', label: 'f(u(x)) = m' },
  ];

  return (
    <div className="space-y-4">
      {/* Control Strip */}
      <div className="border-b border-slate-800 bg-slate-950/60 px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Mode selector */}
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-slate-950 p-0.5">
            {modeButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setMode(btn.id)}
                className={`rounded px-2.5 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === btn.id
                    ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          {/* Snap & Reset controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSnapEnabled((s) => !s)}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                snapEnabled
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
              title={
                isEn
                  ? 'Snap horizontal cut line to local extrema & boundary values'
                  : 'Hút tự động vào các mốc cực trị & giá trị biên'
              }
            >
              <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Snap Extrema' : 'Bắt dính cực trị'}
            </button>

            <button
              type="button"
              onClick={() => {
                setMValue(
                  summaryCases.length > 0
                    ? summaryCases[Math.floor(summaryCases.length / 2)].sampleM
                    : 0
                );
                setSnappedLabel(null);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Center m' : 'Đưa m về giữa'}
            </button>
          </div>
        </div>

        {/* Conditional secondary inputs for g(m) and u(x) */}
        {mode === 'param_expr_gm' && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="font-mono text-xs text-orange-300 whitespace-nowrap">g(m) =</span>
            <input
              type="text"
              value={gExprInput}
              onChange={(e) => setGExprInput(e.target.value)}
              placeholder="m^2 - 2*m"
              className="min-w-[180px] flex-1 bg-slate-950 rounded border border-slate-700 px-2.5 py-1 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {['m^2 - 2*m', 'm^2', '2*m + 1', 'm^3 - 3*m', 'sqrt(m + 1)', 'log(m)'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setGExprInput(ex)}
                  className="rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-orange-400/50 hover:text-white"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {mode === 'composite_u_x' && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="font-mono text-xs text-cyan-300 whitespace-nowrap">t = u(x) =</span>
            <input
              type="text"
              value={uExprInput}
              onChange={(e) => setUExprInput(e.target.value)}
              placeholder="x^2 - 2*x"
              className="min-w-[180px] flex-1 bg-slate-950 rounded border border-slate-700 px-2.5 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {['x^2 - 2*x', 'sin(x)', 'cos(x)', '|x| - 1', 'x^2'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setUExprInput(ex)}
                  className="rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-white"
                >
                  {ex}
                </button>
              ))}
            </div>
            {compiledU && !compiledU.ok && (
              <span className="text-xs text-rose-400">{compiledU.error}</span>
            )}
          </div>
        )}

        {/* Slider & exact m numeric input */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap">
            <SlidersHorizontal className="h-3.5 w-3.5 text-orange-400" aria-hidden="true" />
            <span className="font-mono">m =</span>
            <input
              type="number"
              step={sliderRange.step}
              value={Number.isFinite(mValue) ? mValue : 0}
              onChange={(e) => {
                const parsed = parseFloat(e.target.value);
                if (!Number.isNaN(parsed)) {
                  setMValue(parsed);
                  setSnappedLabel(null);
                }
              }}
              className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-orange-200 tabular-nums focus:border-orange-400 focus:outline-none"
            />
          </div>

          <input
            type="range"
            min={sliderRange.min}
            max={sliderRange.max}
            step={sliderRange.step}
            value={Math.max(sliderRange.min, Math.min(sliderRange.max, effectiveM))}
            onChange={(e) => {
              setMValue(parseFloat(e.target.value));
              setSnappedLabel(null);
            }}
            className="flex-1 min-w-[160px] accent-orange-500 cursor-pointer"
            aria-label={isEn ? 'Parameter m slider' : 'Thanh trượt tham số m'}
          />

          <div className="font-mono text-xs font-semibold text-orange-300 whitespace-nowrap tabular-nums">
            {evaluation.rootCount === 'Inf'
              ? isEn
                ? '∞ roots'
                : 'Vô số nghiệm'
              : isEn
                ? `${evaluation.rootCount} root${evaluation.rootCount === 1 ? '' : 's'}`
                : `${evaluation.rootCount} nghiệm`}
            {snappedLabel ? ` · Snap: ${snappedLabel}` : ''}
          </div>
        </div>

        {/* Active study interval, Range & quick threshold snaps */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-slate-400">
            <span>
              {isEn ? 'Study domain:' : 'Miền xét:'}{' '}
              <span className="text-cyan-200">{studyDomainBadge}</span>
            </span>
            {functionRangeBadge && (
              <span>
                {isEn ? 'Range f(D):' : 'Tập giá trị:'}{' '}
                <span className="text-emerald-200">{functionRangeBadge}</span>
              </span>
            )}
          </div>

          {snapPointCases.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-slate-500 mr-1">
                {isEn ? 'Snap m:' : 'Bắt dính m:'}
              </span>
              {snapPointCases.slice(0, 8).map((c) => {
                const active = isCaseActive(c);
                const lbl = c.displayValue ?? formatNumCompact(c.sampleM, locale);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setMValue(c.sampleM);
                      setSnappedLabel(lbl);
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                      active
                        ? 'border-orange-400 bg-orange-500/20 text-orange-200'
                        : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-cyan-500/50 hover:text-white'
                    }`}
                    title={c.label}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Live explanation */}
        <div className="text-xs text-slate-300 font-mono">
          {evaluation.explanation}
        </div>
      </div>

      {/* Interactive SVG Stage: Base Table + Draggable Horizontal Cut Overlay */}
      <div className="overflow-x-auto px-4">
        <div
          className="relative mx-auto select-none"
          style={{ width: `${scene.width}px` }}
        >
          <div
            className={`overflow-hidden rounded border [&_svg]:w-full [&_svg]:h-auto [&_svg]:block ${
              svgTheme === 'dark' ? 'border-slate-800 bg-[#090d16]' : 'border-slate-200 bg-white'
            }`}
            dangerouslySetInnerHTML={{ __html: scene.baseSvgString }}
          />

          {/* Interactive SVG Overlay */}
          <svg
            ref={overlaySvgRef}
            viewBox={`0 0 ${scene.width} ${scene.height}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute inset-0 h-full w-full touch-none cursor-ns-resize"
            role="application"
            aria-label={
              isEn
                ? 'Draggable horizontal line y = m'
                : 'Đường cắt ngang tương tác y = m (kéo lên xuống)'
            }
          >
            {/* Interactive region hint */}
            <rect
              x={scene.gridLeftX}
              y={scene.yRowF0}
              width={scene.gridRightX - scene.gridLeftX}
              height={scene.rowFH}
              fill="transparent"
            />

            {/* Vertical dashed projection lines & intersection dots */}
            {scene.hitVisuals.map((hv, idx) => (
              <g key={idx}>
                <line
                  x1={hv.hitX}
                  y1={hv.hitY}
                  x2={hv.hitX}
                  y2={hv.xHeaderY}
                  stroke="#38bdf8"
                  strokeWidth="1.35"
                  strokeDasharray="4 3"
                  opacity="0.88"
                />
                {/* Tangent ring if touching extremum / vertex */}
                {hv.isTangent && (
                  <circle
                    cx={hv.hitX}
                    cy={hv.hitY}
                    r="8.5"
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth="1.6"
                  />
                )}
                <circle
                  cx={hv.hitX}
                  cy={hv.hitY}
                  r="5"
                  fill={hv.isTangent ? '#fbbf24' : '#f97316'}
                  stroke="#ffffff"
                  strokeWidth="1.6"
                />
                <rect
                  x={hv.hitX - 16}
                  y={scene.yRowX0 + scene.rowXH - 16}
                  width="32"
                  height="14"
                  rx="3"
                  fill="#0f172a"
                  stroke="#38bdf8"
                  strokeWidth="0.9"
                />
                <text
                  x={hv.hitX}
                  y={scene.yRowX0 + scene.rowXH - 9}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#7dd3fc"
                  fontFamily="'IBM Plex Mono', monospace"
                  fontSize="9.5"
                  fontWeight="700"
                >
                  x{idx + 1}
                </text>
              </g>
            ))}

            {/* Horizontal dashed line y = m */}
            {Number.isFinite(evaluation.cutLevel) && (
              <g>
                <line
                  x1={scene.gridLeftX}
                  y1={scene.lineY}
                  x2={scene.gridRightX}
                  y2={scene.lineY}
                  stroke="#f97316"
                  strokeWidth="2.1"
                  strokeDasharray="7 4"
                />
                {/* Left drag handle */}
                <circle
                  cx={scene.gridLeftX}
                  cy={scene.lineY}
                  r="6"
                  fill="#f97316"
                  stroke="#ffffff"
                  strokeWidth="1.6"
                />
                {/* Right value tag handle */}
                <rect
                  x={Math.max(scene.gridLeftX + 12, scene.gridRightX - 96)}
                  y={scene.lineY - 12}
                  width="92"
                  height="22"
                  rx="4"
                  fill="#ea580c"
                  stroke="#fed7aa"
                  strokeWidth="1"
                />
                <text
                  x={Math.max(scene.gridLeftX + 58, scene.gridRightX - 50)}
                  y={scene.lineY - 1}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#ffffff"
                  fontFamily="'IBM Plex Mono', monospace"
                  fontSize="11"
                  fontWeight="700"
                >
                  y = {formatNumCompact(evaluation.cutLevel, locale)}
                </text>
              </g>
            )}
          </svg>
        </div>
        <p className="mt-2 text-center text-[11px] text-slate-400">
          {isEn
            ? 'Drag the dashed orange line vertically across the f(x) region or click any row below to inspect exact root counts.'
            : 'Kéo trực tiếp đường đứt nét màu cam lên/xuống trong dòng f(x) hoặc bấm vào một dòng bên dưới để nhảy tới giá trị m tương ứng.'}
        </p>
      </div>

      {/* Automated Parameter Summary Table */}
      <div className="px-4 pb-4">
        <div className="rounded-md border border-slate-800 bg-slate-950/70 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-3.5 py-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Compass className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              <span>
                {isEn
                  ? 'Automated Parameter Discussion Table (by m)'
                  : 'Bảng tổng hợp biện luận số nghiệm theo tham số m'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline text-[11px] text-slate-400">
                {isEn ? 'Click a row to jump line y' : 'Nhấp vào dòng để nhảy đường cắt'}
              </span>
              <button
                type="button"
                onClick={handleCopyDiscussion}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white whitespace-nowrap"
              >
                {copiedTable ? (
                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3 text-slate-400" aria-hidden="true" />
                )}
                {copiedTable ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-slate-900/40">
                <tr>
                  <th className="px-3.5 py-2 font-medium">
                    {isEn ? 'Parameter condition' : 'Điều kiện tham số m'}
                  </th>
                  <th className="px-3.5 py-2 font-medium">
                    {isEn ? 'Root count' : 'Số nghiệm'}
                  </th>
                  <th className="px-3.5 py-2 font-medium">
                    {isEn ? 'Root nature & tangency' : 'Tính chất nghiệm'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {summaryCases.map((c) => {
                  const active = isCaseActive(c);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => {
                        setMValue(c.sampleM);
                        setSnappedLabel(
                          c.type === 'point'
                            ? (c.displayValue ?? formatNumCompact(c.sampleM, locale))
                            : null
                        );
                      }}
                      className={`cursor-pointer transition-colors ${
                        active
                          ? 'bg-orange-500/15 text-orange-100'
                          : 'text-slate-300 hover:bg-slate-900/70'
                      }`}
                    >
                      <td className="px-3.5 py-2 font-mono whitespace-nowrap">{c.label}</td>
                      <td className="px-3.5 py-2 font-mono font-semibold tabular-nums whitespace-nowrap">
                        {c.rootCount === 'Inf' ? '∞' : c.rootCount}
                      </td>
                      <td className="px-3.5 py-2 text-slate-300">{c.summaryText}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
