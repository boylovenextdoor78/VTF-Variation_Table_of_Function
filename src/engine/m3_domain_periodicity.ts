import Decimal from 'decimal.js';
import { astContainsVariable, evalConstantAst, gcdBigInt } from './m1_parser';
import {
  astToRationalFunction,
  differentiateAst,
  encodeAstLatex,
  encodeAstRaw,
  encodeAstUnicode,
  polyDegree,
  QFrac,
  qNorm,
} from './m4_symbolic';
import {
  evalAstDecimal,
  evalAstExtendedTail,
  evalAstInterval,
  formatDecimalToPrecision,
  formatExactRational,
  formatPiMultiple,
  getDecimalClass,
  getPiDecimal,
} from './m5_numerical';
import { extractAffineInX, isolateRootsOnBoundedInterval, solvePolynomialRoots } from './m6_roots';
import {
  ASTNode,
  DomainBound,
  DomainInterval,
  ExactNumberFormat,
  ExcludedPoint,
  PeriodicityInfo,
  PrecisionLevel,
  StudyRangeConfig,
  VTFsLocale,
} from './types';

export const UNSUITABLE_WARNING_VI = 'Hàm số là vô nghĩa khi vẽ bảng biến thiên';
export const UNSUITABLE_WARNING_EN =
  'This function is not suitable for an "East Asian-style" variation table (sign/monotonicity table) as used in mathematics education. Exercise caution when selecting a function for such a table; first, check the function\'s periodicity. If it possesses an infinite number of extrema without a clear, discernible period, then a variation table for that function is meaningless.';

// ============================================================
// PERIODICITY & INFINITE NON-PERIODIC EXTREMA DETECTOR
// ============================================================

interface TrigOccurrence {
  fn: 'sin' | 'cos' | 'tan' | 'cot' | 'sec' | 'csc';
  arg: ASTNode;
  linearW?: number;
  linearWRat?: QFrac;
}

function collectTrigOccurrences(node: ASTNode, out: TrigOccurrence[] = []): TrigOccurrence[] {
  if (node.type === 'unary') {
    if (
      node.fn === 'sin' ||
      node.fn === 'cos' ||
      node.fn === 'tan' ||
      node.fn === 'cot' ||
      node.fn === 'sec' ||
      node.fn === 'csc'
    ) {
      let linearW: number | undefined;
      let linearWRat: QFrac | undefined;
      let linearWPiRat: QFrac | undefined;
      const aff = extractAffineInX(node.arg);
      if (aff) {
        linearW = aff.wNum;
        linearWRat = aff.wRat;
        linearWPiRat = aff.wPiRat;
      }
      out.push({ fn: node.fn, arg: node.arg, linearW, linearWRat, ...(linearWPiRat ? { linearWPiRat } : {}) } as TrigOccurrence);
    }
    collectTrigOccurrences(node.arg, out);
  } else if (node.type === 'nthroot') {
    collectTrigOccurrences(node.arg, out);
  } else if (node.type === 'binary') {
    collectTrigOccurrences(node.left, out);
    collectTrigOccurrences(node.right, out);
  }
  return out;
}

function hasNonTrigVariableOutsideTrig(node: ASTNode, insideTrig = false): boolean {
  if (node.type === 'variable') return !insideTrig;
  if (node.type === 'number' || node.type === 'constant') return false;
  if (node.type === 'unary') {
    const isTrig =
      node.fn === 'sin' ||
      node.fn === 'cos' ||
      node.fn === 'tan' ||
      node.fn === 'cot' ||
      node.fn === 'sec' ||
      node.fn === 'csc';
    return hasNonTrigVariableOutsideTrig(node.arg, insideTrig || isTrig);
  }
  if (node.type === 'nthroot') {
    return hasNonTrigVariableOutsideTrig(node.arg, insideTrig);
  }
  return (
    hasNonTrigVariableOutsideTrig(node.left, insideTrig) ||
    hasNonTrigVariableOutsideTrig(node.right, insideTrig)
  );
}

interface FiniteExtremaDominanceResult {
  finite: boolean;
  boundM?: number;
  undecidable?: boolean;
}

function flattenSignedAdditiveTerms(
  node: ASTNode,
  sign: 1 | -1 = 1,
  out: Array<{ sign: 1 | -1; node: ASTNode }> = []
): Array<{ sign: 1 | -1; node: ASTNode }> {
  if (node.type === 'unary' && node.fn === 'neg') {
    return flattenSignedAdditiveTerms(node.arg, (sign * -1) as 1 | -1, out);
  }
  if (node.type === 'binary' && node.op === '+') {
    flattenSignedAdditiveTerms(node.left, sign, out);
    flattenSignedAdditiveTerms(node.right, sign, out);
    return out;
  }
  if (node.type === 'binary' && node.op === '-') {
    flattenSignedAdditiveTerms(node.left, sign, out);
    flattenSignedAdditiveTerms(node.right, (sign * -1) as 1 | -1, out);
    return out;
  }
  out.push({ sign, node });
  return out;
}

function astContainsTrigNode(node: ASTNode): boolean {
  return collectTrigOccurrences(node).length > 0;
}

/**
 * Extracts a provable polynomial upper bound A(|x|) = sum_k c_k |x|^k >= |term(x)|
 * for bounded trig terms multiplied by constants/polynomials. Returns null if unbounded/pole trig (tan/cot) or denominator x.
 */
function extractTrigPolyAmplitudeBound(node: ASTNode, Cls: typeof Decimal): number[] | null {
  if (!astContainsVariable(node)) {
    const ev = evalAstDecimal(node, new Cls(0), Cls);
    if (!ev.ok || !ev.value) return null;
    return [ev.value.abs().toNumber()];
  }
  if (node.type === 'unary') {
    if (node.fn === 'neg' || node.fn === 'abs') {
      return extractTrigPolyAmplitudeBound(node.arg, Cls);
    }
    if (node.fn === 'sin' || node.fn === 'cos') {
      return [1];
    }
    // tan, cot, sec, csc have vertical poles -> not globally bounded
    return null;
  }
  if (node.type === 'binary') {
    if (node.op === '*' ) {
      const lTrig = astContainsTrigNode(node.left);
      const rTrig = astContainsTrigNode(node.right);
      const scalePolyBound = (polyRf: { num: QFrac[]; den: QFrac[] }, amp: number[]): number[] | null => {
        if (polyDegree(polyRf.den) > 0) return null; // Denominator x -> can't bound trivially as polynomial
        const den0 = Math.abs(Number(polyRf.den[0].num) / Number(polyRf.den[0].den));
        if (den0 === 0) return null;
        const pAbs = polyRf.num.map((c) => Math.abs(Number(c.num) / Number(c.den)) / den0);
        const res = new Array(Math.max(0, pAbs.length + amp.length - 1)).fill(0);
        for (let i = 0; i < pAbs.length; i++) {
          for (let j = 0; j < amp.length; j++) {
            res[i + j] += pAbs[i] * amp[j];
          }
        }
        return res;
      };
      if (!lTrig) {
        const rfL = astToRationalFunction(node.left);
        const ampR = extractTrigPolyAmplitudeBound(node.right, Cls);
        if (rfL && ampR) return scalePolyBound(rfL, ampR);
      }
      if (!rTrig) {
        const rfR = astToRationalFunction(node.right);
        const ampL = extractTrigPolyAmplitudeBound(node.left, Cls);
        if (rfR && ampL) return scalePolyBound(rfR, ampL);
      }
      if (lTrig && rTrig) {
        const aL = extractTrigPolyAmplitudeBound(node.left, Cls);
        const aR = extractTrigPolyAmplitudeBound(node.right, Cls);
        if (!aL || !aR) return null;
        const res = new Array(Math.max(0, aL.length + aR.length - 1)).fill(0);
        for (let i = 0; i < aL.length; i++) {
          for (let j = 0; j < aR.length; j++) res[i + j] += aL[i] * aR[j];
        }
        return res;
      }
      return null;
    }
    if (node.op === '/' && !astContainsVariable(node.right)) {
      const evDen = evalAstDecimal(node.right, new Cls(0), Cls);
      const ampL = extractTrigPolyAmplitudeBound(node.left, Cls);
      if (!evDen.ok || !evDen.value || evDen.value.isZero() || !ampL) return null;
      const d = evDen.value.abs().toNumber();
      return ampL.map((c) => c / d);
    }
    if (node.op === '+' || node.op === '-') {
      const aL = extractTrigPolyAmplitudeBound(node.left, Cls);
      const aR = extractTrigPolyAmplitudeBound(node.right, Cls);
      if (!aL || !aR) return null;
      const len = Math.max(aL.length, aR.length);
      return Array.from({ length: len }, (_, i) => (aL[i] ?? 0) + (aR[i] ?? 0));
    }
    if (node.op === '^') {
      const expVal = evalConstantAst(node.right);
      if (expVal !== null && Number.isInteger(expVal) && expVal >= 0 && expVal <= 12) {
        const baseAmp = extractTrigPolyAmplitudeBound(node.left, Cls);
        if (!baseAmp) return null;
        let res = [1];
        for (let e = 0; e < expVal; e++) {
          const next = new Array(res.length + baseAmp.length - 1).fill(0);
          for (let i = 0; i < res.length; i++) {
            for (let j = 0; j < baseAmp.length; j++) next[i + j] += res[i] * baseAmp[j];
          }
          res = next;
        }
        return res;
      }
    }
  }
  return null;
}

