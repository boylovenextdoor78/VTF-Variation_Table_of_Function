import Decimal from 'decimal.js';
import { astContainsVariable, astEqual, parseBoundExpression, parseExpression } from './m1_parser';
import {
  analyzeNaturalDomain,
  analyzePeriodicity,
  collectDomainConstraints,
  UNSUITABLE_WARNING_EN,
  UNSUITABLE_WARNING_VI,
} from './m3_domain_periodicity';
import {
  astToRationalFunction,
  differentiateAst,
  encodeAstLatex,
  encodeAstRaw,
  encodeAstUnicode,
  polyDegree,
  polyDivMod,
  polyToAst,
  QFrac,
  qNorm,
  simplifyAst,
} from './m4_symbolic';
import {
  evalAstDecimal,
  evalAstExtendedTail,
  evalAstInterval,
  evalConstRationalNode,
  formatDecimalToPrecision,
  formatExactRational,
  getDecimalClass,
  getPiDecimal,
  getRationalExponentPair,
} from './m5_numerical';
import {
  certifyExactRealValue,
  evalAstInQuadraticField,
  parseQuadraticExactFormat,
  quadFieldToDecimal,
  quadFieldToExactFormat,
} from './exact_algebra';
import { classifyDisplayComplexity } from './display_complexity_filter';
import {
  certifyRationalSignOnInterval,
  isolateRootsOnBoundedInterval,
  IsolatedRoot,
  solvePolynomialRoots,
} from './m6_roots';
import {
  certifyRadicalSignOnInterval,
  computeIrrationalLimitAtInfinity,
  probeUncertainIntervalDiagnostics,
  rewritePerfectSquareRadicals,
  solveRadicalEliminantRoots,
} from './radical_algebra';
import {
  ASTNode,
  AsymptoteInfo,
  ConfidenceLevel,
  DomainBound,
  DomainInterval,
  ExactNumberFormat,
  FunctionZeroInterval,
  FunctionZeroPoint,
  FunctionZeroSolution,
  LimitResult,
  MathematicalDataModel,
  MonotonicityDirection,
  ParametricFamilyInfo,
  PeriodicityInfo,
  PipelineStepTrace,
  PointClassificationType,
  PrecisionLevel,
  SignInterval,
  SpecialPoint,
  StudyRangeConfig,
  ValidationStatusCode,
  VTFsLocale,
} from './types';

function makeExactFromDecimalIfSimple(dec: Decimal): ExactNumberFormat | undefined {
  if (!dec.isFinite()) return undefined;
  if (dec.isZero()) return { raw: '0', unicode: '0', latex: '0', isExact: true };
  return undefined;
}

function snapConvergedNearInteger(
  val: Decimal,
  prevVal: Decimal | null,
  Cls: typeof Decimal,
  tolExp = -12
): { value: Decimal; exact?: ExactNumberFormat } {
  if (!val.isFinite()) return { value: val };
  const k = val.round();
  if (k.abs().gte(1e15)) return { value: val };
  const dist = val.sub(k).abs();
  const effectiveExp = Math.min(tolExp, -12);
  const tol = Cls.pow(10, effectiveExp);
  const ultraZeroTol = Cls.pow(10, -24);
  const prevDist = prevVal ? prevVal.sub(k).abs() : null;
  const geometricDecay =
    !prevDist || dist.lte(ultraZeroTol) || (prevDist.gt(0) && dist.lte(prevDist.mul(0.2)));
  if (dist.lte(tol) && geometricDecay) {
    const kStr = k.toFixed(0);
    return {
      value: k,
      exact: {
        raw: kStr,
        unicode: kStr.replace(/-/g, '−'),
        latex: kStr,
        isExact: true,
      },
    };
  }
  return { value: val };
}

/**
 * Step 1 Integer Snapping: snaps floating-point/Decimal values strictly within tol (default 1e-12)
 * of an integer n ∈ ℤ back to the exact integer n so noise like 2.999999999999999046... becomes 3.
 */
function snapNearIntegerValue(
  val: Decimal,
  Cls: typeof Decimal,
  tolExp = -12
): { value: Decimal; exact: ExactNumberFormat } | null {
  if (!val.isFinite()) return null;
  const k = val.round();
  if (k.abs().gte(1e15)) return null;
  const tol = Cls.pow(10, tolExp);
  if (val.sub(k).abs().lt(tol)) {
    const kStr = k.toFixed(0);
    return {
      value: k,
      exact: {
        raw: kStr,
        unicode: kStr.replace(/-/g, '−'),
        latex: kStr,
        isExact: true,
      },
    };
  }
  return null;
}

/**
 * Evaluates simple exact pi multiples (e.g. "2*pi", "-pi/2", "3*pi/2", "pi") at full working precision
 * instead of truncated IEEE-754 float64.
 */
function evalExactPiMultipleDecimal(exact: ExactNumberFormat | undefined, Cls: typeof Decimal): Decimal | null {
  if (!exact || !exact.isExact) return null;
  const s = exact.raw.replace(/\s+/g, '');
  const m = /^([+-]?)(\d*)\*?pi(?:\/(\d+))?$/i.exec(s);
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const num = m[2] ? BigInt(m[2]) : 1n;
  const den = m[3] ? BigInt(m[3]) : 1n;
  if (den === 0n) return null;
  return getPiDecimal(Cls).mul((sign * num).toString()).div(den.toString());
}

function evalRationalPolyAtFrac(num: QFrac[], den: QFrac[], x: QFrac): QFrac | null {
  const evalP = (p: QFrac[]): QFrac => {
    let acc: QFrac = { num: 0n, den: 1n };
    for (let i = p.length - 1; i >= 0; i--) {
      acc = qNorm(acc.num * x.num * p[i].den + p[i].num * acc.den * x.den, acc.den * x.den * p[i].den);
    }
    return acc;
  };
  const dv = evalP(den);
  if (dv.num === 0n) return null;
  const nv = evalP(num);
  return qNorm(nv.num * dv.den, nv.den * dv.num);
}

function parseExactRationalFormatIfSimple(exact?: ExactNumberFormat): QFrac | null {
  if (!exact || !exact.isExact) return null;
  const m = /^(-?\d+)(?:\/(\d+))?$/.exec(exact.raw.trim());
  if (!m) return null;
  return qNorm(BigInt(m[1]), m[2] ? BigInt(m[2]) : 1n);
}

/**
 * M10 Limit Analyzer: computes exact rational limits or high-precision Decimal one-sided / infinity limits.
 */
function computeLimitAtInfinity(
  ast: ASTNode,
  side: 'neg' | 'pos',
  displayPrecision: PrecisionLevel
): LimitResult {
  const Cls = getDecimalClass(displayPrecision);
  const rf = astToRationalFunction(ast);
  if (rf) {
    const dNum = polyDegree(rf.num);
    const dDen = polyDegree(rf.den);
    if (dNum < dDen) {
      return {
        kind: 'finite',
        numeric: 0,
        decimalStr: '0',
        exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
        displayRaw: '0',
        displayUnicode: '0',
        displayLatex: '0',
        confidence: 'EXACT',
      };
    }
    if (dNum === dDen) {
      const cN = rf.num[dNum];
      const cD = rf.den[dDen];
      const ratio = qNorm(cN.num * cD.den, cN.den * cD.num);
      const ex = formatExactRational(ratio.num, ratio.den);
      const dec = new Cls(ratio.num.toString()).div(new Cls(ratio.den.toString()));
      return {
        kind: 'finite',
        numeric: dec.toNumber(),
        decimalStr: formatDecimalToPrecision(dec, displayPrecision),
        exact: ex,
        displayRaw: ex.raw,
        displayUnicode: ex.unicode,
        displayLatex: ex.latex,
        confidence: 'EXACT',
      };
    }
    // dNum > dDen -> ±infinity
    const diffDeg = dNum - dDen;
    const cN = rf.num[dNum];
    const cD = rf.den[dDen];
    const leadSign = (cN.num > 0n ? 1 : -1) * (cD.num > 0n ? 1 : -1);
    const xSign = side === 'neg' && diffDeg % 2 === 1 ? -1 : 1;
    const isPos = leadSign * xSign > 0;
    return {
      kind: isPos ? 'pos_inf' : 'neg_inf',
      numeric: isPos ? Infinity : -Infinity,
      displayRaw: isPos ? '+inf' : '-inf',
      displayUnicode: isPos ? '+∞' : '−∞',
      displayLatex: isPos ? '+\\infty' : '-\\infty',
      confidence: 'EXACT',
    };
  }

  // Exact algebraic limits for radical expressions (dividing by highest power of |x| / conjugate)
  const radLim = computeIrrationalLimitAtInfinity(ast, side, displayPrecision);
  if (radLim) return radLim;

  // General high-precision sequence probing at large |x|
  const sign = side === 'pos' ? 1 : -1;
  const xs = [100, 1000, 10000, 100000, 1000000, 1e8, 1e10, 1e12, 1e15].map((v) => new Cls(v * sign));
  const vals: Decimal[] = [];
  for (const xv of xs) {
    const r = evalAstDecimal(ast, xv, Cls);
    if (!r.ok || !r.value) {
      break;
    }
    vals.push(r.value);
  }

  if (vals.length === 0) {
    return {
      kind: 'dne',
      displayRaw: 'DNE',
      displayUnicode: '∄',
      displayLatex: '\\nexists',
      confidence: 'APPROXIMATE',
    };
  }

  if (vals.length >= 3) {
    const last = vals[vals.length - 1];
    const prev = vals[vals.length - 2];
    const prev2 = vals[vals.length - 3];

    const d1 = last.sub(prev);
    const d2 = prev.sub(prev2);
    const rapidShrinkConverge =
      d1.abs().lt(1e-5) && d2.abs().gt(0) && d1.abs().lte(d2.abs().mul(0.25));

    // Check convergence to finite asymptote
    if ((d1.abs().lt(1e-8) && d2.abs().lt(1e-6)) || rapidShrinkConverge) {
      const snapped = snapConvergedNearInteger(last, prev, Cls, -12);
      const str = snapped.exact
        ? snapped.exact.raw
        : formatDecimalToPrecision(snapped.value, Math.min(displayPrecision, 12) as PrecisionLevel);
      return {
        kind: 'finite',
        numeric: snapped.value.toNumber(),
        decimalStr: snapped.exact
          ? snapped.exact.raw
          : formatDecimalToPrecision(snapped.value, displayPrecision),
        exact: snapped.exact,
        displayRaw: str,
        displayUnicode: snapped.exact ? snapped.exact.unicode : str.replace(/-/g, '−'),
        displayLatex: snapped.exact ? snapped.exact.latex : str,
        confidence: snapped.exact ? 'CERTIFIED' : 'APPROXIMATE',
      };
    }

    // Check monotonic divergence (handles polynomial, exponential, radical sqrt(x), AND slow ln(x) + C!)
    const tailGrowingPos = vals.slice(-3).every((v, i, arr) => i === 0 || v.gt(arr[i - 1]));
    const tailGrowingNeg = vals.slice(-3).every((v, i, arr) => i === 0 || v.lt(arr[i - 1]));
    const nonDecayingStep = d2.abs().gt(0) && d1.abs().gte(d2.abs().mul(0.4)) && d1.abs().gt(0.05);

    if (tailGrowingPos && (last.gt(1e3) || nonDecayingStep)) {
      return {
        kind: 'pos_inf',
        numeric: Infinity,
        displayRaw: '+inf',
        displayUnicode: '+∞',
        displayLatex: '+\\infty',
        confidence: 'CERTIFIED',
      };
    }
    if (tailGrowingNeg && (last.lt(-1e3) || nonDecayingStep)) {
      return {
        kind: 'neg_inf',
        numeric: -Infinity,
        displayRaw: '-inf',
        displayUnicode: '−∞',
        displayLatex: '-\\infty',
        confidence: 'CERTIFIED',
      };
    }
  }

  return {
    kind: 'uncertain',
    displayRaw: '?',
    displayUnicode: '?',
    displayLatex: '?',
    confidence: 'INCOMPLETE',
  };
}

function computeLimitAtInfinityRobust(
  ast: ASTNode,
  side: 'neg' | 'pos',
  displayPrecision: PrecisionLevel
): LimitResult {
  const direct = computeLimitAtInfinity(ast, side, displayPrecision);
  if (direct.kind !== 'dne' && direct.kind !== 'uncertain') return direct;

  // Retry with gentler probes (15, 40, 80, 160, 320) for exp-like functions that overflow at large x
  const Cls = getDecimalClass(displayPrecision);
  const sign = side === 'pos' ? 1 : -1;
  const xs = [15, 40, 80, 160, 320].map((v) => new Cls(v * sign));
  const vals: Decimal[] = [];
  for (const xv of xs) {
    const r = evalAstDecimal(ast, xv, Cls);
    if (!r.ok || !r.value) break;
    vals.push(r.value);
  }
  if (vals.length >= 3) {
    const last = vals[vals.length - 1];
    const prev = vals[vals.length - 2];
    const prev2 = vals[vals.length - 3];
    if (last.sub(prev).abs().lt(1e-10)) {
      const snapped = snapConvergedNearInteger(last, prev, Cls, -12);
      const str = snapped.exact
        ? snapped.exact.raw
        : formatDecimalToPrecision(snapped.value, Math.min(displayPrecision, 12) as PrecisionLevel);
      return {
        kind: 'finite',
        numeric: snapped.value.toNumber(),
        decimalStr: snapped.exact
          ? snapped.exact.raw
          : formatDecimalToPrecision(snapped.value, displayPrecision),
        exact: snapped.exact,
        displayRaw: str,
        displayUnicode: snapped.exact ? snapped.exact.unicode : str.replace(/-/g, '−'),
        displayLatex: snapped.exact ? snapped.exact.latex : str,
        confidence: snapped.exact ? 'CERTIFIED' : 'APPROXIMATE',
      };
    }
    const d1 = last.sub(prev);
    const d2 = prev.sub(prev2);
    const tailGrowingPos = vals.slice(-3).every((v, i, arr) => i === 0 || v.gt(arr[i - 1]));
    const tailGrowingNeg = vals.slice(-3).every((v, i, arr) => i === 0 || v.lt(arr[i - 1]));
    const nonDecayingStep = d2.abs().gt(0) && d1.abs().gte(d2.abs().mul(0.4)) && d1.abs().gt(0.05);

    if (tailGrowingPos && (last.gt(1e3) || nonDecayingStep)) {
      return {
        kind: 'pos_inf',
        numeric: Infinity,
        displayRaw: '+inf',
        displayUnicode: '+∞',
        displayLatex: '+\\infty',
        confidence: 'CERTIFIED',
      };
    }
    if (tailGrowingNeg && (last.lt(-1e3) || nonDecayingStep)) {
      return {
        kind: 'neg_inf',
        numeric: -Infinity,
        displayRaw: '-inf',
        displayUnicode: '−∞',
        displayLatex: '-\\infty',
        confidence: 'CERTIFIED',
      };
    }
  }

  return direct;
}

function certifyExactPointValue(
  ast: ASTNode,
  rfOrig: ReturnType<typeof astToRationalFunction>,
  xExact: ExactNumberFormat | undefined,
  initialVal: Decimal,
  Cls: typeof Decimal,
  precision: PrecisionLevel,
  zeroSnapCondition = false
): { evalVal: Decimal; exactY?: ExactNumberFormat; exactYDec?: Decimal } {
  let evalVal = initialVal;
  const zeroSnapTol = Cls.pow(10, -(precision + 10));
  if (zeroSnapCondition && evalVal.abs().lte(zeroSnapTol)) {
    evalVal = new Cls(0);
  }

  let exactY: ExactNumberFormat | undefined;
  let exactYDec: Decimal | undefined;
  const hasHigherRad = (n: ASTNode): boolean => {
    if (n.type === 'unary') return n.fn === 'cbrt' || hasHigherRad(n.arg);
    if (n.type === 'nthroot') return n.n >= 3 || hasHigherRad(n.arg);
    if (n.type === 'binary') {
      if (n.op === '^') {
        const er = getRationalExponentPair(n.right);
        if (er && er.q >= 3) return true;
      }
      return hasHigherRad(n.left) || hasHigherRad(n.right);
    }
    return false;
  };
  const hasTrigOrPi = (n: ASTNode): boolean => {
    if (n.type === 'constant') return n.name === 'pi';
    if (n.type === 'unary') {
      if (
        n.fn === 'sin' || n.fn === 'cos' || n.fn === 'tan' || n.fn === 'cot' ||
        n.fn === 'sec' || n.fn === 'csc' || n.fn === 'asin' || n.fn === 'acos' || n.fn === 'atan'
      ) return true;
      return hasTrigOrPi(n.arg);
    }
    if (n.type === 'nthroot') return hasTrigOrPi(n.arg);
    if (n.type === 'binary') return hasTrigOrPi(n.left) || hasTrigOrPi(n.right);
    return false;
  };

  // 1. Exact rational f(p/q) for rational functions
  const xRat = parseExactRationalFormatIfSimple(xExact);
  if (rfOrig && xRat) {
    const yRat = evalRationalPolyAtFrac(rfOrig.num, rfOrig.den, xRat);
    if (yRat) {
      exactY = formatExactRational(yRat.num, yRat.den);
      exactYDec = new Cls(yRat.num.toString()).div(new Cls(yRat.den.toString()));
      evalVal = exactYDec;
    }
  }

  // 2. Exact quadratic field Q[sqrt(d)] evaluation
  if (!exactY && xExact) {
    const xQuad = parseQuadraticExactFormat(xExact);
    if (xQuad) {
      const yQuad = evalAstInQuadraticField(ast, xQuad);
      if (yQuad) {
        exactY = quadFieldToExactFormat(yQuad);
        exactYDec = quadFieldToDecimal(yQuad, Cls);
        evalVal = exactYDec;
      }
    }
  }

  // 3. Zero, exact integer, or Step-1 integer snapping (|v - n| < 1e-12)
  if (!exactY) {
    if (evalVal.isZero()) {
      exactY = { raw: '0', unicode: '0', latex: '0', isExact: true };
      exactYDec = new Cls(0);
    } else if (evalVal.isInteger() && evalVal.abs().lt(1e15)) {
      const kStr = evalVal.toFixed(0);
      exactY = { raw: kStr, unicode: kStr.replace(/-/g, '−'), latex: kStr, isExact: true };
      exactYDec = evalVal;
    } else {
      const snappedInt = snapNearIntegerValue(evalVal, Cls, -12);
      if (snappedInt) {
        exactY = snappedInt.exact;
        exactYDec = snappedInt.value;
        evalVal = snappedInt.value;
      }
    }
  }

  const hasExpOrLog = (n: ASTNode): boolean => {
    if (n.type === 'constant') return n.name === 'e';
    if (n.type === 'unary') {
      if (n.fn === 'exp' || n.fn === 'ln' || n.fn === 'log10' || n.fn === 'log2') return true;
      return hasExpOrLog(n.arg);
    }
    if (n.type === 'nthroot') return hasExpOrLog(n.arg);
    if (n.type === 'binary') {
      if (n.op === '^' && n.right.type !== 'number') return true;
      return hasExpOrLog(n.left) || hasExpOrLog(n.right);
    }
    return false;
  };

  // 4. Certified exact rational, quadratic radical, two-radical, e/ln constant, or pi+algebraic formula
  if (!exactY && !hasHigherRad(ast)) {
    const certY = certifyExactRealValue(evalVal, Cls, precision, {
      allowPi: hasTrigOrPi(ast) || Boolean(xExact && /pi|arc/i.test(xExact.raw)),
      allowTwoRadicals: true,
      allowE: hasExpOrLog(ast) || Boolean(xExact && /\be\b|ln|exp/i.test(xExact.raw)),
    });
    if (certY) {
      exactY = certY.exact;
      exactYDec = certY.dec;
      evalVal = certY.dec;
    }
  }

  return { evalVal, exactY, exactYDec };
}

