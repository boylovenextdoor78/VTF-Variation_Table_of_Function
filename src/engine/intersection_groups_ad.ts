import {
  BigD,
  BigDValue,
  bisectRootDecimal,
  evalEngineAstDecimal,
  evalStudioAstDecimal,
  formatSigDigits25,
  goldenSectionMinDecimal,
  isBigDFiniteReasonable,
  verifyExactCleanX,
} from '../features/graphing/core/highPrecision';
import {
  compileEngineAstFloat64,
  evalStudioAst,
  parseStudioEntry,
  StudioAst,
} from '../features/graphing/core/expression';
import { compileParametricExpression, formatNumCompact, NumOrInf } from './intersection_engine';
import { DomainInterval, MathematicalDataModel, VTFsLocale } from './types';

export type IntersectionGroupId = 'A' | 'B' | 'C' | 'D';

export type AdvancedCaseId =
  | 'A_fm'
  | 'A_fgm'
  | 'A_afbg'
  | 'B_abs_fx'
  | 'B_f_abs_x'
  | 'B_abs_f_abs_x'
  | 'B_f_abs_x_minus_a'
  | 'B_abs_fx_plus_a'
  | 'C_fu_gm'
  | 'C_ff_m'
  | 'C_f_abs_u'
  | 'C_abs_fu'
  | 'D_quad_f'
  | 'D_fu_fm';

export interface AdvancedCaseMeta {
  id: AdvancedCaseId;
  group: IntersectionGroupId;
  formula: string;
  labelVi: string;
  labelEn: string;
  keywords: string;
  needsG?: boolean;
  needsU?: boolean;
  needsA?: boolean;
  needsB?: boolean;
  needsQuad?: boolean;
  supportsTableDrag?: boolean;
}

export const ADVANCED_INTERSECTION_CASES: AdvancedCaseMeta[] = [
  // Group A
  {
    id: 'A_fm',
    group: 'A',
    formula: 'f(x) = m',
    labelVi: 'Đường ngang cơ bản',
    labelEn: 'Horizontal line',
    keywords: 'f(x)=m co ban duong ngang tham so',
    supportsTableDrag: true,
  },
  {
    id: 'A_fgm',
    group: 'A',
    formula: 'f(x) = g(m)',
    labelVi: 'Hàm theo tham số m',
    labelEn: 'Parametric RHS g(m)',
    keywords: 'f(x)=g(m) tham so bieu thuc',
    needsG: true,
    supportsTableDrag: true,
  },
  {
    id: 'A_afbg',
    group: 'A',
    formula: 'a·f(x) + b = g(m)',
    labelVi: 'Biến đổi tuyến tính theo f(x)',
    labelEn: 'Linear scaling in f(x)',
    keywords: 'af(x)+b=g(m) tuyen tinh he so',
    needsG: true,
    needsA: true,
    needsB: true,
  },
  // Group B
  {
    id: 'B_abs_fx',
    group: 'B',
    formula: '|f(x)| = m',
    labelVi: 'Lật phần dưới Ox lên trên',
    labelEn: 'Reflect negative part above Ox',
    keywords: '|f(x)|=m tri tuyet doi ngoai',
    supportsTableDrag: true,
  },
  {
    id: 'B_f_abs_x',
    group: 'B',
    formula: 'f(|x|) = m',
    labelVi: 'Đối xứng nhánh phải qua Oy',
    labelEn: 'Even mirror across Oy',
    keywords: 'f(|x|)=m tri tuyet doi trong doi xung',
    supportsTableDrag: true,
  },
  {
    id: 'B_abs_f_abs_x',
    group: 'B',
    formula: '|f(|x|)| = m',
    labelVi: 'Đối xứng Oy rồi lật qua Ox',
    labelEn: 'Mirror Oy then reflect Ox',
    keywords: '|f(|x|)|=m kep tri tuyet doi',
  },
  {
    id: 'B_f_abs_x_minus_a',
    group: 'B',
    formula: 'f(|x − a|) = m',
    labelVi: 'Đối xứng qua đường thẳng x = a',
    labelEn: 'Mirror across x = a',
    keywords: 'f(|x-a|)=m tinh tien doi xung',
    needsA: true,
  },
  {
    id: 'B_abs_fx_plus_a',
    group: 'B',
    formula: '|f(x) + a| = m',
    labelVi: 'Tịnh tiến dọc rồi lấy trị tuyệt đối',
    labelEn: 'Vertical shift then abs',
    keywords: '|f(x)+a|=m tinh tien doc tri tuyet doi',
    needsA: true,
  },
  // Group C
  {
    id: 'C_fu_gm',
    group: 'C',
    formula: 'f(u(x)) = g(m)',
    labelVi: 'Hàm hợp 2 tầng qua t = u(x)',
    labelEn: 'Composite 2-stage via t = u(x)',
    keywords: 'f(u(x))=g(m) ham hop ghep truc da thuc can luong giac mu log',
    needsU: true,
    needsG: true,
    supportsTableDrag: true,
  },
  {
    id: 'C_ff_m',
    group: 'C',
    formula: 'f(f(x)) = m',
    labelVi: 'Hàm tự hợp 2 lần',
    labelEn: 'Self-composition f(f(x))',
    keywords: 'f(f(x))=m tu hop ham hop 2 lan',
  },
  {
    id: 'C_f_abs_u',
    group: 'C',
    formula: 'f(|u(x)|) = m',
    labelVi: 'Hàm hợp với trị tuyệt đối trong',
    labelEn: 'Composite with inner |u(x)|',
    keywords: 'f(|u(x)|)=m ham hop tri tuyet doi trong',
    needsU: true,
  },
  {
    id: 'C_abs_fu',
    group: 'C',
    formula: '|f(u(x))| = m',
    labelVi: 'Hàm hợp với trị tuyệt đối ngoài',
    labelEn: 'Composite with outer |f(u(x))|',
    keywords: '|f(u(x))|=m ham hop tri tuyet doi ngoai',
    needsU: true,
  },
  // Group D
  {
    id: 'D_quad_f',
    group: 'D',
    formula: 'a(m)·f²(x) + b(m)·f(x) + c(m) = 0',
    labelVi: 'Phương trình bậc 2 theo f(x)',
    labelEn: 'Quadratic in f(x)',
    keywords: 'bac 2 quadratic f(x)^2+bf+c=0 an phu tham so',
    needsQuad: true,
  },
  {
    id: 'D_fu_fm',
    group: 'D',
    formula: 'f(u(x)) = f(m)',
    labelVi: 'Hàm hợp bằng giá trị f(m)',
    labelEn: 'Composite equals f(m)',
    keywords: 'f(u(x))=f(m) ham hop gia tri tham so',
    needsU: true,
  },
];

export interface AdvancedCaseParams {
  mValue: number;
  /** Optional exact decimal representation of m (preserves full 25–64 digits when jumping from a discussion row) */
  mValueDec?: string;
  aVal: number;
  bVal: number;
  gExpr: string;
  uExpr: string;
  quadAExpr: string;
  quadBExpr: string;
  quadCExpr: string;
}

export interface StageTRoot {
  tNum: number;
  tText25: string;
  sourceLabel?: string;
  xRoots: ResolvedXRoot[];
}

export interface ResolvedXRoot {
  xNum: number;
  yTransformedNum: number;
  xText25: string;
  isApprox: boolean;
  note?: string;
}

export interface AdvancedDiscussionRow {
  id: string;
  label: string;
  type: 'interval' | 'point';
  minBound: NumOrInf;
  maxBound: NumOrInf;
  sampleM: number;
  /** Exact 64-digit decimal string of sampleM for lossless click-to-jump */
  sampleMDec?: string;
  rootCount: number | 'Inf' | 'Unsupported';
  summaryText: string;
  displayValue?: string;
}

export interface AdvancedSolveResult {
  supported: boolean;
  unsupportedReason?: string;
  caseId: AdvancedCaseId;
  rootCount: number | 'Inf' | 'Unsupported';
  /** Human-readable equation after substitution */
  equationText: string;
  /** Target horizontal line y = targetY on the transformed curve (null if multi-level e.g. quadratic) */
  targetY: number | null;
  /** Exact 25-significant-digit formatted targetY string when computed in BigD */
  targetYText25?: string;
  targetLines: Array<{ y: number; label: string }>;
  /** Stage 1 outer roots t_i and their Stage 2 preimages x */
  stageT: StageTRoot[];
  /** All distinct final roots x sorted ascending */
  xRoots: ResolvedXRoot[];
  /** Evaluator for the faded original curve y = f(x) */
  evalOriginal: ((x: number) => number) | null;
  /** Evaluator for the bold transformed curve */
  evalTransformed: ((x: number) => number) | null;
  transformedLabel: string;
  explanation: string;
  warning?: string;
  /** Parameter discussion table m -> root count */
  discussion: AdvancedDiscussionRow[];
}

export const MATH_LO = -40;
export const MATH_HI = 40;
export const ZERO_RES_TOL = new BigD('1e-45');
const ROOT_DEDUP_TOL = new BigD('1e-10');

export const isNumOk = (v: number): boolean => Number.isFinite(v) && Math.abs(v) < 1e8;
export const snapZeroNum = (v: number): number => (Math.abs(v) < 1e-11 ? 0 : v);

export function isInSpans(x: number, spans: DomainInterval[]): boolean {
  if (spans.length === 0) return true;
  for (const s of spans) {
    if (s.isSinglePoint) {
      if (Math.abs(x - s.left.numeric) <= 1e-11) return true;
      continue;
    }
    const okL = s.left.inclusive ? x >= s.left.numeric - 1e-12 : x > s.left.numeric + 1e-12;
    const okR = s.right.inclusive ? x <= s.right.numeric + 1e-12 : x < s.right.numeric - 1e-12;
    if (okL && okR) return true;
  }
  return false;
}