/**
 * Checks whether a polynomial/non-periodic + trig expression provably has only finitely many extrema on ℝ
 * via provable dominance bounds on f'(x) = P'(x) + T'(x): finds M such that |P'(x)| > sup|T'(x)| for all |x| >= M.
 * Never relies on ad-hoc point sampling (e.g. ±5000).
 */
function checkPolyPlusTrigFiniteExtrema(_ast: ASTNode, derivAst: ASTNode): FiniteExtremaDominanceResult {
  const Cls = getDecimalClass(25);
  const terms = flattenSignedAdditiveTerms(derivAst);
  const polyParts: ASTNode[] = [];
  const trigTerms: ASTNode[] = [];
  const otherTerms: ASTNode[] = [];

  for (const t of terms) {
    const signedNode: ASTNode = t.sign === 1 ? t.node : { type: 'unary', fn: 'neg', arg: t.node };
    if (astToRationalFunction(signedNode)) {
      polyParts.push(signedNode);
    } else if (astContainsTrigNode(signedNode)) {
      trigTerms.push(signedNode);
    } else {
      otherTerms.push(signedNode);
    }
  }

  // Case 1: Pure Rational/Polynomial + Bounded Trig (no exp/ln/radicals in derivative)
  if (otherTerms.length === 0) {
    let trigAmpCoeffs: number[] = [];
    for (const tt of trigTerms) {
      const amp = extractTrigPolyAmplitudeBound(tt, Cls);
      if (!amp) {
        // Contains unbounded trig (tan/cot/sec/csc) or division by variable in trig term
        return { finite: false };
      }
      const len = Math.max(trigAmpCoeffs.length, amp.length);
      trigAmpCoeffs = Array.from({ length: len }, (_, i) => (trigAmpCoeffs[i] ?? 0) + (amp[i] ?? 0));
    }

    while (trigAmpCoeffs.length > 0 && trigAmpCoeffs[trigAmpCoeffs.length - 1] === 0) {
      trigAmpCoeffs.pop();
    }
    const trigDeg = trigAmpCoeffs.length - 1; // -1 if identically 0

    let sumPolyAst: ASTNode = polyParts.length > 0 ? polyParts[0] : { type: 'number', value: 0, raw: '0', rational: { num: 0n, den: 1n } };
    for (let i = 1; i < polyParts.length; i++) {
      sumPolyAst = { type: 'binary', op: '+', left: sumPolyAst, right: polyParts[i] };
    }
    const rf = astToRationalFunction(sumPolyAst);
    if (!rf) return { finite: false };

    const degN = polyDegree(rf.num);
    const degD = polyDegree(rf.den);
    if (degN < 0) {
      // P'(x) ≡ 0 while T'(x) is oscillating trig -> infinite zeros
      return { finite: trigTerms.length === 0, boundM: 0 };
    }

    const qToNum = (q: QFrac): number => Number(q.num) / Number(q.den);
    const nLead = Math.abs(qToNum(rf.num[degN]));
    const dLead = Math.abs(qToNum(rf.den[degD]));
    if (dLead === 0) return { finite: false };

    const netDegP = degN - degD;
    if (trigDeg < 0) {
      return { finite: true, boundM: 0 };
    }

    if (netDegP < trigDeg) {
      // Example: x*sin(x) -> f'(x) = sin(x) + x*cos(x) has degP=0 < trigDeg=1
      return { finite: false };
    }

    const sumAmpCoeffs = trigAmpCoeffs.reduce((acc, v) => acc + v, 0);
    const sumLowerN = rf.num.slice(0, degN).reduce((acc, q) => acc + Math.abs(qToNum(q)), 0);
    const sumD = rf.den.reduce((acc, q) => acc + Math.abs(qToNum(q)), 0);

    // Denominator pole Cauchy upper bound
    const denPoleBound = degD > 0 ? 1 + rf.den.slice(0, degD).reduce((m, q) => Math.max(m, Math.abs(qToNum(q)) / dLead), 0) : 0;

    if (netDegP === trigDeg) {
      if (netDegP === 0 && degD === 0) {
        // Constant P' + bounded trig (e.g. 2 + cos(x) vs 1 + 2*cos(x))
        if (nLead / dLead > sumAmpCoeffs) {
          return { finite: true, boundM: 0 };
        }
        return { finite: false };
      }
      const ampLead = trigAmpCoeffs[trigDeg];
      if (nLead / dLead <= ampLead) {
        return { finite: false };
      }
      // Strict asymptotic lead dominance when same degree: |nLead / sumD| * |x|^deg vs sumAmp * |x|^deg
      // Need (nLead - sumD * ampLead) * M > sumLowerN + sumD * (sumAmpCoeffs - ampLead)
      const margin = nLead - sumD * ampLead;
      if (margin <= 0) return { finite: false, undecidable: true };
      const rhs = sumLowerN + sumD * (sumAmpCoeffs - ampLead);
      const M = Math.ceil(Math.max(1, denPoleBound + 1, rhs / margin + 1));
      return { finite: true, boundM: M };
    }

    // Strict degree dominance: netDegP > trigDeg (e.g. x^2 + cos(2x) or x^2/10000 + cos(x))
    // For |x| >= M >= 1: |P'(x)| > A(|x|) holds whenever nLead * M > sumLowerN + sumD * sumAmpCoeffs
    const sufficientM = Math.max(1, denPoleBound + 1, (sumLowerN + sumD * sumAmpCoeffs) / nLead + 1);
    return { finite: true, boundM: Math.ceil(sufficientM * 1000) / 1000 };
  }

  // Case 2: Non-rational terms + trig (e.g. exp(x) + cos(x) vs ln(x^2+1)*cos(x))
  // Prove constant non-zero tail sign of derivAst on BOTH (-Inf, -M] and [M, +Inf) via extended interval arithmetic
  for (const candM of [1, 10, 50, 200]) {
    const mDec = new Cls(candM);
    const ivPos = evalAstExtendedTail(derivAst, mDec, 'pos_inf', Cls);
    const ivNeg = evalAstExtendedTail(derivAst, mDec.neg(), 'neg_inf', Cls);
    const cmpZeroPos = ivPos.defined && !ivPos.possiblyUndefined && ((ivPos.lo !== '-Inf' && ivPos.lo !== '+Inf' && ivPos.lo.gt(0)) || ivPos.lo === '+Inf' || (ivPos.hi !== '-Inf' && ivPos.hi !== '+Inf' && ivPos.hi.lt(0)) || ivPos.hi === '-Inf');
    const cmpZeroNeg = ivNeg.defined && !ivNeg.possiblyUndefined && ((ivNeg.lo !== '-Inf' && ivNeg.lo !== '+Inf' && ivNeg.lo.gt(0)) || ivNeg.lo === '+Inf' || (ivNeg.hi !== '-Inf' && ivNeg.hi !== '+Inf' && ivNeg.hi.lt(0)) || ivNeg.hi === '-Inf');
    if (cmpZeroPos && cmpZeroNeg) {
      return { finite: true, boundM: candM };
    }
  }

  return { finite: false, undecidable: true };
}

