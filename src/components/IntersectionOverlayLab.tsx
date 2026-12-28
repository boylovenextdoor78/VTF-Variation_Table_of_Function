import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Magnet,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { buildInteractiveTableScene } from '../engine/coordinate_mapper';
import {
  buildCompositeRulesFromInnerExpr,
  buildCompositeSegments,
  compileParametricExpression,
  evaluateExactFAtZero,
  evaluateIntersection,
  extractMonotonicSegmentsFromModel,
  formatNumCompact,
  IntersectionMode,
  MonotonicSegment,
  transformAbsInner,
  transformAbsOuter,
} from '../engine/intersection_engine';
import {
  ADVANCED_INTERSECTION_CASES,
  AdvancedCaseId,
  AdvancedDiscussionRow,
  solveAdvancedCaseAD,
} from '../engine/intersection_groups_ad';
import {
  AllIntersectionGroupId,
  AnyCaseId,
  EXTENDED_INTERSECTION_CASES,
  ExtendedSolveResult,
  IneqOp,
  IneqQuantifier,
  isExtendedCaseId,
  RootScope,
  solveExtendedCaseEJ,
  TangentMode,
} from '../engine/intersection_groups_ej';
import { SvgThemeMode } from '../engine/m13_svg_renderer';
import { MathematicalDataModel } from '../engine/types';
import { ResolvedLocale } from '../i18n';
import { TransformedOverlayPlot } from './TransformedOverlayPlot';

interface IntersectionOverlayLabProps {
  model: MathematicalDataModel;
  svgTheme: SvgThemeMode;
  locale: ResolvedLocale;
}

interface UnifiedCaseMeta {
  id: AnyCaseId;
  group: AllIntersectionGroupId;
  formula: string;
  labelVi: string;
  labelEn: string;
  keywords: string;
  supportsTableDrag?: boolean;
  needsG?: boolean;
  needsU?: boolean;
  needsA?: boolean;
  needsB?: boolean;
  needsQuad?: boolean;
  needsN?: boolean;
  needsX0?: boolean;
  needsY0?: boolean;
  needsH?: boolean;
  needsTangentMode?: boolean;
  needsIsolateAB?: boolean;
  needsInterval?: boolean;
  needsRootScope?: boolean;
  needsIneq?: boolean;
}

const ALL_CASES: UnifiedCaseMeta[] = [
  ...ADVANCED_INTERSECTION_CASES,
  ...EXTENDED_INTERSECTION_CASES,
];