export function buildScanGrid(extraXs?: number[]): number[] {
  const xs: number[] = [];
  const pushRange = (lo: number, hi: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      xs.push(lo + ((hi - lo) * i) / steps);
    }
  };
  pushRange(MATH_LO, -12, 320);
  pushRange(-12, 12, 1400);
  pushRange(12, MATH_HI, 320);
  if (extraXs) {
    for (const ex of extraXs) {
      if (Number.isFinite(ex) && ex >= MATH_LO && ex <= MATH_HI) xs.push(ex);
    }
  }
  xs.sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of xs) {
    if (out.length === 0 || v - out[out.length - 1] > 1e-10) out.push(v);
  }
  return out;
}

function isPeriodicInnerExpr(expr: string): boolean {
  return /\b(sin|cos|tan|tg|cot|cotg|ctg|sec|csc|cosec)\s*\(/i.test(expr);
}

function isRootGenuineFloat(
  xr: number,
  hFn: (x: number) => number,
  scaleRef: number
): boolean {
  const h0 = hFn(xr);
  if (!isNumOk(h0)) return false;
  const scale = Math.max(1, Math.abs(scaleRef));
  if (Math.abs(h0) > 1e-4 * scale) return false;
  const hl = hFn(xr - 1e-6);
  const hr = hFn(xr + 1e-6);
  if (isNumOk(hl) && Math.abs(hl) > 0.3 * scale) return false;
  if (isNumOk(hr) && Math.abs(hr) > 0.3 * scale) return false;
  if (!isNumOk(hl) && !isNumOk(hr)) return false;
  return true;
}

/**
 * Solves fn(x) = target on a mathematical domain in 64-digit BigD precision,
 * catching crossings, tangencies/extrema, and closed domain endpoints while
 * strictly rejecting vertical asymptotes and jump discontinuities.
 */
export function solveLevelSetDecimal(
  evalNum: (x: number) => number,
  evalDec: (x: BigDValue) => BigDValue | null,
  targetDec: BigDValue,
  options?: {
    xMin?: number;
    xMax?: number;
    hintXs?: number[];
    domainSpans?: DomainInterval[];
    nonNegativeOnly?: boolean;
  }
): { roots: Array<{ xDec: BigDValue; exact: boolean }>; infinite: boolean } {
  const loBound = Math.max(MATH_LO, options?.nonNegativeOnly ? 0 : options?.xMin ?? MATH_LO);
  const hiBound = Math.min(MATH_HI, options?.xMax ?? MATH_HI);
  const spans = options?.domainSpans ?? [];
  const targetNum = targetDec.toNumber();

  const hNum = (x: number) => {
    if (x < loBound - 1e-12 || x > hiBound + 1e-12) return NaN;
    if (spans.length > 0 && !isInSpans(x, spans)) return NaN;
    const v = evalNum(x);
    if (!isNumOk(v)) return NaN;
    return v - targetNum;
  };
  const hDec = (x: BigDValue): BigDValue | null => {
    const xn = x.toNumber();
    if (xn < loBound - 1e-10 || xn > hiBound + 1e-10) return null;
    if (spans.length > 0 && !isInSpans(xn, spans)) return null;
    const v = evalDec(x);
    if (!isBigDFiniteReasonable(v)) return null;
    return v.minus(targetDec);
  };

  const rawGrid = buildScanGrid(options?.hintXs).filter((x) => x >= loBound - 1e-12 && x <= hiBound + 1e-12);
  if (rawGrid.length === 0 || rawGrid[0] > loBound + 1e-12) rawGrid.unshift(loBound);
  if (rawGrid[rawGrid.length - 1] < hiBound - 1e-12) rawGrid.push(hiBound);
  const hs = rawGrid.map((x) => hNum(x));

  // Coincident constant-branch detection
  let validCount = 0;
  let zeroRun = 0;
  let maxZeroRun = 0;
  for (let i = 0; i < hs.length; i++) {
    if (Number.isFinite(hs[i])) {
      validCount++;
      const scale = Math.max(1, Math.abs(targetNum));
      if (Math.abs(hs[i]) < 1e-7 * scale) {
        zeroRun++;
        if (zeroRun > maxZeroRun) maxZeroRun = zeroRun;
      } else {
        zeroRun = 0;
      }
    } else {
      zeroRun = 0;
    }
  }
  if (validCount > 0 && maxZeroRun >= 36) {
    // Verify in 64-digit BigD that the branch is genuinely identically equal to targetDec
    // (avoids false positives on vanishing tails like exp(x) -> 0 as x -> -infinity)
    let bigDZeroMatches = 0;
    let runStart = -1;
    let runLen = 0;
    for (let i = 0; i < hs.length; i++) {
      const scale = Math.max(1, Math.abs(targetNum));
      if (Number.isFinite(hs[i]) && Math.abs(hs[i]) < 1e-7 * scale) {
        if (runLen === 0) runStart = i;
        runLen++;
        if (runLen === maxZeroRun) break;
      } else {
        runLen = 0;
      }
    }
    if (runStart >= 0 && runLen >= 36) {
      const sampleIdxs = [
        runStart + 2,
        runStart + Math.floor(runLen * 0.25),
        runStart + Math.floor(runLen * 0.5),
        runStart + Math.floor(runLen * 0.75),
        runStart + runLen - 3,
      ];
      for (const si of sampleIdxs) {
        if (si >= 0 && si < rawGrid.length) {
          const hd = hDec(new BigD(rawGrid[si]));
          if (isBigDFiniteReasonable(hd)) {
            const scaleD = BigD.max(1, targetDec.abs());
            if (hd.abs().lt(scaleD.times(ZERO_RES_TOL))) bigDZeroMatches++;
          }
        }
      }
      if (bigDZeroMatches >= 4) {
        return { roots: [], infinite: true };
      }
    }
  }

  const found: Array<{ xDec: BigDValue; exact: boolean }> = [];
  const pushRoot = (xCand: BigDValue, isExactFlag?: boolean) => {
    const xn = xCand.toNumber();
    if (!Number.isFinite(xn)) return;
    if (options?.nonNegativeOnly && xn < -1e-12) return;
    if (spans.length > 0 && !isInSpans(xn, spans)) return;
    // Clamp tiny negative zero when nonNegativeOnly
    const cleanX = options?.nonNegativeOnly && xCand.abs().lt('1e-25') ? new BigD(0) : xCand;
    // Residual verification in 64-digit arithmetic
    const res = hDec(cleanX);
    if (!isBigDFiniteReasonable(res)) return;
    const scale = BigD.max(1, targetDec.abs());
    if (res.abs().gt(scale.times('1e-18'))) return;

    let exact = Boolean(isExactFlag) || res.abs().lt(ZERO_RES_TOL);
    let finalX = cleanX;
    const verified = verifyExactCleanX(cleanX, (c) => {
      if (options?.nonNegativeOnly && c.lt(0)) return false;
      const rc = hDec(c);
      return isBigDFiniteReasonable(rc) && rc.abs().lt(ZERO_RES_TOL);
    });
    if (verified) {
      finalX = verified;
      exact = true;
    }

    const dup = found.find((p) => {
      const tol = ROOT_DEDUP_TOL.times(BigD.max(1, p.xDec.abs(), finalX.abs()));
      return p.xDec.minus(finalX).abs().lt(tol);
    });
    if (dup) {
      if (exact && !dup.exact) {
        dup.xDec = finalX;
        dup.exact = true;
      }
      return;
    }
    found.push({ xDec: finalX, exact });
  };

  // Explicit boundary checks (e.g. x = 0 for f(|x|), closed domain endpoints)
  if (options?.nonNegativeOnly) {
    const h0 = hDec(new BigD(0));
    if (isBigDFiniteReasonable(h0) && h0.abs().lt('1e-15')) {
      pushRoot(new BigD(0));
    }
  }
  for (const sp of spans) {
    if (sp.left.inclusive && Number.isFinite(sp.left.numeric) && sp.left.numeric >= loBound) {
      const xd = new BigD(sp.left.numeric);
      const hv = hDec(xd);
      if (isBigDFiniteReasonable(hv) && hv.abs().lt('1e-12')) pushRoot(xd);
    }
    if (sp.right.inclusive && Number.isFinite(sp.right.numeric) && sp.right.numeric <= hiBound) {
      const xd = new BigD(sp.right.numeric);
      const hv = hDec(xd);
      if (isBigDFiniteReasonable(hv) && hv.abs().lt('1e-12')) pushRoot(xd);
    }
  }
  // Check exact hintXs (critical points from the variation table!)
  if (options?.hintXs) {
    for (const hx of options.hintXs) {
      if (!Number.isFinite(hx) || hx < loBound - 1e-12 || hx > hiBound + 1e-12) continue;
      const xd = new BigD(hx);
      const hv = hDec(xd);
      if (isBigDFiniteReasonable(hv) && hv.abs().lt('1e-9')) {
        const refined = goldenSectionMinDecimal(
          (t) => {
            const v = hDec(t);
            return v ? v.abs() : null;
          },
          Math.max(loBound, hx - 0.05),
          Math.min(hiBound, hx + 0.05)
        );
        if (refined) pushRoot(refined.x);
        else pushRoot(xd);
      }
    }
  }

  // Main scan across intervals
  for (let i = 0; i < rawGrid.length; i++) {
    const x = rawGrid[i];
    const h = hs[i];
    if (!Number.isFinite(h)) continue;

    if (Math.abs(h) < 1e-9 && isRootGenuineFloat(x, hNum, targetNum)) {
      const lo = rawGrid[Math.max(0, i - 1)];
      const hi = rawGrid[Math.min(rawGrid.length - 1, i + 1)];
      const rD = bisectRootDecimal(hDec, lo, hi);
      if (rD) pushRoot(rD);
      else {
        const gD = goldenSectionMinDecimal(
          (t) => {
            const v = hDec(t);
            return v ? v.abs() : null;
          },
          lo,
          hi
        );
        if (gD) pushRoot(gD.x);
        else pushRoot(new BigD(x));
      }
    }

    if (i > 0 && Number.isFinite(hs[i - 1]) && hs[i - 1] * h < 0) {
      // Pole guard on float bracket
      const mid = 0.5 * (rawGrid[i - 1] + x);
      const hm = hNum(mid);
      const maxEnd = Math.max(Math.abs(hs[i - 1]), Math.abs(h));
      if (Number.isFinite(hm) && Math.abs(hm) <= Math.max(100, maxEnd * 5)) {
        const rD = bisectRootDecimal(hDec, rawGrid[i - 1], x);
        if (rD && isRootGenuineFloat(rD.toNumber(), hNum, targetNum)) {
          pushRoot(rD);
        }
      }
    }

    // Tangency / local extremum of h(x) touching 0 without sign change
    if (i > 0 && i < rawGrid.length - 1 && Number.isFinite(hs[i - 1]) && Number.isFinite(hs[i + 1])) {
      const absH = Math.abs(h);
      if (absH < 0.8 && absH <= Math.abs(hs[i - 1]) && absH <= Math.abs(hs[i + 1])) {
        const bestD = goldenSectionMinDecimal(
          (t) => {
            const v = hDec(t);
            return v ? v.abs() : null;
          },
          rawGrid[i - 1],
          rawGrid[i + 1]
        );
        if (bestD) {
          pushRoot(bestD.x);
        }
      }
    }
  }

  found.sort((a, b) => a.xDec.cmp(b.xDec));
  return { roots: found, infinite: false };
}

export function dedupeXRoots(roots: ResolvedXRoot[]): ResolvedXRoot[] {
  const sorted = roots.slice().sort((a, b) => a.xNum - b.xNum);
  const out: ResolvedXRoot[] = [];
  for (const r of sorted) {
    const dup = out.find((p) => {
      const tol = 1e-9 * Math.max(1, Math.abs(p.xNum), Math.abs(r.xNum));
      return Math.abs(p.xNum - r.xNum) < tol;
    });
    if (dup) {
      if (!r.isApprox && dup.isApprox) {
        dup.xNum = r.xNum;
        dup.xText25 = r.xText25;
        dup.isApprox = false;
      }
      continue;
    }
    out.push({ ...r });
  }
  return out;
}

export function dedupeBigD(vals: BigDValue[], tol = new BigD('1e-10')): BigDValue[] {
  const sorted = vals.slice().sort((a, b) => a.cmp(b));
  const out: BigDValue[] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (!last || v.minus(last).abs().gt(tol.times(BigD.max(1, v.abs(), last.abs())))) {
      out.push(v);
    }
  }
  return out;
}