export function analyzePeriodicity(
  ast: ASTNode,
  derivAst: ASTNode,
  studyRange: StudyRangeConfig,
  locale: VTFsLocale = 'vi'
): PeriodicityInfo {
  const isEn = locale === 'en';
  const trigs = collectTrigOccurrences(ast);
  if (trigs.length === 0) {
    return {
      isPeriodic: false,
      hasInfiniteNonPeriodicExtrema: false,
      reason: isEn
        ? 'Function does not contain a periodic trigonometric component.'
        : 'Hàm không chứa thành phần lượng giác tuần hoàn.',
    };
  }

  // Check if any trig has nonlinear argument (e.g. sin(x^2), cos(1/x), sin(e^x))
  const nonLinearTrig = trigs.find((t) => t.linearW === undefined && astContainsVariable(t.arg));
  if (nonLinearTrig) {
    const argRaw = encodeAstRaw(nonLinearTrig.arg);
    const isSingularityOscillation = argRaw.includes('/x') || argRaw.includes('/(');
    const isBoundedRange = studyRange.mode === 'bounded';

    // On bounded range, only block sin(1/x)-style singularity oscillation if a pole falls in [a, b]
    let poleInRange = isSingularityOscillation;
    if (isBoundedRange && isSingularityOscillation) {
      const aNum = Number(studyRange.aText);
      const bNum = Number(studyRange.bText);
      if (Number.isFinite(aNum) && Number.isFinite(bNum) && argRaw.includes('/x') && !argRaw.includes('/(x')) {
        poleInRange = aNum <= 0 && bNum >= 0;
      }
    }

    if (!isBoundedRange || poleInRange) {
      return {
        isPeriodic: false,
        hasInfiniteNonPeriodicExtrema: true,
        reason: isEn
          ? `Detected trigonometric composition with nonlinear expression '${argRaw}' producing infinitely many non-periodic extrema.`
          : `Phát hiện hàm lượng giác hợp với biểu thức phi tuyến '${argRaw}' tạo vô số điểm cực trị không tuần hoàn.`,
        warningVi: UNSUITABLE_WARNING_VI,
        warningEn: UNSUITABLE_WARNING_EN,
      };
    }

    return {
      isPeriodic: false,
      hasInfiniteNonPeriodicExtrema: false,
      reason: isEn
        ? `Nonlinear trigonometric composition (${argRaw}) restricted to the bounded interval [${studyRange.aText}, ${studyRange.bText}].`
        : `Hàm lượng giác hợp phi tuyến (${argRaw}) được giới hạn phân tích trên đoạn hữu hạn [${studyRange.aText}, ${studyRange.bText}].`,
    };
  }

  // All trig occurrences have linear arguments w*x + phi
  const hasOutsideX = hasNonTrigVariableOutsideTrig(ast, false);
  if (hasOutsideX) {
    // Could be finite extrema (like x^2 + cos(2x), x^2/10000 + cos(x)) or infinite non-periodic extrema (like x*sin(x) or x + 2sin(x))
    const domCheck = checkPolyPlusTrigFiniteExtrema(ast, derivAst);
    if (domCheck.finite) {
      return {
        isPeriodic: false,
        hasInfiniteNonPeriodicExtrema: false,
        finiteExtremaBoundM: domCheck.boundM,
        reason: isEn
          ? `Polynomial–trigonometric combination has provably finitely many extrema on ℝ (dominance bound |x| ≥ ${domCheck.boundM ?? 0}).`
          : `Hàm kết hợp có số điểm cực trị hữu hạn được chứng minh trên ℝ (chặn trội |x| ≥ ${domCheck.boundM ?? 0}).`,
      };
    }

    if (studyRange.mode !== 'bounded') {
      return {
        isPeriodic: false,
        hasInfiniteNonPeriodicExtrema: true,
        reason: isEn
          ? 'Expression combines free x with trigonometric terms (e.g. x·sin(x) or x + 2sin(x)), without provable dominance bound at infinity.'
          : 'Hàm kết hợp biến x tự do với lượng giác (vd: x·sin(x) hoặc x + 2sin(x)) tạo vô số cực trị hoặc không chứng minh được trội ở vô cực.',
        warningVi: UNSUITABLE_WARNING_VI,
        warningEn: UNSUITABLE_WARNING_EN,
      };
    }

    return {
      isPeriodic: false,
      hasInfiniteNonPeriodicExtrema: false,
      reason: isEn
        ? `Non-periodic function analyzed on the bounded interval [${studyRange.aText}, ${studyRange.bText}].`
        : `Hàm không tuần hoàn được phân tích trên đoạn hữu hạn [${studyRange.aText}, ${studyRange.bText}].`,
    };
  }

  // Pure trig combination! Check if all frequencies have rational ratios (commensurate periods)
  // For each trig: base period = pi/|w| if tan/cot, else 2*pi/|w|
  const rationalFreqs: Array<{ num: bigint; den: bigint; isHalfPeriod: boolean }> = [];
  let allRationalW = true;
  for (const t of trigs) {
    if (!t.linearWRat) {
      allRationalW = false;
      break;
    }
    const isTanCot = t.fn === 'tan' || t.fn === 'cot';
    const absNum = t.linearWRat.num < 0n ? -t.linearWRat.num : t.linearWRat.num;
    rationalFreqs.push({ num: absNum, den: t.linearWRat.den, isHalfPeriod: isTanCot });
  }

  if (!allRationalW) {
    // Check if all trig frequencies share the exact same irrational factor (like pi*x and 2*pi*x)
    const ws = trigs.map((t) => Math.abs(t.linearW ?? 0)).filter((w) => w > 0);
    const w0 = ws[0];
    let commensurate = true;
    for (const w of ws) {
      const ratio = w / w0;
      let foundRat = false;
      for (let d = 1; d <= 32; d++) {
        if (Math.abs(ratio * d - Math.round(ratio * d)) < 1e-10) {
          foundRat = true;
          break;
        }
      }
      if (!foundRat) commensurate = false;
    }

    if (!commensurate) {
      if (studyRange.mode !== 'bounded') {
        return {
          isPeriodic: false,
          hasInfiniteNonPeriodicExtrema: true,
          reason: isEn
            ? 'Sum of trigonometric terms with incommensurable frequency ratios (quasi-periodic), creating infinitely many extrema with no discernible period.'
            : 'Tổng các hàm lượng giác có tỷ số tần số vô tỉ (gần tuần hoàn), tạo vô số cực trị không có chu kỳ xác định.',
          warningVi: UNSUITABLE_WARNING_VI,
          warningEn: UNSUITABLE_WARNING_EN,
        };
      }
      return {
        isPeriodic: false,
        hasInfiniteNonPeriodicExtrema: false,
        reason: isEn
          ? `Quasi-periodic function evaluated on the bounded interval [${studyRange.aText}, ${studyRange.bText}].`
          : `Hàm gần tuần hoàn được xét trên đoạn hữu hạn [${studyRange.aText}, ${studyRange.bText}].`,
      };
    }

    // Commensurate irrational w0 (e.g. (p/q)*pi*x -> exact rational period!)
    const lcmBigInt = (a: bigint, b: bigint): bigint => (a / gcdBigInt(a, b)) * b;
    const piFreqs = trigs.map((t) => ({
      wPiRat: (t as TrigOccurrence & { linearWPiRat?: QFrac }).linearWPiRat,
      isHalf: t.fn === 'tan' || t.fn === 'cot',
    }));
    if (piFreqs.every((x) => x.wPiRat && x.wPiRat.num !== 0n)) {
      let numLcm = 1n;
      let denGcd = 0n;
      for (const pf of piFreqs) {
        const absN = pf.wPiRat!.num < 0n ? -pf.wPiRat!.num : pf.wPiRat!.num;
        const tNum = (pf.isHalf ? 1n : 2n) * pf.wPiRat!.den;
        const g = gcdBigInt(tNum, absN);
        numLcm = lcmBigInt(numLcm, tNum / g);
        denGcd = denGcd === 0n ? absN / g : gcdBigInt(denGcd, absN / g);
      }
      const gFin = gcdBigInt(numLcm, denGcd);
      const pExact = formatExactRational(numLcm / gFin, denGcd / gFin);
      const periodNum = Number(numLcm / gFin) / Number(denGcd / gFin);
      return {
        isPeriodic: true,
        hasInfiniteNonPeriodicExtrema: false,
        periodNumeric: periodNum,
        periodExact: pExact,
        analyzedCanonicalInterval: ['0', pExact.raw],
        reason: isEn
          ? `Periodic trigonometric function with fundamental period T = ${pExact.unicode}.`
          : `Hàm lượng giác tuần hoàn với chu kỳ cơ sở T = ${pExact.unicode}.`,
      };
    }

    const periodNum = (2 * Math.PI) / w0;
    return {
      isPeriodic: true,
      hasInfiniteNonPeriodicExtrema: false,
      periodNumeric: periodNum,
      periodExact: {
        raw: Math.abs(periodNum - Math.round(periodNum)) < 1e-10 ? String(Math.round(periodNum)) : `${periodNum.toFixed(6)}`,
        unicode: Math.abs(periodNum - Math.round(periodNum)) < 1e-10 ? String(Math.round(periodNum)) : `${periodNum.toFixed(6)}`,
        latex: Math.abs(periodNum - Math.round(periodNum)) < 1e-10 ? String(Math.round(periodNum)) : `${periodNum.toFixed(6)}`,
        isExact: Math.abs(periodNum - Math.round(periodNum)) < 1e-10,
      },
      analyzedCanonicalInterval: ['0', String(Math.round(periodNum * 10000) / 10000)],
      reason: isEn
        ? 'Periodic trigonometric function with an identifiable period.'
        : 'Hàm lượng giác tuần hoàn với chu kỳ xác định.',
    };
  }

  // Compute exact fundamental period T = (P_num / P_den) * pi
  // Each term period T_i = (isHalf ? 1 : 2) * den_i / num_i * pi
  // LCM of fractions a_i / b_i = lcm(a_i) / gcd(b_i)
  const lcmBigInt = (a: bigint, b: bigint): bigint => (a / gcdBigInt(a, b)) * b;
  let numLcm = 1n;
  let denGcd = 0n;

  for (const rf of rationalFreqs) {
    const tNum = (rf.isHalfPeriod ? 1n : 2n) * rf.den;
    const tDen = rf.num;
    const g = gcdBigInt(tNum, tDen);
    const rn = tNum / g;
    const rd = tDen / g;
    numLcm = lcmBigInt(numLcm, rn);
    denGcd = denGcd === 0n ? rd : gcdBigInt(denGcd, rd);
  }

  const gFin = gcdBigInt(numLcm, denGcd);
  const pNum = numLcm / gFin;
  const pDen = denGcd / gFin;

  const Cls = getDecimalClass(25);
  const periodDec = getPiDecimal(Cls).mul(pNum.toString()).div(pDen.toString());
  const periodNum = periodDec.toNumber();
  const nCoeff = pNum === 1n ? '' : pNum.toString();
  const periodExact: ExactNumberFormat = {
    raw: pDen === 1n ? `${nCoeff === '' ? 'pi' : `${nCoeff}*pi`}` : `${nCoeff === '' ? 'pi' : `${nCoeff}*pi`}/${pDen}`,
    unicode: pDen === 1n ? `${nCoeff}π` : `${nCoeff}π/${pDen}`,
    latex: pDen === 1n ? `${nCoeff}\\pi` : `\\frac{${nCoeff}\\pi}{${pDen}}`,
    isExact: true,
  };

  return {
    isPeriodic: true,
    hasInfiniteNonPeriodicExtrema: false,
    periodExact,
    periodNumeric: periodNum,
    analyzedCanonicalInterval: ['0', periodExact.raw],
    reason: isEn
      ? `Periodic trigonometric function with fundamental period T = ${periodExact.unicode}.`
      : `Hàm lượng giác tuần hoàn với chu kỳ cơ sở T = ${periodExact.unicode}.`,
  };
}