function computeOneSidedLimit(
  ast: ASTNode,
  x0: Decimal,
  side: 'left' | 'right',
  displayPrecision: PrecisionLevel,
  xExact?: ExactNumberFormat
): LimitResult {
  const Cls = getDecimalClass(displayPrecision);
  const dir = side === 'left' ? -1 : 1;
  const deltas = [1e-3, 1e-5, 1e-7, 1e-9, 1e-11, 1e-13, 1e-15].map((d) => new Cls(d).mul(dir));
  const rawVals: Decimal[] = [];

  for (const d of deltas) {
    const r = evalAstDecimal(ast, x0.add(d), Cls);
    if (!r.ok || !r.value) {
      break;
    }
    rawVals.push(r.value);
  }

  // Filter out trailing sign flips caused by precision cancellation at ultra-small deltas
  const vals: Decimal[] = [];
  if (rawVals.length > 0) {
    const firstSign = rawVals[0].isNegative() ? -1 : rawVals[0].isZero() ? 0 : 1;
    for (const v of rawVals) {
      const s = v.isNegative() ? -1 : v.isZero() ? 0 : 1;
      if (s === firstSign || s === 0) {
        vals.push(v);
      } else {
        break;
      }
    }
  }

  // Direct continuity check when x0 lies in f's natural domain (e.g. open study boundary (a, b) or (2, +∞)):
  // if f(x0) exists cleanly and probes converge smoothly toward f(x0), certify exact f(x0) as the one-sided limit!
  const f0Eval = evalAstDecimal(ast, x0, Cls, -(displayPrecision + 3));
  if (f0Eval.ok && f0Eval.value && f0Eval.value.isFinite() && vals.length >= 2) {
    const f0 = f0Eval.value;
    const dLast = vals[vals.length - 1].sub(f0).abs();
    const dPrev = vals[vals.length - 2].sub(f0).abs();
    const approachesF0 =
      dLast.lte(1e-3) && (dLast.lte(dPrev) || dLast.lte(Cls.pow(10, -(Math.min(displayPrecision, 25) - 6))));
    if (approachesF0) {
      const rfOrig = astToRationalFunction(ast);
      const { evalVal, exactY, exactYDec } = certifyExactPointValue(
        ast,
        rfOrig,
        xExact,
        f0,
        Cls,
        displayPrecision,
        Boolean(xExact)
      );
      const s = formatDecimalToPrecision(exactYDec ?? evalVal, displayPrecision);
      return {
        kind: 'finite',
        numeric: evalVal.toNumber(),
        decimalStr: s,
        exact: exactY,
        displayRaw: exactY ? exactY.raw : s,
        displayUnicode: exactY ? exactY.unicode : s.replace(/-/g, '−'),
        displayLatex: exactY ? exactY.latex : s,
        confidence: exactY ? 'EXACT' : 'CERTIFIED',
      };
    }
  }

  if (vals.length >= 3) {
    const last = vals[vals.length - 1];
    const prev = vals[vals.length - 2];
    const prev2 = vals[vals.length - 3];

    // Check blow-up to ±infinity (both rapid 1/(x-a)^k AND logarithmic ln|x-a| + C!)
    const absGrowing = vals.slice(-3).every((v, i, arr) => i === 0 || v.abs().gt(arr[i - 1].abs().mul(2.5)));
    const tailGrowingPos = vals.slice(-3).every((v, i, arr) => i === 0 || v.gt(arr[i - 1]));
    const tailGrowingNeg = vals.slice(-3).every((v, i, arr) => i === 0 || v.lt(arr[i - 1]));
    const d1 = last.sub(prev);
    const d2 = prev.sub(prev2);
    const sustainedDivergence = d2.abs().gt(0) && d1.abs().gte(d2.abs().mul(0.3)) && d1.abs().gt(0.01);

    if ((absGrowing && last.abs().gt(1e4)) || (tailGrowingPos && sustainedDivergence) || (tailGrowingNeg && sustainedDivergence)) {
      const isPos = tailGrowingPos || (!tailGrowingNeg && last.gt(0));
      return {
        kind: isPos ? 'pos_inf' : 'neg_inf',
        numeric: isPos ? Infinity : -Infinity,
        displayRaw: isPos ? '+inf' : '-inf',
        displayUnicode: isPos ? '+∞' : '−∞',
        displayLatex: isPos ? '+\\infty' : '-\\infty',
        confidence: 'CERTIFIED',
      };
    }

    // Check convergence to finite limit (e.g. removable discontinuity (x^2-1)/(x-1) at x=1 -> 2)
    if (last.sub(prev).abs().lt(1e-7)) {
      const rf = astToRationalFunction(ast);
      if (rf) {
        const g = polyGcdHelper(rf.num, rf.den);
        const simpNum = g.length > 1 ? polyDivMod(rf.num, g).quotient : rf.num;
        const simpDen = g.length > 1 ? polyDivMod(rf.den, g).quotient : rf.den;
        const xRat = parseExactRationalFormatIfSimple(xExact);
        if (xRat) {
          const yRat = evalRationalPolyAtFrac(simpNum, simpDen, xRat);
          if (yRat) {
            const ex = formatExactRational(yRat.num, yRat.den);
            const dec = new Cls(yRat.num.toString()).div(new Cls(yRat.den.toString()));
            return {
              kind: 'finite',
              numeric: dec.toNumber(),
              decimalStr: formatDecimalToPrecision(dec, displayPrecision),
              exact: ex,
              displayRaw: ex.raw,
              displayUnicode: ex.unicode,
              displayLatex: ex.latex,
              confidence: 'EXACT',
            };
          }
        }
        const evalSimp = evalAstDecimal(
          { type: 'binary', op: '/', left: polyToAst(simpNum), right: polyToAst(simpDen) },
          x0,
          Cls
        );
        if (evalSimp.ok && evalSimp.value) {
          const s = formatDecimalToPrecision(evalSimp.value, displayPrecision);
          return {
            kind: 'finite',
            numeric: evalSimp.value.toNumber(),
            decimalStr: s,
            displayRaw: s,
            displayUnicode: s.replace(/-/g, '−'),
            displayLatex: s,
            confidence: 'CERTIFIED',
          };
        }
      }

      const snapped = snapConvergedNearInteger(last, prev, Cls, -12);
      const s = snapped.exact
        ? snapped.exact.raw
        : formatDecimalToPrecision(snapped.value, displayPrecision);
      return {
        kind: 'finite',
        numeric: snapped.value.toNumber(),
        decimalStr: s,
        exact: snapped.exact,
        displayRaw: s,
        displayUnicode: snapped.exact ? snapped.exact.unicode : s.replace(/-/g, '−'),
        displayLatex: snapped.exact ? snapped.exact.latex : s,
        confidence: snapped.exact ? 'CERTIFIED' : 'APPROXIMATE',
      };
    }
  }

  return {
    kind: 'uncertain',
    displayRaw: '?',
    displayUnicode: '?',
    displayLatex: '?',
    confidence: 'INCOMPLETE',
  };
}

import { polyGcd as polyGcdHelper } from './m4_symbolic';

// ============================================================
// M8 SIGN ANALYZER (Cauchy + Sturm, Factor Stripping, Dominance, & Mean-Value IA)
// ============================================================

function numLitNode(n: number): ASTNode {
  return {
    type: 'number',
    value: n,
    raw: String(n),
    rational: Number.isInteger(n) ? { num: BigInt(n), den: 1n } : undefined,
  };
}

function splitSumTermsSigned(node: ASTNode): Array<{ sign: 1 | -1; node: ASTNode }> {
  if (node.type === 'binary' && node.op === '+') {
    return [...splitSumTermsSigned(node.left), ...splitSumTermsSigned(node.right)];
  }
  if (node.type === 'binary' && node.op === '-') {
    return [
      ...splitSumTermsSigned(node.left),
      ...splitSumTermsSigned(node.right).map((t) => ({ sign: (t.sign === 1 ? -1 : 1) as 1 | -1, node: t.node })),
    ];
  }
  if (node.type === 'unary' && node.fn === 'neg') {
    return splitSumTermsSigned(node.arg).map((t) => ({ sign: (t.sign === 1 ? -1 : 1) as 1 | -1, node: t.node }));
  }
  return [{ sign: 1, node }];
}

function rebuildFromSumTerms(terms: Array<{ sign: 1 | -1; node: ASTNode }>): ASTNode {
  if (terms.length === 0) return numLitNode(0);
  const makeSigned = (t: { sign: 1 | -1; node: ASTNode }): ASTNode =>
    t.sign === 1 ? t.node : { type: 'unary', fn: 'neg', arg: t.node };
  let acc = makeSigned(terms[0]);
  for (let i = 1; i < terms.length; i++) {
    const t = terms[i];
    acc =
      t.sign === 1
        ? { type: 'binary', op: '+', left: acc, right: t.node }
        : { type: 'binary', op: '-', left: acc, right: t.node };
  }
  return simplifyAst(acc);
}

function extractProdExpFactors(node: ASTNode): { expArgs: ASTNode[]; rest: ASTNode } {
  if (node.type === 'unary' && node.fn === 'exp') {
    return { expArgs: [node.arg], rest: numLitNode(1) };
  }
  if (node.type === 'binary' && node.op === '*') {
    const l = extractProdExpFactors(node.left);
    const r = extractProdExpFactors(node.right);
    return {
      expArgs: [...l.expArgs, ...r.expArgs],
      rest: simplifyAst({ type: 'binary', op: '*', left: l.rest, right: r.rest }),
    };
  }
  if (node.type === 'binary' && node.op === '/') {
    const l = extractProdExpFactors(node.left);
    return {
      expArgs: l.expArgs,
      rest: simplifyAst({ type: 'binary', op: '/', left: l.rest, right: node.right }),
    };
  }
  return { expArgs: [], rest: node };
}

function isAstAlwaysRealDefined(n: ASTNode): boolean {
  if (n.type === 'number' || n.type === 'constant' || n.type === 'variable') return true;
  if (n.type === 'unary') {
    if (['ln', 'log10', 'log2', 'sqrt', 'tan', 'cot', 'sec', 'csc', 'asin', 'acos'].includes(n.fn)) {
      return false;
    }
    return isAstAlwaysRealDefined(n.arg);
  }
  if (n.type === 'nthroot') return n.n % 2 === 1 && isAstAlwaysRealDefined(n.arg);
  if (n.type === 'binary') {
    if (n.op === '/') {
      const r = evalConstRationalNode(n.right);
      return Boolean(r && r.p !== 0n && isAstAlwaysRealDefined(n.left));
    }
    if (n.op === '^') {
      const r = evalConstRationalNode(n.right);
      return Boolean(r && r.q === 1n && r.p >= 0n && isAstAlwaysRealDefined(n.left));
    }
    return isAstAlwaysRealDefined(n.left) && isAstAlwaysRealDefined(n.right);
  }
  return false;
}

/**
 * Removes strictly positive common exponential factors exp(E) > 0 from sums and products,
 * when E is everywhere real-defined (e.g. polynomial exponent).
 */
function stripPositiveExpFactors(node: ASTNode): ASTNode {
  const sTerms = splitSumTermsSigned(node);
  if (sTerms.length === 0) return node;
  const decomposed = sTerms.map((t) => ({ sign: t.sign, ...extractProdExpFactors(t.node) }));
  if (decomposed.some((d) => d.expArgs.length === 0)) return node;

  const firstArgs = decomposed[0].expArgs;
  const keptFirstArgs: ASTNode[] = [];
  const commonIndices = decomposed.map((d) => d.expArgs.map(() => false));

  for (let i = 0; i < firstArgs.length; i++) {
    const cand = firstArgs[i];
    if (!isAstAlwaysRealDefined(cand)) {
      keptFirstArgs.push(cand);
      continue;
    }
    const matchedIdx: number[] = [i];
    let allHave = true;
    for (let k = 1; k < decomposed.length; k++) {
      const found = decomposed[k].expArgs.findIndex((a, j) => !commonIndices[k][j] && astEqual(a, cand));
      if (found === -1) {
        allHave = false;
        break;
      }
      matchedIdx.push(found);
    }
    if (allHave) {
      for (let k = 0; k < decomposed.length; k++) {
        commonIndices[k][matchedIdx[k]] = true;
      }
    } else {
      keptFirstArgs.push(cand);
    }
  }

  const rebuilt = decomposed.map((d, k) => {
    let cur = d.rest;
    for (let j = 0; j < d.expArgs.length; j++) {
      if (!commonIndices[k][j]) {
        cur = { type: 'binary', op: '*', left: cur, right: { type: 'unary', fn: 'exp', arg: d.expArgs[j] } };
      }
    }
    return { sign: d.sign, node: simplifyAst(cur) };
  });
  return rebuildFromSumTerms(rebuilt);
}

/**
 * Simplifies |u| and u/|u| when u has a provably strict uniform sign on the interval.
 */
function resolveAbsOnInterval(
  node: ASTNode,
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal
): ASTNode {
  const resolveSignOfU = (u: ASTNode): 1 | -1 | 0 => {
    const rfU = astToRationalFunction(u);
    if (rfU) {
      const cert = certifyRationalSignOnInterval(rfU.num, rfU.den, loDec, hiDec, isLeftInf, isRightInf, Cls);
      if (cert.certified && (cert.sign === '+' || cert.sign === '-')) {
        return cert.sign === '+' ? 1 : -1;
      }
      return 0;
    }
    if (!isLeftInf && !isRightInf) {
      const w = hiDec.sub(loDec);
      const pad = Decimal.min(w.mul(1e-4), new Cls(1e-8));
      const a = loDec.add(pad);
      const b = hiDec.sub(pad);
      if (a.lt(b)) {
        const iv = evalAstInterval(u, a, b, Cls);
        if (iv.defined && !iv.possiblyUndefined) {
          if (iv.lo.gt(0)) return 1;
          if (iv.hi.lt(0)) return -1;
        }
      }
    }
    return 0;
  };

  const flattenProd = (expr: ASTNode): { sign: 1 | -1; factors: ASTNode[] } => {
    if (expr.type === 'unary' && expr.fn === 'neg') {
      const inner = flattenProd(expr.arg);
      return { sign: inner.sign === 1 ? -1 : 1, factors: inner.factors };
    }
    if (expr.type === 'binary' && expr.op === '*') {
      const l = flattenProd(expr.left);
      const r = flattenProd(expr.right);
      return { sign: (l.sign * r.sign) as 1 | -1, factors: [...l.factors, ...r.factors] };
    }
    return { sign: 1, factors: [expr] };
  };

  const rebuildProd = (sign: 1 | -1, factors: ASTNode[]): ASTNode => {
    const core =
      factors.length === 0
        ? numLitNode(1)
        : factors.reduce((acc, cur) => ({ type: 'binary', op: '*', left: acc, right: cur }));
    return sign === -1 ? { type: 'unary', fn: 'neg', arg: core } : core;
  };

  const walk = (n: ASTNode): ASTNode => {
    if (n.type === 'unary') {
      const arg = walk(n.arg);
      if (n.fn === 'abs') {
        const s = resolveSignOfU(arg);
        if (s === 1) return arg;
        if (s === -1) return simplifyAst({ type: 'unary', fn: 'neg', arg });
      }
      return { ...n, arg };
    }
    if (n.type === 'nthroot') return { ...n, arg: walk(n.arg) };
    if (n.type === 'binary') {
      const left = walk(n.left);
      const right = walk(n.right);
      if (n.op === '/') {
        if (astEqual(left, right) && resolveSignOfU(left) !== 0) {
          return numLitNode(1);
        }
        const lp = flattenProd(left);
        const rp = flattenProd(right);
        const usedR = new Array(rp.factors.length).fill(false);
        const keptL: ASTNode[] = [];
        let changed = false;
        let flipSign = 1;
        for (const lf of lp.factors) {
          let matchSign = 1;
          let matchIdx = rp.factors.findIndex((rf, idx) => !usedR[idx] && astEqual(lf, rf));
          if (matchIdx === -1) {
            const negLf = simplifyAst({ type: 'unary', fn: 'neg', arg: lf });
            matchIdx = rp.factors.findIndex((rf, idx) => !usedR[idx] && astEqual(negLf, rf));
            if (matchIdx !== -1) matchSign = -1;
          }
          if (matchIdx !== -1 && resolveSignOfU(lf) !== 0) {
            usedR[matchIdx] = true;
            changed = true;
            flipSign *= matchSign;
          } else {
            keptL.push(lf);
          }
        }
        if (changed) {
          const keptR = rp.factors.filter((_, idx) => !usedR[idx]);
          const netSign = (lp.sign * rp.sign * flipSign) as 1 | -1;
          const nextNum = rebuildProd(netSign, keptL);
          const nextDen = rebuildProd(1, keptR);
          return simplifyAst({ type: 'binary', op: '/', left: nextNum, right: nextDen });
        }
      }
      return simplifyAst({ ...n, left, right });
    }
    return n;
  };

  return walk(rewritePerfectSquareRadicals(node));
}

/**
 * Checks if a node has a provably strict uniform sign on a ray or unbounded interval
 * via structural bounds (A/sqrt(A^2+C), positive polynomials/rationals, sum of same-sign terms, dominance).
 */