export function solvePreimagesG(gFn: (m: number) => number, targets: number[]): number[] {
  const mMin = -25;
  const mMax = 25;
  const steps = 1600;
  const dx = (mMax - mMin) / steps;
  const raw: number[] = [];

  const bisect = (target: number, a: number, b: number): number | null => {
    let fa = gFn(a) - target;
    let fb = gFn(b) - target;
    if (!isNumOk(fa) || !isNumOk(fb)) return null;
    if (Math.abs(fa) < 1e-11) return a;
    if (Math.abs(fb) < 1e-11) return b;
    if (fa * fb > 0) return null;
    let lo = a;
    let hi = b;
    for (let it = 0; it < 58; it++) {
      const mid = 0.5 * (lo + hi);
      const fm = gFn(mid) - target;
      if (!isNumOk(fm)) return null;
      if (Math.abs(fm) < 1e-12 || hi - lo < 1e-12) return mid;
      if (fa * fm <= 0) {
        hi = mid;
        fb = fm;
      } else {
        lo = mid;
        fa = fm;
      }
    }
    return 0.5 * (lo + hi);
  };

  let prevM = mMin;
  let prevG = gFn(prevM);
  // Skip targets where g(m) is identically equal to the target across the whole sweep
  const nonConstTargets = targets.filter((t) => {
    const probes = [-17.3, -4.1, 0.37, 6.9, 19.2];
    let finite = 0;
    let diffs = 0;
    for (const pm of probes) {
      const gv = gFn(pm);
      if (isNumOk(gv)) {
        finite++;
        if (Math.abs(gv - t) > 1e-8) diffs++;
      }
    }
    return finite === 0 || diffs > 0;
  });
  if (nonConstTargets.length === 0) return [];

  for (let i = 1; i <= steps; i++) {
    const curM = i === steps ? mMax : mMin + i * dx;
    const curG = gFn(curM);
    if (!isNumOk(prevG) && isNumOk(curG)) {
      raw.push(curM);
    } else if (isNumOk(prevG) && !isNumOk(curG)) {
      raw.push(prevM);
    } else if (isNumOk(prevG) && isNumOk(curG)) {
      for (const t of nonConstTargets) {
        const dp = prevG - t;
        const dc = curG - t;
        if (Math.abs(dc) < 1e-9) raw.push(curM);
        else if (dp * dc < 0) {
          const r = bisect(t, prevM, curM);
          if (r !== null) raw.push(r);
        }
      }
    }
    prevM = curM;
    prevG = curG;
  }
  raw.sort((a, b) => a - b);
  const uniq: number[] = [];
  for (const r of raw) {
    const nearInt = Math.round(r);
    const nearHalf = Math.round(r * 2) / 2;
    const cleaned =
      Math.abs(r) < 1e-6
        ? 0
        : Math.abs(r - nearInt) < 1e-6
          ? nearInt
          : Math.abs(r - nearHalf) < 1e-6
            ? nearHalf
            : r;
    if (uniq.length === 0 || Math.abs(cleaned - uniq[uniq.length - 1]) > 1e-4) {
      uniq.push(cleaned);
    }
  }
  return uniq;
}

export function parseBigDSafe(v: string | number | BigDValue | null | undefined): BigDValue | null {
  if (v === null || v === undefined) return null;
  if (v instanceof BigD) return v.isFinite() ? v : null;
  if (typeof v === 'number') return Number.isFinite(v) ? new BigD(v) : null;
  const cleaned = v.trim().replace(/−/g, '-');
  if (!cleaned) return null;
  try {
    const d = new BigD(cleaned);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

export function formatThreshold25(
  v: BigDValue | number | NumOrInf,
  _locale: VTFsLocale = 'vi'
): string {
  if (v === '+Inf') return '+∞';
  if (v === '-Inf') return '−∞';
  if (v instanceof BigD) {
    return formatSigDigits25(v);
  }
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) < 1e-14) return '0';
  // For raw float64 numbers, show up to 15 reliable significant digits (never fabricate digits 16–25)
  const d = new BigD(v).toSignificantDigits(15, BigD.ROUND_HALF_UP);
  let s = d.abs().gte('1e-8') && d.abs().lt('1e15') ? d.toFixed() : d.toExponential(14);
  if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s.replace(/-/g, '−');
}

export function uniqSortedBigD(
  arr: BigDValue[],
  tol: BigDValue = new BigD('1e-22')
): BigDValue[] {
  const clean = arr
    .filter((v) => isBigDFiniteReasonable(v) && v.abs().lt('1e5'))
    .map((v) => (v.abs().lt('1e-35') ? new BigD(0) : v))
    .sort((a, b) => a.cmp(b));
  const out: BigDValue[] = [];
  for (const v of clean) {
    const last = out[out.length - 1];
    if (!last || v.minus(last).abs().gt(tol.times(BigD.max(1, v.abs(), last.abs())))) {
      out.push(v);
    }
  }
  return out;
}

/**
 * Finds preimages of target values under a scalar function g(m) in 64-digit BigD precision.
 */
export function solvePreimagesDecimal(
  evalNum: (m: number) => number,
  evalDec: (m: BigDValue) => BigDValue | null,
  targetsDec: BigDValue[],
  options?: { mMin?: number; mMax?: number; steps?: number }
): BigDValue[] {
  const mMin = options?.mMin ?? -25;
  const mMax = options?.mMax ?? 25;
  const steps = options?.steps ?? 1600;
  const dx = (mMax - mMin) / steps;
  const nonConstTargets = targetsDec.filter((t) => {
    const probes = [-17.3, -4.1, 0.37, 6.9, 19.2];
    let finite = 0;
    let diffs = 0;
    for (const pm of probes) {
      const gv = evalDec(new BigD(pm));
      if (isBigDFiniteReasonable(gv)) {
        finite++;
        if (gv.minus(t).abs().gt('1e-18')) diffs++;
      }
    }
    return finite === 0 || diffs > 0;
  });
  if (nonConstTargets.length === 0) return [];

  const raw: BigDValue[] = [];
  let prevM = mMin;
  let prevG = evalNum(prevM);
  for (let i = 1; i <= steps; i++) {
    const curM = i === steps ? mMax : mMin + i * dx;
    const curG = evalNum(curM);
    if (isNumOk(prevG) && isNumOk(curG)) {
      for (const tD of nonConstTargets) {
        const tn = tD.toNumber();
        const dp = prevG - tn;
        const dc = curG - tn;
        if (Math.abs(dc) < 1e-8) {
          const rd = bisectRootDecimal(
            (m) => {
              const gv = evalDec(m);
              return isBigDFiniteReasonable(gv) ? gv.minus(tD) : null;
            },
            Math.max(mMin, curM - dx),
            Math.min(mMax, curM + dx)
          );
          raw.push(rd ?? new BigD(curM));
        } else if (dp * dc < 0) {
          const rd = bisectRootDecimal(
            (m) => {
              const gv = evalDec(m);
              return isBigDFiniteReasonable(gv) ? gv.minus(tD) : null;
            },
            prevM,
            curM
          );
          if (rd) raw.push(rd);
        }
      }
    }
    prevM = curM;
    prevG = curG;
  }
  const verified = raw.map((r) => {
    const clean = verifyExactCleanX(r, (c) => {
      const gv = evalDec(c);
      if (!isBigDFiniteReasonable(gv)) return false;
      return nonConstTargets.some((tD) => gv.minus(tD).abs().lt(ZERO_RES_TOL));
    });
    return clean ?? r;
  });
  return uniqSortedBigD(verified, new BigD('1e-18'));
}

