import {
  BigD,
  BigDValue,
  bisectRootDecimal,
  evalEngineAstDecimal,
  evalStudioAstDecimal,
  formatSigDigits25,
  goldenSectionMinDecimal,
  isBigDFiniteReasonable,
} from '../features/graphing/core/highPrecision';
import {
  compileEngineAstFloat64,
  evalStudioAst,
  parseStudioEntry,
} from '../features/graphing/core/expression';
import { formatNumCompact } from './intersection_engine';
import {
  AdvancedCaseMeta,
  AdvancedCaseParams,
  AdvancedDiscussionRow,
  AdvancedSolveResult,
  buildDiscussionFromThresholds,
  buildScanGrid,
  collectModelCritYAndX,
  compileInnerU,
  dedupeBigD,
  dedupeXRoots,
  formatIntervalNotation,
  formatRootCountSummary,
  formatShort6,
  formatThreshold25,
  getModelPeriodicInfo,
  getNaturalDomainSpans,
  intersectDomainWithInterval,
  isInSpans,
  isNumOk,
  LevelSetRoot,
  MATH_HI,
  MATH_LO,
  parseBigDSafe,
  refineLocalExtremaDecimal,
  ResolvedXRoot,
  snapZeroNum,
  solveLevelSetDecimal,
  StageTRoot,
  uniqSortedBigD,
  uniqSortedNums,
} from './intersection_groups_ad';
import { compileParametricExpression } from './intersection_engine';
import { DomainInterval, MathematicalDataModel, VTFsLocale } from './types';

export type AllIntersectionGroupId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';

export type ExtendedCaseId =
  | 'E_line_mx_n'
  | 'E_line_pivot'
  | 'E_hx_plus_m'
  | 'E_tangent'
  | 'F_isolate'
  | 'G_count_interval'
  | 'G_count_composite_interval'
  | 'H_exact_k'
  | 'I_ineq'
  | 'J_extrema_abs_fx_plus_m'
  | 'J_extrema_f_abs_x_plus_m'
  | 'J_extrema_abs_f_abs_x_plus_m'
  | 'J_extrema_f_abs_x_minus_a_plus_m'
  | 'J_extrema_abs_f_u_plus_m';

export type AnyCaseId = AdvancedCaseMeta['id'] | ExtendedCaseId;

export type RootScope = 'all' | 'pos' | 'neg' | 'interval' | 'pos_neg_combo';
export type RootCountComparator = 'exact' | 'at_least' | 'at_most';
export type IneqOp = '>=' | '>' | '<=' | '<';
export type IneqQuantifier = 'forall' | 'exists';
export type IneqRhsMode = 'm' | 'g_of_m';
export type TangentMode = 'at_x0' | 'slope_m';

export interface ExtendedCaseMeta {
  id: ExtendedCaseId;
  group: 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  formula: string;
  labelVi: string;
  labelEn: string;
  keywords: string;
  needsN?: boolean;
  needsX0?: boolean;
  needsY0?: boolean;
  needsH?: boolean;
  needsTangentMode?: boolean;
  needsIsolateAB?: boolean;
  needsInterval?: boolean;
  needsU?: boolean;
  needsRootScope?: boolean;
  needsIneq?: boolean;
}

export const EXTENDED_INTERSECTION_CASES: ExtendedCaseMeta[] = [
  // Group E
  {
    id: 'E_line_mx_n',
    group: 'E',
    formula: 'f(x) = m·x + n',
    labelVi: 'Giao với đường thẳng hệ số góc m',
    labelEn: 'Line y = mx + n',
    keywords: 'duong thang f(x)=mx+n he so goc e',
    needsN: true,
  },
  {
    id: 'E_line_pivot',
    group: 'E',
    formula: 'f(x) = m(x − x₀) + y₀',
    labelVi: 'Chùm đường thẳng qua điểm cố định (x₀; y₀)',
    labelEn: 'Pencil of lines through (x₀, y₀)',
    keywords: 'chum duong thang diem co dinh x0 y0 f(x)=m(x-x0)+y0 e',
    needsX0: true,
    needsY0: true,
  },
  {
    id: 'E_hx_plus_m',
    group: 'E',
    formula: 'f(x) = h(x) + m',
    labelVi: 'Giao với đường cong h(x) tịnh tiến dọc',
    labelEn: 'Intersection with h(x) + m',
    keywords: 'f(x)=h(x)+m duong cong tinh tien e',
    needsH: true,
  },
  {
    id: 'E_tangent',
    group: 'E',
    formula: 'Tiếp tuyến y = f′(x₀)(x − x₀) + f(x₀)',
    labelVi: 'Tiếp tuyến tại x₀ hoặc theo hệ số góc m',
    labelEn: 'Tangent line at x₀ or slope m',
    keywords: 'tiep tuyen tangent dao ham he so goc e',
    needsX0: true,
    needsTangentMode: true,
  },
  // Group F
  {
    id: 'F_isolate',
    group: 'F',
    formula: 'H(x,m)=0 → m = φ(x)',
    labelVi: 'Cô lập tham số A(x) + m·B(x) = 0',
    labelEn: 'Isolate m from A(x) + m·B(x) = 0',
    keywords: 'co lap tham so m=phi(x) dieu kien chia f',
    needsIsolateAB: true,
  },
  // Group G
  {
    id: 'G_count_interval',
    group: 'G',
    formula: 'f(x) = m trên [a; b]',
    labelVi: 'Đếm nghiệm f(x) = m trên đoạn [a; b]',
    labelEn: 'Count roots of f(x) = m on [a, b]',
    keywords: 'dem nghiem doan [a;b] g',
    needsInterval: true,
  },
  {
    id: 'G_count_composite_interval',
    group: 'G',
    formula: 'f(u(x)) = m trên [a; b]',
    labelVi: 'Đếm nghiệm f(u(x)) = m trên [a; b] qua t = u(x)',
    labelEn: 'Count roots of f(u(x)) = m on [a, b]',
    keywords: 'dem nghiem ham hop u(x) doan [a;b] g',
    needsInterval: true,
    needsU: true,
  },
  // Group H
  {
    id: 'H_exact_k',
    group: 'H',
    formula: 'Đúng k nghiệm / dấu / thuộc khoảng',
    labelVi: 'Tìm m có đúng k nghiệm (toàn miền / dương / âm / khoảng)',
    labelEn: 'Exact k roots (all / + / − / interval)',
    keywords: 'dung k nghiem duong am thuoc khoang h',
    needsRootScope: true,
    needsInterval: true,
  },
  // Group I
  {
    id: 'I_ineq',
    group: 'I',
    formula: 'BPT chứa m (∀x / ∃x)',
    labelVi: 'Bất phương trình f(x) ⋛ m với mọi x / có nghiệm',
    labelEn: 'Inequality f(x) ⋛ m (∀x / ∃x)',
    keywords: 'bat phuong trinh bpt voi moi x co nghiem i',
    needsIneq: true,
    needsInterval: true,
  },
  // Group J
  {
    id: 'J_extrema_abs_fx_plus_m',
    group: 'J',
    formula: 'Cực trị của |f(x) + m|',
    labelVi: 'Số cực trị của y = |f(x) + m| theo m',
    labelEn: 'Extrema count of |f(x) + m|',
    keywords: 'so cuc tri tri tuyet doi |f(x)+m| j',
  },
  {
    id: 'J_extrema_f_abs_x_plus_m',
    group: 'J',
    formula: 'Cực trị của f(|x|) + m',
    labelVi: 'Số cực trị của y = f(|x|) + m',
    labelEn: 'Extrema count of f(|x|) + m',
    keywords: 'so cuc tri f(|x|)+m j',
  },
  {
    id: 'J_extrema_abs_f_abs_x_plus_m',
    group: 'J',
    formula: 'Cực trị của |f(|x|) + m|',
    labelVi: 'Số cực trị của y = |f(|x|) + m| theo m',
    labelEn: 'Extrema count of |f(|x|) + m|',
    keywords: 'so cuc tri |f(|x|)+m| kep j',
  },
  {
    id: 'J_extrema_f_abs_x_minus_a_plus_m',
    group: 'J',
    formula: 'Cực trị của f(|x − a|) + m',
    labelVi: 'Số cực trị của y = f(|x − a|) + m',
    labelEn: 'Extrema count of f(|x − a|) + m',
    keywords: 'so cuc tri f(|x-a|)+m tinh tien j',
  },
  {
    id: 'J_extrema_abs_f_u_plus_m',
    group: 'J',
    formula: 'Cực trị của |f(u(x)) + m|',
    labelVi: 'Số cực trị của y = |f(u(x)) + m| theo m',
    labelEn: 'Extrema count of |f(u(x)) + m|',
    keywords: 'so cuc tri ham hop |f(u(x))+m| j',
    needsU: true,
  },
];

export interface ExtendedCaseParams extends AdvancedCaseParams {
  nVal: number;
  x0Val: number;
  y0Val: number;
  hExpr: string;
  tangentMode: TangentMode;
  isolateAExpr: string;
  isolateBExpr: string;
  intervalA: number;
  intervalB: number;
  intervalAInclusive?: boolean;
  intervalBInclusive?: boolean;
  intervalAInf?: boolean;
  intervalBInf?: boolean;
  rootScope: RootScope;
  rootComparator?: RootCountComparator;
  rootTargetK?: number;
  comboPosCount?: number;
  comboNegCount?: number;
  countMultiplicity?: boolean;
  ineqOp: IneqOp;
  ineqQuantifier: IneqQuantifier;
  ineqRhsMode?: IneqRhsMode;
}

export interface ExtendedSolveResult extends Omit<AdvancedSolveResult, 'caseId'> {
  caseId: AnyCaseId;
  /** Optional second curve to draw directly (e.g. y = mx + n, tangent line, h(x) + m) */
  evalAuxCurve?: ((x: number) => number) | null;
  auxCurveLabel?: string;
  /** Whether roots/dots should plot at (x, yTransformedNum) directly instead of flat targetY */
  plotRootsAtOwnY?: boolean;
  /** Custom count badge label when not root count (e.g. extrema count or TRUE/FALSE) */
  badgeLabel?: string;
  /** Excluded points / division conditions (Group F) or inequality summary (Group I) */
  extraNotes?: string[];
  /** Highlight condition label for discussion rows (Group H/I) */
  conditionResultText?: string;
  /** Step-by-step solution (copyable as LaTeX) */
  stepsText?: string[];
  stepsLatex?: string[];
  /** Exact inequality summary (e.g. "m < 2") */
  ineqConditionText?: string;
  /** Whether min/max are attained (vs inf/sup) */
  minAttained?: boolean;
  maxAttained?: boolean;
}

function isExtendedCaseId(id: string): id is ExtendedCaseId {
  return EXTENDED_INTERSECTION_CASES.some((c) => c.id === id);
}

/** Central finite derivative in 64-digit BigD (accurate to ~28 digits) */
function evalDerivDecimal(
  fDec: (x: BigDValue) => BigDValue | null,
  x: BigDValue
): BigDValue | null {
  const h = new BigD('1e-18');
  const f1 = fDec(x.plus(h));
  const f0 = fDec(x.minus(h));
  if (!isBigDFiniteReasonable(f1) || !isBigDFiniteReasonable(f0)) return null;
  const d = f1.minus(f0).div(h.times(2));
  return d.abs().lt('1e-30') ? new BigD(0) : d;
}

function evalDerivNum(fNum: (x: number) => number, x: number): number {
  const h = 1e-6;
  const f1 = fNum(x + h);
  const f0 = fNum(x - h);
  if (!Number.isFinite(f1) || !Number.isFinite(f0)) return NaN;
  return (f1 - f0) / (2 * h);
}

function filterByScope(
  roots: LevelSetRoot[],
  scope: RootScope,
  lo: number,
  hi: number,
  loIncl = true,
  hiIncl = true
): LevelSetRoot[] {
  return roots.filter((r) => {
    const x = r.xDec.toNumber();
    if (scope === 'pos') return x > 1e-12;
    if (scope === 'neg') return x < -1e-12;
    if (scope === 'interval') {
      const okL = Number.isFinite(lo) ? (loIncl ? x >= lo - 1e-10 : x > lo + 1e-10) : true;
      const okR = Number.isFinite(hi) ? (hiIncl ? x <= hi + 1e-10 : x < hi - 1e-10) : true;
      return okL && okR;
    }
    return true;
  });
}

function effectiveRootCount(roots: LevelSetRoot[], countMult: boolean): number {
  if (!countMult) return roots.length;
  return roots.reduce((acc, r) => acc + Math.max(1, r.multiplicity ?? 1), 0);
}