// ============================================================
// M3 DOMAIN ANALYZER (All Nested Layers, Preserving Original Conditions)
// ============================================================

export interface DomainConstraint {
  kind: 'neq_zero' | 'ge_zero' | 'gt_zero' | 'abs_le_one' | 'cos_neq_zero' | 'sin_neq_zero';
  expr: ASTNode;
  description: string;
}

export function collectDomainConstraints(node: ASTNode, out: DomainConstraint[] = []): DomainConstraint[] {
  switch (node.type) {
    case 'number':
    case 'constant':
    case 'variable':
      return out;
    case 'unary':
      collectDomainConstraints(node.arg, out);
      if (node.fn === 'sqrt') {
        out.push({ kind: 'ge_zero', expr: node.arg, description: `${encodeAstUnicode(node.arg)} ≥ 0` });
      } else if (node.fn === 'ln' || node.fn === 'log10' || node.fn === 'log2') {
        out.push({ kind: 'gt_zero', expr: node.arg, description: `${encodeAstUnicode(node.arg)} > 0` });
      } else if (node.fn === 'asin' || node.fn === 'acos') {
        out.push({ kind: 'abs_le_one', expr: node.arg, description: `−1 ≤ ${encodeAstUnicode(node.arg)} ≤ 1` });
      } else if (node.fn === 'tan' || node.fn === 'sec') {
        out.push({ kind: 'cos_neq_zero', expr: node.arg, description: `cos(${encodeAstUnicode(node.arg)}) ≠ 0` });
      } else if (node.fn === 'cot' || node.fn === 'csc') {
        out.push({ kind: 'sin_neq_zero', expr: node.arg, description: `sin(${encodeAstUnicode(node.arg)}) ≠ 0` });
      }
      return out;
    case 'nthroot':
      collectDomainConstraints(node.arg, out);
      if (node.n % 2 === 0) {
        out.push({ kind: 'ge_zero', expr: node.arg, description: `${encodeAstUnicode(node.arg)} ≥ 0` });
      }
      return out;
    case 'binary':
      collectDomainConstraints(node.left, out);
      collectDomainConstraints(node.right, out);
      if (node.op === '/') {
        out.push({ kind: 'neq_zero', expr: node.right, description: `${encodeAstUnicode(node.right)} ≠ 0` });
      } else if (node.op === '^') {
        // Check if exponent is non-integer rational or contains variable
        if (astContainsVariable(node.right)) {
          out.push({ kind: 'gt_zero', expr: node.left, description: `${encodeAstUnicode(node.left)} > 0` });
        } else {
          const expVal = evalConstantAst(node.right);
          if (expVal !== null && !Number.isInteger(expVal)) {
            // Check if rational with even/odd denominator
            let isOddDen = false;
            if (node.right.type === 'number' && node.right.rational) {
              const q = Number(node.right.rational.den);
              if (Number.isInteger(q) && q % 2 === 1) isOddDen = true;
            } else if (node.right.type === 'binary' && node.right.op === '/' && node.right.right.type === 'number') {
              const q = node.right.right.value;
              if (Number.isInteger(q) && q % 2 === 1) isOddDen = true;
            }
            if (!isOddDen) {
              out.push({
                kind: expVal > 0 ? 'ge_zero' : 'gt_zero',
                expr: node.left,
                description: `${encodeAstUnicode(node.left)} ${expVal > 0 ? '≥' : '>'} 0`,
              });
            } else if (expVal < 0) {
              out.push({ kind: 'neq_zero', expr: node.left, description: `${encodeAstUnicode(node.left)} ≠ 0` });
            }
          } else if (expVal !== null && Number.isInteger(expVal) && expVal < 0) {
            out.push({ kind: 'neq_zero', expr: node.left, description: `${encodeAstUnicode(node.left)} ≠ 0` });
          }
        }
      }
      return out;
  }
}

export interface DomainAnalysisResult {
  intervals: DomainInterval[];
  excludedPoints: ExcludedPoint[];
  raw: string;
  unicode: string;
  latex: string;
  isEmpty: boolean;
  isDiscretePointsOnly: boolean;
  constraints: DomainConstraint[];
  domainStatus: 'OK' | 'DOMAIN_ERROR' | 'ANALYSIS_INCOMPLETE';
  warnings: string[];
}

function makeInfBound(side: 'neg' | 'pos'): DomainBound {
  return {
    numeric: side === 'neg' ? -Infinity : Infinity,
    decimalStr: side === 'neg' ? '-∞' : '+∞',
    exact: {
      raw: side === 'neg' ? '-inf' : '+inf',
      unicode: side === 'neg' ? '−∞' : '+∞',
      latex: side === 'neg' ? '-\\infty' : '+\\infty',
      isExact: true,
    },
    inclusive: false,
    isInfinity: side,
  };
}

function intersectIntervals(a: DomainInterval[], b: DomainInterval[]): DomainInterval[] {
  const res: DomainInterval[] = [];
  for (const ia of a) {
    for (const ib of b) {
      let left: DomainBound;
      if (ia.left.numeric > ib.left.numeric) left = ia.left;
      else if (ib.left.numeric > ia.left.numeric) left = ib.left;
      else left = { ...ia.left, inclusive: ia.left.inclusive && ib.left.inclusive };

      let right: DomainBound;
      if (ia.right.numeric < ib.right.numeric) right = ia.right;
      else if (ib.right.numeric < ia.right.numeric) right = ib.right;
      else right = { ...ia.right, inclusive: ia.right.inclusive && ib.right.inclusive };

      if (left.numeric < right.numeric - 1e-13) {
        res.push({ left, right });
      } else if (Math.abs(left.numeric - right.numeric) <= 1e-13 && left.inclusive && right.inclusive) {
        res.push({ left, right: { ...left, inclusive: true }, isSinglePoint: true });
      }
    }
  }
  return mergeIntervals(res);
}

function mergeIntervals(list: DomainInterval[]): DomainInterval[] {
  if (list.length === 0) return [];
  const sorted = list.slice().sort((x, y) => x.left.numeric - y.left.numeric);
  const out: DomainInterval[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const prev = out[out.length - 1];
    if (
      cur.left.numeric < prev.right.numeric - 1e-12 ||
      (Math.abs(cur.left.numeric - prev.right.numeric) <= 1e-12 && (cur.left.inclusive || prev.right.inclusive))
    ) {
      if (cur.right.numeric > prev.right.numeric + 1e-12) {
        prev.right = cur.right;
      } else if (Math.abs(cur.right.numeric - prev.right.numeric) <= 1e-12) {
        prev.right = { ...prev.right, inclusive: prev.right.inclusive || cur.right.inclusive };
      }
      prev.isSinglePoint = Math.abs(prev.left.numeric - prev.right.numeric) <= 1e-12;
    } else {
      out.push(cur);
    }
  }
  return out;
}