/**
 * Finds local extrema of a scalar function on [lo, hi] refined in 64-digit BigD precision.
 */
export function refineLocalExtremaDecimal(
  evalNum: (x: number) => number,
  evalDec: (x: BigDValue) => BigDValue | null,
  lo: number,
  hi: number,
  extraXs: number[] = []
): Array<{ xDec: BigDValue; yDec: BigDValue }> {
  const grid = buildScanGrid(extraXs).filter((x) => x >= lo && x <= hi);
  const out: Array<{ xDec: BigDValue; yDec: BigDValue }> = [];
  for (let i = 1; i < grid.length - 1; i++) {
    const l = evalNum(grid[i - 1]);
    const c = evalNum(grid[i]);
    const r = evalNum(grid[i + 1]);
    if (!isNumOk(l) || !isNumOk(c) || !isNumOk(r)) continue;
    if (Math.abs(c - l) > 20 || Math.abs(r - c) > 20) continue;
    const isMax = c >= l && c >= r && (c > l || c > r);
    const isMin = c <= l && c <= r && (c < l || c < r);
    if (!isMax && !isMin) continue;
    const refined = goldenSectionMinDecimal(
      (x) => {
        const y = evalDec(x);
        if (!isBigDFiniteReasonable(y)) return null;
        return isMax ? y.neg() : y;
      },
      grid[i - 1],
      grid[i + 1]
    );
    if (refined) {
      const yExact = evalDec(refined.x);
      if (isBigDFiniteReasonable(yExact)) {
        out.push({ xDec: refined.x, yDec: yExact });
        continue;
      }
    }
    const yd = evalDec(new BigD(grid[i]));
    if (isBigDFiniteReasonable(yd)) out.push({ xDec: new BigD(grid[i]), yDec: yd });
  }
  return out;
}

export function collectModelCritYAndX(
  model: MathematicalDataModel,
  fDec?: (x: BigDValue) => BigDValue | null
): {
  critXs: number[];
  critYs: number[];
  critXsDec: BigDValue[];
  critYsDec: BigDValue[];
} {
  const critXs: number[] = [];
  const critYs: number[] = [];
  const critXsDec: BigDValue[] = [];
  const critYsDec: BigDValue[] = [];
  for (const pt of model.criticalPoints) {
    if (pt.isInfinity) {
      if (pt.leftLimit?.kind === 'finite' && typeof pt.leftLimit.numeric === 'number') {
        critYs.push(pt.leftLimit.numeric);
        const ld = parseBigDSafe(pt.leftLimit.decimalStr) ?? parseBigDSafe(pt.leftLimit.numeric);
        if (ld) critYsDec.push(ld);
      }
      if (pt.rightLimit?.kind === 'finite' && typeof pt.rightLimit.numeric === 'number') {
        critYs.push(pt.rightLimit.numeric);
        const rd = parseBigDSafe(pt.rightLimit.decimalStr) ?? parseBigDSafe(pt.rightLimit.numeric);
        if (rd) critYsDec.push(rd);
      }
      continue;
    }
    if (Number.isFinite(pt.xNumeric)) critXs.push(pt.xNumeric);
    const xd = parseBigDSafe(pt.xDecFull) ?? parseBigDSafe(pt.xDecimal) ?? parseBigDSafe(pt.xNumeric);
    if (xd) critXsDec.push(xd);

    if (pt.fExists && pt.fValue && Number.isFinite(pt.fValue.numeric)) {
      critYs.push(pt.fValue.numeric);
      let yd: BigDValue | null = null;
      if (fDec && xd) {
        const ev = fDec(xd);
        if (isBigDFiniteReasonable(ev)) yd = ev;
      }
      if (!yd) yd = parseBigDSafe(pt.fValue.decimalStr) ?? parseBigDSafe(pt.fValue.numeric);
      if (yd) critYsDec.push(yd);
    }
    if (pt.leftLimit?.kind === 'finite' && typeof pt.leftLimit.numeric === 'number') {
      critYs.push(pt.leftLimit.numeric);
      const ld = parseBigDSafe(pt.leftLimit.decimalStr) ?? parseBigDSafe(pt.leftLimit.numeric);
      if (ld) critYsDec.push(ld);
    }
    if (pt.rightLimit?.kind === 'finite' && typeof pt.rightLimit.numeric === 'number') {
      critYs.push(pt.rightLimit.numeric);
      const rd = parseBigDSafe(pt.rightLimit.decimalStr) ?? parseBigDSafe(pt.rightLimit.numeric);
      if (rd) critYsDec.push(rd);
    }
  }
  return { critXs, critYs, critXsDec, critYsDec };
}

export function uniqSortedNums(arr: number[]): number[] {
  const clean = arr
    .filter((v) => Number.isFinite(v) && Math.abs(v) < 1e5)
    .map((v) => (Math.abs(v) < 1e-10 ? 0 : v))
    .sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of clean) {
    if (out.length === 0 || Math.abs(v - out[out.length - 1]) > 1e-6) out.push(v);
  }
  return out;
}

export function compileInnerU(uExpr: string): {
  ok: boolean;
  ast?: StudioAst;
  evalNum?: (x: number) => number;
  evalDec?: (x: BigDValue) => BigDValue | null;
  error?: string;
  isPeriodic?: boolean;
} {
  const parsed = parseStudioEntry(uExpr);
  if (!parsed.ok || parsed.kind !== 'explicit_y' || !parsed.ast) {
    return { ok: false, error: parsed.error ?? 'Biểu thức u(x) không hợp lệ (chỉ dùng biến x).' };
  }
  const ast = parsed.ast;
  return {
    ok: true,
    ast,
    evalNum: (x: number) => evalStudioAst(ast, x, 0, 0),
    evalDec: (x: BigDValue) => evalStudioAstDecimal(ast, x),
    isPeriodic: isPeriodicInnerExpr(uExpr),
  };
}

export function formatRootCountSummary(
  count: number | 'Inf' | 'Unsupported',
  locale: VTFsLocale
): string {
  const isEn = locale === 'en';
  if (count === 'Unsupported') return isEn ? 'Unsupported' : 'Chưa hỗ trợ';
  if (count === 'Inf') return isEn ? 'Infinitely many roots' : 'Vô số nghiệm';
  if (count === 0) return isEn ? '0 roots' : '0 nghiệm (vô nghiệm)';
  return isEn ? `${count} distinct root${count > 1 ? 's' : ''}` : `${count} nghiệm phân biệt`;
}

export function buildDiscussionFromThresholds(
  thresholds: Array<number | BigDValue>,
  evalAtM: (m: number, mDec?: BigDValue) => { rootCount: number | 'Inf' | 'Unsupported'; note?: string },
  locale: VTFsLocale
): AdvancedDiscussionRow[] {
  const isEn = locale === 'en';
  const hasBigD = thresholds.some((t) => t instanceof BigD);
  const thDec: BigDValue[] = hasBigD
    ? uniqSortedBigD(
        thresholds.map((t) => (t instanceof BigD ? t : new BigD(t))),
        new BigD('1e-18')
      )
    : uniqSortedNums(thresholds as number[]).map((n) => new BigD(n));

  const fmtVal = (v: BigDValue | '-Inf' | '+Inf'): string => {
    if (v === '+Inf') return '+∞';
    if (v === '-Inf') return '−∞';
    return hasBigD ? formatSigDigits25(v) : formatThreshold25(v.toNumber(), locale);
  };
  const fmtPair = (l: BigDValue | '-Inf', r: BigDValue | '+Inf') => {
    const ls = fmtVal(l);
    const rs = fmtVal(r);
    return isEn ? `(${ls}, ${rs})` : `(${ls}; ${rs})`;
  };

  if (thDec.length === 0) {
    const ev = evalAtM(0, new BigD(0));
    return [
      {
        id: 'd_all',
        label: isEn ? 'm ∈ (−∞, +∞)' : 'm ∈ (−∞; +∞)',
        type: 'interval',
        minBound: '-Inf',
        maxBound: '+Inf',
        sampleM: 0,
        sampleMDec: '0',
        rootCount: ev.rootCount,
        summaryText: ev.note ?? formatRootCountSummary(ev.rootCount, locale),
      },
    ];
  }

  const rows: AdvancedDiscussionRow[] = [];
  const padLo = BigD.max(1, thDec[0].abs().times('0.25'));
  const loSampleD = thDec[0].minus(padLo);
  const loEv = evalAtM(loSampleD.toNumber(), loSampleD);
  rows.push({
    id: 'd_lo',
    label: `m ∈ ${fmtPair('-Inf', thDec[0])}`,
    type: 'interval',
    minBound: '-Inf',
    maxBound: thDec[0].toNumber(),
    sampleM: loSampleD.toNumber(),
    sampleMDec: loSampleD.toString(),
    rootCount: loEv.rootCount,
    summaryText: loEv.note ?? formatRootCountSummary(loEv.rootCount, locale),
  });

  for (let i = 0; i < thDec.length; i++) {
    const mvD = thDec[i];
    const mv = mvD.toNumber();
    const ptEv = evalAtM(mv, mvD);
    const mDisp = fmtVal(mvD);
    rows.push({
      id: `d_pt_${i}`,
      label: `m = ${mDisp}`,
      type: 'point',
      minBound: mv,
      maxBound: mv,
      sampleM: mv,
      sampleMDec: mvD.toString(),
      rootCount: ptEv.rootCount,
      summaryText: ptEv.note ?? formatRootCountSummary(ptEv.rootCount, locale),
      displayValue: mDisp,
    });
    if (i < thDec.length - 1) {
      const midD = mvD.plus(thDec[i + 1]).div(2);
      const midEv = evalAtM(midD.toNumber(), midD);
      rows.push({
        id: `d_iv_${i + 1}`,
        label: `m ∈ ${fmtPair(mvD, thDec[i + 1])}`,
        type: 'interval',
        minBound: mv,
        maxBound: thDec[i + 1].toNumber(),
        sampleM: midD.toNumber(),
        sampleMDec: midD.toString(),
        rootCount: midEv.rootCount,
        summaryText: midEv.note ?? formatRootCountSummary(midEv.rootCount, locale),
      });
    }
  }

  const hiLastD = thDec[thDec.length - 1];
  const padHi = BigD.max(1, hiLastD.abs().times('0.25'));
  const hiSampleD = hiLastD.plus(padHi);
  const hiEv = evalAtM(hiSampleD.toNumber(), hiSampleD);
  rows.push({
    id: 'd_hi',
    label: `m ∈ ${fmtPair(hiLastD, '+Inf')}`,
    type: 'interval',
    minBound: hiLastD.toNumber(),
    maxBound: '+Inf',
    sampleM: hiSampleD.toNumber(),
    sampleMDec: hiSampleD.toString(),
    rootCount: hiEv.rootCount,
    summaryText: hiEv.note ?? formatRootCountSummary(hiEv.rootCount, locale),
  });
  return rows;
}