function certifyAstExtendedBounds(
  node: ASTNode,
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal
): { lo: number; hi: number; strictLo: boolean; strictHi: boolean; bounded: boolean } | null {
  // Constant check FIRST so constants return exact tight [v, v] instead of (0, +Inf)
  const cRat = evalConstRationalNode(node);
  if (cRat) {
    const v = Number(cRat.p) / Number(cRat.q);
    return { lo: v, hi: v, strictLo: false, strictHi: false, bounded: true };
  }

  // Check if entire AST is rational -> Cauchy + Sturm certification!
  const rf = astToRationalFunction(node);
  if (rf) {
    if (rf.num.length <= 1 && rf.den.length === 1) {
      const v =
        (Number(rf.num[0]?.num ?? 0n) / Number(rf.num[0]?.den ?? 1n)) /
        (Number(rf.den[0].num) / Number(rf.den[0].den));
      return { lo: v, hi: v, strictLo: false, strictHi: false, bounded: true };
    }
    const cert = certifyRationalSignOnInterval(rf.num, rf.den, loDec, hiDec, isLeftInf, isRightInf, Cls);
    if (cert.certified) {
      if (cert.sign === '+') return { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false };
      if (cert.sign === '-') return { lo: -Infinity, hi: 0, strictLo: true, strictHi: true, bounded: false };
      if (cert.sign === '0') return { lo: 0, hi: 0, strictLo: false, strictHi: false, bounded: true };
    }
  }

  // Consult generalized extended-tail interval arithmetic on rays/ℝ for direct sign bounds (e.g. exp(x)-2, 2x-2sin(2x))
  const tailIv = evalAstExtendedTail(
    node,
    isLeftInf && isRightInf ? null : isLeftInf ? hiDec : loDec,
    isLeftInf && isRightInf ? 'all_real' : isRightInf ? 'pos_inf' : 'neg_inf',
    Cls
  );
  if (tailIv.defined && !tailIv.possiblyUndefined) {
    const loNum = tailIv.lo === '-Inf' ? -Infinity : tailIv.lo === '+Inf' ? Infinity : tailIv.lo.toNumber();
    const hiNum = tailIv.hi === '-Inf' ? -Infinity : tailIv.hi === '+Inf' ? Infinity : tailIv.hi.toNumber();
    if (loNum > 0 || hiNum < 0) {
      return {
        lo: loNum,
        hi: hiNum,
        strictLo: loNum === 0 ? false : false,
        strictHi: false,
        bounded: Number.isFinite(loNum) && Number.isFinite(hiNum),
      };
    }
  }

  // Helper to extract constant factor from scalar*expr: e.g. 2*sqrt(u) -> { k: 2, core: sqrt(u) }
  const splitScalarFactor = (expr: ASTNode): { k: QFrac; core: ASTNode } => {
    const r = evalConstRationalNode(expr);
    if (r) return { k: { num: r.p, den: r.q }, core: numLitNode(1) };
    if (expr.type === 'unary' && expr.fn === 'neg') {
      const inner = splitScalarFactor(expr.arg);
      return { k: { num: -inner.k.num, den: inner.k.den }, core: inner.core };
    }
    if (expr.type === 'binary' && expr.op === '*') {
      const lr = evalConstRationalNode(expr.left);
      if (lr) {
        const rr = splitScalarFactor(expr.right);
        return { k: qNorm(lr.p * rr.k.num, lr.q * rr.k.den), core: rr.core };
      }
      const rr = evalConstRationalNode(expr.right);
      if (rr) {
        const ll = splitScalarFactor(expr.left);
        return { k: qNorm(rr.p * ll.k.num, rr.q * ll.k.den), core: ll.core };
      }
    }
    return { k: { num: 1n, den: 1n }, core: expr };
  };

  // Structural bounded radical form: (k * P) / (c * sqrt(a * P^2 + C)) or general signed N / D
  if (node.type === 'binary' && node.op === '/') {
    const { k: denK, core: denCore } = splitScalarFactor(node.right);
    if (denK.num !== 0n && denCore.type === 'unary' && denCore.fn === 'sqrt') {
      const numRf = astToRationalFunction(node.left);
      const innerRf = astToRationalFunction(denCore.arg);
      if (numRf && innerRf && innerRf.den.length === 1 && numRf.den.length === 1 && numRf.num.length >= 2) {
        // Scaled numerator P_eff(x) = (1/denK) * num(x)
        const invDenK: QFrac = { num: denK.den, den: denK.num };
        const scaledNum = numRf.num.map((c) => qNorm(c.num * invDenK.num, c.den * invDenK.den));
        const p2Deg = (scaledNum.length - 1) * 2;
        const innerDeg = innerRf.num.length - 1;
        if (innerDeg === p2Deg && innerDeg >= 2) {
          const leadNum = Number(scaledNum[scaledNum.length - 1].num) / Number(scaledNum[scaledNum.length - 1].den);
          const leadIn = Number(innerRf.num[innerDeg].num) / Number(innerRf.num[innerDeg].den);
          const denScalar = Number(numRf.den[0].num) / Number(numRf.den[0].den);
          const inDenScalar = Number(innerRf.den[0].num) / Number(innerRf.den[0].den);
          const aCoeff = (leadIn / inDenScalar) / ((leadNum / denScalar) ** 2);
          if (aCoeff > 0 && Number.isFinite(aCoeff) && scaledNum.length === 2 && innerRf.num.length === 3) {
            const p1 = Number(scaledNum[1].num) / Number(scaledNum[1].den) / denScalar;
            const p0 = Number(scaledNum[0].num) / Number(scaledNum[0].den) / denScalar;
            const q1 = Number(innerRf.num[1].num) / Number(innerRf.num[1].den) / inDenScalar;
            const q0 = Number(innerRf.num[0].num) / Number(innerRf.num[0].den) / inDenScalar;
            const discConst = q0 - aCoeff * p0 * p0;
            const linDiff = Math.abs(q1 - 2 * aCoeff * p1 * p0);
            if (linDiff < 1e-12 && discConst > 1e-12) {
              const bound = 1 / Math.sqrt(aCoeff);
              const certN = certifyRationalSignOnInterval(numRf.num, numRf.den, loDec, hiDec, isLeftInf, isRightInf, Cls);
              const certD = certifyRationalSignOnInterval(innerRf.num, innerRf.den, loDec, hiDec, isLeftInf, isRightInf, Cls);
              if (certD.certified && certD.sign === '+' && certN.certified && (certN.sign === '+' || certN.sign === '-')) {
                const kNeg = (denK.num > 0n) !== (denK.den > 0n);
                const finalPos = kNeg ? certN.sign === '-' : certN.sign === '+';
                return finalPos
                  ? { lo: 0, hi: bound, strictLo: true, strictHi: true, bounded: true }
                  : { lo: -bound, hi: 0, strictLo: true, strictHi: true, bounded: true };
              }
              return { lo: -bound, hi: bound, strictLo: true, strictHi: true, bounded: true };
            }
          }
        }
      }

      // General positive ratio N / (denK * sqrt(D)) where N has certified sign and D > 0
      if (numRf && innerRf) {
        const certN = certifyRationalSignOnInterval(numRf.num, numRf.den, loDec, hiDec, isLeftInf, isRightInf, Cls);
        const certD = certifyRationalSignOnInterval(innerRf.num, innerRf.den, loDec, hiDec, isLeftInf, isRightInf, Cls);
        if (certD.certified && certD.sign === '+' && certN.certified && (certN.sign === '+' || certN.sign === '-')) {
          const kNeg = (denK.num > 0n) !== (denK.den > 0n);
          const finalPos = kNeg ? certN.sign === '-' : certN.sign === '+';
          return finalPos
            ? { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false }
            : { lo: -Infinity, hi: 0, strictLo: true, strictHi: true, bounded: false };
        }
      }
    }

    // General quotient A / B when both A and B have strict nonzero certified signs
    const lb = certifyAstExtendedBounds(node.left, loDec, hiDec, isLeftInf, isRightInf, Cls);
    const rb = certifyAstExtendedBounds(node.right, loDec, hiDec, isLeftInf, isRightInf, Cls);
    if (lb && rb) {
      const lSign = lb.lo > 0 || (lb.lo === 0 && lb.strictLo) ? 1 : lb.hi < 0 || (lb.hi === 0 && lb.strictHi) ? -1 : 0;
      const rSign = rb.lo > 0 || (rb.lo === 0 && rb.strictLo) ? 1 : rb.hi < 0 || (rb.hi === 0 && rb.strictHi) ? -1 : 0;
      if (lSign !== 0 && rSign !== 0) {
        return lSign * rSign > 0
          ? { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false }
          : { lo: -Infinity, hi: 0, strictLo: true, strictHi: true, bounded: false };
      }
    }
  }

  // Power base^(p/q) when base has strict nonzero certified sign (covers (x^2-1)^(-2/3) > 0, etc.)
  if (node.type === 'binary' && node.op === '^') {
    const ratExp = getRationalExponentPair(node.right);
    if (ratExp && ratExp.q > 0) {
      const baseB = certifyAstExtendedBounds(node.left, loDec, hiDec, isLeftInf, isRightInf, Cls);
      if (baseB) {
        const bSign =
          baseB.lo > 0 || (baseB.lo === 0 && baseB.strictLo)
            ? 1
            : baseB.hi < 0 || (baseB.hi === 0 && baseB.strictHi)
              ? -1
              : 0;
        if (bSign > 0) {
          return { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false };
        }
        if (bSign < 0 && ratExp.q % 2 === 1) {
          const isEvenNum = Math.abs(ratExp.p) % 2 === 0;
          return isEvenNum
            ? { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false }
            : { lo: -Infinity, hi: 0, strictLo: true, strictHi: true, bounded: false };
        }
      }
    }
  }

  // Unary bounded trig / atan & exp / sqrt / cbrt
  if (node.type === 'unary') {
    if (node.fn === 'sin' || node.fn === 'cos') {
      return { lo: -1, hi: 1, strictLo: false, strictHi: false, bounded: true };
    }
    if (node.fn === 'atan') {
      return { lo: -Math.PI / 2, hi: Math.PI / 2, strictLo: true, strictHi: true, bounded: true };
    }
    if (node.fn === 'exp' && isAstAlwaysRealDefined(node.arg)) {
      return { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false };
    }
    if (node.fn === 'sqrt') {
      const argB = certifyAstExtendedBounds(node.arg, loDec, hiDec, isLeftInf, isRightInf, Cls);
      if (argB && (argB.lo > 0 || (argB.lo === 0 && argB.strictLo))) {
        return { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false };
      }
    }
    if (node.fn === 'neg') {
      const inner = certifyAstExtendedBounds(node.arg, loDec, hiDec, isLeftInf, isRightInf, Cls);
      if (!inner) return null;
      return { lo: -inner.hi, hi: -inner.lo, strictLo: inner.strictHi, strictHi: inner.strictLo, bounded: inner.bounded };
    }
  }

  // Product with constant scalar c * U or product of strictly signed terms
  if (node.type === 'binary' && node.op === '*') {
    const lc = evalConstRationalNode(node.left);
    const rc = evalConstRationalNode(node.right);
    if (lc) {
      const v = Number(lc.p) / Number(lc.q);
      const rb = certifyAstExtendedBounds(node.right, loDec, hiDec, isLeftInf, isRightInf, Cls);
      if (rb) {
        if (v >= 0) return { lo: v * rb.lo, hi: v * rb.hi, strictLo: rb.strictLo, strictHi: rb.strictHi, bounded: rb.bounded };
        return { lo: v * rb.hi, hi: v * rb.lo, strictLo: rb.strictHi, strictHi: rb.strictLo, bounded: rb.bounded };
      }
    }
    if (rc) {
      const v = Number(rc.p) / Number(rc.q);
      const lb = certifyAstExtendedBounds(node.left, loDec, hiDec, isLeftInf, isRightInf, Cls);
      if (lb) {
        if (v >= 0) return { lo: v * lb.lo, hi: v * lb.hi, strictLo: lb.strictLo, strictHi: lb.strictHi, bounded: lb.bounded };
        return { lo: v * lb.hi, hi: v * lb.lo, strictLo: lb.strictHi, strictHi: lb.strictLo, bounded: lb.bounded };
      }
    }
    const lb = certifyAstExtendedBounds(node.left, loDec, hiDec, isLeftInf, isRightInf, Cls);
    const rb = certifyAstExtendedBounds(node.right, loDec, hiDec, isLeftInf, isRightInf, Cls);
    if (lb && rb) {
      const lSign = lb.lo > 0 || (lb.lo === 0 && lb.strictLo) ? 1 : lb.hi < 0 || (lb.hi === 0 && lb.strictHi) ? -1 : 0;
      const rSign = rb.lo > 0 || (rb.lo === 0 && rb.strictLo) ? 1 : rb.hi < 0 || (rb.hi === 0 && rb.strictHi) ? -1 : 0;
      if (lSign !== 0 && rSign !== 0) {
        return lSign * rSign > 0
          ? { lo: 0, hi: Infinity, strictLo: true, strictHi: true, bounded: false }
          : { lo: -Infinity, hi: 0, strictLo: true, strictHi: true, bounded: false };
      }
    }
  }

  // Sum / difference of terms
  if (node.type === 'binary' && (node.op === '+' || node.op === '-')) {
    const lb = certifyAstExtendedBounds(node.left, loDec, hiDec, isLeftInf, isRightInf, Cls);
    const rbRaw = certifyAstExtendedBounds(node.right, loDec, hiDec, isLeftInf, isRightInf, Cls);
    if (lb && rbRaw) {
      const rb =
        node.op === '-'
          ? { lo: -rbRaw.hi, hi: -rbRaw.lo, strictLo: rbRaw.strictHi, strictHi: rbRaw.strictLo, bounded: rbRaw.bounded }
          : rbRaw;
      // Check valid interval sum (never Infinity + (-Infinity))
      if (
        (lb.lo === -Infinity && rb.hi === Infinity && lb.hi === Infinity && rb.lo === -Infinity) ||
        (lb.lo === -Infinity && rb.lo === Infinity) ||
        (lb.hi === Infinity && rb.hi === -Infinity)
      ) {
        return null;
      }
      const lo = lb.lo === -Infinity || rb.lo === -Infinity ? -Infinity : lb.lo + rb.lo;
      const hi = lb.hi === Infinity || rb.hi === Infinity ? Infinity : lb.hi + rb.hi;
      if (!Number.isNaN(lo) && !Number.isNaN(hi)) {
        return {
          lo,
          hi,
          strictLo: lb.strictLo || rb.strictLo,
          strictHi: lb.strictHi || rb.strictHi,
          bounded: lb.bounded && rb.bounded,
        };
      }
    }
  }

  return null;
}

function analyzeIntervalSign(
  derivAst: ASTNode,
  secondDerivAst: ASTNode | null,
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal,
  locale: VTFsLocale = 'vi'
): { sign: '+' | '-' | '0' | 'undefined' | 'uncertain'; certified: boolean; note: string } {
  const isEn = locale === 'en';

  // Step 1: Simplify |u| -> ±u when u has constant strict sign on interval, and strip exp(...) > 0 factors!
  const absResolved = resolveAbsOnInterval(derivAst, loDec, hiDec, isLeftInf, isRightInf, Cls);
  const workAst = stripPositiveExpFactors(absResolved);
  const workSecondDeriv = secondDerivAst
    ? resolveAbsOnInterval(secondDerivAst, loDec, hiDec, isLeftInf, isRightInf, Cls)
    : null;

  // Step 2: Exact rational Cauchy + Sturm certification (covers polynomials, rationals, and P(x)*exp(E)!)
  const rf = astToRationalFunction(workAst);
  if (rf) {
    return certifyRationalSignOnInterval(rf.num, rf.den, loDec, hiDec, isLeftInf, isRightInf, Cls, locale);
  }

  // Step 2b: Algebraic radical preprocessing (common denominator N(x)/D(x) + conditional conjugate Δ(x) + Sturm!)
  const radCert = certifyRadicalSignOnInterval(workAst, loDec, hiDec, isLeftInf, isRightInf, Cls, locale);
  if (radCert) {
    return radCert;
  }

  // Step 3: Unbounded interval certification via structural extended bounds & dominance
  if (isLeftInf || isRightInf) {
    const checkUnboundedExt = (uLo: Decimal, uHi: Decimal, uLInf: boolean, uRInf: boolean): '+' | '-' | '0' | null => {
      const ext = certifyAstExtendedBounds(workAst, uLo, uHi, uLInf, uRInf, Cls);
      if (!ext) return null;
      if (ext.lo > 0 || (ext.lo === 0 && ext.strictLo && ext.hi > 0)) return '+';
      if (ext.hi < 0 || (ext.hi === 0 && ext.strictHi && ext.lo < 0)) return '-';
      if (ext.lo === 0 && ext.hi === 0 && !ext.strictLo && !ext.strictHi) return '0';
      return null;
    };

    const directSign = checkUnboundedExt(loDec, hiDec, isLeftInf, isRightInf);
    if (directSign) {
      return {
        sign: directSign,
        certified: true,
        note: isEn
          ? `Certified ${directSign === '0' ? '≡ 0' : directSign} on unbounded interval via algebraic bounds & dominance`
          : `Chứng nhận ${directSign === '0' ? '≡ 0' : directSign} trên khoảng vô hạn bằng cận đại số & trội hơn`,
      };
    }

    // For a one-sided ray [a, +Inf) or (-Inf, b], split into bounded bridge [a, M] + unbounded tail [M, +Inf)
    // when dominance holds cleanly beyond M (e.g., x^2 + cos(2x) beyond M = 2, or sqrt(exp(x) - 2) away from root ln(2))
    if (isLeftInf !== isRightInf) {
      const splitOffsets = [1, 2, 5, 16];
      for (const off of splitOffsets) {
        const splitDec = isRightInf ? loDec.add(off) : hiDec.sub(off);
        const tailSign = isRightInf
          ? checkUnboundedExt(splitDec, hiDec, false, true)
          : checkUnboundedExt(loDec, splitDec, true, false);
        if (tailSign === '+' || tailSign === '-') {
          const bridgeRes = isRightInf
            ? analyzeIntervalSign(workAst, workSecondDeriv, loDec, splitDec, false, false, Cls, locale)
            : analyzeIntervalSign(workAst, workSecondDeriv, splitDec, hiDec, false, false, Cls, locale);
          if (bridgeRes.certified && bridgeRes.sign === tailSign) {
            return {
              sign: tailSign,
              certified: true,
              note: isEn
                ? `Certified ${tailSign} by splitting bounded bridge and asymptotic tail`
                : `Chứng nhận ${tailSign} bằng tách cầu hữu hạn và đuôi tiệm cận`,
            };
          }
        }
      }
    }

    const diag = probeUncertainIntervalDiagnostics(workAst, loDec, hiDec, isLeftInf, isRightInf, Cls, locale);
    const baseNote = isEn
      ? 'Could not formally certify uniform sign of f′ on unbounded interval'
      : 'Chưa chứng nhận được dấu f′ đồng nhất trên khoảng vô hạn (không đoán bằng điểm thử)';
    return {
      sign: 'uncertain',
      certified: false,
      note: diag ? `${baseNote} · ${diag}` : baseNote,
    };
  }

  // Step 4: Bounded interval certification via Direct Interval Arithmetic + Mean-Value Centered IA
  const width = hiDec.sub(loDec);
  if (width.lte(0)) {
    return {
      sign: 'uncertain',
      certified: false,
      note: isEn ? 'Degenerate interval' : 'Khoảng suy biến',
    };
  }

  const epsCollar = Decimal.min(width.mul(1e-5), Cls.pow(10, -8));
  const subA = loDec.add(epsCollar);
  const subB = hiDec.sub(epsCollar);

  if (subA.lt(subB)) {
    const checkChunkSign = (cA: Decimal, cB: Decimal, depth: number): 'pos' | 'neg' | 'zero' | 'mixed' | 'undef' => {
      const iv = evalAstInterval(workAst, cA, cB, Cls);
      if (!iv.defined || iv.possiblyUndefined) return 'undef';
      if (iv.lo.abs().lte(1e-25) && iv.hi.abs().lte(1e-25)) return 'zero';
      if (iv.lo.gt(0)) return 'pos';
      if (iv.hi.lt(0)) return 'neg';

      // Mean Value Theorem centered interval tightening: f'(x) in f'(mid) + f''([cA, cB]) * [-(w/2), (w/2)]
      if (workSecondDeriv) {
        const mid = cA.add(cB).div(2);
        const halfW = cB.sub(cA).div(2);
        const fMid = evalAstDecimal(workAst, mid, Cls);
        const f2Iv = evalAstInterval(workSecondDeriv, cA, cB, Cls);
        if (fMid.ok && fMid.value && f2Iv.defined && !f2Iv.possiblyUndefined) {
          const maxF2 = Decimal.max(f2Iv.lo.abs(), f2Iv.hi.abs());
          const radius = maxF2.mul(halfW);
          if (fMid.value.sub(radius).gt(0)) return 'pos';
          if (fMid.value.add(radius).lt(0)) return 'neg';
        }
      }

      if (depth < 6) {
        const mid = cA.add(cB).div(2);
        const s1 = checkChunkSign(cA, mid, depth + 1);
        if (s1 === 'undef' || s1 === 'mixed') return s1;
        const s2 = checkChunkSign(mid, cB, depth + 1);
        if (s1 === s2) return s1;
      }
      return 'mixed';
    };

    // Build partition including logarithmic/geometric refinement collars near both endpoints
    const boundaries: Decimal[] = [subA];
    const span = subB.sub(subA);
    const edgeSpan = Decimal.min(span.mul(0.05), new Cls(0.05));
    const leftEdgeEnd = subA.add(edgeSpan);
    const rightEdgeStart = subB.sub(edgeSpan);

    // Geometric steps from subA toward leftEdgeEnd
    if (leftEdgeEnd.lt(rightEdgeStart)) {
      let dStep = Decimal.max(epsCollar.mul(10), span.mul(1e-4));
      while (subA.add(dStep).lt(leftEdgeEnd)) {
        boundaries.push(subA.add(dStep));
        dStep = dStep.mul(8);
      }
      const midChunks = 12;
      for (let i = 0; i <= midChunks; i++) {
        boundaries.push(leftEdgeEnd.add(rightEdgeStart.sub(leftEdgeEnd).mul(i).div(midChunks)));
      }
      const rightStops: Decimal[] = [];
      let rStep = Decimal.max(epsCollar.mul(10), span.mul(1e-4));
      while (subB.sub(rStep).gt(rightEdgeStart)) {
        rightStops.push(subB.sub(rStep));
        rStep = rStep.mul(8);
      }
      boundaries.push(...rightStops.reverse());
    } else {
      const uniformChunks = 16;
      for (let i = 1; i < uniformChunks; i++) {
        boundaries.push(subA.add(span.mul(i).div(uniformChunks)));
      }
    }
    boundaries.push(subB);

    let allPos = true;
    let allNeg = true;
    let allZero = true;
    let allDefined = true;

    for (let i = 0; i < boundaries.length - 1; i++) {
      const cA = boundaries[i];
      const cB = boundaries[i + 1];
      if (!cA.lt(cB)) continue;
      const res = checkChunkSign(cA, cB, 0);
      if (res === 'undef') {
        allDefined = false;
        allPos = false;
        allNeg = false;
        allZero = false;
        break;
      }
      if (res !== 'pos') allPos = false;
      if (res !== 'neg') allNeg = false;
      if (res !== 'zero') allZero = false;
      if (!allPos && !allNeg && !allZero) break;
    }

    if (allDefined && allZero) {
      return {
        sign: '0',
        certified: true,
        note: isEn
          ? 'Certified via Interval Arithmetic (f′(x) ≡ 0, constant function)'
          : 'Chứng nhận bằng Số học Khoảng (f′(x) ≡ 0, hàm hằng)',
      };
    }
    if (allDefined && (allPos || allNeg)) {
      const targetSign: '+' | '-' = allPos ? '+' : '-';
      return {
        sign: targetSign,
        certified: true,
        note: isEn
          ? `Certified via Interval Arithmetic & Mean-Value tightening (f′ ${targetSign === '+' ? '> 0' : '< 0'})`
          : `Chứng nhận bằng Số học Khoảng & Giá trị Trung bình (f′ ${targetSign === '+' ? '> 0' : '< 0'})`,
      };
    }
  }

  const diag = probeUncertainIntervalDiagnostics(workAst, loDec, hiDec, isLeftInf, isRightInf, Cls, locale);
  const baseNote = isEn
    ? 'Insufficient proof to certify uniform sign of f′ on interval (no test-point fallback)'
    : 'Không đủ bằng chứng chứng nhận dấu f′ đồng nhất trên khoảng (đã cấm suy từ điểm thử)';
  return {
    sign: 'uncertain',
    certified: false,
    note: diag ? `${baseNote} · ${diag}` : baseNote,
  };
}

