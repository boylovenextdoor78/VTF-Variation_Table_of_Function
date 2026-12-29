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
  Share2,
  SlidersHorizontal,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  computeIntegerMStats,
  formatShort6,
  solveAdvancedCaseAD,
} from '../engine/intersection_groups_ad';
import {
  AllIntersectionGroupId,
  AnyCaseId,
  EXTENDED_INTERSECTION_CASES,
  ExtendedSolveResult,
  IneqOp,
  IneqQuantifier,
  IneqRhsMode,
  isExtendedCaseId,
  RootCountComparator,
  RootScope,
  solveExtendedCaseEJ,
  TangentMode,
} from '../engine/intersection_groups_ej';
import { SvgThemeMode } from '../engine/m13_svg_renderer';
import { MathematicalDataModel } from '../engine/types';
import { detectPeriodicTrigMeta } from '../features/graphing/core/periodicTrig';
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
  const [expandedGroups, setExpandedGroups] = useState<Set<AllIntersectionGroupId>>(() => new Set(['A', 'G', 'H', 'I', 'J']));
  const [traceOpen, setTraceOpen] = useState<boolean>(false);
  const [stepsOpen, setStepsOpen] = useState<boolean>(false);
  const [copiedLatex, setCopiedLatex] = useState<boolean>(false);
  const [copiedShare, setCopiedShare] = useState<boolean>(false);
  const [fullValPopup, setFullValPopup] = useState<{ label: string; value: string } | null>(null);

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
  const [intervalAInclusive, setIntervalAInclusive] = useState<boolean>(true);
  const [intervalBInclusive, setIntervalBInclusive] = useState<boolean>(true);
  const [intervalAInf, setIntervalAInf] = useState<boolean>(false);
  const [intervalBInf, setIntervalBInf] = useState<boolean>(false);
  const [rootScope, setRootScope] = useState<RootScope>('pos');
  const [rootComparator, setRootComparator] = useState<RootCountComparator>('exact');
  const [rootTargetK, setRootTargetK] = useState<number>(2);
  const [comboPosCount, setComboPosCount] = useState<number>(1);
  const [comboNegCount, setComboNegCount] = useState<number>(1);
  const [countMultiplicity, setCountMultiplicity] = useState<boolean>(false);
  const [ineqOp, setIneqOp] = useState<IneqOp>('>=');
  const [ineqQuantifier, setIneqQuantifier] = useState<IneqQuantifier>('forall');
  const [ineqRhsMode, setIneqRhsMode] = useState<IneqRhsMode>('m');

  // Integer m counter in [α; β]
  const [intMAlpha, setIntMAlpha] = useState<number>(-10);
  const [intMBeta, setIntMBeta] = useState<number>(10);
  const [intMEnabled, setIntMEnabled] = useState<boolean>(false);

  const [exactKFilter, setExactKFilter] = useState<string>('');
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [snappedLabel, setSnappedLabel] = useState<string | null>(null);
  const [copiedTable, setCopiedTable] = useState<boolean>(false);
  const [manualCopyText, setManualCopyText] = useState<string | null>(null);
  const [mValue, setMValue] = useState<number>(0);
  const [mValueDec, setMValueDec] = useState<string | null>(null);

  // Restore caseId & m from URL hash if present (§6.2)
  useEffect(() => {
    try {
      const h = window.location.hash.replace(/^#/, '');
      if (!h.startsWith('vtfs=')) return;
      const params = new URLSearchParams(h.slice(5));
      const cid = params.get('c');
      if (cid && ALL_CASES.some((x) => x.id === cid)) {
        setCaseId(cid as AnyCaseId);
        const found = ALL_CASES.find((x) => x.id === cid);
        if (found) setExpandedGroups((prev) => new Set(prev).add(found.group));
      }
      const mv = params.get('m');
      if (mv !== null && Number.isFinite(Number(mv))) {
        setMValue(Number(mv));
        setMValueDec(mv);
      }
    } catch {
      // ignore malformed hash
    }
  }, []);

  const activeMeta = useMemo(
    () => ALL_CASES.find((c) => c.id === caseId) ?? ALL_CASES[0],
    [caseId]
  );

  const periodicMeta = useMemo(
    () => detectPeriodicTrigMeta(model.ast, model.periodicity),
    [model.ast, model.periodicity]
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
      intervalAInclusive,
      intervalBInclusive,
      intervalAInf,
      intervalBInf,
      rootScope,
      rootComparator,
      rootTargetK,
      comboPosCount,
      comboNegCount,
      countMultiplicity,
      ineqOp,
      ineqQuantifier,
      ineqRhsMode,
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
      intervalAInclusive,
      intervalBInclusive,
      intervalAInf,
      intervalBInf,
      rootScope,
      rootComparator,
      rootTargetK,
      comboPosCount,
      comboNegCount,
      countMultiplicity,
      ineqOp,
      ineqQuantifier,
      ineqRhsMode,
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
    intervalAInclusive,
    intervalBInclusive,
    intervalAInf,
    intervalBInf,
    rootScope,
    rootComparator,
    rootTargetK,
    comboPosCount,
    comboNegCount,
    countMultiplicity,
    ineqOp,
    ineqQuantifier,
    ineqRhsMode,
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
      c.minBound === '-Inf'
        ? true
        : typeof c.minBound === 'number' &&
          (c.leftInclusive ? effectiveM >= c.minBound - 1e-6 : effectiveM > c.minBound + 1e-6);
    const hiOk =
      c.maxBound === '+Inf'
        ? true
        : typeof c.maxBound === 'number' &&
          (c.rightInclusive ? effectiveM <= c.maxBound + 1e-6 : effectiveM < c.maxBound - 1e-6);
    return loOk && hiOk;
  };

  const kFilterParsed = useMemo(() => {
    const t = exactKFilter.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isInteger(n) && n >= 0 ? n : null;
  }, [exactKFilter]);

  const integerMStats = useMemo(() => {
    if (!intMEnabled || discussionRows.length === 0) return null;
    return computeIntegerMStats(
      discussionRows,
      (rc) => {
        if (caseId === 'I_ineq') return rc === 1;
        if (kFilterParsed !== null) {
          if (typeof rc !== 'number') return false;
          if (rootComparator === 'at_least') return rc >= kFilterParsed;
          if (rootComparator === 'at_most') return rc <= kFilterParsed;
          return rc === kFilterParsed;
        }
        return rc === 1 || (typeof rc === 'number' && rc > 0);
      },
      intMAlpha,
      intMBeta
    );
  }, [intMEnabled, discussionRows, caseId, kFilterParsed, rootComparator, intMAlpha, intMBeta]);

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

  const handleCopyLatexSteps = useCallback(() => {
    const latexLines = advResult.stepsLatex ?? [];
    if (latexLines.length === 0) return;
    const txt = latexLines.join('\n');
    const fallback = () => setManualCopyText(txt);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(txt).then(() => {
        setCopiedLatex(true);
        setTimeout(() => setCopiedLatex(false), 1800);
      }).catch(fallback);
    } else {
      fallback();
    }
  }, [advResult.stepsLatex]);

  const handleShareLink = useCallback(() => {
    try {
      const q = new URLSearchParams();
      q.set('f', model.originalInput || model.rawFormula);
      q.set('c', caseId);
      q.set('m', String(effectiveM));
      const hash = `#vtfs=${q.toString()}`;
      window.history.replaceState(null, '', hash);
      const url = window.location.href;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(url).then(() => {
          setCopiedShare(true);
          setTimeout(() => setCopiedShare(false), 1800);
        }).catch(() => setManualCopyText(url));
      } else {
        setManualCopyText(url);
      }
    } catch {
      // ignore
    }
  }, [model.originalInput, model.rawFormula, caseId, effectiveM]);

  const isJCase =
    caseId === 'J_extrema_abs_fx_plus_m' ||
    caseId === 'J_extrema_f_abs_x_plus_m' ||
    caseId === 'J_extrema_abs_f_abs_x_plus_m' ||
    caseId === 'J_extrema_f_abs_x_minus_a_plus_m' ||
    caseId === 'J_extrema_abs_f_u_plus_m';

  return (
    <div className="divide-y divide-white/[0.08]">
      {/* Top Control Panel */}
      <div className="bg-[#15181D] px-4 py-3 space-y-2.5">
        {/* Grouped Searchable Selector Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSelectorOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#62C3CF]/40 bg-[#1C7D8A]/15 px-2.5 py-1.5 text-xs font-medium text-[#62C3CF] transition-colors hover:bg-[#1C7D8A]/25"
            >
              <span className="font-mono font-semibold text-[#62C3CF]">{activeMeta.group}</span>
              <span className="font-mono truncate max-w-[210px] sm:max-w-none">{activeMeta.formula}</span>
              {selectorOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            <span
              className={`inline-flex items-center rounded-[6px] border px-2 py-1 font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                !advResult.supported
                  ? 'border-[#DC7B84]/30 bg-[#DC7B84]/10 text-[#DC7B84]'
                  : caseId === 'I_ineq'
                    ? advResult.rootCount === 1
                      ? 'border-[#5BB98C]/30 bg-[#5BB98C]/10 text-[#5BB98C]'
                      : 'border-[#DC7B84]/30 bg-[#DC7B84]/10 text-[#DC7B84]'
                    : 'border-[#62C3CF]/30 bg-[#1C7D8A]/15 text-[#62C3CF]'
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
                className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  snapEnabled
                    ? 'border-[#62C3CF]/40 bg-[#1C7D8A]/15 text-[#62C3CF]'
                    : 'border-white/[0.08] bg-[#1C2027] text-[#9BA3B0] hover:text-[#D5DAE2]'
                }`}
              >
                <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Snap' : 'Bắt dính'}
              </button>
            )}

            <button
              type="button"
              onClick={handleShareLink}
              className="inline-flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2.5 py-1.5 text-xs text-[#D5DAE2] transition-colors hover:border-[#62C3CF]/50 hover:text-[#F2F4F7] whitespace-nowrap"
              title={isEn ? 'Copy share link' : 'Sao chép liên kết chia sẻ'}
            >
              {copiedShare ? <Check className="h-3.5 w-3.5 text-[#5BB98C]" /> : <Share2 className="h-3.5 w-3.5" />}
              {copiedShare ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Share' : 'Chia sẻ'}
            </button>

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
              className="inline-flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2.5 py-1.5 text-xs text-[#D5DAE2] transition-colors hover:border-white/[0.15] hover:text-[#F2F4F7] whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Center m' : 'Đưa m về giữa'}
            </button>
          </div>
        </div>

        {/* Grouped searchable menu for ALL Groups A–J */}
        {selectorOpen && (
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0E1013] p-2.5 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#788292]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isEn
                    ? 'Search Groups A–J (abs, composite, tangent, isolate, interval, inequality, extrema...)'
                    : 'Tìm dạng tương giao A–J (trị tuyệt đối, hàm hợp, tiếp tuyến, cô lập, [a;b], BPT, cực trị...)'
                }
                className="w-full rounded-[6px] border border-white/[0.08] bg-[#15181D] pl-8 pr-3 py-1.5 text-xs text-[#F2F4F7] placeholder:text-[#788292] focus:border-[#62C3CF] focus:outline-none"
              />
            </div>

            {filteredGroups.length === 0 ? (
              <div className="py-3 text-center text-xs text-[#9BA3B0]">
                {isEn ? 'No matching intersection form found.' : 'Không tìm thấy dạng tương giao phù hợp.'}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.08] border border-white/[0.08] rounded-[8px] overflow-hidden">
                {filteredGroups.map(({ group, items }) => {
                  const isOpen = searchQuery.trim().length > 0 || expandedGroups.has(group);
                  const hasActive = items.some((it) => it.id === caseId);
                  return (
                    <div key={group} className="bg-[#15181D]">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(group)) next.delete(group);
                            else next.add(group);
                            return next;
                          });
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[11.5px] font-medium hover:bg-[#1C2027] transition-colors"
                      >
                        <span className={hasActive ? 'text-[#62C3CF]' : 'text-[#D5DAE2]'}>
                          {isEn ? GROUP_LABELS[group].en : GROUP_LABELS[group].vi}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[#788292]">
                          <span className="font-mono text-[10px]">{items.length}</span>
                          {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                      {isOpen && (
                        <div className="flex flex-wrap gap-1.5 px-3 pb-2.5 pt-1 bg-[#0E1013]/50">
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
                                className={`rounded-[6px] border px-2 py-1 text-left font-mono text-[11px] transition-colors ${
                                  selected
                                    ? 'border-[#62C3CF] bg-[#1C7D8A]/20 text-[#62C3CF]'
                                    : 'border-white/[0.08] bg-[#1C2027] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]'
                                }`}
                              >
                                {item.formula}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Conditional parameter inputs (A–D) */}
        {(activeMeta.needsA || activeMeta.needsB) && (
          <div className="flex flex-wrap items-center gap-3 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2 text-xs">
            {activeMeta.needsA && (
              <label className="flex items-center gap-1.5 font-mono text-[#D5DAE2]">
                <span className="text-[#62C3CF]">a =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(aVal) ? aVal : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setAVal(v);
                  }}
                  className="w-24 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                />
              </label>
            )}
            {activeMeta.needsB && (
              <label className="flex items-center gap-1.5 font-mono text-[#D5DAE2]">
                <span className="text-[#62C3CF]">b =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(bVal) ? bVal : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setBVal(v);
                  }}
                  className="w-24 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                />
              </label>
            )}
          </div>
        )}

        {activeMeta.needsG && (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2">
            <span className="font-mono text-xs text-[#62C3CF] whitespace-nowrap">g(m) =</span>
            <input
              type="text"
              value={gExprInput}
              onChange={(e) => setGExprInput(e.target.value)}
              placeholder="m^2 - 2*m"
              className="min-w-[160px] flex-1 bg-[#1C2027] rounded-[6px] border border-white/[0.08] px-2.5 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {G_PRESETS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setGExprInput(ex)}
                  className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-[11px] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeMeta.needsU && (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2">
            <span className="font-mono text-xs text-[#62C3CF] whitespace-nowrap">t = u(x) =</span>
            <input
              type="text"
              value={uExprInput}
              onChange={(e) => setUExprInput(e.target.value)}
              placeholder="x^2 - 2"
              className="min-w-[160px] flex-1 bg-[#1C2027] rounded-[6px] border border-white/[0.08] px-2.5 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {U_PRESETS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setUExprInput(ex)}
                  className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-[11px] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeMeta.needsQuad && (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2 text-xs">
            <label className="flex items-center gap-1 font-mono text-[#D5DAE2]">
              <span className="text-[#62C3CF]">a(m)=</span>
              <input
                type="text"
                value={quadAExpr}
                onChange={(e) => setQuadAExpr(e.target.value)}
                className="w-24 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
                spellCheck={false}
              />
            </label>
            <label className="flex items-center gap-1 font-mono text-[#D5DAE2]">
              <span className="text-[#62C3CF]">b(m)=</span>
              <input
                type="text"
                value={quadBExpr}
                onChange={(e) => setQuadBExpr(e.target.value)}
                className="w-24 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
                spellCheck={false}
              />
            </label>
            <label className="flex items-center gap-1 font-mono text-[#D5DAE2]">
              <span className="text-[#62C3CF]">c(m)=</span>
              <input
                type="text"
                value={quadCExpr}
                onChange={(e) => setQuadCExpr(e.target.value)}
                className="w-24 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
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
              className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-[11px] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]"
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
              className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-[11px] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]"
            >
              f²−2f+m=0
            </button>
          </div>
        )}

        {/* Conditional parameter inputs (E–J) */}
        {(activeMeta.needsN || activeMeta.needsX0 || activeMeta.needsY0 || activeMeta.needsTangentMode) && (
          <div className="flex flex-wrap items-center gap-3 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2 text-xs">
            {activeMeta.needsTangentMode && (
              <div className="flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#15181D] p-0.5">
                <button
                  type="button"
                  onClick={() => setTangentMode('at_x0')}
                  className={`rounded-[6px] px-2 py-1 text-[11px] font-medium ${
                    tangentMode === 'at_x0'
                      ? 'bg-[#1C7D8A]/20 text-[#62C3CF] border border-[#62C3CF]/40'
                      : 'text-[#9BA3B0] hover:text-[#F2F4F7] border border-transparent'
                  }`}
                >
                  {isEn ? 'At x₀' : 'Tại x₀'}
                </button>
                <button
                  type="button"
                  onClick={() => setTangentMode('slope_m')}
                  className={`rounded-[6px] px-2 py-1 text-[11px] font-medium ${
                    tangentMode === 'slope_m'
                      ? 'bg-[#1C7D8A]/20 text-[#62C3CF] border border-[#62C3CF]/40'
                      : 'text-[#9BA3B0] hover:text-[#F2F4F7] border border-transparent'
                  }`}
                >
                  {isEn ? 'Slope m' : 'Hệ số góc m'}
                </button>
              </div>
            )}
            {activeMeta.needsN && (
              <label className="flex items-center gap-1.5 font-mono text-[#D5DAE2]">
                <span className="text-[#62C3CF]">n =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(nVal) ? nVal : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setNVal(v);
                  }}
                  className="w-20 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                />
              </label>
            )}
            {activeMeta.needsX0 && (!activeMeta.needsTangentMode || tangentMode === 'at_x0') && (
              <label className="flex items-center gap-1.5 font-mono text-[#D5DAE2]">
                <span className="text-[#62C3CF]">x₀ =</span>
                <input
                  type="number"
                  step="0.25"
                  value={Number.isFinite(x0Val) ? x0Val : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setX0Val(v);
                  }}
                  className="w-20 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                />
              </label>
            )}
            {activeMeta.needsY0 && (
              <label className="flex items-center gap-1.5 font-mono text-[#D5DAE2]">
                <span className="text-[#62C3CF]">y₀ =</span>
                <input
                  type="number"
                  step="0.5"
                  value={Number.isFinite(y0Val) ? y0Val : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setY0Val(v);
                  }}
                  className="w-20 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                />
              </label>
            )}
          </div>
        )}

        {activeMeta.needsH && (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2">
            <span className="font-mono text-xs text-[#62C3CF] whitespace-nowrap">h(x) =</span>
            <input
              type="text"
              value={hExprInput}
              onChange={(e) => setHExprInput(e.target.value)}
              placeholder="x"
              className="min-w-[160px] flex-1 bg-[#1C2027] rounded-[6px] border border-white/[0.08] px-2.5 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-1">
              {H_PRESETS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setHExprInput(ex)}
                  className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-[11px] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeMeta.needsIsolateAB && (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2 text-xs">
            <span className="text-[#9BA3B0]">A(x) + m·B(x) = 0:</span>
            <label className="flex items-center gap-1 font-mono text-[#D5DAE2]">
              <span className="text-[#62C3CF]">A(x)=</span>
              <input
                type="text"
                value={isolateAExpr}
                onChange={(e) => setIsolateAExpr(e.target.value)}
                className="w-36 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
                spellCheck={false}
              />
            </label>
            <label className="flex items-center gap-1 font-mono text-[#D5DAE2]">
              <span className="text-[#62C3CF]">B(x)=</span>
              <input
                type="text"
                value={isolateBExpr}
                onChange={(e) => setIsolateBExpr(e.target.value)}
                className="w-28 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] focus:border-[#62C3CF] focus:outline-none"
                spellCheck={false}
              />
            </label>
          </div>
        )}

        {(activeMeta.needsRootScope || activeMeta.needsIneq || activeMeta.needsInterval) && (
          <div className="flex flex-wrap items-center gap-3 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-2 text-xs">
            {activeMeta.needsRootScope && (
              <>
                <div className="flex flex-wrap items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#15181D] p-0.5">
                  {(
                    [
                      ['all', isEn ? 'All' : 'Toàn miền'],
                      ['pos', isEn ? 'Positive' : 'Dương'],
                      ['neg', isEn ? 'Negative' : 'Âm'],
                      ['pos_neg_combo', isEn ? 'p pos + q neg' : 'p dương + q âm'],
                      ['interval', 'Khoảng'],
                    ] as Array<[RootScope, string]>
                  ).map(([sc, lbl]) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setRootScope(sc)}
                      className={`rounded-[6px] px-2 py-1 text-[11px] font-medium ${
                        rootScope === sc
                          ? 'bg-[#1C7D8A]/20 text-[#62C3CF] border border-[#62C3CF]/40'
                          : 'text-[#9BA3B0] hover:text-[#F2F4F7] border border-transparent'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {rootScope === 'pos_neg_combo' ? (
                  <div className="flex items-center gap-2 font-mono text-[11px] text-[#D5DAE2]">
                    <label className="flex items-center gap-1">
                      <span className="text-[#5BB98C]">p =</span>
                      <input type="number" min={0} step={1} value={comboPosCount} onChange={(e) => setComboPosCount(Math.max(0, Math.round(Number(e.target.value) || 0)))} className="w-14 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-1.5 py-0.5 font-mono text-xs text-[#F2F4F7]" />
                    </label>
                    <label className="flex items-center gap-1">
                      <span className="text-[#DC7B84]">q =</span>
                      <input type="number" min={0} step={1} value={comboNegCount} onChange={(e) => setComboNegCount(Math.max(0, Math.round(Number(e.target.value) || 0)))} className="w-14 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-1.5 py-0.5 font-mono text-xs text-[#F2F4F7]" />
                    </label>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <select
                      value={rootComparator}
                      onChange={(e) => setRootComparator(e.target.value as RootCountComparator)}
                      className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 text-[#62C3CF] focus:border-[#62C3CF] focus:outline-none"
                    >
                      <option value="exact">{isEn ? 'Exactly k' : 'Đúng k'}</option>
                      <option value="at_least">{isEn ? 'At least k' : 'Ít nhất k'}</option>
                      <option value="at_most">{isEn ? 'At most k' : 'Nhiều nhất k'}</option>
                    </select>
                    <label className="flex items-center gap-1 font-mono text-[#D5DAE2]">
                      <span className="text-[#62C3CF]">k =</span>
                      <input type="number" min={0} step={1} value={rootTargetK} onChange={(e) => setRootTargetK(Math.max(0, Math.round(Number(e.target.value) || 0)))} className="w-14 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-1.5 py-0.5 font-mono text-xs text-[#F2F4F7]" />
                    </label>
                  </div>
                )}

                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#D5DAE2] cursor-pointer">
                  <input type="checkbox" checked={countMultiplicity} onChange={(e) => setCountMultiplicity(e.target.checked)} className="accent-[#62C3CF]" />
                  <span>{isEn ? 'Count multiplicity' : 'Kể bội nghiệm'}</span>
                </label>
              </>
            )}

            {activeMeta.needsIneq && (
              <>
                <div className="flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#15181D] p-0.5">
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
                      className={`rounded-[6px] px-2 py-1 text-[11px] font-medium ${
                        ineqQuantifier === q
                          ? 'bg-[#1C7D8A]/20 text-[#62C3CF] border border-[#62C3CF]/40'
                          : 'text-[#9BA3B0] hover:text-[#F2F4F7] border border-transparent'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <select
                  value={ineqOp}
                  onChange={(e) => setIneqOp(e.target.value as IneqOp)}
                  className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#62C3CF] focus:border-[#62C3CF] focus:outline-none"
                >
                  <option value=">=">{ineqRhsMode === 'g_of_m' ? 'f(x) ≥ g(m)' : 'f(x) ≥ m'}</option>
                  <option value=">">{ineqRhsMode === 'g_of_m' ? 'f(x) > g(m)' : 'f(x) > m'}</option>
                  <option value="<=">{ineqRhsMode === 'g_of_m' ? 'f(x) ≤ g(m)' : 'f(x) ≤ m'}</option>
                  <option value="<">{ineqRhsMode === 'g_of_m' ? 'f(x) < g(m)' : 'f(x) < m'}</option>
                </select>
                <div className="flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#15181D] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setIneqRhsMode('m')}
                    className={`rounded-[6px] px-2 py-0.5 ${ineqRhsMode === 'm' ? 'bg-[#1C7D8A]/20 text-[#62C3CF]' : 'text-[#9BA3B0]'}`}
                  >
                    VP: m
                  </button>
                  <button
                    type="button"
                    onClick={() => setIneqRhsMode('g_of_m')}
                    className={`rounded-[6px] px-2 py-0.5 ${ineqRhsMode === 'g_of_m' ? 'bg-[#1C7D8A]/20 text-[#62C3CF]' : 'text-[#9BA3B0]'}`}
                  >
                    VP: g(m)
                  </button>
                </div>
                {ineqRhsMode === 'g_of_m' && (
                  <label className="flex items-center gap-1 font-mono text-[11px] text-[#D5DAE2]">
                    <span className="text-[#62C3CF]">g(m)=</span>
                    <input type="text" value={gExprInput} onChange={(e) => setGExprInput(e.target.value)} className="w-28 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-0.5 font-mono text-xs text-[#F2F4F7]" spellCheck={false} />
                  </label>
                )}
              </>
            )}

            {activeMeta.needsInterval && (!activeMeta.needsRootScope || rootScope === 'interval') && (
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[#D5DAE2]">
                <button
                  type="button"
                  onClick={() => !intervalAInf && setIntervalAInclusive((v) => !v)}
                  disabled={intervalAInf}
                  className="rounded border border-white/[0.12] bg-[#1C2027] px-2 py-1 font-bold text-[#62C3CF] disabled:opacity-40"
                  title={isEn ? 'Toggle left bracket' : 'Đổi ngoặc trái'}
                >
                  {intervalAInf ? '(' : intervalAInclusive ? '[' : '('}
                </button>
                <button
                  type="button"
                  onClick={() => setIntervalAInf((v) => !v)}
                  className={`rounded border px-1.5 py-1 text-[10.5px] ${intervalAInf ? 'border-[#62C3CF] bg-[#1C7D8A]/20 text-[#62C3CF]' : 'border-white/[0.08] bg-[#1C2027] text-[#9BA3B0]'}`}
                >
                  −∞
                </button>
                {!intervalAInf && (
                  <input
                    type="number"
                    step="0.5"
                    value={Number.isFinite(intervalA) ? intervalA : -2}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) setIntervalA(v);
                    }}
                    className="w-18 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                  />
                )}
                <span className="text-[#788292]">;</span>
                {!intervalBInf && (
                  <input
                    type="number"
                    step="0.5"
                    value={Number.isFinite(intervalB) ? intervalB : 2}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) setIntervalB(v);
                    }}
                    className="w-18 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setIntervalBInf((v) => !v)}
                  className={`rounded border px-1.5 py-1 text-[10.5px] ${intervalBInf ? 'border-[#62C3CF] bg-[#1C7D8A]/20 text-[#62C3CF]' : 'border-white/[0.08] bg-[#1C2027] text-[#9BA3B0]'}`}
                >
                  +∞
                </button>
                <button
                  type="button"
                  onClick={() => !intervalBInf && setIntervalBInclusive((v) => !v)}
                  disabled={intervalBInf}
                  className="rounded border border-white/[0.12] bg-[#1C2027] px-2 py-1 font-bold text-[#62C3CF] disabled:opacity-40"
                  title={isEn ? 'Toggle right bracket' : 'Đổi ngoặc phải'}
                >
                  {intervalBInf ? ')' : intervalBInclusive ? ']' : ')'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Slider & exact m numeric input */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-[#D5DAE2] whitespace-nowrap">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#62C3CF]" aria-hidden="true" />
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
              className="w-36 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 font-mono text-xs text-[#62C3CF] tabular-nums focus:border-[#62C3CF] focus:outline-none"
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
            className="flex-1 min-w-[160px] accent-[#62C3CF] cursor-pointer"
            aria-label={isEn ? 'Parameter m slider' : 'Thanh trượt tham số m'}
          />

          <div className="font-mono text-xs text-[#9BA3B0] max-w-full truncate">
            {snappedLabel ? `Snap: ${snappedLabel}` : ''}
          </div>
        </div>

        {/* Domain, Range & quick threshold snap buttons (short 6-digit display, click to view/copy 25 digits) */}
        <div className="flex flex-wrap items-start justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[#9BA3B0] min-w-0">
            <span className="break-words">
              {isEn ? 'Study domain:' : 'Miền xét:'}{' '}
              <span className="text-[#D5DAE2]">{studyDomainBadge}</span>
            </span>
            {functionRangeBadge && (
              <button
                type="button"
                onClick={() => setFullValPopup({ label: isEn ? 'Image range f(D)' : 'Tập giá trị f(D)', value: functionRangeBadge })}
                className="text-left break-words hover:underline"
                title={isEn ? 'Click to view/copy full precision' : 'Bấm để xem/chép đầy đủ'}
              >
                {isEn ? 'Range f(D):' : 'Tập giá trị:'}{' '}
                <span className="text-[#5BB98C]">{formatShort6(functionRangeBadge)}</span>
              </button>
            )}
            {caseId === 'I_ineq' && advResult.ineqConditionText && (
              <span className="rounded border border-[#5BB98C]/40 bg-[#5BB98C]/10 px-1.5 py-0.5 text-[#5BB98C] font-semibold">
                {advResult.ineqConditionText}
              </span>
            )}
          </div>

          {snapPointCases.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              <span className="text-[#788292] mr-1">{isEn ? 'Critical m:' : 'Mốc m:'}</span>
              {snapPointCases.map((c) => {
                const active = isRowActive(c);
                const fullLbl = c.sampleMDec ?? c.displayValue ?? formatNumCompact(c.sampleM, locale);
                const shortLbl = formatShort6(c.displayValue ?? String(c.sampleM));
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setMValue(c.sampleM);
                      setMValueDec(c.sampleMDec ?? null);
                      setSnappedLabel(shortLbl);
                      setFullValPopup({ label: c.label, value: fullLbl });
                    }}
                    className={`rounded-[6px] border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
                      active
                        ? 'border-[#62C3CF] bg-[#1C7D8A]/20 text-[#62C3CF]'
                        : 'border-white/[0.08] bg-[#1C2027] text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7]'
                    }`}
                    title={`${c.label} (${fullLbl})`}
                  >
                    {shortLbl}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {fullValPopup && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[#62C3CF]/35 bg-[#0E1013] px-3 py-1.5 font-mono text-[11px] text-[#D5DAE2]">
            <span className="break-all">
              <span className="text-[#62C3CF]">{fullValPopup.label}:</span> {fullValPopup.value}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(fullValPopup.value).catch(() => setManualCopyText(fullValPopup.value));
                  } else {
                    setManualCopyText(fullValPopup.value);
                  }
                }}
                className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-[#1C2027] px-1.5 py-0.5 text-[10.5px] text-[#62C3CF] hover:bg-[#232831]"
              >
                <Copy className="h-3 w-3" />
                {isEn ? 'Copy 25 digits' : 'Chép 25 chữ số'}
              </button>
              <button type="button" onClick={() => setFullValPopup(null)} className="text-[#9BA3B0] hover:text-white px-1">×</button>
            </div>
          </div>
        )}

        {/* Live equation, extra mathematical notes, warnings & unsupported notices */}
        <div className="space-y-1.5">
          <div className="font-mono text-xs text-[#D5DAE2] break-words">
            {advResult.explanation}
          </div>

          {advResult.extraNotes && advResult.extraNotes.length > 0 && (
            <ul className="space-y-0.5 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-3 py-1.5 font-mono text-[11px] text-[#62C3CF]">
              {advResult.extraNotes.map((note, idx) => (
                <li key={idx} className="break-all">
                  • {note}
                </li>
              ))}
            </ul>
          )}

          {!advResult.supported && (
            <div className="flex items-start gap-2 rounded-[6px] border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-xs text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {advResult.unsupportedReason ??
                  (isEn ? 'This case is not supported yet.' : 'Dạng này chưa hỗ trợ.')}
              </span>
            </div>
          )}

          {advResult.warning && (
            <div className="flex items-start gap-2 rounded-[6px] border border-amber-500/30 bg-amber-950/20 px-3 py-1.5 text-xs text-[#E0B46A]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{advResult.warning}</span>
            </div>
          )}
        </div>
      </div>

      {/* Transformed / Auxiliary Overlay Plot */}
      {advResult.supported && advResult.evalTransformed && (
        <div className="bg-white border-y border-white/[0.08]">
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
            asymptotes={model.asymptotes}
            periodicMeta={periodicMeta}
            theme="light"
            locale={locale}
          />
        </div>
      )}

      {/* Collapsible Step-by-Step Solution with Copy LaTeX (§6.1) */}
      {advResult.supported && advResult.stepsText && advResult.stepsText.length > 0 && (
        <div className="bg-[#15181D]">
          <div className="flex items-center justify-between px-4 py-2 hover:bg-[#232831]/60 transition-colors">
            <button
              type="button"
              onClick={() => setStepsOpen((v) => !v)}
              className="flex flex-1 items-center gap-2 text-left text-xs font-medium text-[#D5DAE2]"
            >
              <span>{isEn ? `Step-by-step solution (${advResult.stepsText.length} steps)` : `Lời giải từng bước (${advResult.stepsText.length} bước)`}</span>
              {stepsOpen ? <ChevronUp className="h-4 w-4 text-[#9BA3B0]" /> : <ChevronDown className="h-4 w-4 text-[#9BA3B0]" />}
            </button>
            {advResult.stepsLatex && advResult.stepsLatex.length > 0 && (
              <button
                type="button"
                onClick={handleCopyLatexSteps}
                className="inline-flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 text-[11px] text-[#62C3CF] hover:bg-[#232831]"
              >
                {copiedLatex ? <Check className="h-3 w-3 text-[#5BB98C]" /> : <Copy className="h-3 w-3" />}
                {copiedLatex ? (isEn ? 'Copied LaTeX' : 'Đã chép LaTeX') : (isEn ? 'Copy LaTeX' : 'Chép LaTeX')}
              </button>
            )}
          </div>
          {stepsOpen && (
            <ol className="border-t border-white/[0.08] bg-[#0E1013] px-6 py-2.5 list-decimal space-y-1 font-mono text-[11.5px] text-[#D5DAE2]">
              {advResult.stepsText.map((st, idx) => (
                <li key={idx} className="break-words">{st}</li>
              ))}
            </ol>
          )}
        </div>
      )}

      {/* Collapsible 2-Stage / 25-digit Root or Extrema Trace */}
      {advResult.supported && (advResult.stageT.length > 0 || advResult.xRoots.length > 0) && (
        <div className="bg-[#15181D]">
          <button
            type="button"
            onClick={() => setTraceOpen((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-medium text-[#D5DAE2] transition-colors hover:bg-[#232831]/60"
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
            {traceOpen ? <ChevronUp className="h-4 w-4 text-[#9BA3B0]" /> : <ChevronDown className="h-4 w-4 text-[#9BA3B0]" />}
          </button>

          {traceOpen && (
            <div className="border-t border-white/[0.08] bg-[#0E1013] px-4 py-2.5 space-y-2 text-xs font-mono">
              <div className="text-[11px] text-[#788292]">
                {isEn
                  ? 'Computed in 64-digit arithmetic, rounded from digit 26 to digit 25.'
                  : 'Tính ở độ chính xác 64 chữ số, làm tròn từ chữ số thứ 26 lên chữ số thứ 25.'}
              </div>
              {advResult.stageT.length > 0 ? (
                advResult.stageT.map((st, idx) => (
                  <div key={idx} className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] p-2 space-y-1">
                    <div className="text-[#62C3CF] break-all">
                      {isEn ? 'Stage 1' : 'Tầng 1'} ({st.sourceLabel ?? `t${idx + 1}`}):{' '}
                      <span className="text-[#F2F4F7] tabular-nums">t = {st.tText25}</span>
                    </div>
                    {st.xRoots.length === 0 ? (
                      <div className="text-[#788292] pl-2">
                        {isEn ? 'Stage 2: no valid x in domain.' : 'Tầng 2: không có nghiệm x hợp lệ.'}
                      </div>
                    ) : (
                      <ul className="space-y-0.5 pl-2 text-[#D5DAE2] tabular-nums">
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
                <ul className="space-y-0.5 pl-2 text-[#D5DAE2] tabular-nums">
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
      )}

      {/* Interactive Draggable Variation-Table SVG (only for table-drag supported cases) */}
      {scene && legacyEvaluation && (
        <div className="overflow-x-auto bg-[#0E1013] px-4 py-3">
          <div className="relative mx-auto select-none" style={{ width: `${scene.width}px` }}>
            <div
              className={`overflow-hidden rounded-[6px] border [&_svg]:w-full [&_svg]:h-auto [&_svg]:block ${
                svgTheme === 'dark' ? 'border-white/[0.08] bg-[#0E1013]' : 'border-slate-200 bg-white'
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
          <p className="mt-2 text-center text-[11px] text-[#788292]">
            {isEn
              ? 'Drag the dashed orange line vertically across the variation table or click any row below to jump to m.'
              : 'Kéo trực tiếp đường đứt nét màu cam lên/xuống trong BBT hoặc bấm vào một dòng bên dưới để nhảy tới giá trị m.'}
          </p>
        </div>
      )}

      {/* Parameter Discussion Table with "Exactly k roots" filter */}
      <div className="bg-[#15181D]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#D5DAE2]">
            <Compass className="h-3.5 w-3.5 text-[#62C3CF]" aria-hidden="true" />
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
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#9BA3B0]">
                <span>{isEn ? 'Exactly k =' : 'Đúng k ='}</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={exactKFilter}
                  onChange={(e) => setExactKFilter(e.target.value)}
                  placeholder={isEn ? 'All' : 'Tất cả'}
                  className="w-16 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-1.5 py-0.5 font-mono text-[11px] text-[#F2F4F7] tabular-nums focus:border-[#62C3CF] focus:outline-none"
                />
              </label>
            )}

            {exactKFilter && (
              <button
                type="button"
                onClick={() => setExactKFilter('')}
                className="text-[11px] text-[#9BA3B0] hover:text-[#F2F4F7]"
              >
                {isEn ? 'Clear' : 'Xóa'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setIntMEnabled((v) => !v)}
              className={`rounded-[6px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                intMEnabled
                  ? 'border-[#62C3CF]/50 bg-[#1C7D8A]/20 text-[#62C3CF]'
                  : 'border-white/[0.08] bg-[#1C2027] text-[#D5DAE2] hover:border-[#62C3CF]/40'
              }`}
            >
              {isEn ? 'Count integer m' : 'Đếm m ∈ ℤ'}
            </button>

            <button
              type="button"
              onClick={handleCopyDiscussion}
              className="inline-flex items-center gap-1 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 text-[11px] font-medium text-[#D5DAE2] hover:border-[#62C3CF]/50 hover:text-[#F2F4F7] whitespace-nowrap"
            >
              {copiedTable ? (
                <Check className="h-3 w-3 text-[#5BB98C]" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3 text-[#9BA3B0]" aria-hidden="true" />
              )}
              {copiedTable ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
            </button>
          </div>
        </div>

        {intMEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0E1013] px-4 py-2 text-[11.5px] font-mono">
            <div className="flex flex-wrap items-center gap-2 text-[#D5DAE2]">
              <span>m ∈ ℤ ∩ [</span>
              <input
                type="number"
                step={1}
                value={intMAlpha}
                onChange={(e) => setIntMAlpha(Math.round(Number(e.target.value) || 0))}
                className="w-16 rounded border border-white/[0.08] bg-[#1C2027] px-1.5 py-0.5 text-center text-[#F2F4F7]"
              />
              <span>;</span>
              <input
                type="number"
                step={1}
                value={intMBeta}
                onChange={(e) => setIntMBeta(Math.round(Number(e.target.value) || 0))}
                className="w-16 rounded border border-white/[0.08] bg-[#1C2027] px-1.5 py-0.5 text-center text-[#F2F4F7]"
              />
              <span>]</span>
            </div>
            {integerMStats && (
              <div className="flex flex-wrap items-center gap-3 text-[#62C3CF]">
                <span>{isEn ? `Count: ${integerMStats.count}` : `Số giá trị: ${integerMStats.count}`}</span>
                <span>{isEn ? `Sum: ${integerMStats.sum}` : `Tổng: ${integerMStats.sum}`}</span>
                {integerMStats.values.length > 0 && integerMStats.values.length <= 20 && (
                  <span className="text-[#9BA3B0]">({integerMStats.values.join(', ')})</span>
                )}
                {integerMStats.truncated && (
                  <span className="text-[#E0B46A]">{isEn ? '(capped at 2000)' : '(giới hạn 2000 mốc)'}</span>
                )}
              </div>
            )}
          </div>
        )}

        {manualCopyText && (
          <div className="border-b border-white/[0.08] bg-[#0E1013] p-2.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#E0B46A]">
              <span>
                {isEn
                  ? 'Clipboard blocked — select and copy manually:'
                  : 'Trình duyệt chặn clipboard — hãy bôi đen để sao chép thủ công:'}
              </span>
              <button
                type="button"
                onClick={() => setManualCopyText(null)}
                className="text-[#9BA3B0] hover:text-[#F2F4F7]"
              >
                ×
              </button>
            </div>
            <textarea
              readOnly
              value={manualCopyText}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full h-24 rounded-[6px] border border-white/[0.08] bg-[#1C2027] p-2 font-mono text-[11px] text-[#D5DAE2] focus:outline-none"
            />
          </div>
        )}

        <div className="overflow-x-auto bg-[#0E1013]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] text-[11px] text-[#9BA3B0] bg-[#15181D]">
              <tr>
                <th className="px-4 py-2 font-medium">
                  {isEn ? 'Parameter condition' : 'Điều kiện tham số m'}
                </th>
                <th className="px-4 py-2 font-medium">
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
                <th className="px-4 py-2 font-medium">
                  {isEn ? 'Details' : 'Kết luận'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {discussionRows.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-3 text-center text-[#9BA3B0]">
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
                          ? 'bg-[#1C7D8A]/20 text-[#62C3CF]'
                          : matchesK
                            ? 'bg-[#5BB98C]/15 text-[#5BB98C]'
                            : dimmed
                              ? 'opacity-40 text-[#788292] hover:opacity-80'
                              : 'text-[#D5DAE2] hover:bg-[#1C2027]'
                      }`}
                    >
                      <td className="px-4 py-2 font-mono tabular-nums break-all sm:whitespace-nowrap">{c.label}</td>
                      <td className="px-4 py-2 font-mono font-semibold tabular-nums whitespace-nowrap">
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
                      <td className={`px-4 py-2 ${active ? 'text-[#D5DAE2]' : 'text-[#9BA3B0]'}`}>{c.summaryText}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