function excludePointsFromIntervals(intervals: DomainInterval[], pts: DomainBound[]): DomainInterval[] {
  let cur = intervals;
  for (const pt of pts) {
    const next: DomainInterval[] = [];
    for (const iv of cur) {
      if (pt.numeric < iv.left.numeric - 1e-12 || pt.numeric > iv.right.numeric + 1e-12) {
        next.push(iv);
      } else if (Math.abs(pt.numeric - iv.left.numeric) <= 1e-12) {
        if (!iv.isSinglePoint && iv.left.numeric < iv.right.numeric - 1e-12) {
          next.push({ left: { ...pt, inclusive: false }, right: iv.right });
        }
      } else if (Math.abs(pt.numeric - iv.right.numeric) <= 1e-12) {
        if (!iv.isSinglePoint && iv.left.numeric < iv.right.numeric - 1e-12) {
          next.push({ left: iv.left, right: { ...pt, inclusive: false } });
        }
      } else {
        next.push({ left: iv.left, right: { ...pt, inclusive: false } });
        next.push({ left: { ...pt, inclusive: false }, right: iv.right });
      }
    }
    cur = next;
  }
  return cur;
}

function certifySubintervalStrictSign(
  expr: ASTNode,
  loNum: number,
  hiNum: number,
  Cls: typeof Decimal,
  depth = 0
): '+' | '-' | 'uncertain' {
  if (!Number.isFinite(loNum) || !Number.isFinite(hiNum) || loNum >= hiNum) return 'uncertain';
  const span = hiNum - loNum;
  const trim = depth === 0 ? Math.min(span * 0.02, 1e-6) : 0;
  const a = loNum + trim;
  const b = hiNum - trim;
  if (a >= b) return 'uncertain';

  const iv = evalAstInterval(expr, new Cls(a), new Cls(b), Cls);
  if (iv.defined && !iv.possiblyUndefined) {
    if (iv.lo.gt(0)) return '+';
    if (iv.hi.lt(0)) return '-';
  }

  if (depth >= 4) {
    // Deep fallback after root isolation already separated zeros on (lo, hi):
    // evaluate interior midpoint + small tight interval collar away from boundaries
    const mid = (loNum + hiNum) / 2;
    const collar = Math.min(span * 0.1, 1e-4);
    const coreIv = evalAstInterval(expr, new Cls(mid - collar), new Cls(mid + collar), Cls);
    if (coreIv.defined && !coreIv.possiblyUndefined) {
      if (coreIv.lo.gt(0)) return '+';
      if (coreIv.hi.lt(0)) return '-';
    }
    return 'uncertain';
  }

  const mid = (loNum + hiNum) / 2;
  const leftSign = certifySubintervalStrictSign(expr, loNum, mid, Cls, depth + 1);
  if (leftSign === 'uncertain') return 'uncertain';
  const rightSign = certifySubintervalStrictSign(expr, mid, hiNum, Cls, depth + 1);
  if (rightSign !== leftSign) return 'uncertain';
  return leftSign;
}

function isExtendedTailStrictlyPositive(iv: { lo: Decimal | '-Inf' | '+Inf'; hi: Decimal | '-Inf' | '+Inf'; defined: boolean; possiblyUndefined?: boolean }): boolean {
  if (!iv.defined || iv.possiblyUndefined) return false;
  if (iv.lo === '+Inf') return true;
  if (iv.lo === '-Inf') return false;
  return iv.lo.gt(0);
}

function isExtendedTailStrictlyNegative(iv: { lo: Decimal | '-Inf' | '+Inf'; hi: Decimal | '-Inf' | '+Inf'; defined: boolean; possiblyUndefined?: boolean }): boolean {
  if (!iv.defined || iv.possiblyUndefined) return false;
  if (iv.hi === '-Inf') return true;
  if (iv.hi === '+Inf') return false;
  return iv.hi.lt(0);
}