// ============================================================
// MAIN 18-STEP ORCHESTRATOR
// ============================================================

export function analyzeFunctionVTFs(
  rawInput: string,
  studyRange: StudyRangeConfig,
  precision: PrecisionLevel,
  extraRootHintsOrLocale?: number[] | VTFsLocale,
  localeArg: VTFsLocale = 'vi'
): MathematicalDataModel {
  const extraRootHints = Array.isArray(extraRootHintsOrLocale) ? extraRootHintsOrLocale : undefined;
  const locale: VTFsLocale =
    typeof extraRootHintsOrLocale === 'string' ? extraRootHintsOrLocale : localeArg;
  const isEn = locale === 'en';
  const steps: PipelineStepTrace[] = [];
  const diagnostics: string[] = [];
  const warnings: string[] = [];
  const Cls = getDecimalClass(precision);

  // STEP 1 & 2: Parse Input -> AST
  const parseRes = parseExpression(rawInput, locale);
  steps.push({
    step: 1,
    phase: 'A',
    name: isEn ? 'Ingest & normalize expression' : 'Tiếp nhận & chuẩn hóa biểu thức',
    status: 'ok',
    detail: parseRes.normalizedInput || (isEn ? '(empty)' : '(trống)'),
  });

  if (!parseRes.ok || !parseRes.ast) {
    steps.push({
      step: 2,
      phase: 'A',
      name: isEn ? 'Parse AST' : 'Phân tích cú pháp AST',
      status: 'blocked',
      detail: parseRes.errorMessage ?? (isEn ? 'Syntax error' : 'Lỗi cú pháp'),
    });
    return buildBlockedModel(
      rawInput,
      parseRes.normalizedInput,
      null,
      studyRange,
      precision,
      parseRes.errorCode ?? 'INVALID_EXPRESSION',
      parseRes.errorMessage ?? (isEn ? 'Invalid expression.' : 'Biểu thức không hợp lệ.'),
      steps,
      locale
    );
  }

  const ast = parseRes.ast;
  const rawFormula = encodeAstRaw(ast);
  const unicodeFormula = encodeAstUnicode(ast);
  const latexFormula = encodeAstLatex(ast);

  steps.push({
    step: 2,
    phase: 'A',
    name: isEn ? 'Build syntax AST' : 'Tạo cây cú pháp AST',
    status: 'ok',
    detail: `f(x) = ${unicodeFormula}`,
  });

  // STEP 3: Validate study range bounds
  let rangeLo = -Infinity;
  let rangeHi = Infinity;
  let rangeLoExact: ExactNumberFormat | undefined;
  let rangeHiExact: ExactNumberFormat | undefined;
  let rangeLoDec: Decimal | undefined;
  let rangeHiDec: Decimal | undefined;

  if (studyRange.mode === 'bounded' || studyRange.mode === 'right_unbounded') {
    const bA = parseBoundExpression(studyRange.aText, locale);
    if (!bA.ok || bA.value === undefined || !Number.isFinite(bA.value)) {
      return buildBlockedModel(
        rawInput,
        parseRes.normalizedInput,
        ast,
        studyRange,
        precision,
        'DOMAIN_ERROR',
        bA.error ?? (isEn ? 'Invalid left bound a.' : 'Cận trái a không hợp lệ.'),
        steps,
        locale
      );
    }
    rangeLo = bA.value;
    if (bA.exactAst) {
      const ev = evalAstDecimal(bA.exactAst, new Cls(0), Cls);
      if (ev.ok && ev.value) rangeLoDec = ev.value;
      rangeLoExact = {
        raw: encodeAstRaw(bA.exactAst),
        unicode: encodeAstUnicode(bA.exactAst),
        latex: encodeAstLatex(bA.exactAst),
        isExact: true,
      };
    }
  }

  if (studyRange.mode === 'bounded' || studyRange.mode === 'left_unbounded') {
    const bB = parseBoundExpression(studyRange.bText, locale);
    if (!bB.ok || bB.value === undefined || !Number.isFinite(bB.value)) {
      return buildBlockedModel(
        rawInput,
        parseRes.normalizedInput,
        ast,
        studyRange,
        precision,
        'DOMAIN_ERROR',
        bB.error ?? (isEn ? 'Invalid right bound b.' : 'Cận phải b không hợp lệ.'),
        steps,
        locale
      );
    }
    rangeHi = bB.value;
    if (bB.exactAst) {
      const ev = evalAstDecimal(bB.exactAst, new Cls(0), Cls);
      if (ev.ok && ev.value) rangeHiDec = ev.value;
      rangeHiExact = {
        raw: encodeAstRaw(bB.exactAst),
        unicode: encodeAstUnicode(bB.exactAst),
        latex: encodeAstLatex(bB.exactAst),
        isExact: true,
      };
    }
  }

  if (studyRange.mode === 'bounded') {
    const isGreater =
      rangeLoDec && rangeHiDec ? rangeLoDec.gt(rangeHiDec.add(1e-20)) : rangeLo > rangeHi + 1e-12;
    const isEqual =
      rangeLoDec && rangeHiDec
        ? rangeLoDec.sub(rangeHiDec).abs().lte(1e-20)
        : Math.abs(rangeLo - rangeHi) <= 1e-12;

    if (isGreater) {
      return buildBlockedModel(
        rawInput,
        parseRes.normalizedInput,
        ast,
        studyRange,
        precision,
        'DOMAIN_ERROR',
        isEn
          ? 'Invalid study interval: left bound a cannot exceed right bound b (a > b).'
          : 'Miền xét không hợp lệ: cận trái a không được lớn hơn cận phải b (a > b).',
        steps,
        locale
      );
    }
    if (isEqual && (!studyRange.aInclusive || !studyRange.bInclusive)) {
      return buildBlockedModel(
        rawInput,
        parseRes.normalizedInput,
        ast,
        studyRange,
        precision,
        'DOMAIN_ERROR',
        isEn
          ? 'Invalid study interval: when a = b, both endpoints must be closed [a, a] (any open endpoint gives ∅).'
          : 'Miền xét không hợp lệ: khi a = b, cả hai đầu mút phải đóng [a; a] (có đầu mở sẽ thành tập rỗng).',
        steps,
        locale
      );
    }
  }

  // STEP 5 (early symbolic derivative needed for periodicity check!) & Periodicity check
  const derivInfo = differentiateAst(ast);
  const secondDerivInfo = differentiateAst(derivInfo.ast);
  const periodicity = analyzePeriodicity(ast, derivInfo.ast, studyRange, locale);

  steps.push({
    step: 3,
    phase: 'A',
    name: isEn ? 'Validity & periodicity inspection' : 'Kiểm tra hợp lệ & cấu trúc tuần hoàn',
    status: periodicity.hasInfiniteNonPeriodicExtrema ? 'blocked' : 'ok',
    detail: periodicity.reason,
  });

  // If infinite non-periodic extrema -> Refuse meaningless table immediately!
  if (periodicity.hasInfiniteNonPeriodicExtrema) {
    const natDom = analyzeNaturalDomain(ast, precision, undefined, locale);
    return {
      locale,
      originalInput: rawInput,
      normalizedInput: parseRes.normalizedInput,
      ast,
      rawFormula: `f(x) = ${rawFormula}`,
      unicodeFormula: `f(x) = ${unicodeFormula}`,
      latexFormula: `f(x) = ${latexFormula}`,
      supported: false,
      status: 'INFINITE_CRITICAL_POINTS',
      statusSummary: isEn ? UNSUITABLE_WARNING_EN : UNSUITABLE_WARNING_VI,
      precision,
      studyRange,
      effectiveRangeLabel: isEn
        ? 'Unavailable on unbounded domain / oscillatory extrema cluster'
        : 'Không khả dụng trên miền vô hạn / chứa điểm tụ cực trị',
      naturalDomainDescription: natDom,
      effectiveDomainIntervals: [],
      periodicity,
      derivative: {
        ast: derivInfo.ast,
        raw: `f'(x) = ${encodeAstRaw(derivInfo.ast)}`,
        unicode: `f′(x) = ${encodeAstUnicode(derivInfo.ast)}`,
        latex: `f'(x) = ${encodeAstLatex(derivInfo.ast)}`,
        nonDiffConditions: derivInfo.nonDiffConditions,
      },
      secondDerivative: {
        ast: secondDerivInfo.ast,
        raw: `f''(x) = ${encodeAstRaw(secondDerivInfo.ast)}`,
        unicode: `f″(x) = ${encodeAstUnicode(secondDerivInfo.ast)}`,
        latex: `f''(x) = ${encodeAstLatex(secondDerivInfo.ast)}`,
      },
      criticalPoints: [],
      intervals: [],
      asymptotes: [],
      parametricFamilies: [],
      diagnostics: [periodicity.reason],
      warnings: [UNSUITABLE_WARNING_VI, UNSUITABLE_WARNING_EN],
      steps,
      canRenderVariationTable: false,
      isDraftTable: false,
      renderBlockReason: {
        vi: UNSUITABLE_WARNING_VI,
        en: UNSUITABLE_WARNING_EN,
        detail: periodicity.reason,
      },
      validationSummary: {
        intervalArithmeticCertified: false,
        allRootsIsolated: false,
        notes: [
          isEn
            ? 'Safety guard triggered for function with infinitely many non-periodic extrema.'
            : 'Đã kích hoạt chốt chặn an toàn cho hàm có vô số điểm cực trị không tuần hoàn.',
        ],
      },
    };
  }

  // Determine effective analysis range
  // If periodic and user selected auto_real -> analyze canonical 1 period [0, T]
  let effRangeLo = rangeLo;
  let effRangeHi = rangeHi;
  let effLeftIncl = studyRange.mode === 'bounded' || studyRange.mode === 'right_unbounded' ? studyRange.aInclusive : false;
  let effRightIncl = studyRange.mode === 'bounded' || studyRange.mode === 'left_unbounded' ? studyRange.bInclusive : false;
  let effectiveRangeLabel = isEn ? 'ℝ = ]−∞, +∞[' : 'ℝ = (−∞; +∞)';

  const lBracketStr = effLeftIncl ? '[' : isEn ? ']' : '(';
  const rBracketStr = effRightIncl ? ']' : isEn ? '[' : ')';
  const rangeSep = isEn ? ', ' : '; ';

  const hasTanOrSec = (node: ASTNode): boolean => {
    if (node.type === 'unary') {
      if (node.fn === 'tan' || node.fn === 'sec') return true;
      return hasTanOrSec(node.arg);
    }
    if (node.type === 'binary') {
      return hasTanOrSec(node.left) || hasTanOrSec(node.right);
    }
    return false;
  };

  if (studyRange.mode === 'auto_real' && periodicity.isPeriodic && periodicity.periodNumeric) {
    const shiftTan = hasTanOrSec(ast);
    const halfT = periodicity.periodNumeric / 2;
    effRangeLo = shiftTan ? -halfT : 0;
    effRangeHi = shiftTan ? halfT : periodicity.periodNumeric;
    effLeftIncl = true;
    effRightIncl = true;
    if (shiftTan && periodicity.periodExact?.raw === 'pi') {
      rangeLoExact = { raw: '-pi/2', unicode: '−π/2', latex: '-\\pi/2', isExact: true };
      rangeHiExact = { raw: 'pi/2', unicode: 'π/2', latex: '\\pi/2', isExact: true };
      rangeLoDec = evalExactPiMultipleDecimal(rangeLoExact, Cls) ?? new Cls(effRangeLo);
      rangeHiDec = evalExactPiMultipleDecimal(rangeHiExact, Cls) ?? new Cls(effRangeHi);
    } else if (shiftTan && periodicity.periodExact?.raw === '2*pi') {
      rangeLoExact = { raw: '-pi', unicode: '−π', latex: '-\\pi', isExact: true };
      rangeHiExact = { raw: 'pi', unicode: 'π', latex: '\\pi', isExact: true };
      rangeLoDec = evalExactPiMultipleDecimal(rangeLoExact, Cls) ?? new Cls(effRangeLo);
      rangeHiDec = evalExactPiMultipleDecimal(rangeHiExact, Cls) ?? new Cls(effRangeHi);
    } else {
      rangeLoExact = shiftTan ? { raw: `-${halfT.toFixed(4)}`, unicode: `-${halfT.toFixed(4)}`, latex: `-${halfT.toFixed(4)}`, isExact: false } : { raw: '0', unicode: '0', latex: '0', isExact: true };
      rangeHiExact = shiftTan ? { raw: `${halfT.toFixed(4)}`, unicode: `${halfT.toFixed(4)}`, latex: `${halfT.toFixed(4)}`, isExact: false } : periodicity.periodExact ?? { raw: `${periodicity.periodNumeric}`, unicode: `${periodicity.periodNumeric}`, latex: `${periodicity.periodNumeric}`, isExact: false };
      rangeLoDec = evalExactPiMultipleDecimal(rangeLoExact, Cls) ?? new Cls(effRangeLo);
      rangeHiDec = evalExactPiMultipleDecimal(rangeHiExact, Cls) ?? new Cls(effRangeHi);
    }
    const perTxt = periodicity.periodExact?.unicode ?? periodicity.periodNumeric.toFixed(4);
    effectiveRangeLabel = shiftTan
      ? (isEn ? `Fundamental period [−${perTxt}/2, ${perTxt}/2]` : `Chu kỳ cơ sở [−${perTxt}/2; ${perTxt}/2]`)
      : (isEn ? `Fundamental period [0, ${perTxt}]` : `Chu kỳ cơ sở [0; ${perTxt}]`);
    diagnostics.push(
      isEn
        ? `Periodic function with period T = ${periodicity.periodExact?.unicode ?? periodicity.periodNumeric}. Analyzed over one fundamental period with parametric solution families k ∈ ℤ.`
        : `Hàm tuần hoàn với chu kỳ T = ${periodicity.periodExact?.unicode ?? periodicity.periodNumeric}. Phân tích đầy đủ trên một chu kỳ cơ sở và xuất họ nghiệm tham số k ∈ ℤ.`
    );
  } else if (studyRange.mode === 'bounded') {
    effectiveRangeLabel = `${lBracketStr}${rangeLoExact?.unicode ?? studyRange.aText}${rangeSep}${rangeHiExact?.unicode ?? studyRange.bText}${rBracketStr}`;
  } else if (studyRange.mode === 'left_unbounded') {
    effectiveRangeLabel = `${isEn ? ']' : '('}−∞${rangeSep}${rangeHiExact?.unicode ?? studyRange.bText}${rBracketStr}`;
  } else if (studyRange.mode === 'right_unbounded') {
    effectiveRangeLabel = `${lBracketStr}${rangeLoExact?.unicode ?? studyRange.aText}${rangeSep}+∞${isEn ? '[' : ')'}`;
  }

  // STEP 4: Analyze Natural Domain of original expression
  const finiteHint: [number, number] | undefined =
    Number.isFinite(effRangeLo) && Number.isFinite(effRangeHi) ? [effRangeLo, effRangeHi] : undefined;
  const natDom = analyzeNaturalDomain(ast, precision, finiteHint, locale);
  if (natDom.warnings && natDom.warnings.length > 0) {
    warnings.push(...natDom.warnings);
  }
  const isDomainIncomplete = natDom.domainStatus === 'ANALYSIS_INCOMPLETE';

  steps.push({
    step: 4,
    phase: 'A',
    name: isEn ? 'Analyze natural domain of definition' : 'Phân tích miền xác định hàm gốc',
    status: natDom.isEmpty ? 'blocked' : isDomainIncomplete ? 'warn' : 'ok',
    detail: natDom.unicode,
  });

  if (natDom.isEmpty) {
    const emptyCode = isDomainIncomplete ? 'ANALYSIS_INCOMPLETE' : 'DOMAIN_ERROR';
    const emptyMsg = isDomainIncomplete
      ? (isEn
          ? 'Domain analysis incomplete: cannot prove emptiness or bounds on unbounded intervals.'
          : 'Phân tích miền xác định chưa hoàn tất trên miền vô hạn.')
      : (isEn ? 'Natural domain of definition is empty (∅).' : 'Miền xác định của hàm số là tập rỗng (∅).');
    return buildBlockedModel(
      rawInput,
      parseRes.normalizedInput,
      ast,
      studyRange,
      precision,
      emptyCode,
      emptyMsg,
      steps,
      locale
    );
  }

  // Intersect natural domain with user/canonical study range
  const effIntervals = intersectDomainWithStudyRange(
    natDom.intervals,
    effRangeLo,
    effRangeHi,
    effLeftIncl,
    effRightIncl,
    rangeLoExact,
    rangeHiExact,
    precision,
    rangeLoDec,
    rangeHiDec
  );

  if (effIntervals.length === 0) {
    return buildBlockedModel(
      rawInput,
      parseRes.normalizedInput,
      ast,
      studyRange,
      precision,
      'DOMAIN_ERROR',
      isEn
        ? `Function is undefined on the selected interval ${effectiveRangeLabel}.`
        : `Hàm số không xác định trên khoảng xét ${effectiveRangeLabel}.`,
      steps,
      locale
    );
  }

  steps.push({
    step: 5,
    phase: 'B',
    name: isEn ? 'Compute symbolic derivative f′(x)' : 'Tính đạo hàm ký hiệu f′(x)',
    status: 'ok',
    detail: `f′(x) = ${encodeAstUnicode(derivInfo.ast)}`,
  });

  // STEP 6: Find f'(x) = 0 across all effective domain intervals
  const rawDerivRoots: IsolatedRoot[] = [];
  const parametricFamilies: ParametricFamilyInfo[] = [];
  let allRootsIsolated = true;

  const rfDeriv = astToRationalFunction(derivInfo.ast);
  if (rfDeriv) {
    const res = solvePolynomialRoots(rfDeriv.num, effRangeLo, effRangeHi, precision, locale);
    rawDerivRoots.push(...res.roots);
    parametricFamilies.push(...res.parametricFamilies);
    allRootsIsolated = allRootsIsolated && res.allIsolated;
  } else {
    // Check if periodic or bounded intervals exist
    const mBound =
      periodicity.finiteExtremaBoundM && periodicity.finiteExtremaBoundM > 0
        ? Math.max(30, periodicity.finiteExtremaBoundM)
        : 30;
    for (const iv of effIntervals) {
      if (iv.isSinglePoint) continue;
      // Bound infinite sides using provable finite extrema bound (if any) or smooth asymptotic window
      const scanA = Number.isFinite(iv.left.numeric) ? iv.left.numeric : Number.isFinite(iv.right.numeric) ? iv.right.numeric - mBound : -mBound;
      const scanB = Number.isFinite(iv.right.numeric) ? iv.right.numeric : Number.isFinite(iv.left.numeric) ? iv.left.numeric + mBound : mBound;
      const res = isolateRootsOnBoundedInterval(derivInfo.ast, secondDerivInfo.ast, scanA, scanB, precision, 120, locale);
      rawDerivRoots.push(...res.roots);
      for (const fam of res.parametricFamilies) {
        if (!parametricFamilies.some((f) => f.raw === fam.raw)) parametricFamilies.push(fam);
      }
      if (!res.allIsolated) allRootsIsolated = false;
      warnings.push(...res.warnings);
    }

    // Step 6b: Exact radical eliminant Δ(x) root solver (catches sharp peaks near domain boundaries, e.g. x ≈ 1.0082!)
    const ClsRoots = getDecimalClass(precision);
    const radSol = solveRadicalEliminantRoots(derivInfo.ast, effRangeLo, effRangeHi, precision, ClsRoots, locale);
    if (radSol.handled) {
      for (const rr of radSol.roots) {
        if (!isInEffectiveDomain(rr.xNumeric, effIntervals)) continue;
        if (!rawDerivRoots.some((ex) => Math.abs(ex.xNumeric - rr.xNumeric) < 1e-8)) {
          rawDerivRoots.push(rr);
        }
      }
    }
  }

  // Optional silent hint-window refinement if background cross-check discovered a candidate outside ±30 or sharp peak
  if (extraRootHints && extraRootHints.length > 0 && !rfDeriv) {
    for (const hint of extraRootHints) {
      if (!Number.isFinite(hint) || !isInEffectiveDomain(hint, effIntervals)) continue;
      if (rawDerivRoots.some((r) => Math.abs(r.xNumeric - hint) < 1e-4)) continue;
      const wLo = Math.max(effRangeLo, hint - 0.25);
      const wHi = Math.min(effRangeHi, hint + 0.25);
      if (wLo < wHi) {
        const res = isolateRootsOnBoundedInterval(derivInfo.ast, secondDerivInfo.ast, wLo, wHi, precision, 120, locale);
        for (const r of res.roots) {
          if (!rawDerivRoots.some((ex) => Math.abs(ex.xNumeric - r.xNumeric) < 1e-9)) {
            rawDerivRoots.push(r);
          }
        }
      }
    }
  }

  steps.push({
    step: 6,
    phase: 'B',
    name: isEn ? 'Solve f′(x) = 0' : 'Tìm nghiệm đạo hàm f′(x) = 0',
    status: allRootsIsolated ? 'ok' : 'warn',
    detail: isEn
      ? `Found ${rawDerivRoots.length} root(s) in the study domain.`
      : `Tìm thấy ${rawDerivRoots.length} nghiệm trong miền xét.`,
  });

  // STEP 7: Find non-differentiable points where f is defined (e.g. |u| = 0, sqrt(u) = 0, |asin_arg| = 1)
  const nonDiffPoints = findNonDifferentiableCandidates(ast, effRangeLo, effRangeHi, precision, locale);

  steps.push({
    step: 7,
    phase: 'B',
    name: isEn ? 'Detect non-differentiable domain points' : 'Tìm điểm f′ không tồn tại nhưng f xác định',
    status: 'ok',
    detail: isEn
      ? `Detected ${nonDiffPoints.length} non-differentiability point(s).`
      : `Phát hiện ${nonDiffPoints.length} điểm đặc biệt về tính khả vi.`,
  });

  // STEP 8: Collect all boundary points, excluded points (poles/holes), and endpoints
  const pointMap = new Map<string, SpecialPoint>();
  const mergeKeyTol = 1e-11;

  const findExistingKey = (xNum: number, isInf?: 'neg' | 'pos'): string | null => {
    if (isInf) {
      const k = `inf_${isInf}`;
      return pointMap.has(k) ? k : null;
    }
    for (const [k, pt] of pointMap.entries()) {
      if (!pt.isInfinity && Math.abs(pt.xNumeric - xNum) < mergeKeyTol) {
        // Check high-precision difference before merging (Rule 4 & 5: never merge distinct close roots!)
        if (Math.abs(pt.xNumeric - xNum) < 1e-13) return k;
      }
    }
    return null;
  };

  // Add domain interval boundaries
  for (const iv of effIntervals) {
    const addBound = (b: DomainBound, isLeft: boolean) => {
      const k = findExistingKey(b.numeric, b.isInfinity);
      if (k) {
        const ex = pointMap.get(k)!;
        if (b.inclusive) ex.inDomain = true;
        return;
      }
      const id = b.isInfinity ? `inf_${b.isInfinity}` : `pt_${pointMap.size}`;
      const pTypes: PointClassificationType[] = [];
      if (b.isInfinity === 'neg') pTypes.push('endpoint_minus_inf');
      else if (b.isInfinity === 'pos') pTypes.push('endpoint_plus_inf');
      else if (natDom.excludedPoints.some((ep) => Math.abs(ep.numeric - b.numeric) < 1e-12)) {
        // Classified later in step 9/13
      } else {
        pTypes.push('domain_boundary');
      }

      pointMap.set(id, {
        id,
        xNumeric: b.numeric,
        xDecimal: b.decimalStr,
        xDecFull: b.decFull,
        xExact: b.exact,
        xConfidence: b.exact ? 'EXACT' : 'CERTIFIED',
        isInfinity: b.isInfinity,
        inDomain: b.inclusive && !b.isInfinity,
        fExists: false,
        fPrimeExists: false,
        pointTypes: pTypes,
        methodUsed: isLeft
          ? isEn
            ? 'Left study boundary'
            : 'Biên trái miền xét'
          : isEn
            ? 'Right study boundary'
            : 'Biên phải miền xét',
        notes: [],
      });
    };
    addBound(iv.left, true);
    if (!iv.isSinglePoint) addBound(iv.right, false);
  }

  // Add excluded points strictly inside study range
  for (const ep of natDom.excludedPoints) {
    if (ep.numeric < effRangeLo - 1e-12 || ep.numeric > effRangeHi + 1e-12) continue;
    const k = findExistingKey(ep.numeric);
    if (k) {
      const pt = pointMap.get(k)!;
      pt.inDomain = false;
      pt.notes.push(ep.reason);
    } else {
      const id = `pt_${pointMap.size}`;
      pointMap.set(id, {
        id,
        xNumeric: ep.numeric,
        xDecimal: ep.decimalStr,
        xExact: ep.exact,
        xConfidence: ep.exact ? 'EXACT' : 'CERTIFIED',
        inDomain: false,
        fExists: false,
        fPrimeExists: false,
        pointTypes: [],
        methodUsed: isEn ? 'Discontinuity / excluded domain point' : 'Điểm gián đoạn / loại khỏi miền xác định',
        notes: [ep.reason],
      });
    }
  }

  // Add non-differentiable points belonging to effective domain
  for (const nd of nonDiffPoints) {
    if (!isInEffectiveDomain(nd.xNumeric, effIntervals)) continue;
    const k = findExistingKey(nd.xNumeric);
    if (k) {
      const pt = pointMap.get(k)!;
      pt.inDomain = true;
      pt.xDecFull = nd.xDecFull;
      pt.fPrimeExists = false;
      if (!pt.pointTypes.includes('non_differentiable')) pt.pointTypes.push('non_differentiable');
      pt.notes.push(nd.reason);
    } else {
      const id = `pt_${pointMap.size}`;
      pointMap.set(id, {
        id,
        xNumeric: nd.xNumeric,
        xDecimal: nd.xDecimalStr,
        xDecFull: nd.xDecFull,
        xExact: nd.xExact,
        xConfidence: nd.confidence,
        inDomain: true,
        fExists: true,
        fPrimeExists: false,
        pointTypes: ['non_differentiable'],
        methodUsed: nd.reason,
        notes: [nd.reason],
      });
    }
  }

  // Add stationary roots f'(x) = 0 belonging to interior of effective domain
  for (const r of rawDerivRoots) {
    if (!isInEffectiveDomain(r.xNumeric, effIntervals)) continue;
    const k = findExistingKey(r.xNumeric);
    if (k) {
      const pt = pointMap.get(k)!;
      // Do not mark f'(x) = 0 if point is excluded or non-differentiable!
      if (pt.inDomain && !pt.pointTypes.includes('non_differentiable')) {
        pt.xDecFull = r.xDec.toString();
        pt.fPrimeExists = true;
        if (r.isCardanoNumerical) pt.isCardanoNumerical = true;
        pt.fPrimeValue = {
          numeric: 0,
          decimalStr: '0',
          exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
          isZero: true,
          sign: '0',
        };
      }
    } else {
      const id = `pt_${pointMap.size}`;
      pointMap.set(id, {
        id,
        xNumeric: r.xNumeric,
        xDecimal: r.xDecimalStr,
        xDecFull: r.xDec.toString(),
        xExact: r.xExact,
        xErrorBound: r.xErrorBound,
        xIsolation: r.xIsolation,
        xConfidence: r.confidence,
        inDomain: true,
        fExists: true,
        fPrimeExists: true,
        fPrimeValue: {
          numeric: 0,
          decimalStr: '0',
          exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
          isZero: true,
          sign: '0',
        },
        pointTypes: [],
        methodUsed: r.method,
        isCardanoNumerical: r.isCardanoNumerical,
        notes:
          r.multiplicity > 1
            ? [isEn ? `Root of multiplicity ${r.multiplicity}` : `Nghiệm bội ${r.multiplicity}`]
            : [],
      });
    }
  }

  // Sort all points by xNumeric
  const points = Array.from(pointMap.values()).sort((a, b) => a.xNumeric - b.xNumeric);

  steps.push({
    step: 8,
    phase: 'B',
    name: isEn ? 'Aggregate discontinuities & boundary nodes' : 'Tổng hợp điểm gián đoạn & biên miền',
    status: 'ok',
    detail: isEn
      ? `${points.length} partition node(s) across the variation table.`
      : `Tổng cộng ${points.length} mốc phân chia trên bảng.`,
  });

  // STEP 10 & 11 & 12: Partition into intervals, Certify f'(x) sign, Infer Monotonicity
  const intervals: SignInterval[] = [];
  let intervalCertifiedAll = true;
  const rfOrig = astToRationalFunction(ast);

  for (let i = 0; i < points.length - 1; i++) {
    const L = points[i];
    const R = points[i + 1];
    const midNum =
      !Number.isFinite(L.xNumeric) && !Number.isFinite(R.xNumeric)
        ? 0
        : !Number.isFinite(L.xNumeric)
          ? R.xNumeric - 1
          : !Number.isFinite(R.xNumeric)
            ? L.xNumeric + 1
            : (L.xNumeric + R.xNumeric) / 2;

    const inDom = isInEffectiveDomain(midNum, effIntervals);
    if (!inDom) {
      intervals.push({
        id: `iv_${i}`,
        leftPointId: L.id,
        rightPointId: R.id,
        leftNumeric: L.xNumeric,
        rightNumeric: R.xNumeric,
        inDomain: false,
        sign: 'undefined',
        monotonicity: 'undefined',
        certifiedByInterval: true,
        certificationNote: isEn ? 'Interval outside domain of definition' : 'Khoảng nằm ngoài miền xác định',
      });
      continue;
    }

    const loDec = L.isInfinity ? new Cls(0) : new Cls(L.xDecFull ?? (/^-?\d+(\.\d+)?$/.test(L.xDecimal) ? L.xDecimal : L.xNumeric));
    const hiDec = R.isInfinity ? new Cls(0) : new Cls(R.xDecFull ?? (/^-?\d+(\.\d+)?$/.test(R.xDecimal) ? R.xDecimal : R.xNumeric));
    const signRes = analyzeIntervalSign(
      derivInfo.ast,
      secondDerivInfo.ast,
      loDec,
      hiDec,
      L.isInfinity === 'neg',
      R.isInfinity === 'pos',
      Cls,
      locale
    );
    if (!signRes.certified) intervalCertifiedAll = false;

    const mono: MonotonicityDirection =
      signRes.sign === '+'
        ? 'increasing'
        : signRes.sign === '-'
          ? 'decreasing'
          : signRes.sign === '0'
            ? 'constant'
            : signRes.sign === 'undefined'
              ? 'undefined'
              : 'uncertain';

    intervals.push({
      id: `iv_${i}`,
      leftPointId: L.id,
      rightPointId: R.id,
      leftNumeric: L.xNumeric,
      rightNumeric: R.xNumeric,
      inDomain: true,
      sign: signRes.sign,
      monotonicity: mono,
      certifiedByInterval: signRes.certified,
      certificationNote: signRes.note,
    });
  }

  steps.push({
    step: 11,
    phase: 'C',
    name: isEn ? 'Certify f′(x) sign & monotonicity' : 'Xác định dấu f′(x) & chiều biến thiên',
    status: intervalCertifiedAll ? 'ok' : 'warn',
    detail: isEn ? `Partitioned ${intervals.length} subinterval(s).` : `Phân hoạch ${intervals.length} khoảng con.`,
  });

  // STEP 13 & 9: Evaluate f(x0) at domain points, limits at discontinuities & ±∞, and classify every point!
  let xAliasCounter = 1;
  let yAliasCounter = 1;
  let numericalPrecisionLimitHit = false;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const leftIv = i > 0 ? intervals[i - 1] : undefined;
    const rightIv = i < intervals.length ? intervals[i] : undefined;
    pt.leftMonotonicity = leftIv?.monotonicity;
    pt.rightMonotonicity = rightIv?.monotonicity;

    if (pt.isInfinity === 'neg') {
      pt.rightLimit = computeLimitAtInfinityRobust(ast, 'neg', precision);
      continue;
    }
    if (pt.isInfinity === 'pos') {
      pt.leftLimit = computeLimitAtInfinityRobust(ast, 'pos', precision);
      continue;
    }

    // Use full-precision pi multiple when available (avoids float64 error on f(2π), f(π/2), ...)
    const xDecRaw = evalExactPiMultipleDecimal(pt.xExact, Cls) ?? new Cls(pt.xDecFull ?? pt.xDecimal);
    // Step 1 integer snapping for x coordinates strictly within 1e-12 of an integer
    const xSnap = !pt.xExact ? snapNearIntegerValue(xDecRaw, Cls, -12) : null;
    if (xSnap) {
      pt.xExact = xSnap.exact;
      pt.xDecimal = xSnap.exact.raw;
      pt.xDecFull = xSnap.exact.raw;
      pt.xNumeric = xSnap.value.toNumber();
    }
    const xDec = xSnap ? xSnap.value : xDecRaw;
    // Re-verify f(x) existence if inDomain
    if (pt.inDomain) {
      let fEval = evalAstDecimal(ast, xDec, Cls);
      if (!fEval.ok && pt.xDecFull && pt.notes.some((nt) => /=\s*0|căn|radical|root|miền/i.test(nt))) {
        // Boundary/root point from numerical root refinement (~10^-(precision+6)) can land 1e-34 inside the invalid side of sqrt(u)/asin(u).
        fEval = evalAstDecimal(ast, xDec, Cls, -(precision + 3));
      }
      if (fEval.ok && fEval.value) {
        pt.fExists = true;
        let evalVal = fEval.value;
        const isCardanoPt = Boolean(pt.isCardanoNumerical || pt.methodUsed.includes('Cardano'));
        const { evalVal: certVal, exactY: maybeExactY, exactYDec: maybeExactYDec } =
          !isCardanoPt
            ? certifyExactPointValue(
                ast,
                rfOrig,
                pt.xExact,
                evalVal,
                Cls,
                precision,
                Boolean(pt.xDecFull && pt.notes.some((nt) => /=\s*0|căn|radical|root/i.test(nt)))
              )
            : (() => {
                let ev = evalVal;
                let exY: ExactNumberFormat | undefined;
                let exD: Decimal | undefined;
                const zeroSnapTol = Cls.pow(10, -(precision + 10));
                if (pt.xDecFull && ev.abs().lte(zeroSnapTol) && pt.notes.some((nt) => /=\s*0|căn|radical|root/i.test(nt))) {
                  ev = new Cls(0);
                }
                if (ev.isZero()) {
                  exY = { raw: '0', unicode: '0', latex: '0', isExact: true };
                  exD = new Cls(0);
                } else if (ev.isInteger() && ev.abs().lt(1e15)) {
                  const kStr = ev.toFixed(0);
                  exY = { raw: kStr, unicode: kStr.replace(/-/g, '−'), latex: kStr, isExact: true };
                  exD = ev;
                }
                return { evalVal: ev, exactY: exY, exactYDec: exD };
              })();

        evalVal = certVal;
        const exactY = maybeExactY;
        const exactYDec = maybeExactYDec;
        const yDecStr = formatDecimalToPrecision(exactYDec ?? evalVal, precision);

        pt.fValue = {
          numeric: evalVal.toNumber(),
          decimalStr: yDecStr,
          exact: exactY,
          confidence: exactY ? 'EXACT' : pt.xConfidence === 'EXACT' ? 'CERTIFIED' : pt.xConfidence,
        };
      } else {
        const isOverflow = Boolean(
          fEval.domainError && /tràn số học|lỗi tính toán số học|overflow/i.test(fEval.domainError)
        );
        if (isOverflow) {
          numericalPrecisionLimitHit = true;
          pt.fExists = false;
          pt.notes.push(
            isEn
              ? 'Numerical overflow / precision limit reached at this point.'
              : 'Vượt giới hạn biểu diễn / tràn số học tại điểm này.'
          );
        } else {
          pt.inDomain = false;
          pt.fExists = false;
        }
      }
    }

    // Compute left/right limits when point is NOT in domain or at boundary/discontinuity
    if (!pt.inDomain) {
      if (leftIv && leftIv.inDomain) {
        pt.leftLimit = computeOneSidedLimit(ast, xDec, 'left', precision, pt.xExact);
      }
      if (rightIv && rightIv.inDomain) {
        pt.rightLimit = computeOneSidedLimit(ast, xDec, 'right', precision, pt.xExact);
      }
      // Classify discontinuity type
      const isVAsym = pt.leftLimit?.kind === 'pos_inf' || pt.leftLimit?.kind === 'neg_inf' || pt.rightLimit?.kind === 'pos_inf' || pt.rightLimit?.kind === 'neg_inf';
      if (isVAsym) {
        pt.pointTypes.push('discontinuity_vertical_asymptote');
      } else if (
        pt.leftLimit?.kind === 'finite' &&
        pt.rightLimit?.kind === 'finite' &&
        Math.abs((pt.leftLimit.numeric ?? 0) - (pt.rightLimit.numeric ?? 0)) < 1e-6
      ) {
        pt.pointTypes.push('discontinuity_removable');
      } else if (pt.leftLimit?.kind === 'finite' && pt.rightLimit?.kind === 'finite') {
        pt.pointTypes.push('discontinuity_jump');
      } else {
        if (!pt.pointTypes.includes('domain_boundary')) {
          pt.pointTypes.push('domain_boundary');
        }
      }
    } else {
      // Point IS in domain
      // Check extremum strictly by monotonicity change (Rule 3!)
      const isLocalMax = pt.leftMonotonicity === 'increasing' && pt.rightMonotonicity === 'decreasing';
      const isLocalMin = pt.leftMonotonicity === 'decreasing' && pt.rightMonotonicity === 'increasing';
      if (isLocalMax) {
        pt.pointTypes.push('local_max');
      } else if (isLocalMin) {
        pt.pointTypes.push('local_min');
      } else if (pt.fPrimeValue?.isZero) {
        pt.pointTypes.push('stationary_non_extremum');
      }

      // Check derivative at domain/study boundary points [a, b], [a, +inf), (-inf, b]
      const isBoundaryPt = !leftIv?.inDomain || !rightIv?.inDomain;
      if (isBoundaryPt && !pt.fPrimeValue?.isZero) {
        const dEval = evalAstDecimal(derivInfo.ast, xDec, Cls);
        if (dEval.ok && dEval.value) {
          const dv = dEval.value;
          const isZ = dv.isZero();
          pt.fPrimeExists = true;
          pt.fPrimeValue = {
            numeric: dv.toNumber(),
            decimalStr: formatDecimalToPrecision(dv, precision),
            isZero: isZ,
            sign: isZ ? '0' : dv.gt(0) ? '+' : '-',
          };
          // Remove spurious non_differentiable if derivative genuinely exists cleanly at boundary
          pt.pointTypes = pt.pointTypes.filter((t) => t !== 'non_differentiable');
        } else if (pt.pointTypes.includes('non_differentiable') && pt.notes.some((nt) => /giá trị tuyệt đối|absolute value/i.test(nt))) {
          // One-sided derivative at boundary corner of abs(P(x))!
          const dir = rightIv?.inDomain ? 1 : leftIv?.inDomain ? -1 : 0;
          if (dir !== 0) {
            const p1 = evalAstDecimal(derivInfo.ast, xDec.add(dir * 1e-6), Cls);
            const p2 = evalAstDecimal(derivInfo.ast, xDec.add(dir * 1e-9), Cls);
            if (p1.ok && p2.ok && p1.value && p2.value && p1.value.sub(p2.value).abs().lt(1e-2)) {
              const dv = p2.value;
              pt.fPrimeExists = true;
              pt.fPrimeValue = {
                numeric: dv.toNumber(),
                decimalStr: formatDecimalToPrecision(dv, precision),
                isZero: dv.isZero(),
                sign: dv.isZero() ? '0' : dv.gt(0) ? '+' : '-',
              };
            }
          }
        }
      }

      // Inflection check via f'' sign change on left/right probes
      // Skip inflection classification completely for any expression containing trig/inverse-trig in its AST.
      const astHasTrig = ((root: ASTNode): boolean => {
        const TRIG_SET = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'asin', 'acos', 'atan', 'acot']);
        const walk = (n: ASTNode): boolean => {
          if (n.type === 'unary') return TRIG_SET.has(n.fn) || walk(n.arg);
          if (n.type === 'nthroot') return walk(n.arg);
          if (n.type === 'binary') return walk(n.left) || walk(n.right);
          return false;
        };
        return walk(root);
      })(ast);
      if (!astHasTrig && pt.fPrimeExists && leftIv?.inDomain && rightIv?.inDomain) {
        const d2L = evalAstDecimal(secondDerivInfo.ast, xDec.sub(1e-3), Cls);
        const d2R = evalAstDecimal(secondDerivInfo.ast, xDec.add(1e-3), Cls);
        if (d2L.ok && d2R.ok && d2L.value && d2R.value) {
          if ((d2L.value.gt(0) && d2R.value.lt(0)) || (d2L.value.lt(0) && d2R.value.gt(0))) {
            pt.pointTypes.push('inflection');
          }
        }
      }

      // Check if f' exists at non-boundary interior point when not already flagged
      if (!pt.fPrimeExists && leftIv?.inDomain && rightIv?.inDomain && !pt.pointTypes.includes('non_differentiable')) {
        pt.pointTypes.push('non_differentiable');
      }
    }

    // Step 3: Assign compact Symbolic Aliases (x₁, y₁) whenever value is NOT snapped to integer
    // AND NOT in the Step 2 exact LaTeX whitelist (e.g. Cardano/Ferrari, nested radicals, >40 chars, long decimal)
    const xDecision = classifyDisplayComplexity(pt.xExact, Boolean(pt.isCardanoNumerical));
    const compactXText = pt.xExact ? pt.xExact.unicode : pt.xDecimal;
    if (xDecision === 'approximate' && (Boolean(pt.xExact) || compactXText.length > 9)) {
      pt.alias = `x${subscriptNum(xAliasCounter++)}`;
    }
    if (pt.fValue) {
      const yDecision = classifyDisplayComplexity(pt.fValue.exact, Boolean(pt.isCardanoNumerical));
      const compactYText = pt.fValue.exact ? pt.fValue.exact.unicode : pt.fValue.decimalStr;
      if (yDecision === 'approximate' && (Boolean(pt.fValue.exact) || compactYText.length > 9)) {
        pt.yAlias = `y${subscriptNum(yAliasCounter++)}`;
      }
    }
    if (!pt.inDomain) {
      if (pt.leftLimit && pt.leftLimit.kind === 'finite') {
        const lDecision = classifyDisplayComplexity(pt.leftLimit.exact, false);
        if (lDecision === 'approximate' && (Boolean(pt.leftLimit.exact) || pt.leftLimit.displayUnicode.length > 9)) {
          pt.yLeftAlias = `y${subscriptNum(yAliasCounter++)}`;
        }
      }
      if (pt.rightLimit && pt.rightLimit.kind === 'finite') {
        const rDecision = classifyDisplayComplexity(pt.rightLimit.exact, false);
        if (rDecision === 'approximate' && (Boolean(pt.rightLimit.exact) || pt.rightLimit.displayUnicode.length > 9)) {
          pt.yRightAlias = `y${subscriptNum(yAliasCounter++)}`;
        }
      }
    }
  }

  // Periodic endpoint reconciliation: ensure f(x_start + kT) matches f(x_start) cleanly using snapped/exact values
  if (periodicity.isPeriodic && periodicity.periodNumeric && periodicity.periodNumeric > 0 && points.length >= 2) {
    const T = periodicity.periodNumeric;
    for (let i = 0; i < points.length; i++) {
      const pA = points[i];
      if (pA.isInfinity || !pA.inDomain || !pA.fValue) continue;
      for (let j = i + 1; j < points.length; j++) {
        const pB = points[j];
        if (pB.isInfinity || !pB.inDomain || !pB.fValue) continue;
        const diffX = pB.xNumeric - pA.xNumeric;
        if (diffX <= 0) continue;
        const kPeriod = Math.round(diffX / T);
        if (kPeriod >= 1 && Math.abs(diffX - kPeriod * T) < 1e-9) {
          const vDiff = Math.abs(pB.fValue.numeric - pA.fValue.numeric);
          if (vDiff < 1e-9) {
            if (pA.fValue.exact && !pB.fValue.exact) {
              pB.fValue = { ...pA.fValue };
              pB.yAlias = undefined;
            } else if (!pA.fValue.exact && pB.fValue.exact) {
              pA.fValue = { ...pB.fValue };
              pA.yAlias = undefined;
            }
          }
        }
      }
    }
  }

  // Asymptotes Detection (Vertical, Horizontal, Oblique, Curvilinear!)
  const asymptotes: AsymptoteInfo[] = [];
  for (const pt of points) {
    if (pt.pointTypes.includes('discontinuity_vertical_asymptote')) {
      const xStr = pt.xExact?.unicode ?? pt.xDecimal;
      asymptotes.push({
        type: 'vertical',
        equationRaw: `x = ${pt.xExact?.raw ?? pt.xDecimal}`,
        equationUnicode: `x = ${xStr}`,
        equationLatex: `x = ${pt.xExact?.latex ?? pt.xDecimal}`,
        description: isEn ? `Vertical asymptote (VA) at x = ${xStr}` : `Tiệm cận đứng (TCĐ) tại x = ${xStr}`,
      });
    }
  }

  // Horizontal / Oblique / Curvilinear asymptotes via exact polynomial division or infinity limit
  if (rfOrig && studyRange.mode !== 'bounded') {
    const dNum = polyDegree(rfOrig.num);
    const dDen = polyDegree(rfOrig.den);
    if (dDen >= 1) {
      const { quotient, remainder } = polyDivMod(rfOrig.num, rfOrig.den);
      if (remainder.length > 0 && quotient.length > 0) {
        const qAst = polyToAst(quotient);
        const qRaw = encodeAstRaw(qAst);
        const qUni = encodeAstUnicode(qAst);
        const qTex = encodeAstLatex(qAst);
        if (dNum === dDen) {
          asymptotes.push({
            type: 'horizontal',
            equationRaw: `y = ${qRaw}`,
            equationUnicode: `y = ${qUni}`,
            equationLatex: `y = ${qTex}`,
            description: isEn ? `Horizontal asymptote (HA): y = ${qUni}` : `Tiệm cận ngang (TCN): y = ${qUni}`,
          });
        } else if (dNum === dDen + 1) {
          asymptotes.push({
            type: 'oblique',
            equationRaw: `y = ${qRaw}`,
            equationUnicode: `y = ${qUni}`,
            equationLatex: `y = ${qTex}`,
            description: isEn ? `Oblique asymptote (OA): y = ${qUni}` : `Tiệm cận xiên (TCX): y = ${qUni}`,
          });
        } else if (dNum > dDen + 1) {
          asymptotes.push({
            type: 'curvilinear',
            equationRaw: `y = ${qRaw}`,
            equationUnicode: `y = ${qUni}`,
            equationLatex: `y = ${qTex}`,
            description: isEn
              ? `Polynomial curvilinear asymptote: y = ${qUni}`
              : `Tiệm cận cong đa thức (TCC): y = ${qUni}`,
          });
        }
      } else if (dNum < dDen) {
        asymptotes.push({
          type: 'horizontal',
          equationRaw: 'y = 0',
          equationUnicode: 'y = 0',
          equationLatex: 'y = 0',
          description: isEn ? 'Horizontal asymptote (HA): y = 0' : 'Tiệm cận ngang (TCN): y = 0',
        });
      }
    }
  } else {
    // Non-rational horizontal asymptote check from ±∞ limits
    const negInfPt = points.find((p) => p.isInfinity === 'neg');
    const posInfPt = points.find((p) => p.isInfinity === 'pos');
    if (negInfPt?.rightLimit?.kind === 'finite') {
      asymptotes.push({
        type: 'horizontal',
        equationRaw: `y = ${negInfPt.rightLimit.displayRaw}`,
        equationUnicode: `y = ${negInfPt.rightLimit.displayUnicode}`,
        equationLatex: `y = ${negInfPt.rightLimit.displayLatex}`,
        side: 'left',
        description: isEn
          ? `Horizontal asymptote as x → −∞: y = ${negInfPt.rightLimit.displayUnicode}`
          : `Tiệm cận ngang khi x → −∞: y = ${negInfPt.rightLimit.displayUnicode}`,
      });
    }
    if (posInfPt?.leftLimit?.kind === 'finite') {
      const same = negInfPt?.rightLimit?.kind === 'finite' && negInfPt.rightLimit.displayRaw === posInfPt.leftLimit.displayRaw;
      if (!same) {
        asymptotes.push({
          type: 'horizontal',
          equationRaw: `y = ${posInfPt.leftLimit.displayRaw}`,
          equationUnicode: `y = ${posInfPt.leftLimit.displayUnicode}`,
          equationLatex: `y = ${posInfPt.leftLimit.displayLatex}`,
          side: 'right',
          description: isEn
            ? `Horizontal asymptote as x → +∞: y = ${posInfPt.leftLimit.displayUnicode}`
            : `Tiệm cận ngang khi x → +∞: y = ${posInfPt.leftLimit.displayUnicode}`,
        });
      } else if (asymptotes.length > 0) {
        asymptotes[asymptotes.length - 1].side = 'both';
        asymptotes[asymptotes.length - 1].description = isEn
          ? `Two-sided horizontal asymptote: y = ${posInfPt.leftLimit.displayUnicode}`
          : `Tiệm cận ngang hai phía: y = ${posInfPt.leftLimit.displayUnicode}`;
      }
    }

    // Non-rational oblique asymptote check y = a*x + b as x -> ±∞ (e.g. sqrt(x^2 + 1) - x -> y = -2x as x -> -∞)
    const checkObliqueSide = (side: 'left' | 'right') => {
      const signX = side === 'left' ? -1 : 1;
      const xs = [1e6, 1e9, 1e12, 1e15].map((v) => new Cls(v * signX));
      const slopes: Decimal[] = [];
      const usedXs: Decimal[] = [];
      for (const xv of xs) {
        const fv = evalAstDecimal(ast, xv, Cls);
        if (!fv.ok || !fv.value) break;
        slopes.push(fv.value.div(xv));
        usedXs.push(xv);
      }
      if (slopes.length < 2) return;
      const aLast = slopes[slopes.length - 1];
      const aPrev = slopes[slopes.length - 2];
      if (aLast.sub(aPrev).abs().gt(1e-8) || aLast.abs().lte(1e-14)) return;

      const aSnap = snapConvergedNearInteger(aLast, aPrev, Cls, -14);
      const aVal = aSnap.value;
      const bs: Decimal[] = [];
      for (const xv of usedXs) {
        const fv = evalAstDecimal(ast, xv, Cls);
        if (!fv.ok || !fv.value) return;
        bs.push(fv.value.sub(aVal.mul(xv)));
      }
      const bLast = bs[bs.length - 1];
      const bPrev = bs[bs.length - 2];
      if (bLast.sub(bPrev).abs().gt(1e-6)) return;

      const bSnap = snapConvergedNearInteger(bLast, bPrev, Cls, -14);
      const aStr = aSnap.exact ? aSnap.exact.raw : formatDecimalToPrecision(aVal, precision);
      const aUni = aSnap.exact ? aSnap.exact.unicode : aStr.replace(/-/g, '−');
      const aTex = aSnap.exact ? aSnap.exact.latex : aStr;
      const aTermRaw = aStr === '1' ? 'x' : aStr === '-1' ? '-x' : `${aStr}*x`;
      const aTermUni = aUni === '1' ? 'x' : aUni === '−1' ? '−x' : `${aUni}x`;
      const aTermTex = aTex === '1' ? 'x' : aTex === '-1' ? '-x' : `${aTex}x`;

      const bVal = bSnap.value;
      const bZero = bVal.abs().lte(1e-14) && bLast.sub(bPrev).abs().lte(1e-12);
      const bStr = bSnap.exact ? bSnap.exact.raw : formatDecimalToPrecision(bVal, precision);
      const bAbsUni = bVal.isNegative() ? bStr.slice(1) : bStr;
      const eqRaw = bZero ? `y = ${aTermRaw}` : bVal.isNegative() ? `y = ${aTermRaw} - ${bAbsUni}` : `y = ${aTermRaw} + ${bStr}`;
      const eqUni = bZero ? `y = ${aTermUni}` : bVal.isNegative() ? `y = ${aTermUni} − ${bAbsUni}` : `y = ${aTermUni} + ${bStr}`;
      const eqTex = bZero ? `y = ${aTermTex}` : bVal.isNegative() ? `y = ${aTermTex} - ${bAbsUni}` : `y = ${aTermTex} + ${bStr}`;
      asymptotes.push({
        type: 'oblique',
        equationRaw: eqRaw,
        equationUnicode: eqUni,
        equationLatex: eqTex,
        side,
        description: isEn
          ? `Oblique asymptote as ${side === 'left' ? 'x → −∞' : 'x → +∞'}: ${eqUni}`
          : `Tiệm cận xiên khi ${side === 'left' ? 'x → −∞' : 'x → +∞'}: ${eqUni}`,
      });
    };

    if (negInfPt && negInfPt.rightLimit && negInfPt.rightLimit.kind !== 'finite') {
      checkObliqueSide('left');
    }
    if (posInfPt && posInfPt.leftLimit && posInfPt.leftLimit.kind !== 'finite') {
      checkObliqueSide('right');
    }
  }

  // STEP 14: M11 Independent Validation
  const validationNotes: string[] = [];
  if (intervalCertifiedAll) {
    validationNotes.push(
      isEn
        ? 'All monotonicity intervals have been independently sign-certified for f′(x).'
        : 'Mọi khoảng đồng biến/nghịch biến đã được kiểm chứng dấu f′(x) độc lập.'
    );
  } else {
    validationNotes.push(
      isEn
        ? 'Some intervals remain uncertified (marked "?" without sample-point guessing).'
        : 'Có khoảng chưa chứng nhận được dấu f′ (đánh dấu "?", không suy diễn từ điểm thử).'
    );
  }
  if (allRootsIsolated) {
    validationNotes.push(
      isEn
        ? 'All derivative zeros inside the study interval have been completely isolated.'
        : 'Toàn bộ nghiệm đạo hàm trong miền xét đã được cô lập đầy đủ.'
    );
  } else {
    validationNotes.push(
      isEn
        ? 'Warning: some roots may remain unisolated due to complexity bounds.'
        : 'Cảnh báo: có thể còn nghiệm chưa cô lập hết do giới hạn độ phức tạp.'
    );
  }

  const functionZeroSolution = computeFunctionZeroSolution({
    ast,
    derivAst: derivInfo.ast,
    points,
    intervals,
    effIntervals,
    natDom,
    effRangeLo,
    effRangeHi,
    periodicity,
    studyRange,
    precision,
    locale,
  });

  const hasUncertainInterval = intervals.some((iv) => iv.inDomain && iv.sign === 'uncertain');
  const hasApproxRoot = points.some((p) => p.xConfidence === 'APPROXIMATE');
  const hasUncertainLimit = points.some(
    (p) => p.leftLimit?.kind === 'uncertain' || p.rightLimit?.kind === 'uncertain'
  );

  let finalStatus: ValidationStatusCode = 'SUCCESS';
  if (numericalPrecisionLimitHit) {
    finalStatus = 'NUMERICAL_PRECISION_LIMIT';
  } else if (isDomainIncomplete) {
    finalStatus = 'ANALYSIS_INCOMPLETE';
  } else if (!allRootsIsolated) {
    finalStatus = 'ROOT_ISOLATION_FAILED';
  } else if (hasUncertainInterval || !intervalCertifiedAll) {
    finalStatus = 'SIGN_UNCERTAIN';
  } else if (hasUncertainLimit || !functionZeroSolution.allIsolated) {
    finalStatus = 'PARTIALLY_VERIFIED';
  } else if (hasApproxRoot) {
    finalStatus = 'SUCCESS_APPROXIMATE';
  }

  if (numericalPrecisionLimitHit) {
    validationNotes.push(
      isEn
        ? 'Numerical precision or arithmetic exponent range was exceeded while evaluating exact milestones.'
        : 'Vượt ngưỡng giới hạn độ chính xác hoặc tràn lũy thừa số học tại một số mốc.'
    );
  }
  if (hasUncertainLimit) {
    validationNotes.push(
      isEn
        ? 'One or more endpoint or discontinuity limits remain uncertain.'
        : 'Có giới hạn biên hoặc điểm gián đoạn chưa xác định được chắc chắn.'
    );
  }

  steps.push({
    step: 14,
    phase: 'D',
    name: isEn ? 'Independent verification & f(x) = 0 solution set' : 'Kiểm chứng độc lập & tìm nghiệm f(x) = 0',
    status: finalStatus === 'SUCCESS' ? 'ok' : 'warn',
    detail: isEn
      ? `Status: ${finalStatus} · f(x)=0: ${functionZeroSolution.summaryUnicode}`
      : `Trạng thái: ${finalStatus} · f(x)=0: ${functionZeroSolution.summaryUnicode}`,
  });

  // Rule §9: Never present variation table as verified when status is PARTIALLY_VERIFIED, ANALYSIS_INCOMPLETE, SIGN_UNCERTAIN, etc.
  const canRender = finalStatus === 'SUCCESS' || finalStatus === 'SUCCESS_APPROXIMATE';
  const draftStatuses: ReadonlySet<ValidationStatusCode> = new Set([
    'PARTIALLY_VERIFIED',
    'ANALYSIS_INCOMPLETE',
    'SIGN_UNCERTAIN',
    'ROOT_ISOLATION_FAILED',
    'NUMERICAL_PRECISION_LIMIT',
  ]);
  const isDraft = !canRender && points.length > 0 && draftStatuses.has(finalStatus);

  const summaryByStatus: Record<string, { vi: string; en: string }> = {
    SUCCESS: {
      vi: 'Phân tích hoàn tất & đã kiểm chứng độc lập.',
      en: 'Analysis complete & independently verified.',
    },
    SUCCESS_APPROXIMATE: {
      vi: 'Phân tích hoàn tất với nghiệm số độ chính xác cao.',
      en: 'Analysis complete with high-precision certified numerical roots.',
    },
    NUMERICAL_PRECISION_LIMIT: {
      vi: 'Vượt giới hạn số học / độ chính xác khi tính giá trị hàm (chỉ xem bản nháp).',
      en: 'Numerical arithmetic range or precision limit exceeded (draft preview only).',
    },
    ROOT_ISOLATION_FAILED: {
      vi: 'Không cô lập được toàn bộ nghiệm đạo hàm (chỉ xem bản nháp).',
      en: 'Derivative root isolation incomplete (draft preview only).',
    },
    SIGN_UNCERTAIN: {
      vi: 'Có khoảng chưa chứng nhận được dấu đạo hàm f′(x) (chỉ xem bản nháp).',
      en: 'Derivative sign remains uncertified on some intervals (draft preview only).',
    },
    ANALYSIS_INCOMPLETE: {
      vi: 'Phân tích miền hoặc nghiệm trên miền vô hạn chưa hoàn tất (chỉ xem bản nháp).',
      en: 'Domain or unbounded analysis is incomplete (draft preview only).',
    },
    PARTIALLY_VERIFIED: {
      vi: 'Kiểm chứng chỉ hoàn tất một phần (cận hoặc đối chiếu chưa đồng nhất).',
      en: 'Analysis is only partially verified (some limits or checks unresolved).',
    },
  };
  const chosenSummary = summaryByStatus[finalStatus] ?? summaryByStatus.PARTIALLY_VERIFIED;

  const effectiveDomainDescription = formatEffectiveDomainDescription(effIntervals, locale);
  const functionRangeDescription = computeFunctionImageRange(points, intervals, precision, locale);

  return {
    locale,
    originalInput: rawInput,
    normalizedInput: parseRes.normalizedInput,
    ast,
    rawFormula: `f(x) = ${rawFormula}`,
    unicodeFormula: `f(x) = ${unicodeFormula}`,
    latexFormula: `f(x) = ${latexFormula}`,
    supported: true,
    status: finalStatus,
    statusSummary: isEn ? chosenSummary.en : chosenSummary.vi,
    precision,
    studyRange,
    effectiveRangeLabel,
    naturalDomainDescription: natDom,
    effectiveDomainIntervals: effIntervals,
    effectiveDomainDescription,
    functionRangeDescription,
    periodicity,
    derivative: {
      ast: derivInfo.ast,
      raw: `f'(x) = ${encodeAstRaw(derivInfo.ast)}`,
      unicode: `f′(x) = ${encodeAstUnicode(derivInfo.ast)}`,
      latex: `f'(x) = ${encodeAstLatex(derivInfo.ast)}`,
      nonDiffConditions: derivInfo.nonDiffConditions,
    },
    secondDerivative: {
      ast: secondDerivInfo.ast,
      raw: `f''(x) = ${encodeAstRaw(secondDerivInfo.ast)}`,
      unicode: `f″(x) = ${encodeAstUnicode(secondDerivInfo.ast)}`,
      latex: `f''(x) = ${encodeAstLatex(secondDerivInfo.ast)}`,
    },
    criticalPoints: points,
    intervals,
    asymptotes,
    parametricFamilies,
    functionZeroSolution,
    diagnostics,
    warnings,
    steps,
    canRenderVariationTable: canRender,
    isDraftTable: isDraft,
    renderBlockReason: !canRender
      ? {
          vi: 'Chưa thể hiển thị bảng biến thiên hoàn chỉnh như đã được chứng minh vì có khoảng chưa chứng nhận được dấu hoặc nghiệm chưa cô lập hết.',
          en: 'Cannot display a fully verified variation table because some intervals or roots remain uncertified.',
          detail: validationNotes.join(' '),
        }
      : undefined,
    validationSummary: {
      intervalArithmeticCertified: intervalCertifiedAll,
      allRootsIsolated,
      notes: validationNotes,
    },
  };
}

