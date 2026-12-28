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
  formatRootCountSummary,
  formatThreshold25,
  isInSpans,
  isNumOk,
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
import { MathematicalDataModel, VTFsLocale } from './types';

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
  | 'J_extrema_f_abs_x_plus_m';

export type AnyCaseId = AdvancedCaseMeta['id'] | ExtendedCaseId;

export type RootScope = 'all' | 'pos' | 'neg' | 'interval';
export type IneqOp = '>=' | '>' | '<=' | '<';
export type IneqQuantifier = 'forall' | 'exists';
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
  rootScope: RootScope;
  ineqOp: IneqOp;
  ineqQuantifier: IneqQuantifier;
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
  roots: Array<{ xDec: BigDValue; exact: boolean }>,
  scope: RootScope,
  lo: number,
  hi: number
): Array<{ xDec: BigDValue; exact: boolean }> {
  return roots.filter((r) => {
    const x = r.xDec.toNumber();
    if (scope === 'pos') return x > 1e-12;
    if (scope === 'neg') return x < -1e-12;
    if (scope === 'interval') return x >= lo - 1e-11 && x <= hi + 1e-11;
    return true;
  });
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
  const spans = model.effectiveDomainIntervals;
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
  const intLo = Math.min(params.intervalA, params.intervalB);
  const intHi = Math.max(params.intervalA, params.intervalB);

  const wrapRoots = (
    list: Array<{ xDec: BigDValue; exact: boolean }>,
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

  // Check if model has any pole/discontinuity inside [lo, hi]
  const hasPoleInInterval = (lo: number, hi: number): boolean => {
    for (const pt of model.criticalPoints) {
      if (pt.isInfinity) continue;
      if (pt.xNumeric >= lo - 1e-9 && pt.xNumeric <= hi + 1e-9 && !pt.fExists) {
        return true;
      }
    }
    return false;
  };

  // Helper to compute min and max of f on [lo, hi] (including critical points & endpoints)
  const getExtremaOnInterval = (lo: number, hi: number) => {
    const samplePts: number[] = [];
    const evalY = (x: number) => {
      const v = fNum(x);
      return isNumOk(v) ? v : NaN;
    };
    const isUnbounded = hasPoleInInterval(lo, hi);
    let minVal = Infinity;
    let maxVal = -Infinity;
    let minX = lo;
    let maxX = lo;
    let anyValid = false;
    let hitsPole = isUnbounded;

    // Dense scan
    const N = 400;
    for (let i = 0; i <= N; i++) {
      const x = lo + ((hi - lo) * i) / N;
      if (spans.length > 0 && !isInSpans(x, spans)) {
        hitsPole = true;
        continue;
      }
      const y = evalY(x);
      if (!Number.isFinite(y)) {
        hitsPole = true;
        continue;
      }
      anyValid = true;
      samplePts.push(y);
      if (y < minVal) {
        minVal = y;
        minX = x;
      }
      if (y > maxVal) {
        maxVal = y;
        maxX = x;
      }
    }
    // Check exact critical points inside [lo, hi]
    for (const cx of critXs) {
      if (cx >= lo - 1e-10 && cx <= hi + 1e-10) {
        const y = evalY(cx);
        if (Number.isFinite(y)) {
          anyValid = true;
          if (y < minVal) {
            minVal = y;
            minX = cx;
          }
          if (y > maxVal) {
            maxVal = y;
            maxX = cx;
          }
        }
      }
    }
    // Check endpoints precisely
    const ya = evalY(lo);
    const yb = evalY(hi);
    const atMinEndpoint =
      (Number.isFinite(ya) && Math.abs(ya - minVal) < 1e-9) ||
      (Number.isFinite(yb) && Math.abs(yb - minVal) < 1e-9);
    const atMaxEndpoint =
      (Number.isFinite(ya) && Math.abs(ya - maxVal) < 1e-9) ||
      (Number.isFinite(yb) && Math.abs(yb - maxVal) < 1e-9);

    // Check if any critical point in [lo, hi] diverges to +-Inf
    let minInf = false;
    let maxInf = false;
    for (const pt of model.criticalPoints) {
      if (pt.isInfinity) continue;
      if (pt.xNumeric >= lo - 1e-9 && pt.xNumeric <= hi + 1e-9) {
        if (pt.leftLimit?.kind === 'neg_inf' || pt.rightLimit?.kind === 'neg_inf') minInf = true;
        if (pt.leftLimit?.kind === 'pos_inf' || pt.rightLimit?.kind === 'pos_inf') maxInf = true;
      }
    }
    // Refine min and max in 64-digit BigD precision around candidates and critical points
    let minValDec: BigDValue | null = Number.isFinite(minVal) ? fDec(new BigD(minX)) : null;
    let maxValDec: BigDValue | null = Number.isFinite(maxVal) ? fDec(new BigD(maxX)) : null;
    const stepDx = Math.max(1e-4, (hi - lo) / N);
    if (anyValid && !minInf) {
      const refMin = goldenSectionMinDecimal(
        (x) => {
          const v = fDec(x);
          return isBigDFiniteReasonable(v) ? v : null;
        },
        Math.max(lo, minX - stepDx * 1.5),
        Math.min(hi, minX + stepDx * 1.5)
      );
      if (refMin) {
        const yMin = fDec(refMin.x);
        if (isBigDFiniteReasonable(yMin) && (!minValDec || yMin.lt(minValDec))) {
          minValDec = yMin;
        }
      }
    }
    if (anyValid && !maxInf) {
      const refMax = goldenSectionMinDecimal(
        (x) => {
          const v = fDec(x);
          return isBigDFiniteReasonable(v) ? v.neg() : null;
        },
        Math.max(lo, maxX - stepDx * 1.5),
        Math.min(hi, maxX + stepDx * 1.5)
      );
      if (refMax) {
        const yMax = fDec(refMax.x);
        if (isBigDFiniteReasonable(yMax) && (!maxValDec || yMax.gt(maxValDec))) {
          maxValDec = yMax;
        }
      }
    }
    const yaDec = fDec(new BigD(lo));
    const ybDec = fDec(new BigD(hi));
    if (isBigDFiniteReasonable(yaDec)) {
      if (!minValDec || yaDec.lt(minValDec)) minValDec = yaDec;
      if (!maxValDec || yaDec.gt(maxValDec)) maxValDec = yaDec;
    }
    if (isBigDFiniteReasonable(ybDec)) {
      if (!minValDec || ybDec.lt(minValDec)) minValDec = ybDec;
      if (!maxValDec || ybDec.gt(maxValDec)) maxValDec = ybDec;
    }
    for (const cx of critXs) {
      if (cx >= lo - 1e-10 && cx <= hi + 1e-10) {
        const yd = fDec(new BigD(cx));
        if (isBigDFiniteReasonable(yd)) {
          if (!minValDec || yd.lt(minValDec)) minValDec = yd;
          if (!maxValDec || yd.gt(maxValDec)) maxValDec = yd;
        }
      }
    }

    return {
      anyValid,
      hitsPole,
      minVal: minInf ? -Infinity : minValDec ? minValDec.toNumber() : minVal,
      maxVal: maxInf ? Infinity : maxValDec ? maxValDec.toNumber() : maxVal,
      minValDec: minInf ? null : minValDec,
      maxValDec: maxInf ? null : maxValDec,
      minX,
      maxX,
      atMinEndpoint,
      atMaxEndpoint,
      ya,
      yb,
      yaDec: isBigDFiniteReasonable(yaDec) ? yaDec : null,
      ybDec: isBigDFiniteReasonable(ybDec) ? ybDec : null,
    };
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
              uniqSortedBigD(tangMsD, new BigD('1e-18')).slice(0, 12),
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
              uniqSortedBigD(tangMsD, new BigD('1e-18')).slice(0, 12),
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
              uniqSortedBigD(extYsD, new BigD('1e-18')).slice(0, 14),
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
              uniqSortedBigD(extYsD, new BigD('1e-18')).slice(0, 14),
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
      const res = solveLevelSetDecimal(fNum, fDec, mDec, {
        domainSpans: spans,
        hintXs: critXs,
        xMin: intLo,
        xMax: intHi,
      });
      const xs = wrapRoots(res.roots, fNum);
      const rc = res.infinite ? 'Inf' : xs.length;
      const ext = getExtremaOnInterval(intLo, intHi);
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
            thresholdsD.slice(0, 14),
            (mm, mmDec) => {
              const r = solveLevelSetDecimal(fNum, fDec, mmDec ?? new BigD(mm), {
                domainSpans: spans,
                hintXs: critXs,
                xMin: intLo,
                xMax: intHi,
              });
              return { rootCount: r.infinite ? 'Inf' : r.roots.length };
            },
            locale
          );
      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(x) = ${formatSigDigits25(mDec)} ∈ [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatSigDigits25(mDec)}` }],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: (x) => (x >= intLo - 1e-9 && x <= intHi + 1e-9 ? fNum(x) : NaN),
        transformedLabel: `f(x) trên [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]`,
        explanation: `${isEn ? 'On' : 'Trên'} [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]: f(x) = ${formatSigDigits25(mDec)} ⇒ ${formatRootCountSummary(rc, locale)}`,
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
        if (x < intLo - 1e-9 || x > intHi + 1e-9) return NaN;
        const u = uNum(x);
        return Number.isFinite(u) ? fNum(u) : NaN;
      };
      const solveAt = (mm: number, mmDec?: BigDValue) => {
        const outer = solveLevelSetDecimal(fNum, fDec, mmDec ?? new BigD(mm), {
          domainSpans: spans,
          hintXs: critXs,
        });
        const tUnique = dedupeBigD(outer.roots.map((r) => r.xDec));
        const stageT: StageTRoot[] = [];
        let allX: ResolvedXRoot[] = [];
        let infinite = outer.infinite;
        for (const tD of tUnique) {
          const rInner = solveLevelSetDecimal(uNum, uDec, tD, {
            xMin: intLo,
            xMax: intHi,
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
            const ua = uDec(new BigD(intLo));
            const ub = uDec(new BigD(intHi));
            if (isBigDFiniteReasonable(ua)) {
              const fa = fDec(ua);
              if (isBigDFiniteReasonable(fa)) uPtsD.push(fa);
            }
            if (isBigDFiniteReasonable(ub)) {
              const fb = fDec(ub);
              if (isBigDFiniteReasonable(fb)) uPtsD.push(fb);
            }
            const uExts = refineLocalExtremaDecimal(uNum, uDec, intLo, intHi);
            for (const ue of uExts) {
              const fu = fDec(ue.yDec);
              if (isBigDFiniteReasonable(fu)) uPtsD.push(fu);
            }
            const thD = uniqSortedBigD([...critYsDec, ...uPtsD], new BigD('1e-18')).slice(0, 14);
            return buildDiscussionFromThresholds(
              thD,
              (mm, mmDec) => {
                const s = solveAt(mm, mmDec);
                return { rootCount: s.infinite ? 'Inf' : s.finalX.length };
              },
              locale
            );
          })();

      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(${params.uExpr}) = ${formatSigDigits25(mDec)} ∈ [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatSigDigits25(mDec)}` }],
        stageT: cur.stageT,
        xRoots: cur.finalX,
        evalOriginal: fNum,
        evalTransformed: evalT,
        transformedLabel: `f(${params.uExpr}) trên [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]`,
        explanation: `${isEn ? 'On' : 'Trên'} [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]: f(${params.uExpr}) = ${formatSigDigits25(mDec)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        discussion,
      };
    }

    // -------------------- GROUP H --------------------
    case 'H_exact_k': {
      const scope = params.rootScope;
      const scopeLabel =
        scope === 'pos'
          ? isEn
            ? 'x > 0'
            : 'x > 0 (dương)'
          : scope === 'neg'
            ? isEn
              ? 'x < 0'
              : 'x < 0 (âm)'
            : scope === 'interval'
              ? isEn
                ? `x ∈ [${formatNumCompact(intLo, locale)}, ${formatNumCompact(intHi, locale)}]`
                : `x ∈ [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]`
              : isEn
                ? 'x ∈ D'
                : 'x ∈ D';

      const solveScoped = (mm: number, mmDec?: BigDValue) => {
        const r = solveLevelSetDecimal(fNum, fDec, mmDec ?? new BigD(mm), {
          domainSpans: spans,
          hintXs: critXs,
        });
        const filtered = filterByScope(r.roots, scope, intLo, intHi);
        return { infinite: r.infinite, roots: filtered };
      };

      const cur = solveScoped(mVal, mDec);
      const xs = wrapRoots(cur.roots, fNum);
      const rc = cur.infinite ? 'Inf' : xs.length;

      const extraThD: BigDValue[] = [];
      if (scope === 'pos' || scope === 'neg') {
        const y0D = fDec(new BigD(0));
        if (isBigDFiniteReasonable(y0D)) extraThD.push(y0D);
      }
      if (scope === 'interval') {
        const yaD = fDec(new BigD(intLo));
        const ybD = fDec(new BigD(intHi));
        if (isBigDFiniteReasonable(yaD)) extraThD.push(yaD);
        if (isBigDFiniteReasonable(ybD)) extraThD.push(ybD);
      }
      const discussion: AdvancedDiscussionRow[] = options?.skipDiscussion
        ? []
        : buildDiscussionFromThresholds(
            uniqSortedBigD([...critYsDec, ...extraThD], new BigD('1e-18')).slice(0, 14),
            (mm, mmDec) => {
              const s = solveScoped(mm, mmDec);
              return { rootCount: s.infinite ? 'Inf' : s.roots.length };
            },
            locale
          );

      return {
        supported: true,
        caseId,
        rootCount: rc,
        equationText: `f(x) = ${formatSigDigits25(mDec)} (${scopeLabel})`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatSigDigits25(mDec)}` }],
        stageT: [],
        xRoots: xs,
        evalOriginal: fNum,
        evalTransformed: (x) => {
          if (scope === 'pos') return x > 0 ? fNum(x) : NaN;
          if (scope === 'neg') return x < 0 ? fNum(x) : NaN;
          if (scope === 'interval') return x >= intLo - 1e-9 && x <= intHi + 1e-9 ? fNum(x) : NaN;
          return fNum(x);
        },
        transformedLabel: `f(x) (${scopeLabel})`,
        explanation: `${scopeLabel}: f(x) = ${formatSigDigits25(mDec)} ⇒ ${formatRootCountSummary(rc, locale)}. ${isEn ? 'Use "Exactly k =" below to highlight matching m.' : 'Dùng ô "Đúng k =" bên dưới để lọc khoảng m thỏa mãn.'}`,
        discussion,
      };
    }

    // -------------------- GROUP I --------------------
    case 'I_ineq': {
      const ext = getExtremaOnInterval(intLo, intHi);
      if (!ext.anyValid) {
        return {
          supported: false,
          unsupportedReason: isEn
            ? 'Function f(x) is undefined on the selected interval [a, b].'
            : 'Hàm số f(x) không xác định trên đoạn [a; b] đã chọn.',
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

      let holds = false;
      if (isLowerBound) {
        if (critValDec && Number.isFinite(critVal)) {
          holds = strict ? critValDec.gt(mDec.plus('1e-30')) : critValDec.gte(mDec.minus('1e-30'));
        } else {
          holds = strict ? critVal > mVal + 1e-12 : critVal >= mVal - 1e-12;
        }
      } else {
        if (critValDec && Number.isFinite(critVal)) {
          holds = strict ? critValDec.lt(mDec.minus('1e-30')) : critValDec.lte(mDec.plus('1e-30'));
        } else {
          holds = strict ? critVal < mVal - 1e-12 : critVal <= mVal + 1e-12;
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
      const opSym = op === '>=' ? '≥' : op === '<=' ? '≤' : op;
      const qSym = quant === 'forall' ? '∀x' : '∃x';
      const condStr =
        critVal === Infinity
          ? isLowerBound
            ? isEn
              ? 'Always true (∀m ∈ ℝ)'
              : 'Đúng với mọi m ∈ ℝ'
            : isEn
              ? 'No m satisfies'
              : 'Không có m thỏa mãn'
          : critVal === -Infinity
            ? isLowerBound
              ? isEn
                ? 'No m satisfies'
                : 'Không có m thỏa mãn'
              : isEn
                ? 'Always true (∀m ∈ ℝ)'
                : 'Đúng với mọi m ∈ ℝ'
            : isLowerBound
              ? `m ${strict ? '<' : '≤'} ${critDisp}`
              : `m ${strict ? '>' : '≥'} ${critDisp}`;

      const poleWarn = ext.hitsPole
        ? isEn
          ? 'Interval [a, b] contains a discontinuity/pole — checked finite extrema and infinite limits.'
          : 'Đoạn [a; b] có điểm không xác định/tiệm cận đứng — đã tính cả giới hạn vô cực.'
        : undefined;

      const discussion: AdvancedDiscussionRow[] =
        !Number.isFinite(critVal) || options?.skipDiscussion
          ? []
          : [
              {
                id: 'i_lo',
                label: isEn ? `m ∈ (−∞, ${critDisp})` : `m ∈ (−∞; ${critDisp})`,
                type: 'interval',
                minBound: '-Inf',
                maxBound: critVal,
                sampleM: critVal - 1,
                sampleMDec: critValDec ? critValDec.minus(1).toString() : undefined,
                rootCount: isLowerBound ? 1 : 0,
                summaryText: isLowerBound ? (isEn ? 'SATISFIED (True)' : 'THỎA MÃN (Đúng)') : isEn ? 'FALSE' : 'KHÔNG thỏa mãn (Sai)',
              },
              {
                id: 'i_pt',
                label: `m = ${critDisp}`,
                type: 'point',
                minBound: critVal,
                maxBound: critVal,
                sampleM: critVal,
                sampleMDec: critValDec ? critValDec.toString() : undefined,
                rootCount: strict ? 0 : 1,
                displayValue: critDisp,
                summaryText: !strict ? (isEn ? 'SATISFIED (True)' : 'THỎA MÃN (Đúng)') : isEn ? 'FALSE (strict inequality)' : 'KHÔNG thỏa mãn (bất đẳng thức chặt)',
              },
              {
                id: 'i_hi',
                label: isEn ? `m ∈ (${critDisp}, +∞)` : `m ∈ (${critDisp}; +∞)`,
                type: 'interval',
                minBound: critVal,
                maxBound: '+Inf',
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
        equationText: `${qSym} ∈ [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]: f(x) ${opSym} ${formatSigDigits25(mDec)}`,
        targetY: mVal,
        targetYText25: formatSigDigits25(mDec),
        targetLines: [{ y: mVal, label: `y = ${formatSigDigits25(mDec)}` }],
        stageT: [],
        xRoots: [],
        evalOriginal: fNum,
        evalTransformed: (x) => (x >= intLo - 1e-9 && x <= intHi + 1e-9 ? fNum(x) : NaN),
        transformedLabel: `f(x) trên [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}]`,
        warning: poleWarn,
        explanation: `${qSym} ∈ [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}], f(x) ${opSym} m ⇔ ${condStr}`,
        extraNotes: [
          `min f trên [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}] = ${fmtBoundD(ext.minVal, ext.minValDec)}`,
          `max f trên [${formatNumCompact(intLo, locale)}; ${formatNumCompact(intHi, locale)}] = ${fmtBoundD(ext.maxVal, ext.maxValDec)}`,
          `${isEn ? 'Exact condition (25 sig. digits):' : 'Điều kiện chính xác (25 chữ số có nghĩa):'} ${condStr}`,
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
      // Theoretical extrema count: (# real local extrema of f) + (# sign-changing roots of f(x) = -m NOT equal to an extremum of f)
      const countAtM = (mm: number, mmDec?: BigDValue) => {
        const fExt = countLocalExtremaNum(fNum, MATH_LO, MATH_HI, critXs);
        const r = solveLevelSetDecimal(fNum, fDec, (mmDec ?? new BigD(mm)).neg(), {
          domainSpans: spans,
          hintXs: critXs,
        });
        const signChangeZeros: number[] = [];
        for (const pt of r.roots) {
          const xn = pt.xDec.toNumber();
          const onExt = fExt.xs.some((ex) => Math.abs(ex - xn) < 1e-4);
          if (!onExt && isSignChangeAt(fNum, xn)) {
            signChangeZeros.push(snapZeroNum(xn));
          }
        }
        const allExtXs = uniqSortedNums([...fExt.xs, ...signChangeZeros]);
        return {
          count: r.infinite ? ('Inf' as const) : allExtXs.length,
          xs: allExtXs,
          origCount: fExt.count,
          zeroCount: signChangeZeros.length,
        };
      };

      const cur = countAtM(mVal, mDec);
      const thresholdsD = uniqSortedBigD(critYsDec.map((y) => y.neg()), new BigD('1e-18')).slice(0, 14);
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
                    ? isEn
                      ? 'Constant zero branch'
                      : 'Nhánh hằng bằng 0'
                    : isEn
                      ? `${s.count} extrema (${s.origCount} of f + ${s.zeroCount} Ox cuts)`
                      : `${s.count} cực trị (${s.origCount} của f + ${s.zeroCount} cắt Ox đổi dấu)`,
              };
            },
            locale
          );

      return {
        supported: true,
        caseId,
        rootCount: cur.count,
        badgeLabel:
          cur.count === 'Inf'
            ? isEn
              ? 'Extrema: ∞'
              : 'Số cực trị: ∞'
            : isEn
              ? `Extrema: ${cur.count}`
              : `Số cực trị: ${cur.count}`,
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
        explanation: `${isEn ? 'Extrema of' : 'Số cực trị của'} |f(x) + ${formatNumCompact(mVal, locale)}|: ${cur.count} (${cur.origCount} ${isEn ? 'from f' : 'từ f'} + ${cur.zeroCount} ${isEn ? 'sign-changing cuts with y=0' : 'giao điểm đổi dấu với y=0'})`,
        discussion,
      };
    }

    case 'J_extrema_f_abs_x_plus_m': {
      const evalT = (x: number) => {
        const y = fNum(Math.abs(x));
        return Number.isFinite(y) ? y + mVal : NaN;
      };
      const posExt = countLocalExtremaNum(
        fNum,
        0,
        MATH_HI,
        critXs.filter((x) => x >= 0)
      );
      const strictPosXs = posExt.xs.filter((x) => x > 1e-4);
      const zeroVal = fNum(0);
      const zeroDefined =
        Number.isFinite(zeroVal) &&
        Number.isFinite(fNum(1e-2)) &&
        Math.abs(fNum(1e-2) - zeroVal) > 1e-10;
      const allXs: number[] = [];
      for (const px of strictPosXs) allXs.push(-px, px);
      if (zeroDefined) allXs.push(0);
      allXs.sort((a, b) => a - b);

      // Verify x=0 actually changes direction (always true if f has nonzero one-sided derivative or is finite on both sides)
      const count = allXs.length;
      const discussion: AdvancedDiscussionRow[] = [
        {
          id: 'j_all',
          label: isEn ? 'm ∈ (−∞, +∞)' : 'm ∈ (−∞; +∞)',
          type: 'interval',
          minBound: '-Inf',
          maxBound: '+Inf',
          sampleM: 0,
          rootCount: count,
          summaryText: isEn
            ? `${count} extrema (independent of vertical shift m)`
            : `${count} cực trị (không đổi theo tịnh tiến dọc m)`,
        },
      ];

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
        explanation: `${isEn ? 'Extrema of' : 'Số cực trị của'} f(|x|) + m = 2·(${strictPosXs.length}) ${zeroDefined ? '+ 1 (tại x=0)' : ''} = ${count} (${isEn ? 'independent of m' : 'không phụ thuộc m'})`,
        discussion,
      };
    }
  }
}

export { isExtendedCaseId };