function countLocalExtremaNum(
  fn: (x: number) => number,
  lo: number,
  hi: number,
  extraXs: number[] = []
): { count: number; xs: number[] } {
  const grid = buildScanGrid(extraXs).filter((x) => x >= lo && x <= hi);
  if (grid.length < 3) return { count: 0, xs: [] };
  const ys = grid.map((x) => {
    const v = fn(x);
    return isNumOk(v) ? v : NaN;
  });

  // Track monotonic direction across consecutive finite samples (skipping jump poles)
  const extremaXs: number[] = [];
  let lastDir: -1 | 0 | 1 = 0;
  let lastX = grid[0];
  let lastY = ys[0];

  for (let i = 1; i < grid.length; i++) {
    const y = ys[i];
    const x = grid[i];
    if (!Number.isFinite(y)) {
      lastDir = 0;
      lastY = NaN;
      continue;
    }
    if (!Number.isFinite(lastY)) {
      lastY = y;
      lastX = x;
      continue;
    }
    const dy = y - lastY;
    const dx = x - lastX;
    if (dx <= 0) continue;
    // Pole jump guard
    if (Math.abs(dy) > Math.max(40, 2000 * dx)) {
      lastDir = 0;
      lastY = y;
      lastX = x;
      continue;
    }
    const eps = 1e-9 * Math.max(1, Math.abs(y), Math.abs(lastY));
    const dir: -1 | 0 | 1 = dy > eps ? 1 : dy < -eps ? -1 : 0;
    if (dir !== 0) {
      if (lastDir !== 0 && dir !== lastDir) {
        extremaXs.push(lastX);
      }
      lastDir = dir;
    }
    lastY = y;
    lastX = x;
  }

  // Dedupe nearby extrema candidates
  const dedup: number[] = [];
  for (const ex of extremaXs) {
    if (dedup.length === 0 || Math.abs(ex - dedup[dedup.length - 1]) > 0.01) {
      dedup.push(snapZeroNum(ex));
    }
  }
  return { count: dedup.length, xs: dedup };
}

/**
 * Checks whether f(x) = target crosses zero (odd-multiplicity sign change) at x0
 */
function isSignChangeAt(fNum: (x: number) => number, x0: number): boolean {
  const epss = [1e-5, 1e-4, 1e-3];
  for (const eps of epss) {
    const l = fNum(x0 - eps);
    const r = fNum(x0 + eps);
    if (isNumOk(l) && isNumOk(r)) {
      if (Math.abs(l) < 1e-12 || Math.abs(r) < 1e-12) continue;
      return l * r < 0;
    }
  }
  return false;
}

/**
 * Solves any Group E–J problem strictly read-only from MathematicalDataModel
 * in 64-digit BigD precision (rounded from digit 26 to digit 25).
 */