// ============================================================
// HELPERS
// ============================================================

function subscriptNum(n: number): string {
  const subs: Record<string, string> = {
    '0': '₀',
    '1': '₁',
    '2': '₂',
    '3': '₃',
    '4': '₄',
    '5': '₅',
    '6': '₆',
    '7': '₇',
    '8': '₈',
    '9': '₉',
  };
  return String(n)
    .split('')
    .map((c) => subs[c] ?? c)
    .join('');
}

function intersectDomainWithStudyRange(
  intervals: DomainInterval[],
  lo: number,
  hi: number,
  loIncl: boolean,
  hiIncl: boolean,
  loExact: ExactNumberFormat | undefined,
  hiExact: ExactNumberFormat | undefined,
  precision: PrecisionLevel,
  loDecOverride?: Decimal,
  hiDecOverride?: Decimal
): DomainInterval[] {
  const Cls = getDecimalClass(precision);
  const res: DomainInterval[] = [];
  const loDec = loDecOverride ?? (Number.isFinite(lo) ? new Cls(lo) : undefined);
  const hiDec = hiDecOverride ?? (Number.isFinite(hi) ? new Cls(hi) : undefined);
  const studyLeft: DomainBound = !Number.isFinite(lo)
    ? { numeric: -Infinity, decimalStr: '-∞', inclusive: false, isInfinity: 'neg' }
    : {
        numeric: lo,
        decimalStr: formatDecimalToPrecision(loDec!, precision),
        decFull: loDec!.toString(),
        exact: loExact,
        inclusive: loIncl,
      };
  const studyRight: DomainBound = !Number.isFinite(hi)
    ? { numeric: Infinity, decimalStr: '+∞', inclusive: false, isInfinity: 'pos' }
    : {
        numeric: hi,
        decimalStr: formatDecimalToPrecision(hiDec!, precision),
        decFull: hiDec!.toString(),
        exact: hiExact,
        inclusive: hiIncl,
      };

  // Special exact check if studyRight is canonical period like 2*pi
  if (Number.isFinite(hi) && Math.abs(hi - 2 * Math.PI) < 1e-12 && !hiExact) {
    const p2 = getPiDecimal(Cls).mul(2);
    studyRight.decimalStr = formatDecimalToPrecision(p2, precision);
    studyRight.decFull = p2.toString();
    studyRight.exact = { raw: '2*pi', unicode: '2π', latex: '2\\pi', isExact: true };
  } else if (Number.isFinite(hi) && Math.abs(hi - Math.PI) < 1e-12 && !hiExact) {
    const p1 = getPiDecimal(Cls);
    studyRight.decimalStr = formatDecimalToPrecision(p1, precision);
    studyRight.decFull = p1.toString();
    studyRight.exact = { raw: 'pi', unicode: 'π', latex: '\\pi', isExact: true };
  }

  for (const iv of intervals) {
    const left =
      iv.left.numeric > studyLeft.numeric
        ? iv.left
        : studyLeft.numeric > iv.left.numeric
          ? studyLeft
          : { ...iv.left, inclusive: iv.left.inclusive && studyLeft.inclusive };

    const right =
      iv.right.numeric < studyRight.numeric
        ? iv.right
        : studyRight.numeric < iv.right.numeric
          ? studyRight
          : { ...iv.right, inclusive: iv.right.inclusive && studyRight.inclusive };

    if (left.numeric < right.numeric - 1e-12) {
      res.push({ left, right });
    } else if (Math.abs(left.numeric - right.numeric) <= 1e-12 && left.inclusive && right.inclusive) {
      res.push({ left, right: { ...left, inclusive: true }, isSinglePoint: true });
    }
  }
  return res;
}