const ALL_GROUPS: AllIntersectionGroupId[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

const GROUP_LABELS: Record<AllIntersectionGroupId, { vi: string; en: string }> = {
  A: { vi: 'Nhóm A · Đường ngang & tham số', en: 'Group A · Horizontal & parametric' },
  B: { vi: 'Nhóm B · Trị tuyệt đối & tịnh tiến', en: 'Group B · Absolute value & shift' },
  C: { vi: 'Nhóm C · Hàm hợp & ghép trục', en: 'Group C · Composite functions' },
  D: { vi: 'Nhóm D · Bậc 2 theo f & f(u)=f(m)', en: 'Group D · Quadratic in f & f(u)=f(m)' },
  E: { vi: 'Nhóm E · Đường thẳng & tiếp tuyến', en: 'Group E · Lines & tangents' },
  F: { vi: 'Nhóm F · Cô lập tham số m = φ(x)', en: 'Group F · Parameter isolation' },
  G: { vi: 'Nhóm G · Đếm nghiệm trên [a; b]', en: 'Group G · Root count on [a, b]' },
  H: { vi: 'Nhóm H · Đúng k nghiệm / dấu / khoảng', en: 'Group H · Exact k / sign / interval' },
  I: { vi: 'Nhóm I · Bất phương trình chứa m', en: 'Group I · Parameter inequalities' },
  J: { vi: 'Nhóm J · Số cực trị |f(x)+m|, f(|x|)+m', en: 'Group J · Extrema count' },
};

const LEGACY_MODE_MAP: Partial<Record<AdvancedCaseId, IntersectionMode>> = {
  A_fm: 'direct_m',
  A_fgm: 'param_expr_gm',
  B_abs_fx: 'abs_outer_f',
  B_f_abs_x: 'abs_inner_x',
  C_fu_gm: 'composite_u_x',
};

const G_PRESETS = ['m^2 - 2*m', 'm^2', '2*m + 1', 'm^3 - 3*m', 'sqrt(m + 1)', 'log(m)'];
const U_PRESETS = ['x^2 - 2', 'x^2 - 2*x', '|x| - 1', 'sqrt(x + 2)', 'sin(x)', 'cos(x)', 'exp(x)', 'ln(x)'];
const H_PRESETS = ['x', 'x^2', '2*x - 1', 'sin(x)'];

export function IntersectionOverlayLab({ model, svgTheme, locale }: IntersectionOverlayLabProps) {
  const isEn = locale === 'en';

  const [caseId, setCaseId] = useState<AnyCaseId>('A_fm');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectorOpen, setSelectorOpen] = useState<boolean>(true);
  const [traceOpen, setTraceOpen] = useState<boolean>(false);

  // Group A–D inputs
  const [gExprInput, setGExprInput] = useState<string>('m^2 - 2*m');
  const [uExprInput, setUExprInput] = useState<string>('x^2 - 2');
  const [aVal, setAVal] = useState<number>(1);
  const [bVal, setBVal] = useState<number>(0);
  const [quadAExpr, setQuadAExpr] = useState<string>('1');
  const [quadBExpr, setQuadBExpr] = useState<string>('-1');
  const [quadCExpr, setQuadCExpr] = useState<string>('-2');

  // Group E–J inputs
  const [nVal, setNVal] = useState<number>(0);
  const [x0Val, setX0Val] = useState<number>(1);
  const [y0Val, setY0Val] = useState<number>(0);
  const [hExprInput, setHExprInput] = useState<string>('x');
  const [tangentMode, setTangentMode] = useState<TangentMode>('at_x0');
  const [isolateAExpr, setIsolateAExpr] = useState<string>('x^3 - 3*x');
  const [isolateBExpr, setIsolateBExpr] = useState<string>('-x');
  const [intervalA, setIntervalA] = useState<number>(-2);
  const [intervalB, setIntervalB] = useState<number>(2);
  const [rootScope, setRootScope] = useState<RootScope>('pos');
  const [ineqOp, setIneqOp] = useState<IneqOp>('>=');
  const [ineqQuantifier, setIneqQuantifier] = useState<IneqQuantifier>('forall');

  const [exactKFilter, setExactKFilter] = useState<string>('');
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [snappedLabel, setSnappedLabel] = useState<string | null>(null);
  const [copiedTable, setCopiedTable] = useState<boolean>(false);
  const [manualCopyText, setManualCopyText] = useState<string | null>(null);
  const [mValue, setMValue] = useState<number>(0);
  const [mValueDec, setMValueDec] = useState<string | null>(null);

  const activeMeta = useMemo(
    () => ALL_CASES.find((c) => c.id === caseId) ?? ALL_CASES[0],
    [caseId]
  );

  // Filter grouped cases by search query
  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ALL_GROUPS.map((gid) => ({
      group: gid,
      items: ALL_CASES.filter((c) => {
        if (c.group !== gid) return false;
        if (!q) return true;
        return (
          c.group.toLowerCase().includes(q) ||
          c.formula.toLowerCase().includes(q) ||
          c.labelVi.toLowerCase().includes(q) ||
          c.labelEn.toLowerCase().includes(q) ||
          c.keywords.toLowerCase().includes(q)
        );
      }),
    })).filter((g) => g.items.length > 0);
  }, [searchQuery]);

  const effectiveM = Number.isFinite(mValue) ? mValue : 0;

  const fullParams = useMemo(
    () => ({
      mValue: effectiveM,
      mValueDec: mValueDec ?? undefined,
      aVal,
      bVal,
      gExpr: gExprInput,
      uExpr: uExprInput,
      quadAExpr,
      quadBExpr,
      quadCExpr,
      nVal,
      x0Val,
      y0Val,
      hExpr: hExprInput,
      tangentMode,
      isolateAExpr,
      isolateBExpr,
      intervalA,
      intervalB,
      rootScope,
      ineqOp,
      ineqQuantifier,
    }),
    [
      effectiveM,
      mValueDec,
      aVal,
      bVal,
      gExprInput,
      uExprInput,
      quadAExpr,
      quadBExpr,
      quadCExpr,
      nVal,
      x0Val,
      y0Val,
      hExprInput,
      tangentMode,
      isolateAExpr,
      isolateBExpr,
      intervalA,
      intervalB,
      rootScope,
      ineqOp,
      ineqQuantifier,
    ]
  );

  // Live 25-digit solver for current m (skips discussion rebuild on slider ticks)
  const advResult: ExtendedSolveResult = useMemo(() => {
    if (isExtendedCaseId(caseId)) {
      return solveExtendedCaseEJ(model, caseId, fullParams, locale, { skipDiscussion: true });
    }
    return solveAdvancedCaseAD(model, caseId, fullParams, locale, { skipDiscussion: true });
  }, [model, caseId, fullParams, locale]);

  // Discussion table memoized independently of mValue so dragging is smooth
  const discussionRows: AdvancedDiscussionRow[] = useMemo(() => {
    const pZero = { ...fullParams, mValue: 0 };
    if (isExtendedCaseId(caseId)) {
      return solveExtendedCaseEJ(model, caseId, pZero, locale, { skipDiscussion: false }).discussion;
    }
    return solveAdvancedCaseAD(model, caseId, pZero, locale, { skipDiscussion: false }).discussion;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    model,
    caseId,
    aVal,
    bVal,
    gExprInput,
    uExprInput,
    quadAExpr,
    quadBExpr,
    quadCExpr,
    nVal,
    x0Val,
    y0Val,
    hExprInput,
    tangentMode,
    isolateAExpr,
    isolateBExpr,
    intervalA,
    intervalB,
    rootScope,
    ineqOp,
    ineqQuantifier,
    locale,
  ]);

  // Legacy table-drag scene strictly when active case supports variation-table dragging
  const legacyMode: IntersectionMode | null = !isExtendedCaseId(caseId)
    ? (LEGACY_MODE_MAP[caseId] ?? null)
    : null;
  const baseSegments: MonotonicSegment[] = useMemo(
    () => (legacyMode ? extractMonotonicSegmentsFromModel(model) : []),
    [model, legacyMode]
  );
  const exactF0 = useMemo(() => (legacyMode ? evaluateExactFAtZero(model) : undefined), [model, legacyMode]);
  const compiledG = useMemo(() => compileParametricExpression(gExprInput), [gExprInput]);
  const compiledU = useMemo(
    () => (legacyMode === 'composite_u_x' ? buildCompositeRulesFromInnerExpr(uExprInput, locale) : null),
    [legacyMode, uExprInput, locale]
  );

  const activeSegments: MonotonicSegment[] = useMemo(() => {
    if (!legacyMode) return [];
    if (legacyMode === 'abs_outer_f') return transformAbsOuter(baseSegments, locale);
    if (legacyMode === 'abs_inner_x') return transformAbsInner(baseSegments, exactF0 ?? undefined, locale);
    if (legacyMode === 'composite_u_x') {
      if (compiledU && compiledU.ok && compiledU.rules.length > 0) {
        return buildCompositeSegments(baseSegments, compiledU.rules, locale);
      }
      return [];
    }
    return baseSegments;
  }, [legacyMode, baseSegments, exactF0, compiledU, locale]);

  const sliderRange = useMemo(() => {
    if (
      caseId === 'A_fgm' ||
      caseId === 'A_afbg' ||
      caseId === 'D_quad_f' ||
      caseId === 'D_fu_fm' ||
      caseId === 'E_line_mx_n' ||
      caseId === 'E_line_pivot' ||
      caseId === 'E_tangent' ||
      caseId === 'F_isolate'
    ) {
      return { min: -10, max: 10, step: 0.05 };
    }
    const vals: number[] = [];
    for (const r of discussionRows) {
      if (r.type === 'point' && Number.isFinite(r.sampleM)) vals.push(r.sampleM);
    }
    for (const s of activeSegments) {
      if (!s.inDomain) continue;
      if (typeof s.yStart === 'number' && Number.isFinite(s.yStart)) vals.push(s.yStart);
      if (typeof s.yEnd === 'number' && Number.isFinite(s.yEnd)) vals.push(s.yEnd);
    }
    if (vals.length === 0) return { min: -8, max: 8, step: 0.05 };
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = Math.max(2, (hi - lo) * 0.45);
    const isNonNegCase =
      caseId === 'B_abs_fx' ||
      caseId === 'B_abs_f_abs_x' ||
      caseId === 'B_abs_fx_plus_a' ||
      caseId === 'C_abs_fu';
    const min = isNonNegCase ? Math.min(-1.5, lo - 1.5) : lo - pad;
    const max = hi + pad;
    const step = Math.max(0.01, Number(((max - min) / 260).toFixed(3)));
    return { min: Number(min.toFixed(2)), max: Number(max.toFixed(2)), step };
  }, [caseId, discussionRows, activeSegments]);

  const legacyEvaluation = useMemo(() => {
    if (!legacyMode) return null;
    if (legacyMode === 'param_expr_gm') {
      if (!compiledG.ok || !compiledG.fn) {
        return evaluateIntersection(NaN, activeSegments, {
          mode: legacyMode,
          mValue: effectiveM,
          locale,
          gExprInvalidReason: isEn
            ? `Invalid g(m): ${compiledG.error ?? 'syntax error'}`
            : `Biểu thức g(m) không hợp lệ: ${compiledG.error ?? 'lỗi cú pháp'}`,
        });
      }
      const gVal = compiledG.fn(effectiveM);
      if (!Number.isFinite(gVal)) {
        return evaluateIntersection(NaN, activeSegments, {
          mode: legacyMode,
          mValue: effectiveM,
          locale,
          gExprInvalidReason: isEn
            ? `g(m) undefined at m = ${formatNumCompact(effectiveM, locale)}`
            : `g(m) không xác định tại m = ${formatNumCompact(effectiveM, locale)}`,
        });
      }
      return evaluateIntersection(gVal, activeSegments, { mode: legacyMode, mValue: effectiveM, locale });
    }
    return evaluateIntersection(effectiveM, activeSegments, { mode: legacyMode, mValue: effectiveM, locale });
  }, [legacyMode, compiledG, activeSegments, effectiveM, locale, isEn]);

  const scene = useMemo(() => {
    if (!legacyMode || !legacyEvaluation) return null;
    const titleLabel =
      legacyMode === 'abs_outer_f'
        ? isEn
          ? 'Transformed table: y = |f(x)|'
          : 'BBT biến đổi: y = |f(x)|'
        : legacyMode === 'abs_inner_x'
          ? isEn
            ? 'Symmetric table: y = f(|x|)'
            : 'BBT đối xứng trục tung: y = f(|x|)'
          : legacyMode === 'composite_u_x'
            ? isEn
              ? `Composite table (axis-stitching): f(${uExprInput})`
              : `BBT ghép trục: f(${uExprInput})`
            : undefined;
    return buildInteractiveTableScene(activeSegments, legacyEvaluation, {
      mode: legacyMode,
      theme: svgTheme,
      locale,
      titleLabel,
    });
  }, [legacyMode, legacyEvaluation, activeSegments, svgTheme, locale, isEn, uExprInput]);

  // Pointer dragging controller on legacy variation-table SVG
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  const updateMFromClientY = useCallback(
    (clientY: number) => {
      const svg = overlaySvgRef.current;
      if (!svg || !scene || !legacyMode) return;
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

      if (legacyMode === 'param_expr_gm' && compiledG.ok && compiledG.fn) {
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
        setMValue(Number(bestM.toPrecision(12)));
        setMValueDec(null);
      } else {
        setMValue(Number(targetCut.toPrecision(12)));
        setMValueDec(null);
      }
    },
    [scene, snapEnabled, legacyMode, compiledG, effectiveM, sliderRange]
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = overlaySvgRef.current;
    if (!svg || !scene) return;
    const rect = svg.getBoundingClientRect();
    const svgY = ((e.clientY - rect.top) / rect.height) * scene.height;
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
      // Ignore release errors
    }
  };

  const isRowActive = (c: AdvancedDiscussionRow): boolean => {
    if (c.type === 'point') {
      return typeof c.minBound === 'number' && Math.abs(effectiveM - c.minBound) < 1e-4;
    }
    const loOk =
      c.minBound === '-Inf' ? true : typeof c.minBound === 'number' && effectiveM > c.minBound + 1e-4;
    const hiOk =
      c.maxBound === '+Inf' ? true : typeof c.maxBound === 'number' && effectiveM < c.maxBound - 1e-4;
    return loOk && hiOk;
  };

  const kFilterParsed = useMemo(() => {
    const t = exactKFilter.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 ? n : null;
  }, [exactKFilter]);

  const snapPointCases = useMemo(
    () => discussionRows.filter((c) => c.type === 'point' && Number.isFinite(c.sampleM)),
    [discussionRows]
  );

  const studyDomainBadge = model.effectiveDomainDescription?.unicode ?? model.effectiveRangeLabel;
  const functionRangeBadge = model.functionRangeDescription?.unicode;

  const handleCopyDiscussion = useCallback(() => {
    const headerLines = [
      `${model.unicodeFormula}  [${activeMeta.formula}]`,
      `${isEn ? 'Effective study domain' : 'Miền khảo sát thực tế'}: ${studyDomainBadge}`,
      ...(functionRangeBadge
        ? [`${isEn ? 'Image range f(D)' : 'Tập giá trị'}: ${functionRangeBadge}`]
        : []),
      '------------------------------------------------------------',
      ...discussionRows.map(
        (c) =>
          `${c.label}  =>  ${
            c.rootCount === 'Inf' ? '∞' : c.rootCount === 'Unsupported' ? 'Chưa hỗ trợ' : c.rootCount
          } (${c.summaryText})`
      ),
    ];
    const txt = headerLines.join('\n');
    const fallback = () => setManualCopyText(txt);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(txt)
        .then(() => {
          setCopiedTable(true);
          setManualCopyText(null);
          setTimeout(() => setCopiedTable(false), 1800);
        })
        .catch(fallback);
    } else {
      fallback();
    }
  }, [model.unicodeFormula, activeMeta.formula, isEn, studyDomainBadge, functionRangeBadge, discussionRows]);

  const rootBadgeText = !advResult.supported || advResult.rootCount === 'Unsupported'
    ? isEn
      ? 'Unsupported'
      : 'Chưa hỗ trợ'
    : advResult.badgeLabel
      ? advResult.badgeLabel
      : advResult.rootCount === 'Inf'
        ? isEn
          ? 'Roots: ∞'
          : 'Số nghiệm: ∞'
        : isEn
          ? `Roots: ${advResult.rootCount}`
          : `Số nghiệm: ${advResult.rootCount}`;

  const isJCase = caseId === 'J_extrema_abs_fx_plus_m' || caseId === 'J_extrema_f_abs_x_plus_m';

  return (
    <div className="space-y-4">
      {/* Top Control Panel */}
      <div className="border-b border-slate-800 bg-slate-950/60 px-4 py-3 space-y-3">
        {/* Grouped Searchable Selector Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSelectorOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded border border-orange-500/40 bg-orange-500/15 px-2.5 py-1.5 text-xs font-medium text-orange-100 hover:bg-orange-500/20"
            >
              <span className="font-mono font-semibold text-orange-300">{activeMeta.group}</span>
              <span className="font-mono truncate max-w-[210px] sm:max-w-none">{activeMeta.formula}</span>
              {selectorOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            <span
              className={`inline-flex items-center rounded border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                !advResult.supported
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                  : caseId === 'I_ineq'
                    ? advResult.rootCount === 1
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                    : 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
              }`}
            >
              {rootBadgeText}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activeMeta.supportsTableDrag && (
              <button
                type="button"
                onClick={() => setSnapEnabled((s) => !s)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  snapEnabled
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Snap' : 'Bắt dính'}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (discussionRows.length > 0) {
                  const midRow = discussionRows[Math.floor(discussionRows.length / 2)];
                  setMValue(midRow.sampleM);
                  setMValueDec(midRow.sampleMDec ?? null);
                } else {
                  setMValue(0);
                  setMValueDec('0');
                }
                setSnappedLabel(null);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Center m' : 'Đưa m về giữa'}
            </button>
          </div>
        </div>

        {/* Grouped searchable menu for ALL Groups A–J */}
        {selectorOpen && (
          <div className="rounded-md border border-slate-800 bg-slate-950 p-2.5 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isEn
                    ? 'Search Groups A–J (abs, composite, tangent, isolate, interval, inequality, extrema...)'
                    : 'Tìm dạng tương giao A–J (trị tuyệt đối, hàm hợp, tiếp tuyến, cô lập, [a;b], BPT, cực trị...)'
                }
                className="w-full rounded border border-slate-700 bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {filteredGroups.length === 0 ? (
              <div className="py-3 text-center text-xs text-slate-400">
                {isEn ? 'No matching intersection form found.' : 'Không tìm thấy dạng tương giao phù hợp.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[340px] overflow-y-auto pr-0.5">
                {filteredGroups.map(({ group, items }) => (
                  <div key={group} className="rounded border border-slate-800/80 bg-slate-900/40 p-2 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-300">
                      {isEn ? GROUP_LABELS[group].en : GROUP_LABELS[group].vi}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {items.map((item) => {
                        const selected = item.id === caseId;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setCaseId(item.id);
                              setSnappedLabel(null);
                              if (item.id === 'B_abs_fx' || item.id === 'B_abs_f_abs_x' || item.id === 'C_abs_fu') {
                                if (mValue < 0) setMValue(1);
                              }
                            }}
                            title={isEn ? item.labelEn : item.labelVi}
                            className={`rounded border px-2 py-1 text-left font-mono text-[11px] transition-colors ${
                              selected
                                ? 'border-orange-400 bg-orange-500/20 text-orange-100'
                                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-cyan-500/50 hover:text-white'
                            }`}
                          >
                            {item.formula}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Conditional parameter inputs (A–D) */}
        {(activeMeta.needsA || activeMeta.needsB) && (
          <div className="flex flex-wrap items-center gap-3 rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
            {activeMeta.needsA && (
              <label className="flex items-center gap-1.5 font-mono text-slate-300">
                <span className="text-cyan-300">a =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(aVal) ? aVal : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setAVal(v);
                  }}
                  className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            )}
            {activeMeta.needsB && (
              <label className="flex items-center gap-1.5 font-mono text-slate-300">
                <span className="text-cyan-300">b =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(bVal) ? bVal : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setBVal(v);
                  }}
                  className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            )}
          </div>
        )}

        {activeMeta.needsG && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="font-mono text-xs text-orange-300 whitespace-nowrap">g(m) =</span>
            <input
              type="text"
              value={gExprInput}
              onChange={(e) => setGExprInput(e.target.value)}
              placeholder="m^2 - 2*m"
              className="min-w-[160px] flex-1 bg-slate-950 rounded border border-slate-700 px-2.5 py-1 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {G_PRESETS.map((ex) => (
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

        {activeMeta.needsU && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="font-mono text-xs text-cyan-300 whitespace-nowrap">t = u(x) =</span>
            <input
              type="text"
              value={uExprInput}
              onChange={(e) => setUExprInput(e.target.value)}
              placeholder="x^2 - 2"
              className="min-w-[160px] flex-1 bg-slate-950 rounded border border-slate-700 px-2.5 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {U_PRESETS.map((ex) => (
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
          </div>
        )}

        {activeMeta.needsQuad && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
            <label className="flex items-center gap-1 font-mono text-slate-300">
              <span className="text-orange-300">a(m)=</span>
              <input
                type="text"
                value={quadAExpr}
                onChange={(e) => setQuadAExpr(e.target.value)}
                className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
                spellCheck={false}
              />
            </label>
            <label className="flex items-center gap-1 font-mono text-slate-300">
              <span className="text-orange-300">b(m)=</span>
              <input
                type="text"
                value={quadBExpr}
                onChange={(e) => setQuadBExpr(e.target.value)}
                className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
                spellCheck={false}
              />
            </label>
            <label className="flex items-center gap-1 font-mono text-slate-300">
              <span className="text-orange-300">c(m)=</span>
              <input
                type="text"
                value={quadCExpr}
                onChange={(e) => setQuadCExpr(e.target.value)}
                className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
                spellCheck={false}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setQuadAExpr('1');
                setQuadBExpr('-1');
                setQuadCExpr('-2');
              }}
              className="rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-white"
            >
              f²−f−2=0
            </button>
            <button
              type="button"
              onClick={() => {
                setQuadAExpr('1');
                setQuadBExpr('-2');
                setQuadCExpr('m');
              }}
              className="rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-white"
            >
              f²−2f+m=0
            </button>
          </div>
        )}

        {/* Conditional parameter inputs (E–J) */}
        {(activeMeta.needsN || activeMeta.needsX0 || activeMeta.needsY0 || activeMeta.needsTangentMode) && (
          <div className="flex flex-wrap items-center gap-3 rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
            {activeMeta.needsTangentMode && (
              <div className="flex items-center gap-1 rounded border border-slate-800 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setTangentMode('at_x0')}
                  className={`rounded px-2 py-1 text-[11px] font-medium ${
                    tangentMode === 'at_x0'
                      ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {isEn ? 'At x₀' : 'Tại x₀'}
                </button>
                <button
                  type="button"
                  onClick={() => setTangentMode('slope_m')}
                  className={`rounded px-2 py-1 text-[11px] font-medium ${
                    tangentMode === 'slope_m'
                      ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {isEn ? 'Slope m' : 'Hệ số góc m'}
                </button>
              </div>
            )}
            {activeMeta.needsN && (
              <label className="flex items-center gap-1.5 font-mono text-slate-300">
                <span className="text-cyan-300">n =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(nVal) ? nVal : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setNVal(v);
                  }}
                  className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            )}
            {activeMeta.needsX0 && (!activeMeta.needsTangentMode || tangentMode === 'at_x0') && (
              <label className="flex items-center gap-1.5 font-mono text-slate-300">
                <span className="text-cyan-300">x₀ =</span>
                <input
                  type="number"
                  step="0.25"
                  value={Number.isFinite(x0Val) ? x0Val : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setX0Val(v);
                  }}
                  className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            )}
            {activeMeta.needsY0 && (
              <label className="flex items-center gap-1.5 font-mono text-slate-300">
                <span className="text-cyan-300">y₀ =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(y0Val) ? y0Val : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setY0Val(v);
                  }}
                  className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            )}
          </div>
        )}

        {activeMeta.needsH && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="font-mono text-xs text-cyan-300 whitespace-nowrap">h(x) =</span>
            <input
              type="text"
              value={hExprInput}
              onChange={(e) => setHExprInput(e.target.value)}
              placeholder="x"
              className="min-w-[160px] flex-1 bg-slate-950 rounded border border-slate-700 px-2.5 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {H_PRESETS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setHExprInput(ex)}
                  className="rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-white"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeMeta.needsIsolateAB && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
            <span className="text-slate-400">A(x) + m·B(x) = 0:</span>
            <label className="flex items-center gap-1 font-mono text-slate-300">
              <span className="text-cyan-300">A(x)=</span>
              <input
                type="text"
                value={isolateAExpr}
                onChange={(e) => setIsolateAExpr(e.target.value)}
                className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                spellCheck={false}
              />
            </label>
            <label className="flex items-center gap-1 font-mono text-slate-300">
              <span className="text-orange-300">B(x)=</span>
              <input
                type="text"
                value={isolateBExpr}
                onChange={(e) => setIsolateBExpr(e.target.value)}
                className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
                spellCheck={false}
              />
            </label>
          </div>
        )}

        {(activeMeta.needsRootScope || activeMeta.needsIneq || activeMeta.needsInterval) && (
          <div className="flex flex-wrap items-center gap-3 rounded border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
            {activeMeta.needsRootScope && (
              <div className="flex flex-wrap items-center gap-1 rounded border border-slate-800 bg-slate-950 p-0.5">
                {(
                  [
                    ['all', isEn ? 'All' : 'Toàn miền'],
                    ['pos', isEn ? 'Positive (x>0)' : 'Dương (x>0)'],
                    ['neg', isEn ? 'Negative (x<0)' : 'Âm (x<0)'],
                    ['interval', '[a; b]'],
                  ] as Array<[RootScope, string]>
                ).map(([sc, lbl]) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setRootScope(sc)}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      rootScope === sc
                        ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            {activeMeta.needsIneq && (
              <>
                <div className="flex items-center gap-1 rounded border border-slate-800 bg-slate-950 p-0.5">
                  {(
                    [
                      ['forall', isEn ? '∀x (all)' : '∀x (mọi x)'],
                      ['exists', isEn ? '∃x (exists)' : '∃x (có nghiệm)'],
                    ] as Array<[IneqQuantifier, string]>
                  ).map(([q, lbl]) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setIneqQuantifier(q)}
                      className={`rounded px-2 py-1 text-[11px] font-medium ${
                        ineqQuantifier === q
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <select
                  value={ineqOp}
                  onChange={(e) => setIneqOp(e.target.value as IneqOp)}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-orange-200 focus:border-orange-400 focus:outline-none"
                >
                  <option value=">=">f(x) ≥ m</option>
                  <option value=">">f(x) &gt; m</option>
                  <option value="<=">f(x) ≤ m</option>
                  <option value="<">f(x) &lt; m</option>
                </select>
              </>
            )}

            {activeMeta.needsInterval && (!activeMeta.needsRootScope || rootScope === 'interval') && (
              <div className="flex items-center gap-2 font-mono text-slate-300">
                <label className="flex items-center gap-1">
                  <span className="text-cyan-300">a =</span>
                  <input
                    type="number"
                    step="0.5"
                    value={Number.isFinite(intervalA) ? intervalA : -2}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) setIntervalA(v);
                    }}
                    className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1">
                  <span className="text-cyan-300">b =</span>
                  <input
                    type="number"
                    step="0.5"
                    value={Number.isFinite(intervalB) ? intervalB : 2}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) setIntervalB(v);
                    }}
                    className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                  />
                </label>
              </div>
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
                const raw = e.target.value;
                const parsed = parseFloat(raw);
                if (!Number.isNaN(parsed)) {
                  setMValue(parsed);
                  setMValueDec(raw.trim() || null);
                  setSnappedLabel(null);
                }
              }}
              className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-orange-200 tabular-nums focus:border-orange-400 focus:outline-none"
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
              setMValueDec(null);
              setSnappedLabel(null);
            }}
            className="flex-1 min-w-[160px] accent-orange-500 cursor-pointer"
            aria-label={isEn ? 'Parameter m slider' : 'Thanh trượt tham số m'}
          />

          <div className="font-mono text-xs text-slate-300 max-w-full truncate">
            {snappedLabel ? `Snap: ${snappedLabel}` : ''}
          </div>
        </div>

        {/* Domain, Range & quick threshold snap buttons */}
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
              <span className="text-slate-500 mr-1">{isEn ? 'Critical m:' : 'Mốc m:'}</span>
              {snapPointCases.slice(0, 10).map((c) => {
                const active = isRowActive(c);
                const fullLbl = c.displayValue ?? formatNumCompact(c.sampleM, locale);
                const pillLbl = fullLbl.length > 12 ? fullLbl.slice(0, 11) + '…' : fullLbl;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setMValue(c.sampleM);
                      setMValueDec(c.sampleMDec ?? null);
                      setSnappedLabel(fullLbl);
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                      active
                        ? 'border-orange-400 bg-orange-500/20 text-orange-200'
                        : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-cyan-500/50 hover:text-white'
                    }`}
                    title={c.label}
                  >
                    {pillLbl}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Live equation, extra mathematical notes, warnings & unsupported notices */}
        <div className="space-y-1.5">
          <div className="font-mono text-xs text-slate-200 break-words">
            {advResult.explanation}
          </div>

          {advResult.extraNotes && advResult.extraNotes.length > 0 && (
            <ul className="space-y-0.5 rounded border border-slate-800 bg-slate-900/50 px-3 py-1.5 font-mono text-[11px] text-cyan-200">
              {advResult.extraNotes.map((note, idx) => (
                <li key={idx} className="break-all">
                  • {note}
                </li>
              ))}
            </ul>
          )}

          {!advResult.supported && (
            <div className="flex items-start gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {advResult.unsupportedReason ??
                  (isEn ? 'This case is not supported yet.' : 'Dạng này chưa hỗ trợ.')}
              </span>
            </div>
          )}

          {advResult.warning && (
            <div className="flex items-start gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{advResult.warning}</span>
            </div>
          )}
        </div>
      </div>

      {/* Transformed / Auxiliary Overlay Plot */}
      {advResult.supported && advResult.evalTransformed && (
        <div className="px-4">
          <TransformedOverlayPlot
            evalOriginal={advResult.evalOriginal}
            evalTransformed={advResult.evalTransformed}
            transformedLabel={advResult.transformedLabel}
            targetY={advResult.targetY}
            targetYText={advResult.targetYText25}
            evalAuxCurve={advResult.evalAuxCurve}
            auxCurveLabel={advResult.auxCurveLabel}
            plotRootsAtOwnY={advResult.plotRootsAtOwnY}
            xRoots={advResult.xRoots}
            theme={svgTheme}
            locale={locale}
          />
        </div>
      )}

      {/* Collapsible 2-Stage / 25-digit Root or Extrema Trace */}
      {advResult.supported && (advResult.stageT.length > 0 || advResult.xRoots.length > 0) && (
        <div className="px-4">
          <div className="rounded-md border border-slate-800 bg-slate-950/70 overflow-hidden">
            <button
              type="button"
              onClick={() => setTraceOpen((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-900/60"
            >
              <span>
                {isJCase
                  ? isEn
                    ? `Extrema locations (25 sig. digits · ${advResult.xRoots.length})`
                    : `Vị trí các điểm cực trị (${advResult.xRoots.length} điểm)`
                  : isEn
                    ? `2-Stage Solution Trace (t → x, 25 sig. digits · ${advResult.xRoots.length} root${advResult.xRoots.length === 1 ? '' : 's'})`
                    : `Chi tiết nghiệm (25 chữ số có nghĩa · ${advResult.xRoots.length} nghiệm)`}
              </span>
              {traceOpen ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
            </button>

            {traceOpen && (
              <div className="border-t border-slate-800 px-3.5 py-2.5 space-y-2 text-xs font-mono">
                <div className="text-[11px] text-slate-400">
                  {isEn
                    ? 'Computed in 64-digit arithmetic, rounded from digit 26 to digit 25.'
                    : 'Tính ở độ chính xác 64 chữ số, làm tròn từ chữ số thứ 26 lên chữ số thứ 25.'}
                </div>
                {advResult.stageT.length > 0 ? (
                  advResult.stageT.map((st, idx) => (
                    <div key={idx} className="rounded border border-slate-800 bg-slate-900/40 p-2 space-y-1">
                      <div className="text-orange-300 break-all">
                        {isEn ? 'Stage 1' : 'Tầng 1'} ({st.sourceLabel ?? `t${idx + 1}`}):{' '}
                        <span className="text-orange-100">t = {st.tText25}</span>
                      </div>
                      {st.xRoots.length === 0 ? (
                        <div className="text-slate-400 pl-2">
                          {isEn ? 'Stage 2: no valid x in domain.' : 'Tầng 2: không có nghiệm x hợp lệ.'}
                        </div>
                      ) : (
                        <ul className="space-y-0.5 pl-2 text-cyan-200">
                          {st.xRoots.map((xr, j) => (
                            <li key={j} className="break-all">
                              x = {xr.isApprox ? '≈ ' : ''}
                              {xr.xText25}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))
                ) : (
                  <ul className="space-y-0.5 pl-2 text-cyan-200">
                    {advResult.xRoots.map((xr, j) => (
                      <li key={j} className="break-all">
                        x = {xr.isApprox ? '≈ ' : ''}
                        {xr.xText25}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Draggable Variation-Table SVG (only for table-drag supported cases) */}
      {scene && legacyEvaluation && (
        <div className="overflow-x-auto px-4">
          <div className="relative mx-auto select-none" style={{ width: `${scene.width}px` }}>
            <div
              className={`overflow-hidden rounded border [&_svg]:w-full [&_svg]:h-auto [&_svg]:block ${
                svgTheme === 'dark' ? 'border-slate-800 bg-[#090d16]' : 'border-slate-200 bg-white'
              }`}
              dangerouslySetInnerHTML={{ __html: scene.baseSvgString }}
            />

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
              <rect
                x={scene.gridLeftX}
                y={scene.yRowF0}
                width={scene.gridRightX - scene.gridLeftX}
                height={scene.rowFH}
                fill="transparent"
              />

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

              {Number.isFinite(legacyEvaluation.cutLevel) && (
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
                  <circle
                    cx={scene.gridLeftX}
                    cy={scene.lineY}
                    r="6"
                    fill="#f97316"
                    stroke="#ffffff"
                    strokeWidth="1.6"
                  />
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
                    y = {formatNumCompact(legacyEvaluation.cutLevel, locale)}
                  </text>
                </g>
              )}
            </svg>
          </div>
          <p className="mt-2 text-center text-[11px] text-slate-400">
            {isEn
              ? 'Drag the dashed orange line vertically across the variation table or click any row below to jump to m.'
              : 'Kéo trực tiếp đường đứt nét màu cam lên/xuống trong BBT hoặc bấm vào một dòng bên dưới để nhảy tới giá trị m.'}
          </p>
        </div>
      )}

      {/* Parameter Discussion Table with "Exactly k roots" filter */}
      <div className="px-4 pb-4">
        <div className="rounded-md border border-slate-800 bg-slate-950/70 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/80 px-3.5 py-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Compass className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              <span>
                {isJCase
                  ? isEn
                    ? 'Parameter Discussion Table (m → extrema count)'
                    : 'Bảng biện luận tham số (m → số cực trị)'
                  : caseId === 'I_ineq'
                    ? isEn
                      ? 'Inequality Truth Table (by m)'
                      : 'Bảng xét điều kiện bất phương trình theo m'
                    : isEn
                      ? 'Parameter Discussion Table (m → root count)'
                      : 'Bảng biện luận tham số (m → số nghiệm)'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {caseId !== 'I_ineq' && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <span>{isEn ? 'Exactly k =' : 'Đúng k ='}</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={exactKFilter}
                    onChange={(e) => setExactKFilter(e.target.value)}
                    placeholder={isEn ? 'All' : 'Tất cả'}
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-white focus:border-cyan-400 focus:outline-none"
                  />
                </label>
              )}

              {exactKFilter && (
                <button
                  type="button"
                  onClick={() => setExactKFilter('')}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  {isEn ? 'Clear' : 'Xóa'}
                </button>
              )}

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

          {manualCopyText && (
            <div className="border-b border-slate-800 bg-slate-900/60 p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-amber-300">
                <span>
                  {isEn
                    ? 'Clipboard blocked — select and copy manually:'
                    : 'Trình duyệt chặn clipboard — hãy bôi đen để sao chép thủ công:'}
                </span>
                <button
                  type="button"
                  onClick={() => setManualCopyText(null)}
                  className="text-slate-400 hover:text-white"
                >
                  ×
                </button>
              </div>
              <textarea
                readOnly
                value={manualCopyText}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full h-24 rounded border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] text-slate-200 focus:outline-none"
              />
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400 bg-slate-900/40">
                <tr>
                  <th className="px-3.5 py-2 font-medium">
                    {isEn ? 'Parameter condition' : 'Điều kiện tham số m'}
                  </th>
                  <th className="px-3.5 py-2 font-medium">
                    {caseId === 'I_ineq'
                      ? isEn
                        ? 'Result'
                        : 'Kết quả'
                      : isJCase
                        ? isEn
                          ? 'Extrema'
                          : 'Số cực trị'
                        : isEn
                          ? 'Root count'
                          : 'Số nghiệm'}
                  </th>
                  <th className="px-3.5 py-2 font-medium">
                    {isEn ? 'Details' : 'Kết luận'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {discussionRows.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3.5 py-3 text-center text-slate-400">
                      {advResult.supported
                        ? isEn
                          ? 'No threshold intervals available.'
                          : 'Chưa có bảng biện luận cho cấu hình này.'
                        : isEn
                          ? 'Unsupported case.'
                          : 'Chưa hỗ trợ.'}
                    </td>
                  </tr>
                ) : (
                  discussionRows.map((c) => {
                    const active = isRowActive(c);
                    const matchesK = kFilterParsed !== null && c.rootCount === kFilterParsed;
                    const dimmed = kFilterParsed !== null && !matchesK;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => {
                          setMValue(c.sampleM);
                          setMValueDec(c.sampleMDec ?? null);
                          setSnappedLabel(
                            c.type === 'point'
                              ? (c.displayValue ?? formatNumCompact(c.sampleM, locale))
                              : null
                          );
                        }}
                        className={`cursor-pointer transition-colors ${
                          active
                            ? 'bg-orange-500/15 text-orange-100'
                            : matchesK
                              ? 'bg-emerald-500/15 text-emerald-100'
                              : dimmed
                                ? 'opacity-40 text-slate-400 hover:opacity-80'
                                : 'text-slate-300 hover:bg-slate-900/70'
                        }`}
                      >
                        <td className="px-3.5 py-2 font-mono break-all sm:whitespace-nowrap">{c.label}</td>
                        <td className="px-3.5 py-2 font-mono font-semibold tabular-nums whitespace-nowrap">
                          {caseId === 'I_ineq'
                            ? c.rootCount === 1
                              ? isEn
                                ? 'TRUE'
                                : 'ĐÚNG'
                              : isEn
                                ? 'FALSE'
                                : 'SAI'
                            : c.rootCount === 'Inf'
                              ? '∞'
                              : c.rootCount === 'Unsupported'
                                ? isEn
                                  ? 'Unsupported'
                                  : 'Chưa hỗ trợ'
                                : c.rootCount}
                        </td>
                        <td className="px-3.5 py-2 text-slate-300">{c.summaryText}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