/**
 * Main entry point: solves any Group A–D intersection problem strictly read-only
 * from MathematicalDataModel using 2-stage 64-digit BigD precision (rounded 26->25).
 */
export function solveAdvancedCaseAD(
  model: MathematicalDataModel,
  caseId: AdvancedCaseId,
  params: AdvancedCaseParams,
  locale: VTFsLocale = 'vi',
  options?: { skipDiscussion?: boolean }
): AdvancedSolveResult {
  const isEn = locale === 'en';
  const meta = ADVANCED_INTERSECTION_CASES.find((c) => c.id === caseId)!;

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
      explanation: isEn ? 'Unsupported function.' : 'Chưa hỗ trợ.',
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

  const { critXs, critYs, critXsDec, critYsDec } = collectModelCritYAndX(model, fDec);
  const mDecOverride = parseBigDSafe(params.mValueDec);
  const mVal = mDecOverride ? mDecOverride.toNumber() : Number.isFinite(params.mValue) ? params.mValue : 0;
  const mDec = mDecOverride ?? new BigD(mVal);
  const aVal = Number.isFinite(params.aVal) ? params.aVal : 1;
  const bVal = Number.isFinite(params.bVal) ? params.bVal : 0;
  const aDec = new BigD(aVal);
  const bDec = new BigD(bVal);

  const solveF = (targetD: BigDValue, nonNeg = false) =>
    solveLevelSetDecimal(fNum, fDec, targetD, {
      domainSpans: spans,
      hintXs: critXs,
      nonNegativeOnly: nonNeg,
    });

  // Helper to solve u(x) = t for composite cases
  const makeInnerU = () => compileInnerU(params.uExpr);

  // Inner solver that evaluates a single point m for BOTH live view & discussion table
  const solveSingleM = (
    mCurrent: number,
    skipMeta?: boolean,
    mCurDecOverride?: BigDValue
  ): Omit<AdvancedSolveResult, 'discussion'> => {
    const mCurDec = mCurDecOverride ?? new BigD(mCurrent);

    // Helper: wrap x BigD roots with transformed y value
    const wrapRoots = (
      list: Array<{ xDec: BigDValue; exact: boolean }>,
      yTransFn: (x: number) => number,
      note?: string
    ): ResolvedXRoot[] =>
      list.map((item) => {
        const xn = snapZeroNum(item.xDec.toNumber());
        return {
          xNum: xn,
          yTransformedNum: yTransFn(xn),
          xText25: formatSigDigits25(item.xDec),
          isApprox: !item.exact,
          note,
        };
      });

    // Build equation-specific logic
    switch (caseId) {
      case 'A_fm': {
        const res = solveF(mCurDec);
        const xs = wrapRoots(res.roots, fNum);
        const rc = res.infinite ? 'Inf' : xs.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f(x) = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT: [{ tNum: mCurrent, tText25: formatSigDigits25(mCurDec), xRoots: xs }],
          xRoots: xs,
          evalOriginal: fNum,
          evalTransformed: fNum,
          transformedLabel: 'f(x)',
          explanation: isEn
            ? `f(x) = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`
            : `f(x) = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'A_fgm': {
        const gComp = compileParametricExpression(params.gExpr);
        if (!gComp.ok || !gComp.fn) {
          return {
            supported: false,
            unsupportedReason: isEn
              ? `Invalid g(m): ${gComp.error}`
              : `Biểu thức g(m) không hợp lệ: ${gComp.error}`,
            caseId,
            rootCount: 'Unsupported',
            equationText: `f(x) = ${params.gExpr}`,
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: fNum,
            transformedLabel: 'f(x)',
            explanation: isEn ? 'Invalid g(m).' : 'g(m) chưa hợp lệ.',
          };
        }
        const gm = gComp.fn(mCurrent);
        if (!isNumOk(gm)) {
          return {
            supported: true,
            caseId,
            rootCount: 0,
            equationText: `f(x) = g(${formatNumCompact(mCurrent, locale)}) (undef.)`,
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: fNum,
            transformedLabel: 'f(x)',
            explanation: isEn ? 'g(m) is undefined at this m → 0 roots.' : 'g(m) không xác định tại m này → 0 nghiệm.',
          };
        }
        const gmD = new BigD(gm);
        const res = solveF(gmD);
        const xs = wrapRoots(res.roots, fNum);
        const rc = res.infinite ? 'Inf' : xs.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f(x) = ${params.gExpr} = ${formatNumCompact(gm, locale)}`,
          targetY: gm,
          targetLines: [{ y: gm, label: `g(m) = ${formatNumCompact(gm, locale)}` }],
          stageT: [{ tNum: gm, tText25: formatSigDigits25(gmD), sourceLabel: 'g(m)', xRoots: xs }],
          xRoots: xs,
          evalOriginal: fNum,
          evalTransformed: fNum,
          transformedLabel: 'f(x)',
          explanation: `m = ${formatNumCompact(mCurrent, locale)} ⇒ g(m) = ${formatNumCompact(gm, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'A_afbg': {
        const gComp = compileParametricExpression(params.gExpr);
        if (!gComp.ok || !gComp.fn) {
          return {
            supported: false,
            unsupportedReason: isEn ? `Invalid g(m): ${gComp.error}` : `Biểu thức g(m) không hợp lệ: ${gComp.error}`,
            caseId,
            rootCount: 'Unsupported',
            equationText: `${aVal}·f(x) + ${bVal} = ${params.gExpr}`,
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: (x) => aVal * fNum(x) + bVal,
            transformedLabel: 'a·f(x) + b',
            explanation: isEn ? 'Invalid g(m).' : 'g(m) chưa hợp lệ.',
          };
        }
        const gm = gComp.fn(mCurrent);
        if (!isNumOk(gm)) {
          return {
            supported: true,
            caseId,
            rootCount: 0,
            equationText: `${aVal}·f(x) + ${bVal} = g(m) (undef.)`,
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: (x) => aVal * fNum(x) + bVal,
            transformedLabel: 'a·f(x) + b',
            explanation: isEn ? 'g(m) undefined → 0 roots.' : 'g(m) không xác định → 0 nghiệm.',
          };
        }
        if (Math.abs(aVal) < 1e-14) {
          const isIdent = Math.abs(bVal - gm) < 1e-10;
          return {
            supported: true,
            caseId,
            rootCount: isIdent ? 'Inf' : 0,
            equationText: `a = 0: ${formatNumCompact(bVal, locale)} = ${formatNumCompact(gm, locale)}`,
            targetY: gm,
            targetLines: [{ y: gm, label: `g(m) = ${formatNumCompact(gm, locale)}` }],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: () => bVal,
            transformedLabel: 'b',
            explanation: isIdent
              ? isEn
                ? 'a = 0 and b = g(m): true for all x in domain (∞ roots).'
                : 'a = 0 và b = g(m): đúng với mọi x ∈ D (vô số nghiệm).'
              : isEn
                ? 'a = 0 and b ≠ g(m): 0 roots.'
                : 'a = 0 và b ≠ g(m): vô nghiệm (0 nghiệm).',
          };
        }
        const targetDec = new BigD(gm).minus(bDec).div(aDec);
        const targetNum = targetDec.toNumber();
        const res = solveF(targetDec);
        const evalT = (x: number) => aVal * fNum(x) + bVal;
        const xs = wrapRoots(res.roots, evalT);
        const rc = res.infinite ? 'Inf' : xs.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f(x) = (g(m) − b)/a = ${formatNumCompact(targetNum, locale)}`,
          targetY: gm,
          targetLines: [{ y: gm, label: `g(m) = ${formatNumCompact(gm, locale)}` }],
          stageT: [{ tNum: targetNum, tText25: formatSigDigits25(targetDec), sourceLabel: '(g(m)−b)/a', xRoots: xs }],
          xRoots: xs,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: `${formatNumCompact(aVal, locale)}·f(x) + ${formatNumCompact(bVal, locale)}`,
          explanation: `f(x) = ${formatNumCompact(targetNum, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'B_abs_fx': {
        const evalT = (x: number) => {
          const y = fNum(x);
          return Number.isFinite(y) ? Math.abs(y) : NaN;
        };
        if (mCurrent < -1e-12) {
          return {
            supported: true,
            caseId,
            rootCount: 0,
            equationText: `|f(x)| = ${formatNumCompact(mCurrent, locale)} < 0`,
            targetY: mCurrent,
            targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: evalT,
            transformedLabel: '|f(x)|',
            explanation: isEn ? '|f(x)| ≥ 0 > m → 0 roots.' : '|f(x)| ≥ 0 > m → vô nghiệm (0 nghiệm).',
          };
        }
        const levels: Array<{ d: BigDValue; lbl: string }> =
          Math.abs(mCurrent) < 1e-12
            ? [{ d: new BigD(0), lbl: 'f(x) = 0' }]
            : [
                { d: mCurDec, lbl: `f(x) = ${formatNumCompact(mCurrent, locale)}` },
                { d: mCurDec.neg(), lbl: `f(x) = ${formatNumCompact(-mCurrent, locale)}` },
              ];
        const stageT: StageTRoot[] = [];
        let allRoots: ResolvedXRoot[] = [];
        let infinite = false;
        for (const lv of levels) {
          const r = solveF(lv.d);
          if (r.infinite) infinite = true;
          const xr = wrapRoots(r.roots, evalT);
          stageT.push({ tNum: lv.d.toNumber(), tText25: formatSigDigits25(lv.d), sourceLabel: lv.lbl, xRoots: xr });
          allRoots = allRoots.concat(xr);
        }
        const deduped = dedupeXRoots(allRoots);
        const rc = infinite ? 'Inf' : deduped.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `|f(x)| = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT,
          xRoots: deduped,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: '|f(x)|',
          explanation: `|f(x)| = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'B_f_abs_x': {
        const evalT = (x: number) => fNum(Math.abs(x));
        const r = solveF(mCurDec, true);
        let allRoots: ResolvedXRoot[] = [];
        for (const tItem of r.roots) {
          const tn = snapZeroNum(tItem.xDec.toNumber());
          if (tItem.xDec.abs().lt('1e-25')) {
            allRoots.push({ xNum: 0, yTransformedNum: evalT(0), xText25: '0', isApprox: !tItem.exact });
          } else {
            allRoots.push({
              xNum: -tn,
              yTransformedNum: evalT(-tn),
              xText25: formatSigDigits25(tItem.xDec.neg()),
              isApprox: !tItem.exact,
            });
            allRoots.push({
              xNum: tn,
              yTransformedNum: evalT(tn),
              xText25: formatSigDigits25(tItem.xDec),
              isApprox: !tItem.exact,
            });
          }
        }
        const deduped = dedupeXRoots(allRoots);
        const rc = r.infinite ? 'Inf' : deduped.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f(|x|) = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT: [{ tNum: mCurrent, tText25: formatSigDigits25(mCurDec), sourceLabel: 't = |x| ≥ 0', xRoots: deduped }],
          xRoots: deduped,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: 'f(|x|)',
          explanation: `f(|x|) = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'B_abs_f_abs_x': {
        const evalT = (x: number) => {
          const y = fNum(Math.abs(x));
          return Number.isFinite(y) ? Math.abs(y) : NaN;
        };
        if (mCurrent < -1e-12) {
          return {
            supported: true,
            caseId,
            rootCount: 0,
            equationText: `|f(|x|)| = ${formatNumCompact(mCurrent, locale)} < 0`,
            targetY: mCurrent,
            targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: evalT,
            transformedLabel: '|f(|x|)|',
            explanation: isEn ? '|f(|x|)| ≥ 0 > m → 0 roots.' : '|f(|x|)| ≥ 0 > m → 0 nghiệm.',
          };
        }
        const levels: BigDValue[] = Math.abs(mCurrent) < 1e-12 ? [new BigD(0)] : [mCurDec, mCurDec.neg()];
        const stageT: StageTRoot[] = [];
        let allRoots: ResolvedXRoot[] = [];
        let infinite = false;
        for (const lv of levels) {
          const r = solveF(lv, true);
          if (r.infinite) infinite = true;
          const xLv: ResolvedXRoot[] = [];
          for (const tItem of r.roots) {
            const tn = snapZeroNum(tItem.xDec.toNumber());
            if (tItem.xDec.abs().lt('1e-25')) {
              xLv.push({ xNum: 0, yTransformedNum: evalT(0), xText25: '0', isApprox: !tItem.exact });
            } else {
              xLv.push({ xNum: -tn, yTransformedNum: evalT(-tn), xText25: formatSigDigits25(tItem.xDec.neg()), isApprox: !tItem.exact });
              xLv.push({ xNum: tn, yTransformedNum: evalT(tn), xText25: formatSigDigits25(tItem.xDec), isApprox: !tItem.exact });
            }
          }
          stageT.push({ tNum: lv.toNumber(), tText25: formatSigDigits25(lv), sourceLabel: 'f(|x|) = ' + formatNumCompact(lv.toNumber(), locale), xRoots: dedupeXRoots(xLv) });
          allRoots = allRoots.concat(xLv);
        }
        const deduped = dedupeXRoots(allRoots);
        const rc = infinite ? 'Inf' : deduped.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `|f(|x|)| = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT,
          xRoots: deduped,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: '|f(|x|)|',
          explanation: `|f(|x|)| = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'B_f_abs_x_minus_a': {
        const evalT = (x: number) => fNum(Math.abs(x - aVal));
        const r = solveF(mCurDec, true);
        const allRoots: ResolvedXRoot[] = [];
        for (const tItem of r.roots) {
          const tn = snapZeroNum(tItem.xDec.toNumber());
          if (tItem.xDec.abs().lt('1e-25')) {
            allRoots.push({ xNum: aVal, yTransformedNum: evalT(aVal), xText25: formatSigDigits25(aDec), isApprox: !tItem.exact });
          } else {
            const xL = aDec.minus(tItem.xDec);
            const xR = aDec.plus(tItem.xDec);
            allRoots.push({ xNum: snapZeroNum(xL.toNumber()), yTransformedNum: evalT(aVal - tn), xText25: formatSigDigits25(xL), isApprox: !tItem.exact });
            allRoots.push({ xNum: snapZeroNum(xR.toNumber()), yTransformedNum: evalT(aVal + tn), xText25: formatSigDigits25(xR), isApprox: !tItem.exact });
          }
        }
        const deduped = dedupeXRoots(allRoots);
        const rc = r.infinite ? 'Inf' : deduped.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f(|x − ${formatNumCompact(aVal, locale)}|) = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT: [{ tNum: mCurrent, tText25: formatSigDigits25(mCurDec), sourceLabel: 't = |x−a| ≥ 0', xRoots: deduped }],
          xRoots: deduped,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: `f(|x − ${formatNumCompact(aVal, locale)}|)`,
          explanation: `f(|x − ${formatNumCompact(aVal, locale)}|) = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'B_abs_fx_plus_a': {
        const evalT = (x: number) => {
          const y = fNum(x);
          return Number.isFinite(y) ? Math.abs(y + aVal) : NaN;
        };
        if (mCurrent < -1e-12) {
          return {
            supported: true,
            caseId,
            rootCount: 0,
            equationText: `|f(x) + ${formatNumCompact(aVal, locale)}| = ${formatNumCompact(mCurrent, locale)} < 0`,
            targetY: mCurrent,
            targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: evalT,
            transformedLabel: `|f(x) + ${formatNumCompact(aVal, locale)}|`,
            explanation: isEn ? '|f(x) + a| ≥ 0 > m → 0 roots.' : '|f(x) + a| ≥ 0 > m → 0 nghiệm.',
          };
        }
        const levels: BigDValue[] =
          Math.abs(mCurrent) < 1e-12
            ? [aDec.neg()]
            : [mCurDec.minus(aDec), mCurDec.neg().minus(aDec)];
        const stageT: StageTRoot[] = [];
        let allRoots: ResolvedXRoot[] = [];
        let infinite = false;
        for (const lv of levels) {
          const r = solveF(lv);
          if (r.infinite) infinite = true;
          const xr = wrapRoots(r.roots, evalT);
          stageT.push({ tNum: lv.toNumber(), tText25: formatSigDigits25(lv), sourceLabel: `f(x) = ${formatNumCompact(lv.toNumber(), locale)}`, xRoots: xr });
          allRoots = allRoots.concat(xr);
        }
        const deduped = dedupeXRoots(allRoots);
        const rc = infinite ? 'Inf' : deduped.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `|f(x) + ${formatNumCompact(aVal, locale)}| = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT,
          xRoots: deduped,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: `|f(x) + ${formatNumCompact(aVal, locale)}|`,
          explanation: `|f(x) + ${formatNumCompact(aVal, locale)}| = ${formatNumCompact(mCurrent, locale)} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'C_fu_gm':
      case 'C_f_abs_u':
      case 'C_abs_fu':
      case 'D_fu_fm': {
        const uComp = makeInnerU();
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
            explanation: isEn ? 'Invalid u(x).' : 'Biểu thức u(x) chưa hợp lệ.',
          };
        }

        const uNum = uComp.evalNum;
        const uDec = uComp.evalDec;
        const isAbsInner = caseId === 'C_f_abs_u';
        const isAbsOuter = caseId === 'C_abs_fu';
        const evalT = (x: number) => {
          const u = uNum(x);
          if (!Number.isFinite(u)) return NaN;
          const fv = fNum(isAbsInner ? Math.abs(u) : u);
          return Number.isFinite(fv) ? (isAbsOuter ? Math.abs(fv) : fv) : NaN;
        };

        // Determine outer target level(s) y_target
        let outerLevels: BigDValue[] = [];
        let targetDisplay = mCurrent;
        let eqText = meta.formula;

        if (caseId === 'C_fu_gm') {
          const gComp = compileParametricExpression(params.gExpr);
          if (!gComp.ok || !gComp.fn) {
            return {
              supported: false,
              unsupportedReason: isEn ? `Invalid g(m): ${gComp.error}` : `Biểu thức g(m) không hợp lệ: ${gComp.error}`,
              caseId,
              rootCount: 'Unsupported',
              equationText: `f(${params.uExpr}) = ${params.gExpr}`,
              targetY: null,
              targetLines: [],
              stageT: [],
              xRoots: [],
              evalOriginal: fNum,
              evalTransformed: evalT,
              transformedLabel: `f(${params.uExpr})`,
              explanation: isEn ? 'Invalid g(m).' : 'g(m) chưa hợp lệ.',
            };
          }
          const gm = gComp.fn(mCurrent);
          if (!isNumOk(gm)) {
            return {
              supported: true,
              caseId,
              rootCount: 0,
              equationText: `f(${params.uExpr}) = g(m) (undef.)`,
              targetY: null,
              targetLines: [],
              stageT: [],
              xRoots: [],
              evalOriginal: fNum,
              evalTransformed: evalT,
              transformedLabel: `f(${params.uExpr})`,
              explanation: isEn ? 'g(m) undefined → 0 roots.' : 'g(m) không xác định → 0 nghiệm.',
            };
          }
          targetDisplay = gm;
          outerLevels = [new BigD(gm)];
          eqText = `f(${params.uExpr}) = ${params.gExpr} = ${formatNumCompact(gm, locale)}`;
        } else if (caseId === 'D_fu_fm') {
          const fmD = fDec(mCurDec);
          if (!isBigDFiniteReasonable(fmD)) {
            return {
              supported: true,
              caseId,
              rootCount: 0,
              equationText: `f(${params.uExpr}) = f(${formatNumCompact(mCurrent, locale)}) (undef.)`,
              targetY: null,
              targetLines: [],
              stageT: [],
              xRoots: [],
              evalOriginal: fNum,
              evalTransformed: evalT,
              transformedLabel: `f(${params.uExpr})`,
              explanation: isEn
                ? `m = ${formatNumCompact(mCurrent, locale)} is outside f's domain → 0 roots.`
                : `m = ${formatNumCompact(mCurrent, locale)} nằm ngoài miền xác định của f → 0 nghiệm.`,
            };
          }
          targetDisplay = fmD.toNumber();
          outerLevels = [fmD];
          eqText = `f(${params.uExpr}) = f(${formatNumCompact(mCurrent, locale)}) ≈ ${formatNumCompact(targetDisplay, locale)}`;
        } else if (caseId === 'C_abs_fu') {
          eqText = `|f(${params.uExpr})| = ${formatNumCompact(mCurrent, locale)}`;
          if (mCurrent < -1e-12) {
            return {
              supported: true,
              caseId,
              rootCount: 0,
              equationText: eqText,
              targetY: mCurrent,
              targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
              stageT: [],
              xRoots: [],
              evalOriginal: fNum,
              evalTransformed: evalT,
              transformedLabel: `|f(${params.uExpr})|`,
              explanation: isEn ? '|f(u(x))| ≥ 0 > m → 0 roots.' : '|f(u(x))| ≥ 0 > m → 0 nghiệm.',
            };
          }
          outerLevels = Math.abs(mCurrent) < 1e-12 ? [new BigD(0)] : [mCurDec, mCurDec.neg()];
        } else {
          outerLevels = [mCurDec];
          eqText = `f(|${params.uExpr}|) = ${formatNumCompact(mCurrent, locale)}`;
        }

        // Stage 1: solve f(t) = y_target (with t >= 0 if f(|u(x)|))
        let tAll: BigDValue[] = [];
        let infinite = false;
        for (const lv of outerLevels) {
          const rOuter = solveF(lv, isAbsInner);
          if (rOuter.infinite) infinite = true;
          tAll = tAll.concat(rOuter.roots.map((x) => x.xDec));
        }
        const tUnique = dedupeBigD(tAll);

        // Stage 2: for each t_i, solve u(x) = t_i (or |u(x)| = t_i)
        const stageT: StageTRoot[] = [];
        let allX: ResolvedXRoot[] = [];
        for (const tD of tUnique) {
          const innerTargets: BigDValue[] =
            isAbsInner && tD.gt('1e-25') ? [tD, tD.neg()] : [tD];
          let xForT: ResolvedXRoot[] = [];
          for (const it of innerTargets) {
            const rInner = solveLevelSetDecimal(uNum, uDec, it);
            if (rInner.infinite) infinite = true;
            xForT = xForT.concat(wrapRoots(rInner.roots, evalT));
          }
          const xForTDedup = dedupeXRoots(xForT);
          stageT.push({
            tNum: snapZeroNum(tD.toNumber()),
            tText25: formatSigDigits25(tD),
            xRoots: xForTDedup,
          });
          allX = allX.concat(xForTDedup);
        }
        const finalX = dedupeXRoots(allX);
        const rc = infinite ? 'Inf' : finalX.length;
        const warning =
          !skipMeta && uComp.isPeriodic && rc !== 'Inf'
            ? isEn
              ? `u(x) is periodic — showing ${finalX.length} distinct roots in [−40, 40] (infinitely many on ℝ).`
              : `u(x) là hàm tuần hoàn — đang đếm ${finalX.length} nghiệm trong [−40; 40] (trên ℝ có vô số nghiệm).`
            : undefined;

        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: eqText,
          targetY: targetDisplay,
          targetLines: [{ y: targetDisplay, label: `y = ${formatNumCompact(targetDisplay, locale)}` }],
          stageT,
          xRoots: finalX,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: isAbsOuter
            ? `|f(${params.uExpr})|`
            : isAbsInner
              ? `f(|${params.uExpr}|)`
              : `f(${params.uExpr})`,
          warning,
          explanation: `${eqText} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'C_ff_m': {
        const evalT = (x: number) => {
          const t = fNum(x);
          return Number.isFinite(t) ? fNum(t) : NaN;
        };
        // Stage 1: f(t) = m
        const outer = solveF(mCurDec);
        let infinite = outer.infinite;
        const stageT: StageTRoot[] = [];
        let allX: ResolvedXRoot[] = [];

        // Stage 2: f(x) = t_i
        for (const tItem of outer.roots) {
          const rInner = solveF(tItem.xDec);
          if (rInner.infinite) infinite = true;
          const xForT = wrapRoots(rInner.roots, evalT);
          stageT.push({
            tNum: snapZeroNum(tItem.xDec.toNumber()),
            tText25: formatSigDigits25(tItem.xDec),
            xRoots: xForT,
          });
          allX = allX.concat(xForT);
        }
        const finalX = dedupeXRoots(allX);
        const rc = infinite ? 'Inf' : finalX.length;
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `f(f(x)) = ${formatNumCompact(mCurrent, locale)}`,
          targetY: mCurrent,
          targetLines: [{ y: mCurrent, label: `y = ${formatNumCompact(mCurrent, locale)}` }],
          stageT,
          xRoots: finalX,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: 'f(f(x))',
          explanation: `f(f(x)) = ${formatNumCompact(mCurrent, locale)} ⇒ ${stageT.length} giá trị t ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }

      case 'D_quad_f': {
        const cA = compileParametricExpression(params.quadAExpr);
        const cB = compileParametricExpression(params.quadBExpr);
        const cC = compileParametricExpression(params.quadCExpr);
        if (!cA.ok || !cA.fn || !cB.ok || !cB.fn || !cC.ok || !cC.fn) {
          return {
            supported: false,
            unsupportedReason: isEn
              ? 'Invalid coefficient expression a(m), b(m), or c(m).'
              : 'Hệ số a(m), b(m) hoặc c(m) không hợp lệ.',
            caseId,
            rootCount: 'Unsupported',
            equationText: `a·f² + b·f + c = 0`,
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: null,
            transformedLabel: 'a·f² + b·f + c',
            explanation: isEn ? 'Invalid coefficients.' : 'Hệ số chưa hợp lệ.',
          };
        }
        const av = cA.fn(mCurrent);
        const bv = cB.fn(mCurrent);
        const cv = cC.fn(mCurrent);
        if (!isNumOk(av) || !isNumOk(bv) || !isNumOk(cv)) {
          return {
            supported: true,
            caseId,
            rootCount: 0,
            equationText: 'a(m), b(m), c(m) undefined',
            targetY: null,
            targetLines: [],
            stageT: [],
            xRoots: [],
            evalOriginal: fNum,
            evalTransformed: null,
            transformedLabel: 'a·f² + b·f + c',
            explanation: isEn ? 'Undefined coefficient at this m.' : 'Hệ số không xác định tại m này.',
          };
        }
        const aD = new BigD(av);
        const bD = new BigD(bv);
        const cD = new BigD(cv);
        const evalT = (x: number) => {
          const y = fNum(x);
          return Number.isFinite(y) ? av * y * y + bv * y + cv : NaN;
        };

        // Stage 1: solve a·t² + b·t + c = 0 in 64-digit BigD
        let tRoots: BigDValue[] = [];
        let infinite = false;
        if (aD.abs().lt('1e-25')) {
          if (bD.abs().lt('1e-25')) {
            if (cD.abs().lt('1e-25')) infinite = true;
          } else {
            tRoots = [cD.neg().div(bD)];
          }
        } else {
          const delta = bD.pow(2).minus(aD.times(4).times(cD));
          if (delta.abs().lt('1e-40')) {
            tRoots = [bD.neg().div(aD.times(2))];
          } else if (delta.gt(0)) {
            const sqrtD = delta.sqrt();
            tRoots = [bD.neg().minus(sqrtD).div(aD.times(2)), bD.neg().plus(sqrtD).div(aD.times(2))];
          }
        }
        const tUnique = dedupeBigD(tRoots);

        // Stage 2: solve f(x) = t_i
        const stageT: StageTRoot[] = [];
        let allX: ResolvedXRoot[] = [];
        for (const tD of tUnique) {
          const r = solveF(tD);
          if (r.infinite) infinite = true;
          const xForT = wrapRoots(r.roots, evalT);
          stageT.push({
            tNum: snapZeroNum(tD.toNumber()),
            tText25: formatSigDigits25(tD),
            sourceLabel: `t = ${formatNumCompact(tD.toNumber(), locale)}`,
            xRoots: xForT,
          });
          allX = allX.concat(xForT);
        }
        const finalX = dedupeXRoots(allX);
        const rc = infinite ? 'Inf' : finalX.length;
        const tLines = tUnique.map((tD) => ({
          y: tD.toNumber(),
          label: `t = ${formatNumCompact(tD.toNumber(), locale)}`,
        }));
        return {
          supported: true,
          caseId,
          rootCount: rc,
          equationText: `${formatNumCompact(av, locale)}·f² + ${formatNumCompact(bv, locale)}·f + ${formatNumCompact(cv, locale)} = 0`,
          targetY: 0,
          targetLines: tLines.length > 0 ? tLines : [{ y: 0, label: 'y = 0' }],
          stageT,
          xRoots: finalX,
          evalOriginal: fNum,
          evalTransformed: evalT,
          transformedLabel: `${formatNumCompact(av, locale)}·f² + ${formatNumCompact(bv, locale)}·f + ${formatNumCompact(cv, locale)}`,
          explanation:
            tUnique.length === 0 && !infinite
              ? isEn
                ? 'Quadratic in t = f(x) has Δ < 0 → 0 real roots.'
                : 'Phương trình bậc 2 theo t = f(x) có Δ < 0 → 0 nghiệm.'
              : `t ∈ {${tUnique.map((v) => formatNumCompact(v.toNumber(), locale)).join('; ')}} ⇒ ${formatRootCountSummary(rc, locale)}`,
        };
      }
    }
  };

  const mainRes = solveSingleM(mVal, false, mDec);
  if (!mainRes.supported || options?.skipDiscussion) {
    return {
      ...mainRes,
      targetYText25:
        mainRes.targetY !== null && Number.isFinite(mainRes.targetY)
          ? Math.abs(mainRes.targetY - mVal) < 1e-12
            ? formatSigDigits25(mDec)
            : formatThreshold25(mainRes.targetY, locale)
          : undefined,
      discussion: [],
    };
  }

  // Helper to compile g(m) expression as 64-digit BigD by mapping m -> x for parseStudioEntry
  const compileParamDec = (expr: string): { num: (m: number) => number; dec: (m: BigDValue) => BigDValue | null } | null => {
    const cNum = compileParametricExpression(expr);
    if (!cNum.ok || !cNum.fn) return null;
    const asX = expr.replace(/\bm\b/gi, 'x');
    const pAst = parseStudioEntry(asX);
    if (!pAst.ok || !pAst.ast) return { num: cNum.fn, dec: (m) => { const v = cNum.fn!(m.toNumber()); return isNumOk(v) ? new BigD(v) : null; } };
    const ast = pAst.ast;
    return {
      num: cNum.fn,
      dec: (m) => evalStudioAstDecimal(ast, m),
    };
  };

  // Compute critical m thresholds in 64-digit BigD for the parameter discussion table
  let thresholdsDec: BigDValue[] = [];
  if (caseId === 'A_fm') {
    thresholdsDec = critYsDec;
  } else if (caseId === 'A_fgm') {
    const gD = compileParamDec(params.gExpr);
    if (gD) thresholdsDec = solvePreimagesDecimal(gD.num, gD.dec, critYsDec);
  } else if (caseId === 'A_afbg') {
    const gD = compileParamDec(params.gExpr);
    if (gD && aDec.abs().gt('1e-30')) {
      thresholdsDec = solvePreimagesDecimal(
        gD.num,
        gD.dec,
        critYsDec.map((y) => aDec.times(y).plus(bDec))
      );
    }
  } else if (caseId === 'B_abs_fx') {
    thresholdsDec = [new BigD(0), ...critYsDec.map((y) => y.abs())];
  } else if (caseId === 'B_f_abs_x' || caseId === 'B_f_abs_x_minus_a') {
    const y0D = fDec(new BigD(0));
    const posYsD: BigDValue[] = [];
    for (const xd of critXsDec) {
      if (xd.gte('-1e-12')) {
        const yv = fDec(xd.lt(0) ? new BigD(0) : xd);
        if (isBigDFiniteReasonable(yv)) posYsD.push(yv);
      }
    }
    thresholdsDec = [...(isBigDFiniteReasonable(y0D) ? [y0D] : []), ...posYsD];
  } else if (caseId === 'B_abs_f_abs_x') {
    const y0D = fDec(new BigD(0));
    const posYsD: BigDValue[] = [];
    for (const xd of critXsDec) {
      if (xd.gte('-1e-12')) {
        const yv = fDec(xd.lt(0) ? new BigD(0) : xd);
        if (isBigDFiniteReasonable(yv)) posYsD.push(yv.abs());
      }
    }
    thresholdsDec = [
      new BigD(0),
      ...(isBigDFiniteReasonable(y0D) ? [y0D.abs()] : []),
      ...posYsD,
    ];
  } else if (caseId === 'B_abs_fx_plus_a') {
    thresholdsDec = [new BigD(0), ...critYsDec.map((y) => y.plus(aDec).abs())];
  } else if (caseId === 'C_ff_m') {
    const extraD: BigDValue[] = [];
    for (const yD of critYsDec) {
      const fv = fDec(yD);
      if (isBigDFiniteReasonable(fv)) extraD.push(fv);
    }
    thresholdsDec = [...critYsDec, ...extraD];
  } else if (caseId === 'C_fu_gm' || caseId === 'C_f_abs_u' || caseId === 'C_abs_fu' || caseId === 'D_fu_fm') {
    const uComp = makeInnerU();
    if (uComp.ok && uComp.evalNum && uComp.evalDec) {
      const uExts = refineLocalExtremaDecimal(uComp.evalNum, uComp.evalDec, MATH_LO, MATH_HI);
      const fuCritsD: BigDValue[] = [];
      for (const ue of uExts) {
        const tVal = caseId === 'C_f_abs_u' ? ue.yDec.abs() : ue.yDec;
        const fv = fDec(tVal);
        if (isBigDFiniteReasonable(fv)) fuCritsD.push(fv);
      }
      const y0D = caseId === 'C_f_abs_u' ? fDec(new BigD(0)) : null;
      const yTargetsD = uniqSortedBigD([
        ...critYsDec,
        ...fuCritsD,
        ...(isBigDFiniteReasonable(y0D) ? [y0D] : []),
      ]);
      if (caseId === 'C_fu_gm') {
        const gD = compileParamDec(params.gExpr);
        if (gD) thresholdsDec = solvePreimagesDecimal(gD.num, gD.dec, yTargetsD);
      } else if (caseId === 'C_abs_fu') {
        thresholdsDec = [new BigD(0), ...yTargetsD.map((y) => y.abs())];
      } else if (caseId === 'D_fu_fm') {
        thresholdsDec = solvePreimagesDecimal(fNum, fDec, yTargetsD);
      } else {
        thresholdsDec = yTargetsD;
      }
    }
  } else if (caseId === 'D_quad_f') {
    const cAD = compileParamDec(params.quadAExpr);
    const cBD = compileParamDec(params.quadBExpr);
    const cCD = compileParamDec(params.quadCExpr);
    if (cAD && cBD && cCD) {
      const aZeros = solvePreimagesDecimal(cAD.num, cAD.dec, [new BigD(0)]);
      const deltaZeros = solvePreimagesDecimal(
        (mm) => cBD.num(mm) * cBD.num(mm) - 4 * cAD.num(mm) * cCD.num(mm),
        (mD) => {
          const av = cAD.dec(mD);
          const bv = cBD.dec(mD);
          const cv = cCD.dec(mD);
          if (!isBigDFiniteReasonable(av) || !isBigDFiniteReasonable(bv) || !isBigDFiniteReasonable(cv)) return null;
          return bv.pow(2).minus(av.times(4).times(cv));
        },
        [new BigD(0)]
      );
      const critHits: BigDValue[] = [];
      for (const yCD of critYsDec) {
        const yCN = yCD.toNumber();
        critHits.push(
          ...solvePreimagesDecimal(
            (mm) => cAD.num(mm) * yCN * yCN + cBD.num(mm) * yCN + cCD.num(mm),
            (mD) => {
              const av = cAD.dec(mD);
              const bv = cBD.dec(mD);
              const cv = cCD.dec(mD);
              if (!isBigDFiniteReasonable(av) || !isBigDFiniteReasonable(bv) || !isBigDFiniteReasonable(cv)) return null;
              return av.times(yCD.pow(2)).plus(bv.times(yCD)).plus(cv);
            },
            [new BigD(0)]
          )
        );
      }
      thresholdsDec = [...aZeros, ...deltaZeros, ...critHits];
    }
  }

  // Fallback for unexpected empty BigD list when float critYs existed
  const finalThresholds: BigDValue[] =
    thresholdsDec.length > 0 ? uniqSortedBigD(thresholdsDec, new BigD('1e-18')).slice(0, 18) : [];
  const discussion = buildDiscussionFromThresholds(
    finalThresholds,
    (mm, mmDec) => {
      const ev = solveSingleM(mm, true, mmDec);
      return { rootCount: ev.rootCount };
    },
    locale
  );

  // Silence unused critYs warning while preserving API compatibility
  void critYs;

  return {
    ...mainRes,
    targetYText25:
      mainRes.targetY !== null && Number.isFinite(mainRes.targetY)
        ? Math.abs(mainRes.targetY - mVal) < 1e-12
          ? formatSigDigits25(mDec)
          : formatThreshold25(mainRes.targetY, locale)
        : undefined,
    discussion,
  };
}