function isInEffectiveDomain(x: number, intervals: DomainInterval[]): boolean {
  for (const iv of intervals) {
    if (iv.isSinglePoint) {
      if (Math.abs(x - iv.left.numeric) < 1e-11) return true;
      continue;
    }
    const okL = iv.left.inclusive ? x >= iv.left.numeric - 1e-11 : x > iv.left.numeric + 1e-11;
    const okR = iv.right.inclusive ? x <= iv.right.numeric + 1e-11 : x < iv.right.numeric - 1e-11;
    if (okL && okR) return true;
  }
  return false;
}

function formatEffectiveDomainDescription(
  effIntervals: DomainInterval[],
  locale: VTFsLocale
): { raw: string; unicode: string; latex: string } {
  const isEn = locale === 'en';
  if (effIntervals.length === 0) {
    return { raw: '∅', unicode: '∅', latex: '\\emptyset' };
  }
  if (
    effIntervals.length === 1 &&
    !effIntervals[0].isSinglePoint &&
    effIntervals[0].left.isInfinity === 'neg' &&
    effIntervals[0].right.isInfinity === 'pos'
  ) {
    return {
      raw: 'R = (-inf, +inf)',
      unicode: isEn ? 'ℝ = ]−∞, +∞[' : 'ℝ = (−∞; +∞)',
      latex: '\\mathbb{R}',
    };
  }
  const formatBound = (b: DomainBound, side: 'left' | 'right', mode: 'raw' | 'unicode' | 'latex'): string => {
    if (b.isInfinity) {
      if (mode === 'raw') return side === 'left' ? '-inf' : '+inf';
      if (mode === 'unicode') return side === 'left' ? '−∞' : '+∞';
      return side === 'left' ? '-\\infty' : '+\\infty';
    }
    if (b.exact) {
      return mode === 'raw' ? b.exact.raw : mode === 'unicode' ? b.exact.unicode : b.exact.latex;
    }
    return mode === 'unicode' ? b.decimalStr.replace(/-/g, '−') : b.decimalStr;
  };
  const sepDisp = isEn ? ', ' : '; ';
  const rawParts: string[] = [];
  const uniParts: string[] = [];
  const texParts: string[] = [];
  for (const iv of effIntervals) {
    if (iv.isSinglePoint) {
      rawParts.push(`{${formatBound(iv.left, 'left', 'raw')}}`);
      uniParts.push(`{${formatBound(iv.left, 'left', 'unicode')}}`);
      texParts.push(`\\{${formatBound(iv.left, 'left', 'latex')}\\}`);
    } else {
      const lB = iv.left.inclusive ? '[' : isEn ? ']' : '(';
      const rB = iv.right.inclusive ? ']' : isEn ? '[' : ')';
      rawParts.push(`${lB}${formatBound(iv.left, 'left', 'raw')}, ${formatBound(iv.right, 'right', 'raw')}${rB}`);
      uniParts.push(`${lB}${formatBound(iv.left, 'left', 'unicode')}${sepDisp}${formatBound(iv.right, 'right', 'unicode')}${rB}`);
      texParts.push(`${lB}${formatBound(iv.left, 'left', 'latex')}${sepDisp}${formatBound(iv.right, 'right', 'latex')}${rB}`);
    }
  }
  return {
    raw: rawParts.join(' U '),
    unicode: uniParts.join(' ∪ '),
    latex: texParts.join(' \\cup '),
  };
}