export function solveExtendedCaseEJ(
  model: MathematicalDataModel,
  caseId: ExtendedCaseId,
  params: ExtendedCaseParams,
  locale: VTFsLocale = 'vi',
  options?: { skipDiscussion?: boolean }
): ExtendedSolveResult {
  const isEn = locale === 'en';
  const meta = EXTENDED_INTERSECTION_CASES.find((c) => c.id === caseId)!;

  if (!model.supported || !model.ast) {
    return {
      supported: false,
      unsupportedReason: isEn
        ? 'Function f(x) is not analyzed or unsupported — cannot run intersection solver.'
        : 'Hàm số f(x) chưa phân tích thành công hoặc chưa hỗ trợ.',
      caseId,
      rootCount: 'Unsupported',
      equationText: meta.formula,
      targetY: null,
      targetLines: [],
      stageT: [],
      xRoots: [],
      evalOriginal: null,
      evalTransformed: null,
      transformedLabel: meta.formula,
      explanation: isEn ? 'Unsupported.' : 'Chưa hỗ trợ.',
      discussion: [],
    };
  }

  const fAst = model.ast;
  const fNumRaw = compileEngineAstFloat64(fAst);
  const spans = getNaturalDomainSpans(model);
  const perInfo = getModelPeriodicInfo(model);
  const fNum = (x: number) => (spans.length > 0 && !isInSpans(x, spans) ? NaN : fNumRaw(x));
  const fDec = (x: BigDValue): BigDValue | null => {
    if (spans.length > 0 && !isInSpans(x.toNumber(), spans)) return null;
    return evalEngineAstDecimal(fAst, x);
  };

  const { critXs, critYsDec } = collectModelCritYAndX(model, fDec);
  const mDecOverride = parseBigDSafe(params.mValueDec);
  const mVal = mDecOverride ? mDecOverride.toNumber() : Number.isFinite(params.mValue) ? params.mValue : 0;
  const mDec = mDecOverride ?? new BigD(mVal);
  const nVal = Number.isFinite(params.nVal) ? params.nVal : 0;
  const x0Val = Number.isFinite(params.x0Val) ? params.x0Val : 0;
  const y0Val = Number.isFinite(params.y0Val) ? params.y0Val : 0;

  const rawLo = params.intervalAInf ? -Infinity : params.intervalA;
  const rawHi = params.intervalBInf ? Infinity : params.intervalB;
  const intLo = Math.min(rawLo, rawHi);
  const intHi = Math.max(rawLo, rawHi);
  const intLoIncl =
    !Number.isFinite(intLo)
      ? false
      : rawLo <= rawHi
        ? params.intervalAInclusive ?? true
        : params.intervalBInclusive ?? true;
  const intHiIncl =
    !Number.isFinite(intHi)
      ? false
      : rawLo <= rawHi
        ? params.intervalBInclusive ?? true
        : params.intervalAInclusive ?? true;
  const intLabel = formatIntervalNotation(intLo, intHi, intLoIncl, intHiIncl, locale);

  const solveOptsBase = (extra?: {
    xMin?: number;
    xMax?: number;
    loInclusive?: boolean;
    hiInclusive?: boolean;
    hintXs?: number[];
    domainSpans?: DomainInterval[];
  }) => ({
    domainSpans: extra?.domainSpans ?? spans,
    hintXs: extra?.hintXs ?? critXs,
    xMin: extra?.xMin,
    xMax: extra?.xMax,
    loInclusive: extra?.loInclusive,
    hiInclusive: extra?.hiInclusive,
    periodicT: perInfo.isPeriodic ? perInfo.period : undefined,
    periodicText: perInfo.isPeriodic ? perInfo.periodText : undefined,
  });

  const wrapRoots = (
    list: LevelSetRoot[],
    yFn: (x: number) => number
  ): ResolvedXRoot[] =>
    list.map((item) => {
      const xn = snapZeroNum(item.xDec.toNumber());
      return {
        xNum: xn,
        yTransformedNum: yFn(xn),
        xText25: formatSigDigits25(item.xDec),
        isApprox: !item.exact,
      };
    });

  // Evaluate exact one-sided limit of f as x -> x0 from side (+1 right, -1 left)
  const evalOneSidedLimitAt = (x0: number, side: 1 | -1): { val: number; dec: BigDValue | null; isInf: 'pos' | 'neg' | null } => {
    // Check variation table criticalPoints first (exact symbolic limits!)
    for (const pt of model.criticalPoints) {
      if (pt.isInfinity) continue;
      if (Math.abs(pt.xNumeric - x0) < 1e-9) {
        const lim = side === 1 ? pt.rightLimit : pt.leftLimit;
        if (lim) {
          if (lim.kind === 'pos_inf') return { val: Infinity, dec: null, isInf: 'pos' };
          if (lim.kind === 'neg_inf') return { val: -Infinity, dec: null, isInf: 'neg' };
          if (lim.kind === 'finite' && typeof lim.numeric === 'number') {
            const d = parseBigDSafe(lim.decimalStr) ?? parseBigDSafe(lim.numeric);
            return { val: lim.numeric, dec: d, isInf: null };
          }
        }
      }
    }
    // High-precision probe approaching x0 from `side`
    const hs = [1e-4, 1e-6, 1e-8, 1e-10];
    let prev: BigDValue | null = null;
    for (const h of hs) {
      const xTry = new BigD(x0).plus(side * h);
      const yTry = evalEngineAstDecimal(fAst, xTry);
      if (!isBigDFiniteReasonable(yTry)) continue;
      if (prev && yTry.minus(prev).abs().lt('1e-5')) {
        return { val: yTry.toNumber(), dec: yTry, isInf: null };
      }
      if (prev && yTry.abs().gt(prev.abs().times(8)) && yTry.abs().gt(100)) {
        return { val: yTry.gt(0) ? Infinity : -Infinity, dec: null, isInf: yTry.gt(0) ? 'pos' : 'neg' };
      }
      prev = yTry;
    }
    if (prev) return { val: prev.toNumber(), dec: prev, isInf: null };
    return { val: NaN, dec: null, isInf: null };
  };

  /**
   * Computes exact inf/sup AND whether they are attained (min vs inf, max vs sup)
   * on `D ∩ interval`, properly accounting for open bounds, ±∞, and removable holes
   * (e.g. (x²−1)/(x−1) on [0; 1] has sup = 2 NOT attained -> maxAttained = false!).
   */
  const getExtremaOnInterval = (
    lo: number,
    hi: number,
    loIncl = true,
    hiIncl = true
  ) => {
    const subSpans = intersectDomainWithInterval(spans, lo, hi, loIncl, hiIncl);
    if (subSpans.length === 0) {
      return {
        anyValid: false,
        hitsPole: true,
        hasExcludedInside: true,
        minVal: NaN,
        maxVal: NaN,
        minValDec: null as BigDValue | null,
        maxValDec: null as BigDValue | null,
        minAttained: false,
        maxAttained: false,
        minX: NaN,
        maxX: NaN,
        ya: NaN,
        yb: NaN,
        yaDec: null as BigDValue | null,
        ybDec: null as BigDValue | null,
      };
    }

    const isFullInterval =
      subSpans.length === 1 &&
      Math.abs(subSpans[0].left.numeric - lo) < 1e-11 &&
      Math.abs(subSpans[0].right.numeric - hi) < 1e-11 &&
      subSpans[0].left.inclusive === loIncl &&
      subSpans[0].right.inclusive === hiIncl;
    let hasExcludedInside = !isFullInterval;

    // Track inf/sup with attainment flags!
    let minVal = Infinity;
    let maxVal = -Infinity;
    let minValDec: BigDValue | null = null;
    let maxValDec: BigDValue | null = null;
    let minAttained = false;
    let maxAttained = false;
    let minX = NaN;
    let maxX = NaN;
    let anyValid = false;
    let hitsPole = false;

    const consider = (val: number, dec: BigDValue | null, attained: boolean, xPos: number) => {
      if (!Number.isFinite(val) && val !== Infinity && val !== -Infinity) return;
      anyValid = true;
      const tol = 1e-10 * Math.max(1, Math.abs(val === Infinity || val === -Infinity ? 1 : val));
      if (val < minVal - tol) {
        minVal = val;
        minValDec = Number.isFinite(val) ? dec : null;
        minAttained = Number.isFinite(val) && attained;
        minX = xPos;
      } else if (Math.abs(val - minVal) <= tol && attained) {
        minAttained = true;
        if (dec && !minValDec) minValDec = dec;
      }
      if (val > maxVal + tol) {
        maxVal = val;
        maxValDec = Number.isFinite(val) ? dec : null;
        maxAttained = Number.isFinite(val) && attained;
        maxX = xPos;
      } else if (Math.abs(val - maxVal) <= tol && attained) {
        maxAttained = true;
        if (dec && !maxValDec) maxValDec = dec;
      }
    };

    const evalAtDec = (x: number): { ok: boolean; val: number; dec: BigDValue | null } => {
      if (!isInSpans(x, subSpans)) return { ok: false, val: NaN, dec: null };
      const vd = evalEngineAstDecimal(fAst, new BigD(x));
      if (!isBigDFiniteReasonable(vd)) return { ok: false, val: NaN, dec: null };
      return { ok: true, val: vd.toNumber(), dec: vd };
    };

    // 1. Inspect every sub-interval of D ∩ interval
    for (const sp of subSpans) {
      const sL = sp.left.numeric;
      const sR = sp.right.numeric;

      if (sp.isSinglePoint) {
        const ev = evalAtDec(sL);
        if (ev.ok) consider(ev.val, ev.dec, true, sL);
        continue;
      }

      // Check left boundary (closed = attained, open = one-sided limit NOT attained)
      if (!Number.isFinite(sL)) {
        // Limit as x -> -Inf from model.criticalPoints
        const infPt = model.criticalPoints.find((p) => p.isInfinity === 'neg');
        if (infPt?.rightLimit) {
          if (infPt.rightLimit.kind === 'neg_inf') consider(-Infinity, null, false, -Infinity);
          else if (infPt.rightLimit.kind === 'pos_inf') consider(Infinity, null, false, -Infinity);
          else if (infPt.rightLimit.kind === 'finite' && typeof infPt.rightLimit.numeric === 'number') {
            consider(infPt.rightLimit.numeric, parseBigDSafe(infPt.rightLimit.decimalStr), false, -Infinity);
          }
        } else {
          // Probe large negative
          const probes = [-50, -500, -5000];
          const vals = probes.map((x) => fNumRaw(x)).filter(isNumOk);
          if (vals.length > 0) consider(vals[vals.length - 1], null, false, -Infinity);
        }
      } else if (sp.left.inclusive) {
        const ev = evalAtDec(sL);
        if (ev.ok) consider(ev.val, ev.dec, true, sL);
      } else {
        hasExcludedInside = true;
        const limR = evalOneSidedLimitAt(sL, 1);
        if (limR.isInf === 'pos') consider(Infinity, null, false, sL);
        else if (limR.isInf === 'neg') consider(-Infinity, null, false, sL);
        else if (Number.isFinite(limR.val)) consider(limR.val, limR.dec, false, sL);
      }

      // Check right boundary
      if (!Number.isFinite(sR)) {
        const infPt = model.criticalPoints.find((p) => p.isInfinity === 'pos');
        if (infPt?.leftLimit) {
          if (infPt.leftLimit.kind === 'neg_inf') consider(-Infinity, null, false, Infinity);
          else if (infPt.leftLimit.kind === 'pos_inf') consider(Infinity, null, false, Infinity);
          else if (infPt.leftLimit.kind === 'finite' && typeof infPt.leftLimit.numeric === 'number') {
            consider(infPt.leftLimit.numeric, parseBigDSafe(infPt.leftLimit.decimalStr), false, Infinity);
          }
        } else {
          const probes = [50, 500, 5000];
          const vals = probes.map((x) => fNumRaw(x)).filter(isNumOk);
          if (vals.length > 0) consider(vals[vals.length - 1], null, false, Infinity);
        }
      } else if (sp.right.inclusive) {
        const ev = evalAtDec(sR);
        if (ev.ok) consider(ev.val, ev.dec, true, sR);
      } else {
        hasExcludedInside = true;
        const limL = evalOneSidedLimitAt(sR, -1);
        if (limL.isInf === 'pos') consider(Infinity, null, false, sR);
        else if (limL.isInf === 'neg') consider(-Infinity, null, false, sR);
        else if (Number.isFinite(limL.val)) consider(limL.val, limL.dec, false, sR);
      }

      // Interior scan on finite clamp of this sub-interval
      const scanLo = Number.isFinite(sL) ? sL : Math.max(-50, Number.isFinite(sR) ? sR - 40 : -40);
      const scanHi = Number.isFinite(sR) ? sR : Math.min(50, Number.isFinite(sL) ? sL + 40 : 40);
      if (scanHi > scanLo + 1e-12) {
        const spanW = scanHi - scanLo;
        const N = 220;
        let bestMinX = scanLo + spanW * 0.5;
        let bestMinY = Infinity;
        let bestMaxX = scanLo + spanW * 0.5;
        let bestMaxY = -Infinity;
        for (let i = 1; i < N; i++) {
          const x = scanLo + (spanW * i) / N;
          const y = fNumRaw(x);
          if (!isNumOk(y)) {
            hitsPole = true;
            continue;
          }
          if (y < bestMinY) {
            bestMinY = y;
            bestMinX = x;
          }
          if (y > bestMaxY) {
            bestMaxY = y;
            bestMaxX = x;
          }
        }
        const dx = spanW / N;
        if (Number.isFinite(bestMinY)) {
          const loR = Math.max(scanLo + 1e-9, bestMinX - dx * 1.5);
          const hiR = Math.min(scanHi - 1e-9, bestMinX + dx * 1.5);
          if (hiR > loR) {
            const ref = goldenSectionMinDecimal(
              (x) => {
                const xn = x.toNumber();
                if (!isInSpans(xn, subSpans)) return null;
                const v = evalEngineAstDecimal(fAst, x);
                return isBigDFiniteReasonable(v) ? v : null;
              },
              loR,
              hiR
            );
            if (ref) {
              const yd = evalEngineAstDecimal(fAst, ref.x);
              if (isBigDFiniteReasonable(yd)) consider(yd.toNumber(), yd, true, ref.x.toNumber());
            }
          }
        }
        if (Number.isFinite(bestMaxY)) {
          const loR = Math.max(scanLo + 1e-9, bestMaxX - dx * 1.5);
          const hiR = Math.min(scanHi - 1e-9, bestMaxX + dx * 1.5);
          if (hiR > loR) {
            const ref = goldenSectionMinDecimal(
              (x) => {
                const xn = x.toNumber();
                if (!isInSpans(xn, subSpans)) return null;
                const v = evalEngineAstDecimal(fAst, x);
                return isBigDFiniteReasonable(v) ? v.neg() : null;
              },
              loR,
              hiR
            );
            if (ref) {
              const yd = evalEngineAstDecimal(fAst, ref.x);
              if (isBigDFiniteReasonable(yd)) consider(yd.toNumber(), yd, true, ref.x.toNumber());
            }
          }
        }
      }
    }

    // 2. Check ALL exact critical points inside [lo, hi] (including holes & poles!)
    for (const pt of model.criticalPoints) {
      if (pt.isInfinity) continue;
      if (pt.xNumeric < lo - 1e-10 || pt.xNumeric > hi + 1e-10) continue;
      const inReq =
        (loIncl ? pt.xNumeric >= lo - 1e-10 : pt.xNumeric > lo + 1e-10) &&
        (hiIncl ? pt.xNumeric <= hi + 1e-10 : pt.xNumeric < hi - 1e-10);
      if (!inReq) continue;
      if (!pt.inDomain || !pt.fExists) {
        hitsPole = true;
        hasExcludedInside = true;
        if (pt.leftLimit?.kind === 'neg_inf' || pt.rightLimit?.kind === 'neg_inf') {
          consider(-Infinity, null, false, pt.xNumeric);
        }
        if (pt.leftLimit?.kind === 'pos_inf' || pt.rightLimit?.kind === 'pos_inf') {
          consider(Infinity, null, false, pt.xNumeric);
        }
        if (pt.leftLimit?.kind === 'finite' && typeof pt.leftLimit.numeric === 'number') {
          consider(pt.leftLimit.numeric, parseBigDSafe(pt.leftLimit.decimalStr), false, pt.xNumeric);
        }
        if (pt.rightLimit?.kind === 'finite' && typeof pt.rightLimit.numeric === 'number') {
          consider(pt.rightLimit.numeric, parseBigDSafe(pt.rightLimit.decimalStr), false, pt.xNumeric);
        }
      } else if (pt.fValue && Number.isFinite(pt.fValue.numeric)) {
        const ev = evalAtDec(pt.xNumeric);
        if (ev.ok) consider(ev.val, ev.dec, true, pt.xNumeric);
      }
    }

    const yaDec = Number.isFinite(lo) && loIncl && isInSpans(lo, subSpans) ? evalEngineAstDecimal(fAst, new BigD(lo)) : null;
    const ybDec = Number.isFinite(hi) && hiIncl && isInSpans(hi, subSpans) ? evalEngineAstDecimal(fAst, new BigD(hi)) : null;

    return {
      anyValid,
      hitsPole,
      hasExcludedInside,
      minVal,
      maxVal,
      minValDec,
      maxValDec,
      minAttained,
      maxAttained,
      minX,
      maxX,
      ya: isBigDFiniteReasonable(yaDec) ? yaDec.toNumber() : NaN,
      yb: isBigDFiniteReasonable(ybDec) ? ybDec.toNumber() : NaN,
      yaDec: isBigDFiniteReasonable(yaDec) ? yaDec : null,
      ybDec: isBigDFiniteReasonable(ybDec) ? ybDec : null,
    };
  };

  // Helper to check continuity + right-side monotonicity of f at x0 (for f(|x−a|)+m extrema!)
  const checkAbsCornerExtremumAt = (x0: number): boolean => {
    const val0 = fNum(x0);
    if (!isNumOk(val0)) return false;
    const limR = evalOneSidedLimitAt(x0, 1);
    if (!Number.isFinite(limR.val) || Math.abs(limR.val - val0) > 1e-4 * Math.max(1, Math.abs(val0))) {
      return false;
    }
    // Verify strictly monotone (non-constant) on a small right neighborhood (x0, x0 + delta]
    const deltas = [1e-4, 5e-4, 2e-3, 1e-2];
    let prevY = val0;
    let dir: -1 | 0 | 1 = 0;
    for (const d of deltas) {
      const y = fNum(x0 + d);
      if (!isNumOk(y)) return false;
      const dy = y - prevY;
      const eps = 1e-10 * Math.max(1, Math.abs(y), Math.abs(prevY));
      if (Math.abs(dy) <= eps) continue;
      const curDir: -1 | 1 = dy > 0 ? 1 : -1;
      if (dir !== 0 && curDir !== dir) return false;
      dir = curDir;
      prevY = y;
    }
    return dir !== 0;
  };

  // Helper to find exact extrema of a function including beyond ±40 via criticalPoints & grid
  const findAllLocalExtrema = (
    fn: (x: number) => number,
    lo = -Infinity,
    hi = Infinity,
    extraXs: number[] = []
  ): { count: number; xs: number[] } => {
    const scanLo = Number.isFinite(lo) ? lo : MATH_LO;
    const scanHi = Number.isFinite(hi) ? hi : MATH_HI;
    const gridExt = countLocalExtremaNum(fn, scanLo, scanHi, extraXs);
    // Merge exact local_max / local_min from variation table if within (lo, hi)
    const fromModel: number[] = [];
    if (fn === fNum) {
      for (const pt of model.criticalPoints) {
        if (pt.isInfinity) continue;
        if (pt.xNumeric <= lo + 1e-10 || pt.xNumeric >= hi - 1e-10) continue;
        if (
          pt.pointTypes.includes('local_max') ||
          pt.pointTypes.includes('local_min') ||
          (pt.fExists && pt.pointTypes.includes('non_differentiable'))
        ) {
          fromModel.push(snapZeroNum(pt.xNumeric));
        }
      }
    }
    const merged = uniqSortedNums([...fromModel, ...gridExt.xs]);
    return { count: merged.length, xs: merged };
  };

  // Evaluate single case
  switch (caseId) {
    // -------------------- GROUP E --------------------
    case 'E_line_mx_n': {
      const mD = new BigD(mVal);
      const nD = new BigD(nVal);
      const lineNum = (x: number) => mVal * x + nVal;
      const diffNum = (x: number) => {
        const y = fNum(x);
        return Number.isFinite(y) ? y - lineNum(x) : NaN;
      };
      const diffDec = (x: BigDValue): BigDValue | null => {
        const y = fDec(x);
        return isBigDFiniteReasonable(y) ? y.minus(mD.times(x).plus(nD)) : null;
      };
      const res = solveLevelSetDecimal(diffNum, diffDec, new BigD(0), {
        domainSpans: spans,
        hintXs: critXs,
      });
      const xs = wrapRoots(res.roots, fNum);
      const rc = res.infinite ? 'Inf' : xs.length;
      const lineStr = `${formatNumCompact(mVal, locale)}·x + ${formatNumCompact(nVal, locale)}`;

      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : (() => {
            // Find critical slopes m where f'(x) = m and f(x) = mx + n (refined in 64-digit BigD!)
            const tangMsD: BigDValue[] = [];
            const grid = buildScanGrid();
            const tangFn = (x: number) => {
              const y = fNum(x);
              const d = evalDerivNum(fNum, x);
              return isNumOk(y) && isNumOk(d) ? d * x + nVal - y : NaN;
            };
            const tangDec = (x: BigDValue): BigDValue | null => {
              const y = fDec(x);
              const d = evalDerivDecimal(fDec, x);
              if (!isBigDFiniteReasonable(y) || !isBigDFiniteReasonable(d)) return null;
              return d.times(x).plus(nD).minus(y);
            };
            let prev = tangFn(grid[0]);
            for (let i = 1; i < grid.length; i++) {
              const cur = tangFn(grid[i]);
              if (Number.isFinite(prev) && Number.isFinite(cur) && prev * cur < 0) {
                const xr = bisectRootDecimal(tangDec, grid[i - 1], grid[i]);
                const slopeD = xr ? evalDerivDecimal(fDec, xr) : null;
                if (isBigDFiniteReasonable(slopeD) && slopeD.abs().lt(50)) {
                  tangMsD.push(slopeD);
                }
              }
              prev = cur;
            }
            return buildDiscussionFromThresholds(
              uniqSortedBigD(tangMsD, new BigD('1e-18')),
              (mm, mmDec) => {
                const mmD = mmDec ?? new BigD(mm);
                const r = solveLevelSetDecimal(
                  (x) => fNum(x) - (mm * x + nVal),
                  (x) => {
                    const y = fDec(x);
                    return isBigDFiniteReasonable(y) ? y.minus(mmD.times(x).plus(nD)) : null;
                  },
                  new BigD(0),
                  { domainSpans: spans, hintXs: critXs }
                );
                return { rootCount: r.infinite ? 'Inf' : r.roots.length };
              },
              locale
            );
          })();

      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(x) = ${lineStr}`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: fNum,
        evalAuxCurve: lineNum,
        auxCurveLabel: `y = ${lineStr}`,
        plotRootsAtOwnY: true,
        transformedLabel: 'f(x)',
        explanation: `f(x) = ${lineStr} ⇒ ${formatRootCountSummary(rc, locale)}`,
        discussion,
      };
    }

    case 'E_line_pivot': {
      const mD = new BigD(mVal);
      const x0D = new BigD(x0Val);
      const y0D = new BigD(y0Val);
      const lineNum = (x: number) => mVal * (x - x0Val) + y0Val;
      const diffNum = (x: number) => {
        const y = fNum(x);
        return Number.isFinite(y) ? y - lineNum(x) : NaN;
      };
      const diffDec = (x: BigDValue): BigDValue | null => {
        const y = fDec(x);
        return isBigDFiniteReasonable(y) ? y.minus(mD.times(x.minus(x0D)).plus(y0D)) : null;
      };
      const res = solveLevelSetDecimal(diffNum, diffDec, new BigD(0), {
        domainSpans: spans,
        hintXs: [...critXs, x0Val],
      });
      const xs = wrapRoots(res.roots, fNum);
      const rc = res.infinite ? 'Inf' : xs.length;
      const lineStr = `${formatNumCompact(mVal, locale)}(x − ${formatNumCompact(x0Val, locale)}) + ${formatNumCompact(y0Val, locale)}`;

      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : (() => {
            const tangMsD: BigDValue[] = [];
            const grid = buildScanGrid();
            const tangFn = (x: number) => {
              const y = fNum(x);
              const d = evalDerivNum(fNum, x);
              return isNumOk(y) && isNumOk(d) ? d * (x - x0Val) + y0Val - y : NaN;
            };
            const tangDec = (x: BigDValue): BigDValue | null => {
              const y = fDec(x);
              const d = evalDerivDecimal(fDec, x);
              if (!isBigDFiniteReasonable(y) || !isBigDFiniteReasonable(d)) return null;
              return d.times(x.minus(x0D)).plus(y0D).minus(y);
            };
            let prev = tangFn(grid[0]);
            for (let i = 1; i < grid.length; i++) {
              const cur = tangFn(grid[i]);
              if (Number.isFinite(prev) && Number.isFinite(cur) && prev * cur < 0) {
                const xr = bisectRootDecimal(tangDec, grid[i - 1], grid[i]);
                const slopeD = xr ? evalDerivDecimal(fDec, xr) : null;
                if (isBigDFiniteReasonable(slopeD) && slopeD.abs().lt(50)) {
                  tangMsD.push(slopeD);
                }
              }
              prev = cur;
            }
            return buildDiscussionFromThresholds(
              uniqSortedBigD(tangMsD, new BigD('1e-18')),
              (mm, mmDec) => {
                const mmD = mmDec ?? new BigD(mm);
                const r = solveLevelSetDecimal(
                  (x) => fNum(x) - (mm * (x - x0Val) + y0Val),
                  (x) => {
                    const y = fDec(x);
                    return isBigDFiniteReasonable(y)
                      ? y.minus(mmD.times(x.minus(x0D)).plus(y0D))
                      : null;
                  },
                  new BigD(0),
                  { domainSpans: spans, hintXs: [...critXs, x0Val] }
                );
                return { rootCount: r.infinite ? 'Inf' : r.roots.length };
              },
              locale
            );
          })();

      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(x) = ${lineStr}`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: fNum,
        evalAuxCurve: lineNum,
        auxCurveLabel: `y = ${lineStr}`,
        plotRootsAtOwnY: true,
        transformedLabel: 'f(x)',
        explanation: `f(x) = ${lineStr} ⇒ ${formatRootCountSummary(rc, locale)}`,
        discussion,
      };
    }

    case 'E_hx_plus_m': {
      const hParsed = parseStudioEntry(params.hExpr);
      if (!hParsed.ok || hParsed.kind !== 'explicit_y' || !hParsed.ast) {
        return {
          supported: false,
          unsupportedReason: isEn
            ? `Invalid h(x): ${hParsed.error ?? 'use variable x'}`
            : `Biểu thức h(x) không hợp lệ: ${hParsed.error ?? 'chỉ dùng biến x'}`,
          caseId,
          rootCount: 'Unsupported',
          equationText: `f(x) = h(x) + m`,
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: [],
          evalOriginal: fNum,
          evalTransformed: null,
          transformedLabel: 'f(x)',
          explanation: isEn ? 'Invalid h(x).' : 'h(x) chưa hợp lệ.',
          discussion: [],
        };
      }
      const hAst = hParsed.ast;
      const hNum = (x: number) => evalStudioAst(hAst, x, 0, 0);
      const hDec = (x: BigDValue) => evalStudioAstDecimal(hAst, x);
      const mD = new BigD(mVal);
      const gNum = (x: number) => {
        const y = fNum(x);
        const hv = hNum(x);
        return Number.isFinite(y) && Number.isFinite(hv) ? y - hv : NaN;
      };
      const gDec = (x: BigDValue): BigDValue | null => {
        const y = fDec(x);
        const hv = hDec(x);
        return isBigDFiniteReasonable(y) && isBigDFiniteReasonable(hv) ? y.minus(hv) : null;
      };
      const res = solveLevelSetDecimal(gNum, gDec, mD, {
        domainSpans: spans,
        hintXs: critXs,
      });
      const xs = wrapRoots(res.roots, fNum);
      const rc = res.infinite ? 'Inf' : xs.length;
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : (() => {
            const exts = refineLocalExtremaDecimal(gNum, gDec, MATH_LO, MATH_HI, critXs);
            const extYsD = exts.map((e) => e.yDec);
            return buildDiscussionFromThresholds(
              uniqSortedBigD(extYsD, new BigD('1e-18')),
              (mm, mmDec) => {
                const r = solveLevelSetDecimal(gNum, gDec, mmDec ?? new BigD(mm), {
                  domainSpans: spans,
                  hintXs: critXs,
                });
                return { rootCount: r.infinite ? 'Inf' : r.roots.length };
              },
              locale
            );
          })();
      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(x) = (${params.hExpr}) + ${formatNumCompact(mVal, locale)}`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: fNum,
        evalAuxCurve: (x) => {
          const hv = hNum(x);
          return Number.isFinite(hv) ? hv + mVal : NaN;
        },
        auxCurveLabel: `h(x) + ${formatNumCompact(mVal, locale)}`,
        plotRootsAtOwnY: true,
        transformedLabel: 'f(x)',
        explanation: `f(x) − h(x) = ${formatNumCompact(mVal, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        discussion,
      };
    }

    case 'E_tangent': {
      if (params.tangentMode === 'at_x0') {
        const x0D = new BigD(x0Val);
        const y0D = fDec(x0D);
        const kD = evalDerivDecimal(fDec, x0D);
        if (!isBigDFiniteReasonable(y0D) || !isBigDFiniteReasonable(kD)) {
          return {
            supported: false,
            unsupportedReason: isEn
              ? `f(x) is undefined or non-differentiable at x₀ = ${formatNumCompact(x0Val, locale)}.`
              : `Hàm f(x) không xác định hoặc không khả vi tại x₀ = ${formatNumCompact(x0Val, locale)}.`,
            caseId,
            rootCount: 'Unsupported',
            equationText: `Tiếp tuyến tại x₀ = ${formatNumCompact(x0Val, locale)}`,
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: fNum,
            transformedLabel: 'f(x)',
            explanation: isEn ? 'Undefined tangent.' : 'Không có tiếp tuyến tại x₀ này.',
            discussion: [],
          };
        }
        const y0N = y0D.toNumber();
        const kN = kD.toNumber();
        const tanNum = (x: number) => kN * (x - x0Val) + y0N;
        const tanDec = (x: BigDValue) => kD.times(x.minus(x0D)).plus(y0D);
        const res = solveLevelSetDecimal(
          (x) => fNum(x) - tanNum(x),
          (x) => {
            const y = fDec(x);
            return isBigDFiniteReasonable(y) ? y.minus(tanDec(x)) : null;
          },
          new BigD(0),
          { domainSpans: spans, hintXs: [x0Val, ...critXs] }
        );
        const xs = wrapRoots(res.roots, fNum);
        const rc = res.infinite ? 'Inf' : xs.length;
        const bTan = y0N - kN * x0Val;
        const tanLabel = `y = ${formatNumCompact(kN, locale)}x ${bTan >= 0 ? '+' : '−'} ${formatNumCompact(Math.abs(bTan), locale)}`;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: tanLabel,
          targetY: null,
          targetLines: [],
          stageT: [
            {
              tNum: kN,
              tText25: formatSigDigits25(kD),
              sourceLabel: `f′(${formatNumCompact(x0Val, locale)})`,
              xRoots: xs,
            },
          ],
          xRoots: xs,
          evalOriginal: fNum,
          evalTransformed: fNum,
          evalAuxCurve: tanNum,
          auxCurveLabel: tanLabel,
          plotRootsAtOwnY: true,
          transformedLabel: 'f(x)',
          explanation: `${isEn ? 'Tangent at' : 'Tiếp tuyến tại'} x₀=${formatNumCompact(x0Val, locale)}: ${tanLabel} · ${isEn ? 'intersections with f' : 'giao với f'}: ${rc === 'Inf' ? '∞' : rc}`,
          extraNotes: [
            `f(x₀) = ${formatSigDigits25(y0D)}`,
            `f′(x₀) = ${formatSigDigits25(kD)}`,
          ],
          discussion: [],
        };
      } else {
        // Tangent lines with slope m: solve f'(x) = m
        const mD = new BigD(mVal);
        const res = solveLevelSetDecimal(
          (x) => evalDerivNum(fNum, x),
          (x) => evalDerivDecimal(fDec, x),
          mD,
          { domainSpans: spans, hintXs: critXs }
        );
        const xs = wrapRoots(res.roots, fNum);
        const rc = res.infinite ? 'Inf' : xs.length;
        const firstTan =
          xs.length > 0
            ? (x: number) => mVal * (x - xs[0].xNum) + xs[0].yTransformedNum
            : null;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f′(x) = ${formatNumCompact(mVal, locale)}`,
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: xs,
          evalOriginal: fNum,
          evalTransformed: fNum,
          evalAuxCurve: firstTan,
          auxCurveLabel:
            xs.length > 0
              ? `${isEn ? 'Tangent #1' : 'Tiếp tuyến #1'} (k=${formatNumCompact(mVal, locale)})`
              : undefined,
          plotRootsAtOwnY: true,
          transformedLabel: 'f(x)',
          badgeLabel: isEn ? `${rc} tangent(s)` : `${rc === 'Inf' ? '∞' : rc} tiếp điểm`,
          explanation: `${isEn ? 'Solving f′(x) = m' : 'Giải f′(x) = m'} ⇒ ${formatRootCountSummary(rc, locale)}`,
          extraNotes: xs.slice(0, 6).map((pt, i) => {
            const b = pt.yTransformedNum - mVal * pt.xNum;
            return `#${i + 1} (${formatNumCompact(pt.xNum, locale)}; ${formatNumCompact(pt.yTransformedNum, locale)}): y = ${formatNumCompact(mVal, locale)}x ${b >= 0 ? '+' : '−'} ${formatNumCompact(Math.abs(b), locale)}`;
          }),
          discussion: [],
        };
      }
    }

    // -------------------- GROUP F --------------------
    case 'F_isolate': {
      const rawA = params.isolateAExpr.trim();
      const rawB = params.isolateBExpr.trim();
      if (/\bm\b/i.test(rawA) || /\bm\b/i.test(rawB)) {
        return {
          supported: false,
          unsupportedReason: isEn
            ? 'Nonlinear parameter m inside A or B is not supported — only affine form A(x) + m·B(x) = 0.'
            : 'Chưa hỗ trợ cô lập tham số phi tuyến (m nằm trong A hoặc B). Chỉ hỗ trợ dạng A(x) + m·B(x) = 0.',
          caseId,
          rootCount: 'Unsupported',
          equationText: 'A(x) + m·B(x) = 0',
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: [],
          evalOriginal: fNum,
          evalTransformed: null,
          transformedLabel: 'φ(x)',
          explanation: isEn ? 'Unsupported nonlinear m.' : 'Chưa hỗ trợ cô lập phi tuyến.',
          discussion: [],
        };
      }
      const pA = parseStudioEntry(rawA);
      const pB = parseStudioEntry(rawB);
      if (!pA.ok || !pA.ast || !pB.ok || !pB.ast) {
        return {
          supported: false,
          unsupportedReason: isEn
            ? 'Invalid A(x) or B(x) expression (use variable x).'
            : 'Biểu thức A(x) hoặc B(x) không hợp lệ (chỉ dùng biến x).',
          caseId,
          rootCount: 'Unsupported',
          equationText: 'A(x) + m·B(x) = 0',
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: [],
          evalOriginal: fNum,
          evalTransformed: null,
          transformedLabel: 'φ(x)',
          explanation: isEn ? 'Invalid A(x), B(x).' : 'A(x), B(x) chưa hợp lệ.',
          discussion: [],
        };
      }
      const aAst = pA.ast;
      const bAst = pB.ast;
      const aNum = (x: number) => evalStudioAst(aAst, x, 0, 0);
      const bNum = (x: number) => evalStudioAst(bAst, x, 0, 0);
      const aDec = (x: BigDValue) => evalStudioAstDecimal(aAst, x);
      const bDec = (x: BigDValue) => evalStudioAstDecimal(bAst, x);

      // Find division condition B(x) = 0
      const bZeros = solveLevelSetDecimal(bNum, bDec, new BigD(0));
      const divNotes: string[] = [];
      const alwaysRoots: ResolvedXRoot[] = [];
      if (bZeros.infinite) {
        const aZeros = solveLevelSetDecimal(aNum, aDec, new BigD(0));
        return {
          supported: true,
          caseId,
          rootCount: aZeros.infinite ? 'Inf' : aZeros.roots.length,
          equationText: `${rawA} = 0 (B(x) ≡ 0)`,
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: wrapRoots(aZeros.roots, aNum),
          evalOriginal: fNum,
          evalTransformed: aNum,
          transformedLabel: 'A(x)',
          explanation: isEn
            ? 'B(x) ≡ 0: cannot divide by B(x); equation reduces to A(x) = 0.'
            : 'B(x) ≡ 0: không chia được cho B(x); phương trình quy về A(x) = 0 (độc lập với m).',
          extraNotes: [isEn ? 'Division condition fails identically.' : 'Điều kiện chia B(x) ≠ 0 không thỏa mãn.'],
          discussion: [],
        };
      }

      if (bZeros.roots.length > 0) {
        for (const bz of bZeros.roots) {
          const av = aDec(bz.xDec);
          const xText = formatSigDigits25(bz.xDec);
          if (isBigDFiniteReasonable(av) && av.abs().lt('1e-25')) {
            divNotes.push(
              isEn
                ? `At x = ${xText}: B(x)=0 AND A(x)=0 ⇒ root for ALL m!`
                : `Tại x = ${formatNumCompact(bz.xDec.toNumber(), locale)}: B(x)=0 và A(x)=0 ⇒ là nghiệm với MỌI m!`
            );
            alwaysRoots.push({
              xNum: snapZeroNum(bz.xDec.toNumber()),
              yTransformedNum: mVal,
              xText25: xText,
              isApprox: !bz.exact,
            });
          } else {
            divNotes.push(
              isEn
                ? `Condition x ≠ ${formatNumCompact(bz.xDec.toNumber(), locale)} (B(x)=0, A(x)≠0 ⇒ not a root).`
                : `Điều kiện x ≠ ${formatNumCompact(bz.xDec.toNumber(), locale)} (vì B(x)=0 và A(x)≠0 ⇒ không là nghiệm).`
            );
          }
        }
      } else {
        divNotes.push(
          isEn
            ? 'B(x) ≠ 0 everywhere on ℝ — safe to divide.'
            : 'B(x) ≠ 0 trên miền xét — chia trực tiếp không mất nghiệm.'
        );
      }

      const phiNum = (x: number) => {
        const bv = bNum(x);
        const av = aNum(x);
        if (!Number.isFinite(av) || !Number.isFinite(bv) || Math.abs(bv) < 1e-11) return NaN;
        return -av / bv;
      };
      const phiDec = (x: BigDValue): BigDValue | null => {
        const bv = bDec(x);
        const av = aDec(x);
        if (!isBigDFiniteReasonable(av) || !isBigDFiniteReasonable(bv) || bv.abs().lt('1e-30')) {
          return null;
        }
        return av.neg().div(bv);
      };

      const res = solveLevelSetDecimal(phiNum, phiDec, new BigD(mVal));
      const allXs = dedupeXRoots([...wrapRoots(res.roots, () => mVal), ...alwaysRoots]);
      const rc = res.infinite ? 'Inf' : allXs.length;

      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : (() => {
            const exts = refineLocalExtremaDecimal(phiNum, phiDec, MATH_LO, MATH_HI);
            const extYsD = exts.map((e) => e.yDec);
            return buildDiscussionFromThresholds(
              uniqSortedBigD(extYsD, new BigD('1e-18')),
              (mm, mmDec) => {
                const r = solveLevelSetDecimal(phiNum, phiDec, mmDec ?? new BigD(mm));
                const combined = dedupeXRoots([...wrapRoots(r.roots, () => mm), ...alwaysRoots]);
                return { rootCount: r.infinite ? 'Inf' : combined.length };
              },
              locale
            );
          })();

      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `m = φ(x) = −(${rawA}) / (${rawB})`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatSigDigits25(mDec)}` }],
        stageT: [],
        xRoots: allXs,
        evalOriginal: fNum,
        evalTransformed: phiNum,
        transformedLabel: `φ(x) = −(${rawA})/(${rawB})`,
        explanation: `m = −(${rawA})/(${rawB}) = ${formatSigDigits25(mDec)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        extraNotes: divNotes,
        discussion,
      };
    }

    // -------------------- GROUP G --------------------
    case 'G_count_interval': {
      const subOpts = solveOptsBase({
        xMin: intLo,
        xMax: intHi,
        loInclusive: intLoIncl,
        hiInclusive: intHiIncl,
      });
      const res = solveLevelSetDecimal(fNum, fDec, mDec, subOpts);
      const xs = wrapRoots(res.roots, fNum);
      const rc = res.infinite ? 'Inf' : xs.length;
      const ext = getExtremaOnInterval(intLo, intHi, intLoIncl, intHiIncl);
      const thresholdsD = uniqSortedBigD([
        ...critYsDec.filter((yD) => {
          const y = yD.toNumber();
          return y >= ext.minVal - 1e-6 && y <= ext.maxVal + 1e-6;
        }),
        ...(ext.yaDec ? [ext.yaDec] : []),
        ...(ext.ybDec ? [ext.ybDec] : []),
      ]);
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : buildDiscussionFromThresholds(
            thresholdsD,
            (mm, mmDec) => {
              const r = solveLevelSetDecimal(fNum, fDec, mmDec ?? new BigD(mm), subOpts);
              return { rootCount: r.infinite ? 'Inf' : r.roots.length };
            },
            locale
          );
      const famStr = res.infinite && res.periodicFamilyText ? ` · ${res.periodicFamilyText}` : '';
      const stepsLatex = [
        `\\text{Xét phương trình } f(x) = m \\text{ trên } ${intLabel.replace(/−∞/g, '-\\infty').replace(/\+∞/g, '+\\infty')}`,
        `\\text{Miền giá trị trên } D \\cap ${intLabel.replace(/−∞/g, '-\\infty').replace(/\+∞/g, '+\\infty')}: \\; \\inf = ${formatShort6(ext.minVal === -Infinity ? '-\\infty' : ext.minValDec ? formatSigDigits25(ext.minValDec) : String(ext.minVal))}, \\; \\sup = ${formatShort6(ext.maxVal === Infinity ? '+\\infty' : ext.maxValDec ? formatSigDigits25(ext.maxValDec) : String(ext.maxVal))}`,
        `\\text{Với } m = ${formatShort6(formatSigDigits25(mDec))}: \\; ${rc === 'Inf' ? '\\text{vô số nghiệm}' : `${rc} \\text{ nghiệm}`}`,
      ];
      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(x) = ${formatShort6(formatSigDigits25(mDec))} trên ${intLabel}`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatShort6(formatSigDigits25(mDec))}` }],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: (x) => {
          const okL = Number.isFinite(intLo) ? (intLoIncl ? x >= intLo - 1e-9 : x > intLo + 1e-9) : true;
          const okR = Number.isFinite(intHi) ? (intHiIncl ? x <= intHi + 1e-9 : x < intHi - 1e-9) : true;
          return okL && okR ? fNum(x) : NaN;
        },
        transformedLabel: `f(x) trên ${intLabel}`,
        explanation: `${isEn ? 'On' : 'Trên'} ${intLabel}: f(x) = ${formatShort6(formatSigDigits25(mDec))} ⇒ ${formatRootCountSummary(rc, locale)}${famStr}`,
        stepsText: [
          `Bước 1: Xét f(x) = m trên D ∩ ${intLabel}.`,
          `Bước 2: Từ bảng biến thiên, tìm các mốc cực trị và giá trị/giới hạn tại hai đầu mút.`,
          `Bước 3: Kết luận số nghiệm với m = ${formatShort6(formatSigDigits25(mDec))}: ${rc === 'Inf' ? 'vô số nghiệm' : `${rc} nghiệm`}${famStr}.`,
        ],
        stepsLatex,
        discussion,
      };
    }

    case 'G_count_composite_interval': {
      const uComp = compileInnerU(params.uExpr);
      if (!uComp.ok || !uComp.evalNum || !uComp.evalDec) {
        return {
          supported: false,
          unsupportedReason: uComp.error ?? (isEn ? 'Invalid u(x).' : 'Biểu thức u(x) không hợp lệ.'),
          caseId,
          rootCount: 'Unsupported',
          equationText: meta.formula,
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: [],
          evalOriginal: fNum,
          evalTransformed: null,
          transformedLabel: meta.formula,
          explanation: isEn ? 'Invalid u(x).' : 'u(x) chưa hợp lệ.',
          discussion: [],
        };
      }
      const uNum = uComp.evalNum;
      const uDec = uComp.evalDec;
      const evalT = (x: number) => {
        const okL = Number.isFinite(intLo) ? (intLoIncl ? x >= intLo - 1e-9 : x > intLo + 1e-9) : true;
        const okR = Number.isFinite(intHi) ? (intHiIncl ? x <= intHi + 1e-9 : x < intHi - 1e-9) : true;
        if (!okL || !okR) return NaN;
        const u = uNum(x);
        return Number.isFinite(u) ? fNum(u) : NaN;
      };

      // Step 1: Compute the exact image set t = u(x) on intLabel FIRST!
      const uScanLo = Number.isFinite(intLo) ? intLo : MATH_LO;
      const uScanHi = Number.isFinite(intHi) ? intHi : MATH_HI;
      let tLo = Infinity;
      let tHi = -Infinity;
      const uSteps = 400;
      for (let i = 0; i <= uSteps; i++) {
        const x = uScanLo + ((uScanHi - uScanLo) * i) / uSteps;
        const uv = uNum(x);
        if (isNumOk(uv)) {
          if (uv < tLo) tLo = uv;
          if (uv > tHi) tHi = uv;
        }
      }
      const uExts = refineLocalExtremaDecimal(uNum, uDec, uScanLo, uScanHi);
      for (const ue of uExts) {
        const un = ue.yDec.toNumber();
        if (isNumOk(un)) {
          if (un < tLo) tLo = un;
          if (un > tHi) tHi = un;
        }
      }
      const hasTBounds = Number.isFinite(tLo) && Number.isFinite(tHi) && tHi >= tLo;
      const solveAt = (mm: number, mmDec?: BigDValue) => {
        // Solve f(t) = m ONLY on the image set [tLo, tHi] of t = u(x)!
        const outer = solveLevelSetDecimal(
          fNum,
          fDec,
          mmDec ?? new BigD(mm),
          solveOptsBase(
            hasTBounds
              ? { xMin: tLo - 1e-9, xMax: tHi + 1e-9, loInclusive: true, hiInclusive: true }
              : undefined
          )
        );
        const tUnique = dedupeBigD(outer.roots.map((r) => r.xDec));
        const stageT: StageTRoot[] = [];
        let allX: ResolvedXRoot[] = [];
        let infinite = outer.infinite;
        for (const tD of tUnique) {
          const rInner = solveLevelSetDecimal(uNum, uDec, tD, {
            xMin: intLo,
            xMax: intHi,
            loInclusive: intLoIncl,
            hiInclusive: intHiIncl,
          });
          if (rInner.infinite) infinite = true;
          const xForT = wrapRoots(rInner.roots, evalT);
          stageT.push({
            tNum: snapZeroNum(tD.toNumber()),
            tText25: formatSigDigits25(tD),
            xRoots: xForT,
          });
          allX = allX.concat(xForT);
        }
        const finalX = dedupeXRoots(allX);
        return { stageT, finalX, infinite };
      };

      const cur = solveAt(mVal, mDec);
      const rc = cur.infinite ? 'Inf' : cur.finalX.length;
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : (() => {
            const uPtsD: BigDValue[] = [];
            if (Number.isFinite(intLo)) {
              const ua = uDec(new BigD(intLo));
              if (isBigDFiniteReasonable(ua)) {
                const fa = fDec(ua);
                if (isBigDFiniteReasonable(fa)) uPtsD.push(fa);
              }
            }
            if (Number.isFinite(intHi)) {
              const ub = uDec(new BigD(intHi));
              if (isBigDFiniteReasonable(ub)) {
                const fb = fDec(ub);
                if (isBigDFiniteReasonable(fb)) uPtsD.push(fb);
              }
            }
            for (const ue of uExts) {
              const fu = fDec(ue.yDec);
              if (isBigDFiniteReasonable(fu)) uPtsD.push(fu);
            }
            const thD = uniqSortedBigD(
              [
                ...critYsDec.filter((_, idx) => {
                  const cx = critXs[idx];
                  return !hasTBounds || cx === undefined || (cx >= tLo - 1e-6 && cx <= tHi + 1e-6);
                }),
                ...uPtsD,
              ],
              new BigD('1e-18')
            );
            return buildDiscussionFromThresholds(
              thD,
              (mm, mmDec) => {
                const s = solveAt(mm, mmDec);
                return { rootCount: s.infinite ? 'Inf' : s.finalX.length };
              },
              locale
            );
          })();

      const tRangeLbl = hasTBounds
        ? `[${formatNumCompact(tLo, locale)}; ${formatNumCompact(tHi, locale)}]`
        : 'ℝ';
      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(${params.uExpr}) = ${formatShort6(formatSigDigits25(mDec))} trên ${intLabel}`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatShort6(formatSigDigits25(mDec))}` }],
        stageT: cur.stageT,
        xRoots: cur.finalX,
        evalOriginal: fNum,
        evalTransformed: evalT,
        transformedLabel: `f(${params.uExpr}) trên ${intLabel}`,
        explanation: `${isEn ? 'On' : 'Trên'} ${intLabel} (t = u(x) ∈ ${tRangeLbl}): f(t) = ${formatShort6(formatSigDigits25(mDec))} ⇒ ${formatRootCountSummary(rc, locale)}`,
        stepsText: [
          `Bước 1: Đặt t = ${params.uExpr}. Với x ∈ ${intLabel} ⇒ t ∈ ${tRangeLbl}.`,
          `Bước 2: Giải f(t) = m chỉ trên tập t ∈ ${tRangeLbl} → ${cur.stageT.length} giá trị t.`,
          `Bước 3: Giải ${params.uExpr} = t với x ∈ ${intLabel}, loại nghiệm trùng → ${rc === 'Inf' ? 'vô số' : rc} nghiệm.`,
        ],
        stepsLatex: [
          `\\text{Đặt } t = ${params.uExpr}, \\; x \\in ${intLabel} \\Rightarrow t \\in ${tRangeLbl}`,
          `f(t) = ${formatShort6(formatSigDigits25(mDec))} \\Rightarrow t \\in \\{${cur.stageT.map((s) => formatShort6(s.tText25)).join('; ')}\\}`,
          `\\text{Kết luận: } ${rc === 'Inf' ? '\\text{vô số nghiệm}' : `${rc} \\text{ nghiệm phân biệt}`}`,
        ],
        discussion,
      };
    }

    // -------------------- GROUP H --------------------
    case 'H_exact_k': {
      const scope = params.rootScope;
      const comp = params.rootComparator ?? 'exact';
      const targetK = Number.isInteger(params.rootTargetK) ? (params.rootTargetK as number) : 2;
      const comboP = Number.isInteger(params.comboPosCount) ? (params.comboPosCount as number) : 1;
      const comboQ = Number.isInteger(params.comboNegCount) ? (params.comboNegCount as number) : 1;
      const countMult = Boolean(params.countMultiplicity);

      const scopeLabel =
        scope === 'pos'
          ? 'x > 0 (dương)'
          : scope === 'neg'
            ? 'x < 0 (âm)'
            : scope === 'pos_neg_combo'
              ? `${comboP} nghiệm dương & ${comboQ} nghiệm âm`
              : scope === 'interval'
                ? `x ∈ ${intLabel}`
                : 'x ∈ D';

      const compLabel =
        comp === 'exact'
          ? isEn ? `exactly ${targetK}` : `đúng ${targetK}`
          : comp === 'at_least'
            ? isEn ? `at least ${targetK}` : `ít nhất ${targetK}`
            : isEn ? `at most ${targetK}` : `nhiều nhất ${targetK}`;

      const matchesCondition = (cnt: number | 'Inf', posCnt: number, negCnt: number): boolean => {
        if (cnt === 'Inf') return comp === 'at_least';
        if (scope === 'pos_neg_combo') {
          if (comp === 'exact') return posCnt === comboP && negCnt === comboQ;
          if (comp === 'at_least') return posCnt >= comboP && negCnt >= comboQ;
          return posCnt <= comboP && negCnt <= comboQ;
        }
        if (comp === 'exact') return cnt === targetK;
        if (comp === 'at_least') return cnt >= targetK;
        return cnt <= targetK;
      };

      const solveScoped = (mm: number, mmDec?: BigDValue) => {
        const r = solveLevelSetDecimal(
          fNum,
          fDec,
          mmDec ?? new BigD(mm),
          scope === 'interval'
            ? solveOptsBase({ xMin: intLo, xMax: intHi, loInclusive: intLoIncl, hiInclusive: intHiIncl })
            : solveOptsBase()
        );
        const filtered =
          scope === 'pos_neg_combo'
            ? r.roots
            : filterByScope(r.roots, scope, intLo, intHi, intLoIncl, intHiIncl);
        const posRoots = filterByScope(r.roots, 'pos', intLo, intHi);
        const negRoots = filterByScope(r.roots, 'neg', intLo, intHi);
        const posCnt = effectiveRootCount(posRoots, countMult);
        const negCnt = effectiveRootCount(negRoots, countMult);
        const cnt: number | 'Inf' = r.infinite ? 'Inf' : effectiveRootCount(filtered, countMult);
        return {
          infinite: r.infinite,
          periodicFamilyText: r.periodicFamilyText,
          roots: filtered,
          posCnt,
          negCnt,
          cnt,
          ok: matchesCondition(cnt, posCnt, negCnt),
        };
      };

      const cur = solveScoped(mVal, mDec);
      const xs = wrapRoots(cur.roots, fNum);
      const rc = cur.cnt;

      const extraThD: BigDValue[] = [];
      if (scope === 'pos' || scope === 'neg' || scope === 'pos_neg_combo') {
        const y0D = fDec(new BigD(0));
        if (isBigDFiniteReasonable(y0D)) extraThD.push(y0D);
      }
      if (scope === 'interval') {
        if (Number.isFinite(intLo)) {
          const yaD = fDec(new BigD(intLo));
          if (isBigDFiniteReasonable(yaD)) extraThD.push(yaD);
        }
        if (Number.isFinite(intHi)) {
          const ybD = fDec(new BigD(intHi));
          if (isBigDFiniteReasonable(ybD)) extraThD.push(ybD);
        }
      }

      const calcDiscussion: AdvancedDiscussionRow[] = buildDiscussionFromThresholds(
        uniqSortedBigD([...critYsDec, ...extraThD], new BigD('1e-18')),
        (mm, mmDec) => {
          const s = solveScoped(mm, mmDec);
          const tag = s.ok ? (isEn ? '✓ MATCH' : '✓ THỎA') : '';
          const baseNote =
            scope === 'pos_neg_combo'
              ? `${s.posCnt} dương, ${s.negCnt} âm`
              : s.cnt === 'Inf'
                ? isEn ? 'Infinitely many' : 'Vô số nghiệm'
                : `${s.cnt} nghiệm${countMult ? ' (kể bội)' : ''}`;
          return {
            rootCount: s.cnt,
            note: tag ? `${baseNote} — ${tag}` : baseNote,
          };
        },
        locale,
        { mergeSameCount: scope !== 'pos_neg_combo' }
      );
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion ? [] : calcDiscussion;

      // Build clean set-union notation from calcDiscussion (even when skipDiscussion is true!)
      // Fixes singleton formatting: produces "{−2; 2}" instead of "m = −2 ∪ m = 2".
      const matchedRows = calcDiscussion.filter((row) => {
        const s = solveScoped(row.sampleM, parseBigDSafe(row.sampleMDec) ?? undefined);
        return s.ok;
      });
      const matchedPoints: string[] = [];
      const matchedIntervals: string[] = [];
      for (const row of matchedRows) {
        if (row.type === 'point') {
          const val = (row.displayValue ?? row.label.replace(/^m\s*=\s*/, '')).trim();
          if (val && !matchedPoints.includes(val)) matchedPoints.push(val);
        } else {
          const iv = row.label.replace(/^m\s*[∈=]\s*/, '').trim();
          if (iv && !matchedIntervals.includes(iv)) matchedIntervals.push(iv);
        }
      }
      const unionParts: string[] = [...matchedIntervals];
      if (matchedPoints.length > 0) {
        unionParts.push(`{${matchedPoints.join(isEn ? ', ' : '; ')}}`);
      }
      const unionText = unionParts.length > 0 ? unionParts.join(' ∪ ') : isEn ? '∅ (none)' : '∅ (không có m)';
      let singleIneqHint = '';
      if (matchedPoints.length === 0 && matchedRows.length === 1 && matchedRows[0].type === 'interval') {
        const only = matchedRows[0];
        if (only.minBound === '-Inf' && typeof only.maxBound === 'number') {
          const bStr = formatShort6(String(only.maxBound));
          singleIneqHint = ` (m ${only.rightInclusive ? '≤' : '<'} ${bStr})`;
        } else if (only.maxBound === '+Inf' && typeof only.minBound === 'number') {
          const aStr = formatShort6(String(only.minBound));
          singleIneqHint = ` (m ${only.leftInclusive ? '≥' : '>'} ${aStr})`;
        }
      }
      const membershipExpr = unionParts.length > 0 ? `m ∈ ${unionText}` : unionText;
      const famStr = cur.infinite && cur.periodicFamilyText ? ` · ${cur.periodicFamilyText}` : '';

      return {
        supported: true,
        caseId,
        rootCount: rc,
        conditionResultText: unionText,
        equationText: `f(x) = ${formatShort6(formatSigDigits25(mDec))} (${scopeLabel})`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatShort6(formatSigDigits25(mDec))}` }],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: (x) => {
          if (scope === 'pos') return x > 0 ? fNum(x) : NaN;
          if (scope === 'neg') return x < 0 ? fNum(x) : NaN;
          if (scope === 'interval') {
            const okL = Number.isFinite(intLo) ? (intLoIncl ? x >= intLo - 1e-9 : x > intLo + 1e-9) : true;
            const okR = Number.isFinite(intHi) ? (intHiIncl ? x <= intHi + 1e-9 : x < intHi - 1e-9) : true;
            return okL && okR ? fNum(x) : NaN;
          }
          return fNum(x);
        },
        transformedLabel: `f(x) (${scopeLabel})`,
        explanation: `${scopeLabel} · ${compLabel}${countMult ? ' (kể bội)' : ''}: ${membershipExpr}${singleIneqHint}${famStr}`,
        extraNotes:
          scope === 'pos_neg_combo'
            ? [`Hiện tại m = ${formatShort6(formatSigDigits25(mDec))}: ${cur.posCnt} nghiệm dương, ${cur.negCnt} nghiệm âm → ${cur.ok ? 'THỎA' : 'CHƯA THỎA'}`]
            : undefined,
        stepsText: [
          `Bước 1: Xác định các mốc y tại cực trị và biên (${scopeLabel}).`,
          `Bước 2: Đếm số nghiệm${countMult ? ' (kể bội)' : ' phân biệt'} trên từng khoảng/điểm của m.`,
          `Bước 3: Gộp các khoảng thỏa "${compLabel}" ⇒ ${membershipExpr}${singleIneqHint}.`,
        ],
        stepsLatex: [
          `\\text{Điều kiện: } ${scopeLabel}, \\; ${compLabel}`,
          `\\text{Đáp số: } ${
            unionParts.length > 0
              ? `m \\in ${unionText.replace(/−∞/g, '-\\infty').replace(/\+∞/g, '+\\infty').replace(/\{/g, '\\{').replace(/\}/g, '\\}')}`
              : '\\emptyset'
          }`,
        ],
        discussion,
      };
    }

    // -------------------- GROUP I --------------------
    case 'I_ineq': {
      const ext = getExtremaOnInterval(intLo, intHi, intLoIncl, intHiIncl);
      if (!ext.anyValid) {
        return {
          supported: false,
          unsupportedReason: isEn
            ? `Function f(x) is undefined on ${intLabel}.`
            : `Hàm số f(x) không xác định trên ${intLabel}.`,
          caseId,
          rootCount: 'Unsupported',
          equationText: meta.formula,
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: [],
          evalOriginal: fNum,
          evalTransformed: null,
          transformedLabel: 'f(x)',
          explanation: isEn ? 'Undefined interval.' : 'Khoảng không xác định.',
          discussion: [],
        };
      }
      const op = params.ineqOp;
      const quant = params.ineqQuantifier;
      const rhsMode = params.ineqRhsMode ?? 'm';
      const isLowerBound = op === '>=' || op === '>';
      const strict = op === '>' || op === '<';

      const critVal = quant === 'forall' ? (isLowerBound ? ext.minVal : ext.maxVal) : isLowerBound ? ext.maxVal : ext.minVal;
      const critValDec =
        quant === 'forall'
          ? isLowerBound
            ? ext.minValDec
            : ext.maxValDec
          : isLowerBound
            ? ext.maxValDec
            : ext.minValDec;
      const critAttained =
        quant === 'forall'
          ? isLowerBound
            ? ext.minAttained
            : ext.maxAttained
          : isLowerBound
            ? ext.maxAttained
            : ext.minAttained;

      // Exact boundary inclusion rule:
      // For ∀x: f(x) ≥ m ⇔ m ≤ min (if min attained) or m < inf (if NOT attained!)
      // For ∃x: f(x) ≥ m ⇔ m ≤ max (if max attained) or m < sup (if NOT attained!)
      // For strict ∀x/∃x: f(x) > m ⇔ m < min/inf (resp. m < max/sup) ALWAYS strict!
      const rhsStrict = strict || !critAttained;

      // Compute RHS value (either m or g(m))
      let rhsVal = mVal;
      let rhsDec: BigDValue = mDec;
      let rhsLabel = 'm';
      if (rhsMode === 'g_of_m') {
        const gComp = compileParametricExpression(params.gExpr);
        if (gComp.ok && gComp.fn) {
          const gv = gComp.fn(mVal);
          if (isNumOk(gv)) {
            rhsVal = gv;
            rhsDec = new BigD(gv);
            rhsLabel = params.gExpr;
          }
        }
      }

      let holds = false;
      if (isLowerBound) {
        if (critValDec && Number.isFinite(critVal)) {
          holds = rhsStrict ? critValDec.gt(rhsDec.plus('1e-30')) : critValDec.gte(rhsDec.minus('1e-30'));
        } else {
          holds = rhsStrict ? critVal > rhsVal + 1e-12 : critVal >= rhsVal - 1e-12;
        }
      } else {
        if (critValDec && Number.isFinite(critVal)) {
          holds = rhsStrict ? critValDec.lt(rhsDec.minus('1e-30')) : critValDec.lte(rhsDec.plus('1e-30'));
        } else {
          holds = rhsStrict ? critVal < rhsVal - 1e-12 : critVal <= rhsVal + 1e-12;
        }
      }

      const fmtBoundD = (v: number, vd?: BigDValue | null) =>
        v === Infinity
          ? '+∞'
          : v === -Infinity
            ? '−∞'
            : vd
              ? formatSigDigits25(vd)
              : formatThreshold25(v, locale);
      const critDisp = fmtBoundD(critVal, critValDec);
      const critShort =
        critVal === Infinity || critVal === -Infinity ? critDisp : formatShort6(critDisp);
      const opSym = op === '>=' ? '≥' : op === '<=' ? '≤' : op;
      const qSym = quant === 'forall' ? '∀x' : '∃x';
      const boundName =
        quant === 'forall'
          ? isLowerBound
            ? ext.minAttained ? 'min f' : 'inf f (không đạt)'
            : ext.maxAttained ? 'max f' : 'sup f (không đạt)'
          : isLowerBound
            ? ext.maxAttained ? 'max f' : 'sup f (không đạt)'
            : ext.minAttained ? 'min f' : 'inf f (không đạt)';

      const condStr =
        critVal === Infinity
          ? isLowerBound
            ? isEn ? 'Always true (∀m ∈ ℝ)' : 'Đúng với mọi m ∈ ℝ'
            : isEn ? 'No m satisfies' : 'Không có m thỏa mãn'
          : critVal === -Infinity
            ? isLowerBound
              ? isEn ? 'No m satisfies' : 'Không có m thỏa mãn'
              : isEn ? 'Always true (∀m ∈ ℝ)' : 'Đúng với mọi m ∈ ℝ'
            : isLowerBound
              ? `${rhsLabel} ${rhsStrict ? '<' : '≤'} ${critShort}`
              : `${rhsLabel} ${rhsStrict ? '>' : '≥'} ${critShort}`;

      const domainWarn = ext.hasExcludedInside
        ? isEn
          ? `Some points in ${intLabel} are undefined/excluded — evaluating on D ∩ ${intLabel}.`
          : `Có điểm không xác định hoặc đầu mút mở trong ${intLabel} — đang xét trên D ∩ ${intLabel}.`
        : ext.hitsPole
          ? isEn
            ? `Interval ${intLabel} contains a discontinuity/pole — checked limits.`
            : `Khoảng ${intLabel} có điểm gián đoạn/tiệm cận đứng — đã xét giới hạn một phía.`
          : undefined;

      const discussion: AdvancedDiscussionRow[] =
        !Number.isFinite(critVal) || options?.skipDiscussion
          ? []
          : [
              {
                id: 'i_lo',
                label: isEn ? `${rhsLabel} ∈ (−∞, ${critShort})` : `${rhsLabel} ∈ (−∞; ${critShort})`,
                type: 'interval',
                minBound: '-Inf',
                maxBound: critVal,
                leftInclusive: false,
                rightInclusive: false,
                sampleM: critVal - 1,
                sampleMDec: critValDec ? critValDec.minus(1).toString() : undefined,
                rootCount: isLowerBound ? 1 : 0,
                summaryText: isLowerBound ? (isEn ? 'SATISFIED (True)' : 'THỎA MÃN (Đúng)') : isEn ? 'FALSE' : 'KHÔNG thỏa mãn (Sai)',
              },
              {
                id: 'i_pt',
                label: `${rhsLabel} = ${critShort}`,
                type: 'point',
                minBound: critVal,
                maxBound: critVal,
                leftInclusive: true,
                rightInclusive: true,
                sampleM: critVal,
                sampleMDec: critValDec ? critValDec.toString() : undefined,
                rootCount: rhsStrict ? 0 : 1,
                displayValue: critDisp,
                summaryText: !rhsStrict
                  ? isEn ? 'SATISFIED (attained)' : 'THỎA MÃN (giá trị đạt được)'
                  : !critAttained
                    ? isEn ? 'FALSE (inf/sup not attained!)' : 'SAI (cận inf/sup không đạt được!)'
                    : isEn ? 'FALSE (strict inequality)' : 'SAI (bất đẳng thức chặt)',
              },
              {
                id: 'i_hi',
                label: isEn ? `${rhsLabel} ∈ (${critShort}, +∞)` : `${rhsLabel} ∈ (${critShort}; +∞)`,
                type: 'interval',
                minBound: critVal,
                maxBound: '+Inf',
                leftInclusive: false,
                rightInclusive: false,
                sampleM: critVal + 1,
                sampleMDec: critValDec ? critValDec.plus(1).toString() : undefined,
                rootCount: isLowerBound ? 0 : 1,
                summaryText: !isLowerBound ? (isEn ? 'SATISFIED (True)' : 'THỎA MÃN (Đúng)') : isEn ? 'FALSE' : 'KHÔNG thỏa mãn (Sai)',
              },
            ];

      return {
        supported: true,
        caseId,
        rootCount: holds ? 1 : 0,
        badgeLabel: holds ? (isEn ? 'TRUE' : 'ĐÚNG') : isEn ? 'FALSE' : 'SAI',
        ineqConditionText: condStr,
        minAttained: ext.minAttained,
        maxAttained: ext.maxAttained,
        equationText: `${qSym} ∈ ${intLabel}: f(x) ${opSym} ${rhsLabel} (= ${formatShort6(formatSigDigits25(rhsDec))})`,
        targetY: rhsVal,
        targetYText25: formatSigDigits25(rhsDec),
        targetLines: [{ y: rhsVal, label: `y = ${formatShort6(formatSigDigits25(rhsDec))}` }],
        stageT: [],
        xRoots: [],
        evalOriginal: fNum,
        evalTransformed: (x) => {
          const okL = Number.isFinite(intLo) ? (intLoIncl ? x >= intLo - 1e-9 : x > intLo + 1e-9) : true;
          const okR = Number.isFinite(intHi) ? (intHiIncl ? x <= intHi + 1e-9 : x < intHi - 1e-9) : true;
          return okL && okR ? fNum(x) : NaN;
        },
        transformedLabel: `f(x) trên ${ext.hasExcludedInside ? `D ∩ ${intLabel}` : intLabel}`,
        warning: domainWarn,
        explanation: `${qSym} ∈ ${ext.hasExcludedInside ? `D ∩ ${intLabel}` : intLabel}, f(x) ${opSym} ${rhsLabel} ⇔ ${condStr}`,
        extraNotes: [
          `${ext.minAttained ? 'min' : 'inf (không đạt)'} f trên D ∩ ${intLabel} = ${fmtBoundD(ext.minVal, ext.minValDec)}`,
          `${ext.maxAttained ? 'max' : 'sup (không đạt)'} f trên D ∩ ${intLabel} = ${fmtBoundD(ext.maxVal, ext.maxValDec)}`,
          `${boundName} = ${critDisp} ⇒ ${condStr}`,
        ],
        stepsText: [
          `Bước 1: Xét trên D ∩ ${intLabel}${ext.hasExcludedInside ? ' (loại các điểm gián đoạn / đầu mút mở)' : ''}.`,
          `Bước 2: ${ext.minAttained ? 'min' : 'inf'} = ${formatShort6(fmtBoundD(ext.minVal, ext.minValDec))}${ext.minAttained ? ' (đạt)' : ' (không đạt)'}; ${ext.maxAttained ? 'max' : 'sup'} = ${formatShort6(fmtBoundD(ext.maxVal, ext.maxValDec))}${ext.maxAttained ? ' (đạt)' : ' (không đạt)'}.`,
          `Bước 3: ${qSym}: f(x) ${opSym} ${rhsLabel} ⇔ ${condStr}.`,
        ],
        stepsLatex: [
          `\\text{Xét trên } D \\cap ${intLabel.replace(/−∞/g, '-\\infty').replace(/\+∞/g, '+\\infty')}`,
          `${ext.minAttained ? '\\min' : '\\inf'} f = ${formatShort6(fmtBoundD(ext.minVal, ext.minValDec))}, \\quad ${ext.maxAttained ? '\\max' : '\\sup'} f = ${formatShort6(fmtBoundD(ext.maxVal, ext.maxValDec))}`,
          `${qSym}: f(x) ${op === '>=' ? '\\ge' : op === '<=' ? '\\le' : op} ${rhsLabel} \\iff ${condStr.replace(/≤/g, '\\le ').replace(/≥/g, '\\ge ')}`,
        ],
        discussion,
      };
    }

    // -------------------- GROUP J --------------------
    case 'J_extrema_abs_fx_plus_m': {
      const evalT = (x: number) => {
        const y = fNum(x);
        return Number.isFinite(y) ? Math.abs(y + mVal) : NaN;
      };
      // Correct formula: (# extrema of f) + (# odd-multiplicity roots of g(x) = f(x) + m = 0 NOT at an extremum/discontinuity of f)
      const fExt = findAllLocalExtrema(fNum, -Infinity, Infinity, critXs);
      const countAtM = (mm: number, mmDec?: BigDValue) => {
        const gNum = (x: number) => {
          const y = fNum(x);
          return Number.isFinite(y) ? y + mm : NaN;
        };
        const r = solveLevelSetDecimal(
          fNum,
          fDec,
          (mmDec ?? new BigD(mm)).neg(),
          solveOptsBase()
        );
        if (r.infinite) {
          return {
            count: 'Inf' as const,
            xs: [] as number[],
            origCount: fExt.count,
            zeroCount: 0,
            periodicFam: r.periodicFamilyText,
          };
        }
        const signChangeZeros: number[] = [];
        for (const pt of r.roots) {
          const xn = pt.xDec.toNumber();
          const onExt = fExt.xs.some((ex) => Math.abs(ex - xn) < 1e-4);
          if (onExt) continue;
          // FIX BUG (a): check sign change of g(x) = f(x) + m (NOT f(x)!)
          if (isSignChangeAt(gNum, xn)) {
            signChangeZeros.push(snapZeroNum(xn));
          }
        }
        const allExtXs = uniqSortedNums([...fExt.xs, ...signChangeZeros]);
        return {
          count: allExtXs.length,
          xs: allExtXs,
          origCount: fExt.count,
          zeroCount: signChangeZeros.length,
          periodicFam: undefined as string | undefined,
        };
      };

      const cur = countAtM(mVal, mDec);
      const thresholdsD = uniqSortedBigD(critYsDec.map((y) => y.neg()), new BigD('1e-18'));
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : buildDiscussionFromThresholds(
            thresholdsD,
            (mm, mmDec) => {
              const s = countAtM(mm, mmDec);
              return {
                rootCount: s.count,
                note:
                  s.count === 'Inf'
                    ? isEn ? 'Infinite extrema' : 'Vô số cực trị'
                    : isEn
                      ? `${s.count} extrema (${s.origCount} of f + ${s.zeroCount} sign-change cuts)`
                      : `${s.count} cực trị (${s.origCount} của f + ${s.zeroCount} nghiệm bội lẻ f+m=0)`,
              };
            },
            locale,
            { mergeSameCount: true }
          );

      return {
        supported: true,
        caseId,
        rootCount: cur.count,
        badgeLabel:
          cur.count === 'Inf'
            ? isEn ? 'Extrema: ∞' : 'Số cực trị: ∞'
            : isEn ? `Extrema: ${cur.count}` : `Số cực trị: ${cur.count}`,
        equationText: `y = |f(x) + ${formatNumCompact(mVal, locale)}|`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: cur.xs.map((x) => ({
          xNum: x,
          yTransformedNum: evalT(x),
          xText25: formatSigDigits25(new BigD(x)),
          isApprox: true,
        })),
        evalOriginal: fNum,
        evalTransformed: evalT,
        plotRootsAtOwnY: true,
        transformedLabel: `|f(x) + ${formatNumCompact(mVal, locale)}|`,
        explanation: `${isEn ? 'Extrema of' : 'Số cực trị của'} |f(x) + ${formatNumCompact(mVal, locale)}|: ${cur.count} (${cur.origCount} ${isEn ? 'of f' : 'của f'} + ${cur.zeroCount} ${isEn ? 'sign-change roots of f(x)+m=0' : 'nghiệm đổi dấu của f(x)+m=0'})`,
        stepsText: [
          `Bước 1: Hàm f(x) có ${cur.origCount} cực trị trên D.`,
          `Bước 2: Xét phương trình g(x) = f(x) + m = 0 (m = ${formatNumCompact(mVal, locale)}) → ${cur.zeroCount} nghiệm bội lẻ không trùng cực trị.`,
          `Bước 3: Tổng số cực trị của |f(x) + m| = ${cur.origCount} + ${cur.zeroCount} = ${cur.count}.`,
        ],
        stepsLatex: [
          `S_{|f(x)+m|} = S_{f} + S_{\\text{lẻ}}(f(x)+m=0 \\setminus E_f)`,
          `= ${cur.origCount} + ${cur.zeroCount} = ${cur.count}`,
        ],
        discussion,
      };
    }

    case 'J_extrema_f_abs_x_plus_m': {
      const evalT = (x: number) => {
        const y = fNum(Math.abs(x));
        return Number.isFinite(y) ? y + mVal : NaN;
      };
      const posExt = findAllLocalExtrema(
        fNum,
        0,
        Infinity,
        critXs.filter((x) => x > 0)
      );
      const strictPosXs = posExt.xs.filter((x) => x > 1e-4);
      // Exact rule: +1 iff f continuous at 0 and monotone on a right neighborhood (0, δ)
      const hasCornerAt0 = checkAbsCornerExtremumAt(0);
      const allXs: number[] = [];
      for (const px of strictPosXs) allXs.push(-px, px);
      if (hasCornerAt0) allXs.push(0);
      allXs.sort((a, b) => a - b);

      const count = allXs.length;
      return {
        supported: true,
        caseId,
        rootCount: count,
        badgeLabel: isEn ? `Extrema: ${count}` : `Số cực trị: ${count}`,
        equationText: `y = f(|x|) + ${formatNumCompact(mVal, locale)}`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: allXs.map((x) => ({
          xNum: snapZeroNum(x),
          yTransformedNum: evalT(x),
          xText25: formatSigDigits25(new BigD(x)),
          isApprox: x !== 0,
        })),
        evalOriginal: fNum,
        evalTransformed: evalT,
        plotRootsAtOwnY: true,
        transformedLabel: `f(|x|) + ${formatNumCompact(mVal, locale)}`,
        explanation: `${isEn ? 'Extrema of' : 'Số cực trị của'} f(|x|) + m = 2·${strictPosXs.length} ${hasCornerAt0 ? '+ 1 (tại x=0)' : '+ 0 (không tạo cực trị tại x=0)'} = ${count}`,
        stepsText: [
          `Bước 1: Đếm cực trị của f trên (0; +∞): có ${strictPosXs.length} điểm.`,
          `Bước 2: Kiểm tra x = 0: ${hasCornerAt0 ? 'f liên tục tại 0 và đơn điệu lân cận phải → +1 cực trị tại x = 0' : 'không thỏa điều kiện cực trị tại 0 → +0'}.`,
          `Bước 3: Số cực trị của f(|x|) + m = 2·${strictPosXs.length} + ${hasCornerAt0 ? 1 : 0} = ${count} (độc lập m).`,
        ],
        stepsLatex: [`S_{f(|x|)+m} = 2 \\cdot ${strictPosXs.length} + ${hasCornerAt0 ? 1 : 0} = ${count}`],
        discussion: [
          {
            id: 'j_all',
            label: isEn ? 'm ∈ (−∞, +∞)' : 'm ∈ (−∞; +∞)',
            type: 'interval',
            minBound: '-Inf',
            maxBound: '+Inf',
            leftInclusive: false,
            rightInclusive: false,
            sampleM: 0,
            rootCount: count,
            summaryText: isEn
              ? `${count} extrema (independent of m)`
              : `${count} cực trị (không phụ thuộc tịnh tiến dọc m)`,
          },
        ],
      };
    }

    case 'J_extrema_abs_f_abs_x_plus_m': {
      const evalT = (x: number) => {
        const y = fNum(Math.abs(x));
        return Number.isFinite(y) ? Math.abs(y + mVal) : NaN;
      };
      const posExt = findAllLocalExtrema(
        fNum,
        0,
        Infinity,
        critXs.filter((x) => x > 0)
      );
      const strictPosXs = posExt.xs.filter((x) => x > 1e-4);
      const hasCorner0 = checkAbsCornerExtremumAt(0);
      const baseXs = [...strictPosXs.flatMap((px) => [-px, px]), ...(hasCorner0 ? [0] : [])];

      const countAtM = (mm: number, mmDec?: BigDValue) => {
        const gNum = (x: number) => {
          const y = fNum(Math.abs(x));
          return Number.isFinite(y) ? y + mm : NaN;
        };
        const rPos = solveLevelSetDecimal(
          fNum,
          fDec,
          (mmDec ?? new BigD(mm)).neg(),
          solveOptsBase({ xMin: 0, xMax: Infinity, loInclusive: false })
        );
        if (rPos.infinite) return { count: 'Inf' as const, xs: [] as number[], extraZeros: 0 };
        const extraZeros: number[] = [];
        for (const pt of rPos.roots) {
          const xn = pt.xDec.toNumber();
          if (xn <= 1e-4) continue;
          const onBase = strictPosXs.some((ex) => Math.abs(ex - xn) < 1e-4);
          if (!onBase && isSignChangeAt(gNum, xn)) {
            extraZeros.push(-snapZeroNum(xn), snapZeroNum(xn));
          }
        }
        const allXs = uniqSortedNums([...baseXs, ...extraZeros]);
        return { count: allXs.length, xs: allXs, extraZeros: extraZeros.length };
      };

      const cur = countAtM(mVal, mDec);
      const posThD = critYsDec.filter((_, i) => (critXs[i] ?? -1) >= -1e-9).map((y) => y.neg());
      const y0D = fDec(new BigD(0));
      const allTh = uniqSortedBigD([...posThD, ...(isBigDFiniteReasonable(y0D) ? [y0D.neg()] : [])], new BigD('1e-18'));
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : buildDiscussionFromThresholds(
            allTh,
            (mm, mmDec) => {
              const s = countAtM(mm, mmDec);
              return {
                rootCount: s.count,
                note: s.count === 'Inf' ? 'Vô số cực trị' : `${s.count} cực trị (${baseXs.length} của f(|x|) + ${s.extraZeros} cắt Ox)`,
              };
            },
            locale,
            { mergeSameCount: true }
          );

      return {
        supported: true,
        caseId,
        rootCount: cur.count,
        badgeLabel: cur.count === 'Inf' ? 'Số cực trị: ∞' : `Số cực trị: ${cur.count}`,
        equationText: `y = |f(|x|) + ${formatNumCompact(mVal, locale)}|`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: cur.xs.map((x) => ({
          xNum: x,
          yTransformedNum: evalT(x),
          xText25: formatSigDigits25(new BigD(x)),
          isApprox: x !== 0,
        })),
        evalOriginal: fNum,
        evalTransformed: evalT,
        plotRootsAtOwnY: true,
        transformedLabel: `|f(|x|) + ${formatNumCompact(mVal, locale)}|`,
        explanation: `Số cực trị của |f(|x|) + ${formatNumCompact(mVal, locale)}|: ${cur.count} (${baseXs.length} từ f(|x|) + ${cur.extraZeros} nghiệm đổi dấu f(|x|)+m=0)`,
        stepsLatex: [`S_{|f(|x|)+m|} = ${baseXs.length} + ${cur.extraZeros} = ${cur.count}`],
        discussion,
      };
    }

    case 'J_extrema_f_abs_x_minus_a_plus_m': {
      const aShift = Number.isFinite(params.aVal) ? params.aVal : 0;
      const evalT = (x: number) => {
        const y = fNum(Math.abs(x - aShift));
        return Number.isFinite(y) ? y + mVal : NaN;
      };
      const posExt = findAllLocalExtrema(
        fNum,
        0,
        Infinity,
        critXs.filter((x) => x > 0)
      );
      const strictPosXs = posExt.xs.filter((x) => x > 1e-4);
      const hasCorner0 = checkAbsCornerExtremumAt(0);
      const allXs: number[] = [];
      for (const px of strictPosXs) allXs.push(aShift - px, aShift + px);
      if (hasCorner0) allXs.push(aShift);
      allXs.sort((a, b) => a - b);
      const count = allXs.length;
      return {
        supported: true,
        caseId,
        rootCount: count,
        badgeLabel: `Số cực trị: ${count}`,
        equationText: `y = f(|x − ${formatNumCompact(aShift, locale)}|) + ${formatNumCompact(mVal, locale)}`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: allXs.map((x) => ({
          xNum: snapZeroNum(x),
          yTransformedNum: evalT(x),
          xText25: formatSigDigits25(new BigD(x)),
          isApprox: Math.abs(x - aShift) > 1e-12,
        })),
        evalOriginal: fNum,
        evalTransformed: evalT,
        plotRootsAtOwnY: true,
        transformedLabel: `f(|x − ${formatNumCompact(aShift, locale)}|) + ${formatNumCompact(mVal, locale)}`,
        explanation: `Số cực trị của f(|x − ${formatNumCompact(aShift, locale)}|) + m = 2·${strictPosXs.length} + ${hasCorner0 ? 1 : 0} = ${count} (đối xứng qua x = ${formatNumCompact(aShift, locale)})`,
        stepsLatex: [`S_{f(|x-${aShift}|)+m} = 2 \\cdot ${strictPosXs.length} + ${hasCorner0 ? 1 : 0} = ${count}`],
        discussion: [
          {
            id: 'j_shift_all',
            label: isEn ? 'm ∈ (−∞, +∞)' : 'm ∈ (−∞; +∞)',
            type: 'interval',
            minBound: '-Inf',
            maxBound: '+Inf',
            leftInclusive: false,
            rightInclusive: false,
            sampleM: 0,
            rootCount: count,
            summaryText: `${count} cực trị (không đổi theo m)`,
          },
        ],
      };
    }

    case 'J_extrema_abs_f_u_plus_m': {
      const uComp = compileInnerU(params.uExpr);
      if (!uComp.ok || !uComp.evalNum || !uComp.evalDec) {
        return {
          supported: false,
          unsupportedReason: uComp.error ?? (isEn ? 'Invalid u(x).' : 'Biểu thức u(x) không hợp lệ.'),
          caseId,
          rootCount: 'Unsupported',
          equationText: meta.formula,
          targetY: null,
          targetLines: [],
          stageT: [],
          xRoots: [],
          evalOriginal: fNum,
          evalTransformed: null,
          transformedLabel: meta.formula,
          explanation: isEn ? 'Invalid u(x).' : 'u(x) chưa hợp lệ.',
          discussion: [],
        };
      }
      const uNum = uComp.evalNum;
      const uDec = uComp.evalDec;
      const fuNum = (x: number) => {
        const uv = uNum(x);
        return Number.isFinite(uv) ? fNum(uv) : NaN;
      };
      const fuDec = (x: BigDValue): BigDValue | null => {
        const uv = uDec(x);
        return isBigDFiniteReasonable(uv) ? fDec(uv) : null;
      };
      const evalT = (x: number) => {
        const y = fuNum(x);
        return Number.isFinite(y) ? Math.abs(y + mVal) : NaN;
      };
      const fuExt = findAllLocalExtrema(fuNum, MATH_LO, MATH_HI);
      const countAtM = (mm: number, mmDec?: BigDValue) => {
        const gNum = (x: number) => {
          const y = fuNum(x);
          return Number.isFinite(y) ? y + mm : NaN;
        };
        const r = solveLevelSetDecimal(fuNum, fuDec, (mmDec ?? new BigD(mm)).neg(), {
          xMin: MATH_LO,
          xMax: MATH_HI,
        });
        if (r.infinite) return { count: 'Inf' as const, xs: [] as number[], zeroCount: 0 };
        const signZeros: number[] = [];
        for (const pt of r.roots) {
          const xn = pt.xDec.toNumber();
          if (fuExt.xs.some((ex) => Math.abs(ex - xn) < 1e-4)) continue;
          if (isSignChangeAt(gNum, xn)) signZeros.push(snapZeroNum(xn));
        }
        const allXs = uniqSortedNums([...fuExt.xs, ...signZeros]);
        return { count: allXs.length, xs: allXs, zeroCount: signZeros.length };
      };
      const cur = countAtM(mVal, mDec);
      const fuExtVals = fuExt.xs
        .map((x) => fuDec(new BigD(x)))
        .filter((v): v is BigDValue => isBigDFiniteReasonable(v))
        .map((v) => v.neg());
      const thD = uniqSortedBigD([...fuExtVals, ...critYsDec.map((y) => y.neg())], new BigD('1e-18'));
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : buildDiscussionFromThresholds(
            thD,
            (mm, mmDec) => {
              const s = countAtM(mm, mmDec);
              return {
                rootCount: s.count,
                note: s.count === 'Inf' ? 'Vô số cực trị' : `${s.count} cực trị (${fuExt.count} của f(u) + ${s.zeroCount} cắt Ox)`,
              };
            },
            locale,
            { mergeSameCount: true }
          );
      return {
        supported: true,
        caseId,
        rootCount: cur.count,
        badgeLabel: cur.count === 'Inf' ? 'Số cực trị: ∞' : `Số cực trị: ${cur.count}`,
        equationText: `y = |f(${params.uExpr}) + ${formatNumCompact(mVal, locale)}|`,
        targetY: null,
        targetLines: [],
        stageT: [],
        xRoots: cur.xs.map((x) => ({
          xNum: x,
          yTransformedNum: evalT(x),
          xText25: formatSigDigits25(new BigD(x)),
          isApprox: true,
        })),
        evalOriginal: fNum,
        evalTransformed: evalT,
        plotRootsAtOwnY: true,
        transformedLabel: `|f(${params.uExpr}) + ${formatNumCompact(mVal, locale)}|`,
        warning: uComp.isPeriodic
          ? 'u(x) tuần hoàn: đang xét trong cửa sổ [−40; 40] (kết quả số).'
          : undefined,
        explanation: `Số cực trị của |f(${params.uExpr}) + ${formatNumCompact(mVal, locale)}|: ${cur.count} (${fuExt.count} của f(u) + ${cur.zeroCount} cắt Ox đổi dấu)`,
        stepsLatex: [`S_{|f(u(x))+m|} = ${fuExt.count} + ${cur.zeroCount} = ${cur.count}`],
        discussion,
      };
    }
  }
}

export { isExtendedCaseId };