export function analyzeNaturalDomain(
  ast: ASTNode,
  displayPrecision: PrecisionLevel,
  finiteRangeHint?: [number, number],
  locale: VTFsLocale = 'vi'
): DomainAnalysisResult {
  const isEn = locale === 'en';
  const Cls = getDecimalClass(displayPrecision);
  const constraints = collectDomainConstraints(ast);
  let intervals: DomainInterval[] = [{ left: makeInfBound('neg'), right: makeInfBound('pos') }];
  const excludedPoints: ExcludedPoint[] = [];
  const symbolicExclusionNotes: string[] = [];
  const domainWarnings: string[] = [];
  let domainStatus: 'OK' | 'DOMAIN_ERROR' | 'ANALYSIS_INCOMPLETE' = 'OK';

  // Expand non-polynomial abs_le_one (|u| <= 1) into u + 1 >= 0 and 1 - u >= 0
  const expandedConstraints: DomainConstraint[] = [];
  for (const c of constraints) {
    if (c.kind === 'abs_le_one') {
      const rfCheck = astToRationalFunction(c.expr);
      if (rfCheck && polyDegree(rfCheck.num) === 1 && rfCheck.den.length === 1) {
        expandedConstraints.push(c);
      } else {
        expandedConstraints.push({
          kind: 'ge_zero',
          expr: { type: 'binary', op: '+', left: c.expr, right: { type: 'number', value: 1, raw: '1', rational: { num: 1n, den: 1n } } },
          description: `${encodeAstUnicode(c.expr)} ≥ −1`,
        });
        expandedConstraints.push({
          kind: 'ge_zero',
          expr: { type: 'binary', op: '-', left: { type: 'number', value: 1, raw: '1', rational: { num: 1n, den: 1n } }, right: c.expr },
          description: `${encodeAstUnicode(c.expr)} ≤ 1`,
        });
      }
    } else {
      expandedConstraints.push(c);
    }
  }

  for (const c of expandedConstraints) {
    // Check if constraint is polynomial / rational
    const rf = astToRationalFunction(c.expr);
    if (rf && (c.kind === 'neq_zero' || c.kind === 'ge_zero' || c.kind === 'gt_zero' || c.kind === 'abs_le_one')) {
      if (c.kind === 'neq_zero') {
        const res = solvePolynomialRoots(rf.num, -Infinity, Infinity, displayPrecision);
        const pts: DomainBound[] = res.roots.map((r) => ({
          numeric: r.xNumeric,
          decimalStr: r.xDecimalStr,
          exact: r.xExact,
          inclusive: false,
        }));
        for (const r of res.roots) {
          excludedPoints.push({
            numeric: r.xNumeric,
            decimalStr: r.xDecimalStr,
            exact: r.xExact,
            reason: c.description,
          });
        }
        intervals = excludePointsFromIntervals(intervals, pts);
        continue;
      }

      if (c.kind === 'ge_zero' || c.kind === 'gt_zero') {
        const inclusive = c.kind === 'ge_zero';
        const numRoots = solvePolynomialRoots(rf.num, -Infinity, Infinity, displayPrecision).roots;
        const denRoots = solvePolynomialRoots(rf.den, -Infinity, Infinity, displayPrecision).roots;
        const allCrit: Array<{ b: DomainBound; isPole: boolean }> = [
          ...numRoots.map((r) => ({
            b: { numeric: r.xNumeric, decimalStr: r.xDecimalStr, exact: r.xExact, inclusive },
            isPole: false,
          })),
          ...denRoots.map((r) => ({
            b: { numeric: r.xNumeric, decimalStr: r.xDecimalStr, exact: r.xExact, inclusive: false },
            isPole: true,
          })),
        ].sort((a, b) => a.b.numeric - b.b.numeric);

        // Deduplicate
        const uniqueCrit: typeof allCrit = [];
        for (const item of allCrit) {
          const last = uniqueCrit[uniqueCrit.length - 1];
          if (last && Math.abs(last.b.numeric - item.b.numeric) < 1e-12) {
            if (item.isPole) last.isPole = true;
            last.b.inclusive = last.b.inclusive && item.b.inclusive;
          } else {
            uniqueCrit.push(item);
          }
        }

        const bounds: DomainBound[] = [
          makeInfBound('neg'),
          ...uniqueCrit.map((u) => u.b),
          makeInfBound('pos'),
        ];

        const allowed: DomainInterval[] = [];
        for (let i = 0; i < bounds.length - 1; i++) {
          const L = bounds[i];
          const R = bounds[i + 1];
          const testX =
            !Number.isFinite(L.numeric) && !Number.isFinite(R.numeric)
              ? 0
              : !Number.isFinite(L.numeric)
                ? R.numeric - 1
                : !Number.isFinite(R.numeric)
                  ? L.numeric + 1
                  : (L.numeric + R.numeric) / 2;
          const val = evalAstDecimal(c.expr, new Cls(testX), Cls);
          if (val.ok && val.value && val.value.gt(0)) {
            allowed.push({ left: L, right: R });
          }
        }
        // Also check single points where numerator == 0 if inclusive
        if (inclusive) {
          for (const item of uniqueCrit) {
            if (!item.isPole) {
              allowed.push({ left: item.b, right: item.b, isSinglePoint: true });
            }
          }
        }
        intervals = intersectIntervals(intervals, mergeIntervals(allowed));
        continue;
      }

      if (c.kind === 'abs_le_one' && polyDegree(rf.num) === 1 && rf.den.length === 1) {
        // |a x + b| <= 1 -> simple linear bounds
        const a = Number(rf.num[1].num) / Number(rf.num[1].den);
        const b = Number(rf.num[0]?.num ?? 0n) / Number(rf.num[0]?.den ?? 1n);
        const r1 = (-1 - b) / a;
        const r2 = (1 - b) / a;
        const lo = Math.min(r1, r2);
        const hi = Math.max(r1, r2);
        intervals = intersectIntervals(intervals, [
          {
            left: { numeric: lo, decimalStr: formatDecimalToPrecision(new Cls(lo), displayPrecision), inclusive: true },
            right: { numeric: hi, decimalStr: formatDecimalToPrecision(new Cls(hi), displayPrecision), inclusive: true },
          },
        ]);
        continue;
      }
    }

    // Handle non-polynomial inequalities strictly using root isolation + interval arithmetic + tail certification (NO fixed [-50, 50] grid scan)
    const rawExpr = encodeAstRaw(c.expr);
    if (c.kind === 'ge_zero' || c.kind === 'gt_zero') {
      const inclusive = c.kind === 'ge_zero';

      // Case A: -abs(u) >= 0 -> exact roots of u = 0; -abs(u) > 0 -> empty set
      if (c.expr.type === 'unary' && c.expr.fn === 'neg' && c.expr.arg.type === 'unary' && c.expr.arg.fn === 'abs') {
        if (!inclusive) {
          intervals = [];
          domainStatus = 'DOMAIN_ERROR';
        } else {
          const rfInner = astToRationalFunction(c.expr.arg.arg);
          if (rfInner) {
            const roots = solvePolynomialRoots(rfInner.num, -Infinity, Infinity, displayPrecision, locale).roots;
            const pts: DomainInterval[] = roots.map((r) => {
              const b: DomainBound = { numeric: r.xNumeric, decimalStr: r.xDecimalStr, exact: r.xExact, inclusive: true };
              return { left: b, right: b, isSinglePoint: true };
            });
            intervals = intersectIntervals(intervals, pts);
          } else {
            const cDeriv = differentiateAst(c.expr.arg.arg).ast;
            const bPts: DomainInterval[] = [];
            for (const iv of intervals) {
              if (Number.isFinite(iv.left.numeric) && Number.isFinite(iv.right.numeric)) {
                const iso = isolateRootsOnBoundedInterval(c.expr.arg.arg, cDeriv, iv.left.numeric, iv.right.numeric, displayPrecision, 120, locale);
                if (!iso.allIsolated) domainStatus = 'ANALYSIS_INCOMPLETE';
                for (const r of iso.roots) {
                  const b: DomainBound = { numeric: r.xNumeric, decimalStr: r.xDecimalStr, exact: r.xExact, inclusive: true };
                  bPts.push({ left: b, right: b, isSinglePoint: true });
                }
              } else {
                domainStatus = 'ANALYSIS_INCOMPLETE';
                domainWarnings.push(
                  isEn
                    ? `Cannot prove discrete zeros of '${c.description}' on unbounded domain.`
                    : `Không thể chứng nhận toàn bộ nghiệm rời rạc của '${c.description}' trên miền vô hạn.`
                );
              }
            }
            if (domainStatus !== 'ANALYSIS_INCOMPLETE') intervals = intersectIntervals(intervals, bPts);
          }
        }
        continue;
      }

      // Case B: exact invertible monotone arcsin(x) - c >= 0 or > 0
      if (rawExpr.includes('arcsin(x)') && c.expr.type === 'binary' && (c.expr.op === '-' || c.expr.op === '+')) {
        const cVal =
          c.expr.left.type === 'unary' && c.expr.left.fn === 'asin' && !astContainsVariable(c.expr.right)
            ? evalConstantAst(c.expr.right)
            : null;
        if (cVal !== null && c.expr.op === '-') {
          const sinDec = Cls.sin(new Cls(cVal));
          const sinNum = sinDec.toNumber();
          if (sinNum > 1 || (sinNum === 1 && !inclusive)) {
            intervals = [];
            domainStatus = 'DOMAIN_ERROR';
          } else {
            const bLeft: DomainBound = {
              numeric: Math.max(-1, sinNum),
              decimalStr: formatDecimalToPrecision(sinDec, displayPrecision),
              exact: {
                raw: `sin(${encodeAstRaw(c.expr.right)})`,
                unicode: `sin(${encodeAstUnicode(c.expr.right)})`,
                latex: `\\sin\\left(${encodeAstLatex(c.expr.right)}\\right)`,
                isExact: true,
              },
              inclusive,
            };
            const bRight: DomainBound = {
              numeric: 1,
              decimalStr: '1',
              exact: { raw: '1', unicode: '1', latex: '1', isExact: true },
              inclusive: true,
            };
            intervals = intersectIntervals(intervals, [{ left: bLeft, right: bRight }]);
          }
          continue;
        }
      }

      // Case C: Global all-real interval arithmetic fast check (e.g. sqrt(sin(x) - 2) -> empty, sqrt(cos(x)^2 + 1) -> R)
      const hasInfiniteActiveInterval = intervals.some((iv) => !Number.isFinite(iv.left.numeric) || !Number.isFinite(iv.right.numeric));
      if (hasInfiniteActiveInterval) {
        const allRealIv = evalAstExtendedTail(c.expr, null, 'all_real', Cls);
        if (isExtendedTailStrictlyNegative(allRealIv) || (!inclusive && allRealIv.defined && !allRealIv.possiblyUndefined && allRealIv.hi !== '+Inf' && allRealIv.hi !== '-Inf' && allRealIv.hi.lte(0))) {
          intervals = [];
          domainStatus = 'DOMAIN_ERROR';
          continue;
        }
        if (isExtendedTailStrictlyPositive(allRealIv)) {
          // Expression is strictly > 0 everywhere on R!
          continue;
        }
      }

      // Case D: Determine search window from user range / periodicity / bounded active domain / adaptive tail proof
      const cDeriv = differentiateAst(c.expr).ast;
      let effectiveWindowHint: [number, number] | undefined = finiteRangeHint;
      if (!effectiveWindowHint && hasInfiniteActiveInterval) {
        const cPer = analyzePeriodicity(
          c.expr,
          cDeriv,
          { mode: 'auto_real', aText: '', bText: '', aInclusive: true, bInclusive: true },
          locale
        );
        if (cPer.isPeriodic && cPer.periodNumeric && Number.isFinite(cPer.periodNumeric)) {
          effectiveWindowHint = [0, cPer.periodNumeric];
        }
      }

      // Helper to resolve bounded interval [loB, hiB] via isolateRootsOnBoundedInterval + interval arithmetic
      const solveConstraintOnBounded = (
        srcIv: DomainInterval,
        loB: number,
        hiB: number,
        loBoundExact?: DomainBound,
        hiBoundExact?: DomainBound
      ): { allowed: DomainInterval[]; uncertain: boolean } => {
        const outAllowed: DomainInterval[] = [];
        const iso = isolateRootsOnBoundedInterval(c.expr, cDeriv, loB, hiB, displayPrecision, 120, locale);
        let uncertain = !iso.allIsolated;
        if (!iso.allIsolated) domainWarnings.push(...iso.warnings);

        const mkLeft = (): DomainBound =>
          loBoundExact ?? {
            numeric: loB,
            decimalStr: formatDecimalToPrecision(new Cls(loB), displayPrecision),
            inclusive: srcIv.left.inclusive,
          };
        const mkRight = (): DomainBound =>
          hiBoundExact ?? {
            numeric: hiB,
            decimalStr: formatDecimalToPrecision(new Cls(hiB), displayPrecision),
            inclusive: srcIv.right.inclusive,
          };

        // Partition [loB, hiB] by strictly interior roots, upgrading endpoint metadata if root coincides
        let leftB = mkLeft();
        let rightB = mkRight();
        const interiorBounds: DomainBound[] = [];

        for (const r of iso.roots) {
          if (Math.abs(r.xNumeric - loB) <= 1e-10) {
            leftB = {
              numeric: r.xNumeric,
              decimalStr: r.xDecimalStr,
              exact: r.xExact ?? leftB.exact,
              inclusive: leftB.inclusive && inclusive,
            };
          } else if (Math.abs(r.xNumeric - hiB) <= 1e-10) {
            rightB = {
              numeric: r.xNumeric,
              decimalStr: r.xDecimalStr,
              exact: r.xExact ?? rightB.exact,
              inclusive: rightB.inclusive && inclusive,
            };
          } else if (r.xNumeric > loB + 1e-10 && r.xNumeric < hiB - 1e-10) {
            interiorBounds.push({
              numeric: r.xNumeric,
              decimalStr: r.xDecimalStr,
              exact: r.xExact,
              inclusive,
            });
          }
        }

        // Verify leftB/rightB boundary evaluation validity
        const evalEndValid = (xNum: number, curIncl: boolean): boolean => {
          if (!curIncl) return false;
          const ev = evalAstDecimal(c.expr, new Cls(xNum), Cls);
          if (!ev.ok || !ev.value) return false;
          return inclusive ? ev.value.gte(-1e-12) : ev.value.gt(1e-12);
        };
        leftB = { ...leftB, inclusive: evalEndValid(leftB.numeric, leftB.inclusive) };
        rightB = { ...rightB, inclusive: evalEndValid(rightB.numeric, rightB.inclusive) };

        const chain: DomainBound[] = [leftB, ...interiorBounds, rightB];
        for (let i = 0; i < chain.length - 1; i++) {
          const bL = chain[i];
          const bR = chain[i + 1];
          if (bR.numeric - bL.numeric <= 1e-12) continue;
          const sign = certifySubintervalStrictSign(c.expr, bL.numeric, bR.numeric, Cls);
          if (sign === '+') {
            outAllowed.push({ left: bL, right: bR });
          } else if (sign === 'uncertain') {
            uncertain = true;
            domainWarnings.push(
              isEn
                ? `Sign of '${c.description}' on (${bL.decimalStr}, ${bR.decimalStr}) could not be certified by interval arithmetic.`
                : `Không chứng nhận được dấu của '${c.description}' trên (${bL.decimalStr}; ${bR.decimalStr}) bằng số học khoảng.`
            );
          }
        }

        // Preserve isolated zero singletons when condition is >= 0 (e.g. sqrt(-abs(x)) or tangent endpoint)
        if (inclusive) {
          for (const b of chain) {
            if (b.inclusive) {
              const ev = evalAstDecimal(c.expr, new Cls(b.numeric), Cls);
              if (ev.ok && ev.value && ev.value.abs().lte(1e-12)) {
                outAllowed.push({ left: b, right: b, isSinglePoint: true });
              }
            }
          }
        }

        return { allowed: outAllowed, uncertain };
      };

      const nextAllowed: DomainInterval[] = [];
      let hadConstraintUncertainty = false;

      for (const iv of intervals) {
        if (iv.isSinglePoint) {
          const ev = evalAstDecimal(c.expr, new Cls(iv.left.numeric), Cls);
          if (ev.ok && ev.value && (inclusive ? ev.value.gte(-1e-12) : ev.value.gt(1e-12))) {
            nextAllowed.push(iv);
          }
          continue;
        }

        const finL = Number.isFinite(iv.left.numeric);
        const finR = Number.isFinite(iv.right.numeric);

        if (finL && finR) {
          const res = solveConstraintOnBounded(iv, iv.left.numeric, iv.right.numeric, iv.left, iv.right);
          if (res.uncertain) hadConstraintUncertainty = true;
          nextAllowed.push(...res.allowed);
          continue;
        }

        if (effectiveWindowHint) {
          const loB = finL ? Math.max(iv.left.numeric, effectiveWindowHint[0]) : effectiveWindowHint[0];
          const hiB = finR ? Math.min(iv.right.numeric, effectiveWindowHint[1]) : effectiveWindowHint[1];
          if (loB < hiB - 1e-12) {
            const res = solveConstraintOnBounded(
              iv,
              loB,
              hiB,
              finL && iv.left.numeric >= loB - 1e-12 ? iv.left : { numeric: loB, decimalStr: formatDecimalToPrecision(new Cls(loB), displayPrecision), inclusive: true },
              finR && iv.right.numeric <= hiB + 1e-12 ? iv.right : { numeric: hiB, decimalStr: formatDecimalToPrecision(new Cls(hiB), displayPrecision), inclusive: true }
            );
            if (res.uncertain) hadConstraintUncertainty = true;
            nextAllowed.push(...res.allowed);
          }
          continue;
        }

        // Unbounded interval without user finite range or periodicity:
        // Adaptively search for certified tail bounds using extended interval arithmetic (NOT fixed [-50, 50]!)
        let rightTailM: number | null = null;
        let rightTailPos = false;
        let leftTailM: number | null = null;
        let leftTailPos = false;

        if (!finR) {
          for (const M of [2, 8, 32, 128, 512]) {
            if (finL && M <= iv.left.numeric) continue;
            const rTail = evalAstExtendedTail(c.expr, new Cls(M), 'pos_inf', Cls);
            if (isExtendedTailStrictlyPositive(rTail)) {
              rightTailM = M;
              rightTailPos = true;
              break;
            }
            if (isExtendedTailStrictlyNegative(rTail)) {
              rightTailM = M;
              rightTailPos = false;
              break;
            }
          }
        } else {
          rightTailM = iv.right.numeric;
        }

        if (!finL) {
          for (const M of [-2, -8, -32, -128, -512]) {
            if (finR && M >= iv.right.numeric) continue;
            const lTail = evalAstExtendedTail(c.expr, new Cls(M), 'neg_inf', Cls);
            if (isExtendedTailStrictlyPositive(lTail)) {
              leftTailM = M;
              leftTailPos = true;
              break;
            }
            if (isExtendedTailStrictlyNegative(lTail)) {
              leftTailM = M;
              leftTailPos = false;
              break;
            }
          }
        } else {
          leftTailM = iv.left.numeric;
        }

        if (leftTailM === null || rightTailM === null || leftTailM >= rightTailM) {
          hadConstraintUncertainty = true;
          domainWarnings.push(
            isEn
              ? `Cannot certify unbounded tails for domain condition '${c.description}'; narrow to a bounded interval [a, b].`
              : `Không thể chứng nhận phần đuôi vô hạn cho điều kiện '${c.description}'; hãy giới hạn trên đoạn [a; b].`
          );
          nextAllowed.push(iv);
          continue;
        }

        // Solve on certified core [leftTailM, rightTailM] and merge certified positive infinite tails
        const coreRes = solveConstraintOnBounded(
          iv,
          leftTailM,
          rightTailM,
          finL ? iv.left : { numeric: leftTailM, decimalStr: formatDecimalToPrecision(new Cls(leftTailM), displayPrecision), inclusive: true },
          finR ? iv.right : { numeric: rightTailM, decimalStr: formatDecimalToPrecision(new Cls(rightTailM), displayPrecision), inclusive: true }
        );
        if (coreRes.uncertain) hadConstraintUncertainty = true;

        const coreAllowed = [...coreRes.allowed];
        if (!finL && leftTailPos) {
          coreAllowed.push({
            left: makeInfBound('neg'),
            right: { numeric: leftTailM, decimalStr: formatDecimalToPrecision(new Cls(leftTailM), displayPrecision), inclusive: true },
          });
        }
        if (!finR && rightTailPos) {
          coreAllowed.push({
            left: { numeric: rightTailM, decimalStr: formatDecimalToPrecision(new Cls(rightTailM), displayPrecision), inclusive: true },
            right: makeInfBound('pos'),
          });
        }
        nextAllowed.push(...mergeIntervals(coreAllowed));
      }

      if (hadConstraintUncertainty) {
        domainStatus = 'ANALYSIS_INCOMPLETE';
        // Never discard intervals silently when incomplete — intersect only if non-empty certified pieces exist, else mark incomplete
        if (nextAllowed.length > 0) {
          intervals = intersectIntervals(intervals, mergeIntervals(nextAllowed));
        }
      } else {
        intervals = intersectIntervals(intervals, mergeIntervals(nextAllowed));
        if (intervals.length === 0) {
          domainStatus = 'DOMAIN_ERROR';
        }
      }
      continue;
    }

    if (c.kind === 'cos_neq_zero' || c.kind === 'sin_neq_zero') {
      const aff = extractAffineInX(c.expr);
      if (aff) {
        const a = aff.wNum;
        const b = aff.phiNum;
        const argUni = encodeAstUnicode(c.expr);
        let noteStr: string | null = null;
        if (aff.wRat && aff.phiRat?.num === 0n && aff.phiPiRat !== undefined) {
          const basePi = c.kind === 'cos_neq_zero' ? qNorm(1n, 2n) : qNorm(0n, 1n);
          const numPi = qNorm(basePi.num * aff.phiPiRat.den - aff.phiPiRat.num * basePi.den, basePi.den * aff.phiPiRat.den);
          const x0Pi = qNorm(numPi.num * aff.wRat.den, numPi.den * aff.wRat.num);
          const absWNum = aff.wRat.num < 0n ? -aff.wRat.num : aff.wRat.num;
          const stepPi = qNorm(aff.wRat.den, absWNum);
          const x0Fmt = formatPiMultiple(x0Pi.num, x0Pi.den);
          const kTerm =
            stepPi.den === 1n
              ? `${stepPi.num === 1n ? '' : stepPi.num.toString()}kπ`
              : `${stepPi.num === 1n ? '' : stepPi.num.toString()}kπ/${stepPi.den}`;
          noteStr = x0Fmt.raw === '0' ? `${kTerm} (k ∈ ℤ)` : `${x0Fmt.unicode} + ${kTerm} (k ∈ ℤ)`;
        }
        if (noteStr) {
          symbolicExclusionNotes.push(noteStr);
        } else if (c.kind === 'cos_neq_zero') {
          symbolicExclusionNotes.push(
            a === 1 && b === 0 ? 'π/2 + kπ (k ∈ ℤ)' : `${argUni} ≠ π/2 + kπ (k ∈ ℤ)`
          );
        } else {
          symbolicExclusionNotes.push(
            a === 1 && b === 0 ? 'kπ (k ∈ ℤ)' : `${argUni} ≠ kπ (k ∈ ℤ)`
          );
        }
        // If finite range hint exists, exclude exact poles within [scanLo, scanHi]
        if (finiteRangeHint) {
          const [sLo, sHi] = finiteRangeHint;
          const offset = c.kind === 'cos_neq_zero' ? Math.PI / 2 : 0;
          const k1 = (sLo * a + b - offset) / Math.PI;
          const k2 = (sHi * a + b - offset) / Math.PI;
          const kMin = Math.floor(Math.min(k1, k2)) - 1;
          const kMax = Math.ceil(Math.max(k1, k2)) + 1;
          const pts: DomainBound[] = [];
          const piDec = getPiDecimal(Cls);
          const zeroDec = new Cls(0);
          const wDecRes = evalAstDecimal(aff.wAst, zeroDec, Cls);
          const phiDecRes = evalAstDecimal(aff.phiAst, zeroDec, Cls);
          const wDec = wDecRes.ok && wDecRes.value ? wDecRes.value : new Cls(a);
          const phiDec = phiDecRes.ok && phiDecRes.value ? phiDecRes.value : new Cls(b);

          for (let k = kMin; k <= kMax; k++) {
            const pDec = (c.kind === 'cos_neq_zero' ? piDec.div(2).add(piDec.mul(k)) : piDec.mul(k))
              .sub(phiDec)
              .div(wDec);
            const pNum = pDec.toNumber();
            if (pNum >= sLo - 1e-12 && pNum <= sHi + 1e-12) {
              let exact: ExactNumberFormat | undefined;
              const basePi = c.kind === 'cos_neq_zero' ? qNorm(BigInt(1 + 2 * k), 2n) : qNorm(BigInt(k), 1n);
              if (aff.wRat && aff.phiRat?.num === 0n && aff.phiPiRat !== undefined) {
                const top = qNorm(basePi.num * aff.phiPiRat.den - aff.phiPiRat.num * basePi.den, basePi.den * aff.phiPiRat.den);
                const xPi = qNorm(top.num * aff.wRat.den, top.den * aff.wRat.num);
                exact = formatPiMultiple(xPi.num, xPi.den);
              } else if (aff.wPiRat && aff.phiRat?.num === 0n && aff.phiPiRat !== undefined) {
                const top = qNorm(basePi.num * aff.phiPiRat.den - aff.phiPiRat.num * basePi.den, basePi.den * aff.phiPiRat.den);
                const xRat = qNorm(top.num * aff.wPiRat.den, top.den * aff.wPiRat.num);
                exact = formatExactRational(xRat.num, xRat.den);
              }
              pts.push({
                numeric: pNum,
                decimalStr: formatDecimalToPrecision(pDec, displayPrecision),
                exact,
                inclusive: false,
              });
              excludedPoints.push({
                numeric: pNum,
                decimalStr: formatDecimalToPrecision(pDec, displayPrecision),
                exact,
                reason: c.description,
              });
            }
          }
          intervals = excludePointsFromIntervals(intervals, pts);
        }
      } else {
        symbolicExclusionNotes.push(c.description);
      }
    }
  }

  // Format human-readable domain strings
  const formatBound = (b: DomainBound, side: 'left' | 'right', mode: 'raw' | 'unicode' | 'latex'): string => {
    if (b.isInfinity) {
      return mode === 'raw' ? (side === 'left' ? '-inf' : '+inf') : mode === 'unicode' ? (side === 'left' ? '−∞' : '+∞') : side === 'left' ? '-\\infty' : '+\\infty';
    }
    if (b.exact) {
      return mode === 'raw' ? b.exact.raw : mode === 'unicode' ? b.exact.unicode : b.exact.latex;
    }
    return b.decimalStr;
  };

  // Detect if domain is R \ {p1, p2, ...}
  let raw = '';
  let unicode = '';
  let latex = '';

  const isEmpty = intervals.length === 0;
  const isDiscretePointsOnly = intervals.length > 0 && intervals.every((iv) => iv.isSinglePoint);

  const symSep = isEn ? ', ' : '; ';

  if (isEmpty) {
    raw = 'Empty set';
    unicode = 'D = ∅';
    latex = 'D = \\emptyset';
  } else if (
    intervals.length === 1 &&
    intervals[0].left.isInfinity === 'neg' &&
    intervals[0].right.isInfinity === 'pos' &&
    symbolicExclusionNotes.length === 0
  ) {
    raw = 'R';
    unicode = 'D = ℝ';
    latex = 'D = \\mathbb{R}';
  } else if (
    intervals.length === 1 &&
    intervals[0].left.isInfinity === 'neg' &&
    intervals[0].right.isInfinity === 'pos' &&
    symbolicExclusionNotes.length > 0
  ) {
    raw = `R \\ {${symbolicExclusionNotes.join(symSep)}}`;
    unicode = `D = ℝ \\ {${symbolicExclusionNotes.join(symSep)}}`;
    latex = `D = \\mathbb{R} \\setminus \\left\\{${symbolicExclusionNotes.join(symSep)}\\right\\}`;
  } else if (
    excludedPoints.length > 0 &&
    intervals.length === excludedPoints.length + 1 &&
    intervals[0].left.isInfinity === 'neg' &&
    intervals[intervals.length - 1].right.isInfinity === 'pos' &&
    symbolicExclusionNotes.length === 0
  ) {
    const exRaw = excludedPoints.map((p) => p.exact?.raw ?? p.decimalStr).join(', ');
    const exUni = excludedPoints.map((p) => p.exact?.unicode ?? p.decimalStr).join(', ');
    const exTex = excludedPoints.map((p) => p.exact?.latex ?? p.decimalStr).join(', ');
    raw = `R \\ {${exRaw}}`;
    unicode = `D = ℝ \\ {${exUni}}`;
    latex = `D = \\mathbb{R} \\setminus \\left\\{${exTex}\\right\\}`;
  } else {
    const partsRaw: string[] = [];
    const partsUni: string[] = [];
    const partsTex: string[] = [];

    for (const iv of intervals) {
      if (iv.isSinglePoint) {
        partsRaw.push(`{${formatBound(iv.left, 'left', 'raw')}}`);
        partsUni.push(`{${formatBound(iv.left, 'left', 'unicode')}}`);
        partsTex.push(`\\{${formatBound(iv.left, 'left', 'latex')}\\}`);
      } else {
        // Continental European (en): outward brackets ]a, b[ and comma separator
        // Vietnamese (vi): parentheses (a; b) and semicolon separator
        const lB = iv.left.inclusive ? '[' : isEn ? ']' : '(';
        const rB = iv.right.inclusive ? ']' : isEn ? '[' : ')';
        const sepDisp = isEn ? ', ' : '; ';
        partsRaw.push(`${lB}${formatBound(iv.left, 'left', 'raw')}, ${formatBound(iv.right, 'right', 'raw')}${rB}`);
        partsUni.push(`${lB}${formatBound(iv.left, 'left', 'unicode')}${sepDisp}${formatBound(iv.right, 'right', 'unicode')}${rB}`);
        partsTex.push(`${lB}${formatBound(iv.left, 'left', 'latex')}${sepDisp}${formatBound(iv.right, 'right', 'latex')}${rB}`);
      }
    }
    raw = partsRaw.join(' U ');
    unicode = `D = ${partsUni.join(' ∪ ')}`;
    latex = `D = ${partsTex.join(' \\cup ')}`;
    if (symbolicExclusionNotes.length > 0) {
      unicode += ` \\ {${symbolicExclusionNotes.join(symSep)}}`;
      raw += ` \\ {${symbolicExclusionNotes.join(symSep)}}`;
      latex += ` \\setminus \\left\\{${symbolicExclusionNotes.join(symSep)}\\right\\}`;
    }
  }

  if (intervals.length === 0 && domainStatus === 'OK') {
    domainStatus = 'DOMAIN_ERROR';
  }

  return {
    intervals,
    excludedPoints,
    raw,
    unicode,
    latex,
    isEmpty,
    isDiscretePointsOnly,
    constraints,
    domainStatus,
    warnings: domainWarnings,
  };
}