function computeFunctionImageRange(
  points: SpecialPoint[],
  intervals: SignInterval[],
  precision: PrecisionLevel,
  locale: VTFsLocale
): { raw: string; unicode: string; latex: string; isUncertain: boolean } {
  const isEn = locale === 'en';
  const Cls = getDecimalClass(precision);
  const sepDisp = isEn ? ', ' : '; ';
  const cmpTol = new Cls('1e-13');

  interface YEndpoint {
    kind: 'neg_inf' | 'pos_inf' | 'finite';
    num: number;
    dec?: Decimal;
    closed: boolean;
    hasExact: boolean;
    raw: string;
    unicode: string;
    latex: string;
  }

  interface YInterval {
    lo: YEndpoint;
    hi: YEndpoint;
    isSinglePoint?: boolean;
  }

  const sameFinite = (a: YEndpoint, b: YEndpoint): boolean => {
    if (a.kind !== 'finite' || b.kind !== 'finite') return false;
    if (a.dec && b.dec) return a.dec.sub(b.dec).abs().lte(cmpTol);
    return Math.abs(a.num - b.num) <= 1e-13;
  };

  const ltEndpoint = (a: YEndpoint, b: YEndpoint): boolean => {
    if (a.kind === 'neg_inf') return b.kind !== 'neg_inf';
    if (b.kind === 'neg_inf') return false;
    if (a.kind === 'pos_inf') return false;
    if (b.kind === 'pos_inf') return true;
    if (sameFinite(a, b)) return false;
    if (a.dec && b.dec) return a.dec.lt(b.dec);
    return a.num < b.num;
  };

  const makeFiniteEndpoint = (
    num: number,
    decimalStr: string,
    exact: ExactNumberFormat | undefined,
    closed: boolean
  ): YEndpoint => {
    let dec: Decimal | undefined;
    try {
      dec = new Cls(decimalStr);
    } catch {
      dec = Number.isFinite(num) ? new Cls(num) : undefined;
    }
    const cleanNum = Math.abs(num) === 0 ? 0 : num;
    return {
      kind: 'finite',
      num: cleanNum,
      dec,
      closed,
      hasExact: Boolean(exact),
      raw: exact?.raw ?? decimalStr,
      unicode: exact?.unicode ?? decimalStr.replace(/-/g, '−'),
      latex: exact?.latex ?? decimalStr,
    };
  };

  const makeLimitEndpoint = (lim: LimitResult | undefined): YEndpoint | null => {
    if (!lim || lim.kind === 'uncertain' || lim.kind === 'dne') return null;
    if (lim.kind === 'neg_inf') {
      return { kind: 'neg_inf', num: -Infinity, closed: false, hasExact: true, raw: '-inf', unicode: '−∞', latex: '-\\infty' };
    }
    if (lim.kind === 'pos_inf') {
      return { kind: 'pos_inf', num: Infinity, closed: false, hasExact: true, raw: '+inf', unicode: '+∞', latex: '+\\infty' };
    }
    if (typeof lim.numeric !== 'number' || !Number.isFinite(lim.numeric)) return null;
    const decStr = lim.decimalStr ?? formatDecimalToPrecision(new Cls(lim.numeric), precision);
    let dec: Decimal | undefined;
    try {
      dec = new Cls(decStr);
    } catch {
      dec = new Cls(lim.numeric);
    }
    return {
      kind: 'finite',
      num: Math.abs(lim.numeric) === 0 ? 0 : lim.numeric,
      dec,
      closed: false,
      hasExact: Boolean(lim.exact),
      raw: lim.exact?.raw ?? lim.displayRaw,
      unicode: lim.exact?.unicode ?? lim.displayUnicode,
      latex: lim.exact?.latex ?? lim.displayLatex,
    };
  };

  // 1. Collect values actually attained by f(x) inside effective domain
  const attainedPoints: YEndpoint[] = [];
  for (const pt of points) {
    if (pt.isInfinity || !pt.inDomain || !pt.fExists || !pt.fValue || !Number.isFinite(pt.fValue.numeric)) {
      continue;
    }
    attainedPoints.push(
      makeFiniteEndpoint(pt.fValue.numeric, pt.fValue.decimalStr, pt.fValue.exact, true)
    );
  }

  for (const iv of intervals) {
    if (!iv.inDomain || iv.monotonicity !== 'constant') continue;
    const lp = points.find((p) => p.id === iv.leftPointId);
    const rp = points.find((p) => p.id === iv.rightPointId);
    const candidate =
      (lp && !lp.isInfinity && lp.inDomain && lp.fExists && lp.fValue
        ? makeFiniteEndpoint(lp.fValue.numeric, lp.fValue.decimalStr, lp.fValue.exact, true)
        : null) ??
      (rp && !rp.isInfinity && rp.inDomain && rp.fExists && rp.fValue
        ? makeFiniteEndpoint(rp.fValue.numeric, rp.fValue.decimalStr, rp.fValue.exact, true)
        : null) ??
      makeLimitEndpoint(lp?.rightLimit) ??
      makeLimitEndpoint(rp?.leftLimit);
    if (candidate && candidate.kind === 'finite') {
      candidate.closed = true;
      attainedPoints.push(candidate);
    }
  }

  const pickPreferredEndpoint = (a: YEndpoint, b: YEndpoint, closed: boolean): YEndpoint => {
    const base = !a.hasExact && b.hasExact ? b : a;
    return { ...base, closed };
  };

  const upgradeFromAttained = (ep: YEndpoint): YEndpoint => {
    if (ep.kind !== 'finite' || ep.closed) return ep;
    const match = attainedPoints.find((ap) => sameFinite(ap, ep));
    if (match) return pickPreferredEndpoint(match, ep, true);
    return ep;
  };

  // 2. Collect monotonic branch image intervals
  const rawYIntervals: YInterval[] = [];
  let hasUncertain = false;

  for (const iv of intervals) {
    if (!iv.inDomain) continue;
    if (iv.sign === 'uncertain' || iv.monotonicity === 'uncertain') {
      hasUncertain = true;
      continue;
    }
    const lp = points.find((p) => p.id === iv.leftPointId);
    const rp = points.find((p) => p.id === iv.rightPointId);
    if (!lp || !rp) {
      hasUncertain = true;
      continue;
    }

    const epL =
      !lp.isInfinity && lp.inDomain && lp.fExists && lp.fValue
        ? makeFiniteEndpoint(lp.fValue.numeric, lp.fValue.decimalStr, lp.fValue.exact, true)
        : makeLimitEndpoint(lp.rightLimit);
    const epR =
      !rp.isInfinity && rp.inDomain && rp.fExists && rp.fValue
        ? makeFiniteEndpoint(rp.fValue.numeric, rp.fValue.decimalStr, rp.fValue.exact, true)
        : makeLimitEndpoint(rp.leftLimit);

    if (!epL || !epR) {
      hasUncertain = true;
      continue;
    }

    const ordered = ltEndpoint(epR, epL) ? [epR, epL] : [epL, epR];
    const lo = upgradeFromAttained(ordered[0]);
    const hi = upgradeFromAttained(ordered[1]);

    if (sameFinite(lo, hi)) {
      if (lo.closed || hi.closed || iv.monotonicity === 'constant') {
        const closedEp = pickPreferredEndpoint(lo, hi, true);
        rawYIntervals.push({ lo: closedEp, hi: closedEp, isSinglePoint: true });
      }
      continue;
    }

    rawYIntervals.push({ lo, hi });
  }

  for (const ap of attainedPoints) {
    rawYIntervals.push({ lo: ap, hi: ap, isSinglePoint: true });
  }

  if (hasUncertain && rawYIntervals.length === 0) {
    return {
      raw: '?',
      unicode: isEn ? 'Uncertain' : 'Chưa xác định',
      latex: '\\text{?}',
      isUncertain: true,
    };
  }

  if (rawYIntervals.length === 0) {
    return { raw: '∅', unicode: '∅', latex: '\\emptyset', isUncertain: false };
  }

  // 3. Sort & merge overlapping / touching intervals (preserving open limits unless attained)
  rawYIntervals.sort((a, b) => {
    if (sameFinite(a.lo, b.lo) || (a.lo.kind === b.lo.kind && a.lo.kind !== 'finite')) {
      return (a.lo.closed ? 0 : 1) - (b.lo.closed ? 0 : 1);
    }
    return ltEndpoint(a.lo, b.lo) ? -1 : 1;
  });

  const merged: YInterval[] = [];
  for (const cur of rawYIntervals) {
    if (merged.length === 0) {
      merged.push(cur);
      continue;
    }
    const prev = merged[merged.length - 1];
    const prevLoEqualCurLo =
      (prev.lo.kind === cur.lo.kind && prev.lo.kind !== 'finite') || sameFinite(prev.lo, cur.lo);
    if (prevLoEqualCurLo && !cur.lo.closed && prev.lo.closed) {
      prev.lo = pickPreferredEndpoint(prev.lo, cur.lo, true);
    }

    const touchSame =
      prev.hi.kind === 'finite' && cur.lo.kind === 'finite' && sameFinite(prev.hi, cur.lo);
    const overlaps = ltEndpoint(cur.lo, prev.hi) || (touchSame && (prev.hi.closed || cur.lo.closed));

    if (overlaps) {
      if (prev.isSinglePoint && cur.isSinglePoint && touchSame) {
        prev.hi = pickPreferredEndpoint(prev.hi, cur.hi, true);
        continue;
      }
      prev.isSinglePoint = false;
      const curHiSamePrevHi =
        (prev.hi.kind === cur.hi.kind && prev.hi.kind !== 'finite') || sameFinite(prev.hi, cur.hi);
      if (ltEndpoint(prev.hi, cur.hi)) {
        prev.hi = cur.hi;
      } else if (curHiSamePrevHi) {
        prev.hi = pickPreferredEndpoint(prev.hi, cur.hi, prev.hi.closed || cur.hi.closed);
      }
    } else {
      merged.push(cur);
    }
  }

  if (
    merged.length === 1 &&
    !merged[0].isSinglePoint &&
    merged[0].lo.kind === 'neg_inf' &&
    merged[0].hi.kind === 'pos_inf'
  ) {
    return {
      raw: hasUncertain ? '? (partial R)' : 'R = (-inf, +inf)',
      unicode: isEn ? 'ℝ = ]−∞, +∞[' : 'ℝ = (−∞; +∞)',
      latex: '\\mathbb{R}',
      isUncertain: hasUncertain,
    };
  }

  const rawParts: string[] = [];
  const uniParts: string[] = [];
  const texParts: string[] = [];
  for (const seg of merged) {
    if (seg.isSinglePoint || (sameFinite(seg.lo, seg.hi) && seg.lo.closed && seg.hi.closed)) {
      rawParts.push(`{${seg.lo.raw}}`);
      uniParts.push(`{${seg.lo.unicode}}`);
      texParts.push(`\\{${seg.lo.latex}\\}`);
    } else {
      const lB = seg.lo.closed ? '[' : isEn ? ']' : '(';
      const rB = seg.hi.closed ? ']' : isEn ? '[' : ')';
      rawParts.push(`${lB}${seg.lo.raw}, ${seg.hi.raw}${rB}`);
      uniParts.push(`${lB}${seg.lo.unicode}${sepDisp}${seg.hi.unicode}${rB}`);
      texParts.push(`${lB}${seg.lo.latex}${sepDisp}${seg.hi.latex}${rB}`);
    }
  }

  return {
    raw: rawParts.join(' U ') + (hasUncertain ? ' (partial)' : ''),
    unicode: uniParts.join(' ∪ ') + (hasUncertain ? (isEn ? ' (incomplete)' : ' (chưa đầy đủ)') : ''),
    latex: texParts.join(' \\cup '),
    isUncertain: hasUncertain,
  };
}

interface NonDiffCandidate {
  xNumeric: number;
  xDecimalStr: string;
  xDecFull: string;
  xExact?: ExactNumberFormat;
  confidence: ConfidenceLevel;
  reason: string;
}

function findNonDifferentiableCandidates(
  ast: ASTNode,
  lo: number,
  hi: number,
  precision: PrecisionLevel,
  locale: VTFsLocale = 'vi'
): NonDiffCandidate[] {
  const isEn = locale === 'en';
  const candidates: NonDiffCandidate[] = [];
  const solveArg = (arg: ASTNode, reason: string) => {
    if (!astContainsVariable(arg)) return;
    const sA = Number.isFinite(lo) ? lo : -30;
    const sB = Number.isFinite(hi) ? hi : 30;
    const rf = astToRationalFunction(arg);
    const roots = rf
      ? solvePolynomialRoots(rf.num, lo, hi, precision, locale).roots
      : isolateRootsOnBoundedInterval(arg, null, sA, sB, precision, 120, locale).roots;
    for (const r of roots) {
      candidates.push({
        xNumeric: r.xNumeric,
        xDecimalStr: r.xDecimalStr,
        xDecFull: r.xDec.toString(),
        xExact: r.xExact,
        confidence: r.confidence,
        reason,
      });
    }
  };

  const walk = (n: ASTNode) => {
    if (n.type === 'unary') {
      walk(n.arg);
      if (n.fn === 'abs') {
        solveArg(
          n.arg,
          isEn
            ? `Non-differentiable corner of absolute value |${encodeAstUnicode(n.arg)}| = 0`
            : `Điểm gãy giá trị tuyệt đối |${encodeAstUnicode(n.arg)}| = 0`
        );
      } else if (n.fn === 'sqrt' || n.fn === 'cbrt') {
        solveArg(
          n.arg,
          isEn
            ? `Infinite derivative at radical boundary (${encodeAstUnicode(n.arg)} = 0)`
            : `Đạo hàm vô hạn tại căn thức (${encodeAstUnicode(n.arg)} = 0)`
        );
      }
    } else if (n.type === 'nthroot') {
      walk(n.arg);
      solveArg(
        n.arg,
        isEn ? `Derivative undefined at ${n.n}-th root` : `Đạo hàm không tồn tại tại căn bậc ${n.n}`
      );
    } else if (n.type === 'binary') {
      walk(n.left);
      walk(n.right);
      if (n.op === '^') {
        const ratExp = getRationalExponentPair(n.right);
        if (ratExp && ratExp.q > 1 && Math.abs(ratExp.p) < ratExp.q) {
          solveArg(
            n.left,
            isEn
              ? `Derivative undefined at fractional power (${encodeAstUnicode(n.left)} = 0)`
              : `Đạo hàm không tồn tại tại lũy thừa hữu tỉ (${encodeAstUnicode(n.left)} = 0)`
          );
        }
      }
    }
  };
  walk(ast);
  return candidates;
}

function buildBlockedModel(
  rawInput: string,
  normalizedInput: string,
  ast: ASTNode | null,
  studyRange: StudyRangeConfig,
  precision: PrecisionLevel,
  status: ValidationStatusCode,
  message: string,
  steps: PipelineStepTrace[],
  locale: VTFsLocale = 'vi'
): MathematicalDataModel {
  return {
    locale,
    originalInput: rawInput,
    normalizedInput,
    ast,
    rawFormula: ast ? `f(x) = ${encodeAstRaw(ast)}` : rawInput,
    unicodeFormula: ast ? `f(x) = ${encodeAstUnicode(ast)}` : rawInput,
    latexFormula: ast ? `f(x) = ${encodeAstLatex(ast)}` : rawInput,
    supported: false,
    status,
    statusSummary: message,
    precision,
    studyRange,
    effectiveRangeLabel: '—',
    naturalDomainDescription: {
      raw: '—',
      unicode: '—',
      latex: '—',
      intervals: [],
      excludedPoints: [],
      isEmpty: true,
      isDiscretePointsOnly: false,
    },
    effectiveDomainIntervals: [],
    periodicity: {
      isPeriodic: false,
      hasInfiniteNonPeriodicExtrema: false,
      reason: message,
    },
    derivative: { ast: null, raw: '—', unicode: '—', latex: '—', nonDiffConditions: [] },
    criticalPoints: [],
    intervals: [],
    asymptotes: [],
    parametricFamilies: [],
    diagnostics: [message],
    warnings: [message],
    steps,
    canRenderVariationTable: false,
    isDraftTable: false,
    renderBlockReason: {
      vi: message,
      en: message,
      detail: message,
    },
    validationSummary: {
      intervalArithmeticCertified: false,
      allRootsIsolated: false,
      notes: [message],
    },
  };
}

function computeFunctionZeroSolution(params: {
  ast: ASTNode;
  derivAst: ASTNode;
  points: SpecialPoint[];
  intervals: SignInterval[];
  effIntervals: DomainInterval[];
  natDom: MathematicalDataModel['naturalDomainDescription'];
  effRangeLo: number;
  effRangeHi: number;
  periodicity: PeriodicityInfo;
  studyRange: StudyRangeConfig;
  precision: PrecisionLevel;
  locale: VTFsLocale;
}): FunctionZeroSolution {
  const {
    ast,
    derivAst,
    points,
    intervals,
    effIntervals,
    natDom,
    effRangeLo,
    effRangeHi,
    periodicity,
    studyRange,
    precision,
    locale,
  } = params;
  const isEn = locale === 'en';
  const Cls = getDecimalClass(precision);
  const zeroTol = Cls.pow(10, -(Math.min(precision, 25) - 6));
  const strictCertTol = Cls.pow(10, -(precision + 6));
  const sep = isEn ? ', ' : '; ';

  const zeroIntervals: FunctionZeroInterval[] = [];
  const parametricFamilies: ParametricFamilyInfo[] = [];
  const notes: string[] = [];
  let allIsolated = true;

  const formatBoundUnicode = (b: DomainBound): string => {
    if (b.isInfinity === 'neg') return '−∞';
    if (b.isInfinity === 'pos') return '+∞';
    return b.exact?.unicode ?? b.decimalStr;
  };
  const formatBoundLatex = (b: DomainBound): string => {
    if (b.isInfinity === 'neg') return '-\\infty';
    if (b.isInfinity === 'pos') return '+\\infty';
    return b.exact?.latex ?? b.decimalStr;
  };
  const makeIntervalNotation = (
    leftUni: string,
    rightUni: string,
    leftTex: string,
    rightTex: string,
    leftIncl: boolean,
    rightIncl: boolean
  ) => {
    const lB = leftIncl ? '[' : isEn ? ']' : '(';
    const rB = rightIncl ? ']' : isEn ? '[' : ')';
    return {
      unicode: `${lB}${leftUni}${sep}${rightUni}${rB}`,
      latex: `${lB}${leftTex}${sep}${rightTex}${rB}`,
    };
  };

  const rf = astToRationalFunction(ast);
  const rfIsZero = Boolean(rf && rf.num.every((c) => c.num === 0n));

  if (rfIsZero) {
    for (const iv of effIntervals) {
      if (iv.isSinglePoint) continue;
      const lU = formatBoundUnicode(iv.left);
      const rU = formatBoundUnicode(iv.right);
      const lT = formatBoundLatex(iv.left);
      const rT = formatBoundLatex(iv.right);
      const fmt = makeIntervalNotation(lU, rU, lT, rT, iv.left.inclusive, iv.right.inclusive);
      zeroIntervals.push({
        leftNumeric: iv.left.numeric,
        rightNumeric: iv.right.numeric,
        leftDisplay: lU,
        rightDisplay: rU,
        leftInclusive: iv.left.inclusive,
        rightInclusive: iv.right.inclusive,
        notationUnicode: fmt.unicode,
        notationLatex: fmt.latex,
      });
    }
  } else {
    for (const iv of intervals) {
      if (!iv.inDomain || iv.monotonicity !== 'constant') continue;
      const lp = points.find((p) => p.id === iv.leftPointId);
      const rp = points.find((p) => p.id === iv.rightPointId);
      if (!lp || !rp) continue;

      const lNum = lp.xNumeric;
      const rNum = rp.xNumeric;
      const midX =
        Number.isFinite(lNum) && Number.isFinite(rNum)
          ? (lNum + rNum) / 2
          : !Number.isFinite(lNum) && Number.isFinite(rNum)
            ? rNum - 1
            : Number.isFinite(lNum) && !Number.isFinite(rNum)
              ? lNum + 1
              : 0;
      const evMid = evalAstDecimal(ast, new Cls(midX), Cls);
      if (evMid.ok && evMid.value && evMid.value.abs().lte(zeroTol)) {
        const leftIncl = Boolean(lp.inDomain && !lp.isInfinity);
        const rightIncl = Boolean(rp.inDomain && !rp.isInfinity);
        const lU = lp.isInfinity === 'neg' ? '−∞' : lp.alias ?? lp.xExact?.unicode ?? lp.xDecimal;
        const rU = rp.isInfinity === 'pos' ? '+∞' : rp.alias ?? rp.xExact?.unicode ?? rp.xDecimal;
        const lT = lp.isInfinity === 'neg' ? '-\\infty' : lp.xExact?.latex ?? lp.xDecimal;
        const rT = rp.isInfinity === 'pos' ? '+\\infty' : rp.xExact?.latex ?? rp.xDecimal;
        const fmt = makeIntervalNotation(lU, rU, lT, rT, leftIncl, rightIncl);
        zeroIntervals.push({
          leftNumeric: lNum,
          rightNumeric: rNum,
          leftDisplay: lU,
          rightDisplay: rU,
          leftInclusive: leftIncl,
          rightInclusive: rightIncl,
          notationUnicode: fmt.unicode,
          notationLatex: fmt.latex,
        });
      }
    }
  }

  const isInsideZeroInterval = (xNum: number): boolean =>
    zeroIntervals.some((zi) => xNum >= zi.leftNumeric - 1e-11 && xNum <= zi.rightNumeric + 1e-11);

  const isValidZeroDomainPoint = (xNum: number, xDec: Decimal): boolean => {
    if (!Number.isFinite(xNum)) return false;
    if (!isInEffectiveDomain(xNum, effIntervals)) return false;
    if (natDom.excludedPoints.some((ep) => Math.abs(ep.numeric - xNum) < 1e-10)) return false;
    if (isInsideZeroInterval(xNum)) return false;
    const ev = evalAstDecimal(ast, xDec, Cls);
    return Boolean(ev.ok && ev.value && ev.value.abs().lte(zeroTol));
  };

  const candidates: Array<IsolatedRoot & { isBoundary?: boolean; isTangent?: boolean }> = [];
  const pushCandidate = (cand: IsolatedRoot & { isBoundary?: boolean; isTangent?: boolean }) => {
    if (!isValidZeroDomainPoint(cand.xNumeric, cand.xDec)) return;
    const existing = candidates.find((c) => Math.abs(c.xNumeric - cand.xNumeric) < 1e-10);
    if (existing) {
      if (!existing.xExact && cand.xExact) {
        existing.xExact = cand.xExact;
        existing.xDec = cand.xDec;
        existing.xDecimalStr = cand.xDecimalStr;
        existing.confidence = cand.confidence;
        existing.xErrorBound = cand.xErrorBound;
      }
      if (cand.isBoundary) existing.isBoundary = true;
      if (cand.isTangent) existing.isTangent = true;
      return;
    }
    candidates.push(cand);
  };

  if (!rfIsZero) {
    if (rf) {
      const res = solvePolynomialRoots(rf.num, effRangeLo, effRangeHi, precision, locale);
      allIsolated = allIsolated && res.allIsolated;
      for (const r of res.roots) pushCandidate(r);
      notes.push(...res.warnings);
    } else {
      for (const iv of effIntervals) {
        if (iv.isSinglePoint) continue;
        const scanA = Number.isFinite(iv.left.numeric)
          ? iv.left.numeric
          : Number.isFinite(iv.right.numeric)
            ? iv.right.numeric - 30
            : -30;
        const scanB = Number.isFinite(iv.right.numeric)
          ? iv.right.numeric
          : Number.isFinite(iv.left.numeric)
            ? iv.left.numeric + 30
            : 30;
        const res = isolateRootsOnBoundedInterval(ast, derivAst, scanA, scanB, precision, 120, locale);
        allIsolated = allIsolated && res.allIsolated;
        for (const r of res.roots) pushCandidate(r);
        for (const fam of res.parametricFamilies) {
          if (!parametricFamilies.some((f) => f.raw === fam.raw)) parametricFamilies.push(fam);
        }
        notes.push(...res.warnings);
      }

      // Unbounded monotonic tail rescue (e.g., ln(x) - 5 = 0 at x = e^5 > 30)
      const signOfPointSide = (pt: SpecialPoint, side: 'left' | 'right'): -1 | 0 | 1 => {
        if (pt.isInfinity) {
          const lim = side === 'right' ? pt.rightLimit : pt.leftLimit;
          if (!lim) return 0;
          if (lim.kind === 'pos_inf') return 1;
          if (lim.kind === 'neg_inf') return -1;
          if (lim.kind === 'finite' && typeof lim.numeric === 'number') {
            if (Math.abs(lim.numeric) <= 1e-12) return 0;
            return lim.numeric > 0 ? 1 : -1;
          }
          return 0;
        }
        if (pt.inDomain && pt.fExists && pt.fValue) {
          if (Math.abs(pt.fValue.numeric) <= 1e-12) return 0;
          return pt.fValue.numeric > 0 ? 1 : -1;
        }
        const lim = side === 'right' ? pt.rightLimit : pt.leftLimit;
        if (!lim) return 0;
        if (lim.kind === 'pos_inf') return 1;
        if (lim.kind === 'neg_inf') return -1;
        if (lim.kind === 'finite' && typeof lim.numeric === 'number') {
          if (Math.abs(lim.numeric) <= 1e-12) return 0;
          return lim.numeric > 0 ? 1 : -1;
        }
        return 0;
      };

      for (const siv of intervals) {
        if (!siv.inDomain || (siv.monotonicity !== 'increasing' && siv.monotonicity !== 'decreasing')) continue;
        const lp = points.find((p) => p.id === siv.leftPointId);
        const rp = points.find((p) => p.id === siv.rightPointId);
        if (!lp || !rp) continue;
        if (lp.isInfinity !== 'neg' && rp.isInfinity !== 'pos') continue;

        const hasRootInInterval = candidates.some(
          (c) => c.xNumeric > lp.xNumeric + 1e-10 && c.xNumeric < rp.xNumeric - 1e-10
        );
        if (hasRootInInterval) continue;

        const sL = signOfPointSide(lp, 'right');
        const sR = signOfPointSide(rp, 'left');
        if (sL === 0 || sR === 0 || sL * sR >= 0) continue;

        if (rp.isInfinity === 'pos') {
          let prevX = Math.max(30, Number.isFinite(lp.xNumeric) ? lp.xNumeric + 1 : 30);
          let prevEv = evalAstDecimal(ast, new Cls(prevX), Cls);
          for (let scale = 1; scale <= 18; scale++) {
            const nextX = prevX * 2;
            const nextEv = evalAstDecimal(ast, new Cls(nextX), Cls);
            if (prevEv.ok && prevEv.value && nextEv.ok && nextEv.value) {
              if ((prevEv.value.gt(0) && nextEv.value.lt(0)) || (prevEv.value.lt(0) && nextEv.value.gt(0))) {
                const tailRes = isolateRootsOnBoundedInterval(ast, derivAst, prevX, nextX, precision, 20, locale);
                for (const r of tailRes.roots) pushCandidate(r);
                break;
              }
            }
            prevX = nextX;
            prevEv = nextEv;
          }
        }
        if (lp.isInfinity === 'neg') {
          let prevX = Math.min(-30, Number.isFinite(rp.xNumeric) ? rp.xNumeric - 1 : -30);
          let prevEv = evalAstDecimal(ast, new Cls(prevX), Cls);
          for (let scale = 1; scale <= 18; scale++) {
            const nextX = prevX * 2;
            const nextEv = evalAstDecimal(ast, new Cls(nextX), Cls);
            if (prevEv.ok && prevEv.value && nextEv.ok && nextEv.value) {
              if ((prevEv.value.gt(0) && nextEv.value.lt(0)) || (prevEv.value.lt(0) && nextEv.value.gt(0))) {
                const tailRes = isolateRootsOnBoundedInterval(ast, derivAst, nextX, prevX, precision, 20, locale);
                for (const r of tailRes.roots) pushCandidate(r);
                break;
              }
            }
            prevX = nextX;
            prevEv = nextEv;
          }
        }
      }
    }

    // Merge domain boundaries, cusps, singletons, and tangent local extrema from SpecialPoint[]
    for (const pt of points) {
      if (pt.isInfinity || !pt.inDomain || !pt.fExists || !pt.fValue) continue;
      const isZeroPoint = pt.fValue.exact?.raw === '0' || Math.abs(pt.fValue.numeric) <= 1e-20;
      if (!isZeroPoint) continue;
      if (isInsideZeroInterval(pt.xNumeric)) continue;

      let xDec: Decimal;
      try {
        xDec = new Cls(pt.xDecimal);
      } catch {
        xDec = new Cls(pt.xNumeric);
      }
      const isBoundary =
        pt.pointTypes.includes('domain_boundary') || pt.pointTypes.includes('study_boundary');
      const isTangent =
        pt.pointTypes.includes('local_max') ||
        pt.pointTypes.includes('local_min') ||
        pt.pointTypes.includes('stationary_non_extremum');

      pushCandidate({
        xDec,
        xNumeric: pt.xNumeric,
        xDecimalStr: pt.xDecimal,
        xExact: pt.xExact,
        xErrorBound: pt.xErrorBound ?? (pt.xExact ? '0' : `< 10^-${precision}`),
        xIsolation: pt.xIsolation,
        confidence: pt.xConfidence,
        multiplicity: isTangent ? 2 : 1,
        method: pt.methodUsed,
        isBoundary,
        isTangent,
      });
    }
  }

  // Exact Euler number e check when ln/exp appear
  const astHasExpOrLn = (n: ASTNode): boolean => {
    if (n.type === 'unary') return n.fn === 'ln' || n.fn === 'exp' || astHasExpOrLn(n.arg);
    if (n.type === 'nthroot') return astHasExpOrLn(n.arg);
    if (n.type === 'binary') return astHasExpOrLn(n.left) || astHasExpOrLn(n.right);
    return false;
  };
  if (astHasExpOrLn(ast)) {
    const eDec = Cls.exp(1);
    for (const c of candidates) {
      if (c.xExact) continue;
      if (c.xDec.sub(eDec).abs().lt(1e-10)) {
        const ev = evalAstDecimal(ast, eDec, Cls);
        if (ev.ok && ev.value && ev.value.abs().lte(strictCertTol)) {
          c.xDec = eDec;
          c.xNumeric = eDec.toNumber();
          c.xDecimalStr = formatDecimalToPrecision(eDec, precision);
          c.xExact = { raw: 'e', unicode: 'e', latex: 'e', isExact: true };
          c.xErrorBound = '0';
          c.confidence = 'EXACT';
        }
      } else if (c.xDec.add(eDec).abs().lt(1e-10)) {
        const negE = eDec.neg();
        const ev = evalAstDecimal(ast, negE, Cls);
        if (ev.ok && ev.value && ev.value.abs().lte(strictCertTol)) {
          c.xDec = negE;
          c.xNumeric = negE.toNumber();
          c.xDecimalStr = formatDecimalToPrecision(negE, precision);
          c.xExact = { raw: '-e', unicode: '−e', latex: '-e', isExact: true };
          c.xErrorBound = '0';
          c.confidence = 'EXACT';
        }
      }
    }
  }

  candidates.sort((a, b) => a.xNumeric - b.xNumeric);

  let approxCounter = 1;
  const roots: FunctionZeroPoint[] = candidates.map((c, idx) => {
    const alias = !c.xExact ? `z${subscriptNum(approxCounter++)}` : undefined;
    return {
      id: `fzero_${idx}`,
      alias,
      xNumeric: c.xNumeric,
      xDecimal: c.xDecimalStr,
      xExact: c.xExact,
      xErrorBound: c.xErrorBound,
      xIsolation: c.xIsolation,
      confidence: c.confidence,
      multiplicity: c.multiplicity,
      method: c.method,
      isBoundary: c.isBoundary,
      isTangent: c.isTangent,
    };
  });

  // Build formatted solution set summary S = ...
  const uniParts: string[] = [];
  const texParts: string[] = [];

  for (const zi of zeroIntervals) {
    uniParts.push(zi.notationUnicode);
    texParts.push(zi.notationLatex);
  }

  if (roots.length > 0) {
    const discreteUni = roots.map((r) => (r.xExact ? r.xExact.unicode : r.alias ?? r.xDecimal)).join(sep);
    const discreteTex = roots
      .map((r) => (r.xExact ? r.xExact.latex : r.alias ? r.alias.replace(/([₀-₉]+)/g, '_{$1}') : r.xDecimal))
      .join(sep);
    uniParts.push(`{${discreteUni}}`);
    texParts.push(`\\left\\{${discreteTex}\\right\\}`);
  }

  let summaryUnicode = '';
  let summaryLatex = '';
  if (uniParts.length === 0 && parametricFamilies.length === 0) {
    summaryUnicode = 'S = ∅';
    summaryLatex = 'S = \\emptyset';
  } else if (uniParts.length > 0) {
    const periodHint =
      periodicity.isPeriodic && studyRange.mode === 'auto_real'
        ? isEn
          ? ' (in fundamental period)'
          : ' (trên 1 chu kỳ cơ sở)'
        : '';
    summaryUnicode = `S = ${uniParts.join(' ∪ ')}${periodHint}`;
    summaryLatex = `S = ${texParts.join(' \\cup ')}`;
  } else {
    summaryUnicode = parametricFamilies.map((f) => f.unicode).join(' ; ');
    summaryLatex = parametricFamilies.map((f) => f.latex).join(',\\; ');
  }

  return {
    roots,
    zeroIntervals,
    parametricFamilies,
    allIsolated,
    summaryUnicode,
    summaryLatex,
    notes,
  };
}
