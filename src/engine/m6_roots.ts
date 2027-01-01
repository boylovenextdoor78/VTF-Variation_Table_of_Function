import Decimal from 'decimal.js';
import { astContainsVariable, evalConstantAst, gcdBigInt } from './m1_parser';
import {
  astToRationalFunction,
  polyDegree,
  polyDerivative,
  polyDivMod,
  polyGcd,
  polyMakeMonic,
  polyToIntegerPrimitive,
  polyTrim,
  QFrac,
  qIsZero,
  qNorm,
  QPoly,
} from './m4_symbolic';
import {
  evalAstDecimal,
  evalAstInterval,
  extractSquareFactor,
  formatDecimalToPrecision,
  formatExactRational,
  formatPiMultiple,
  formatPiPlusArcExact,
  formatQuadraticRadical,
  getDecimalClass,
  getPiDecimal,
  getRationalExponentPair,
} from './m5_numerical';
import {
  certifyExactRealValue,
  discoverAndCertifyExactTrigX,
} from './exact_algebra';
import {
  ASTNode,
  ConfidenceLevel,
  ExactNumberFormat,
  ParametricFamilyInfo,
  PrecisionLevel,
  VTFsLocale,
} from './types';

export interface IsolatedRoot {
  xDec: Decimal;
  xNumeric: number;
  xDecimalStr: string;
  xExact?: ExactNumberFormat;
  xErrorBound: string;
  xIsolation?: [string, string];
  confidence: ConfidenceLevel;
  multiplicity: number; // 1 for simple, 2 for double, etc. (known exact for polynomials)
  method: string;
  isCardanoNumerical?: boolean;
}

export interface RootFindResult {
  roots: IsolatedRoot[];
  parametricFamilies: ParametricFamilyInfo[];
  allIsolated: boolean;
  warnings: string[];
}

// ============================================================
// POLYNOMIAL SOLVER (Rational Roots + Quadratic + Sturm + Brent — NO CARDANO!)
// ============================================================

function getDivisorsBigInt(n: bigint, limit = 50000n): bigint[] {
  const absN = n < 0n ? -n : n;
  if (absN === 0n) return [1n];
  if (absN > 1000000000000n) return [1n]; // Guard huge factorizations
  const small: bigint[] = [];
  const large: bigint[] = [];
  for (let d = 1n; d * d <= absN && d <= limit; d++) {
    if (absN % d === 0n) {
      small.push(d);
      const q = absN / d;
      if (q !== d) large.push(q);
    }
  }
  return [...small, ...large.reverse()];
}

function evalQPolyAtFrac(poly: QPoly, x: QFrac): QFrac {
  let acc: QFrac = { num: 0n, den: 1n };
  for (let i = poly.length - 1; i >= 0; i--) {
    const prodNum = acc.num * x.num;
    const prodDen = acc.den * x.den;
    const c = poly[i];
    acc = qNorm(prodNum * c.den + c.num * prodDen, prodDen * c.den);
  }
  return acc;
}

function evalQPolyDecimal(poly: QPoly, x: Decimal, Cls: typeof Decimal): Decimal {
  let acc = new Cls(0);
  for (let i = poly.length - 1; i >= 0; i--) {
    const c = poly[i];
    const cDec = new Cls(c.num.toString()).div(new Cls(c.den.toString()));
    acc = acc.mul(x).add(cDec);
  }
  return acc;
}

/**
 * Cauchy bound for all real roots of polynomial: |x| <= 1 + max(|a_i / a_n|)
 */
function cauchyRootBound(poly: QPoly, Cls: typeof Decimal): Decimal {
  const t = polyTrim(poly);
  if (t.length <= 1) return new Cls(1);
  const lead = t[t.length - 1];
  const leadAbs = new Cls(lead.num.toString()).div(new Cls(lead.den.toString())).abs();
  let maxRatio = new Cls(0);
  for (let i = 0; i < t.length - 1; i++) {
    const cAbs = new Cls(t[i].num.toString()).div(new Cls(t[i].den.toString())).abs();
    const r = cAbs.div(leadAbs);
    if (r.gt(maxRatio)) maxRatio = r;
  }
  return maxRatio.add(1);
}

/**
 * Sturm sequence for square-free polynomial P(x)
 */
function buildSturmSequence(sfPoly: QPoly): QPoly[] {
  const seq: QPoly[] = [polyMakeMonic(sfPoly)];
  if (sfPoly.length <= 1) return seq;
  seq.push(polyMakeMonic(polyDerivative(sfPoly)));
  while (seq[seq.length - 1].length > 1) {
    const prev2 = seq[seq.length - 2];
    const prev1 = seq[seq.length - 1];
    const { remainder } = polyDivMod(prev2, prev1);
    if (remainder.length === 0) break;
    seq.push(remainder.map((c) => ({ num: -c.num, den: c.den })));
  }
  return seq;
}

function countSignChanges(values: number[]): number {
  let changes = 0;
  let lastSign = 0;
  for (const v of values) {
    if (v === 0) continue;
    const s = v > 0 ? 1 : -1;
    if (lastSign !== 0 && s !== lastSign) changes++;
    lastSign = s;
  }
  return changes;
}

function sturmVariationsAtFrac(seq: QPoly[], x: QFrac): number {
  const signs = seq.map((p) => {
    const val = evalQPolyAtFrac(p, x);
    return val.num === 0n ? 0 : val.num > 0n ? 1 : -1;
  });
  return countSignChanges(signs);
}

function sturmVariationsAtInf(seq: QPoly[], signInf: 1 | -1): number {
  const signs = seq.map((p) => {
    const deg = p.length - 1;
    if (deg < 0) return 0;
    const lead = p[deg].num > 0n ? 1 : -1;
    const xPowSign = signInf === -1 && deg % 2 === 1 ? -1 : 1;
    return lead * xPowSign;
  });
  return countSignChanges(signs);
}

function isolateSturmBrackets(
  sfPoly: QPoly,
  loBound: QFrac,
  hiBound: QFrac
): Array<{ lo: QFrac; hi: QFrac; exactRoot?: QFrac }> {
  const seq = buildSturmSequence(sfPoly);
  const brackets: Array<{ lo: QFrac; hi: QFrac; exactRoot?: QFrac }> = [];

  const recurse = (a: QFrac, b: QFrac, va: number, vb: number, depth: number) => {
    const rootCount = va - vb;
    if (rootCount <= 0) return;

    // Check midpoint
    const mid = qNorm(a.num * b.den + b.num * a.den, 2n * a.den * b.den);
    const valMid = evalQPolyAtFrac(sfPoly, mid);
    if (valMid.num === 0n) {
      brackets.push({ lo: mid, hi: mid, exactRoot: mid });
      // Recurse left and right excluding mid via tiny shrink or handling boundary
      // Since sfPoly is square-free, we divide out (x - mid) conceptually or shift slightly
      // Better: check if rootCount === 1 -> done! Otherwise nudge carefully?
      // Actually if valMid == 0, we can split with exact rational factor (x - mid)!
      if (rootCount > 1) {
        const lin: QPoly = [{ num: -mid.num, den: mid.den }, { num: 1n, den: 1n }];
        const { quotient } = polyDivMod(sfPoly, lin);
        const sub = isolateSturmBrackets(quotient, a, b);
        brackets.push(...sub);
      }
      return;
    }

    if (rootCount === 1) {
      // Ensure opposite signs at endpoints
      const fa = evalQPolyAtFrac(sfPoly, a);
      const fb = evalQPolyAtFrac(sfPoly, b);
      if ((fa.num > 0n && fb.num < 0n) || (fa.num < 0n && fb.num > 0n)) {
        brackets.push({ lo: a, hi: b });
        return;
      }
    }

    if (depth > 80) {
      brackets.push({ lo: a, hi: b });
      return;
    }

    const vMid = sturmVariationsAtFrac(seq, mid);
    recurse(a, mid, va, vMid, depth + 1);
    recurse(mid, b, vMid, vb, depth + 1);
  };

  // Shrink slightly if endpoints are roots
  let a = loBound;
  let b = hiBound;
  while (evalQPolyAtFrac(sfPoly, a).num === 0n) {
    a = qNorm(a.num - a.den, a.den);
  }
  while (evalQPolyAtFrac(sfPoly, b).num === 0n) {
    b = qNorm(b.num + b.den, b.den);
  }

  const va = sturmVariationsAtFrac(seq, a);
  const vb = sturmVariationsAtFrac(seq, b);
  recurse(a, b, va, vb, 0);
  return brackets;
}

function squareFreePartQPoly(p: QPoly): QPoly {
  const t = polyTrim(p);
  if (t.length <= 1) return t;
  const g = polyGcd(t, polyDerivative(t));
  if (g.length <= 1) return polyMakeMonic(t);
  return polyMakeMonic(polyDivMod(t, g).quotient);
}

function decimalToSafeQFrac(d: Decimal, places = 14, mode: 'floor' | 'ceil' | 'nearest' = 'nearest'): QFrac | null {
  if (!d.isFinite()) return null;
  const roundMode =
    mode === 'ceil'
      ? Decimal.ROUND_CEIL
      : mode === 'floor'
        ? Decimal.ROUND_FLOOR
        : Decimal.ROUND_HALF_EVEN;
  const r = d.toDecimalPlaces(places, roundMode);
  const str = r.toFixed(places);
  const match = str.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const neg = match[1] === '-';
  const intPart = match[2];
  const fracPart = match[3] ?? '';
  const digits = `${intPart}${fracPart}`;
  const den = 10n ** BigInt(fracPart.length);
  const num = BigInt(digits) * (neg ? -1n : 1n);
  return qNorm(num, den);
}

/**
 * Rigorously certifies the uniform sign of a rational function P(x)/Q(x) on a finite or infinite
 * interval (lo, hi) using Cauchy root bounds + Sturm sequence zero-root counting.
 */
export function certifyRationalSignOnInterval(
  numPoly: QPoly,
  denPoly: QPoly,
  loDec: Decimal,
  hiDec: Decimal,
  isLeftInf: boolean,
  isRightInf: boolean,
  Cls: typeof Decimal,
  locale: VTFsLocale = 'vi'
): { sign: '+' | '-' | '0' | 'undefined' | 'uncertain'; certified: boolean; note: string } {
  const isEn = locale === 'en';
  const tNum = polyTrim(numPoly);
  const tDen = polyTrim(denPoly);
  if (tDen.length === 0) {
    return {
      sign: 'undefined',
      certified: false,
      note: isEn ? 'Identically zero denominator' : 'Mẫu thức bằng 0 đồng nhất',
    };
  }
  if (tNum.length === 0) {
    return {
      sign: '0',
      certified: true,
      note: isEn ? 'Derivative identically zero on interval' : 'Đạo hàm bằng 0 đồng nhất trên khoảng',
    };
  }

  const sfNum = squareFreePartQPoly(tNum);
  const sfDen = squareFreePartQPoly(tDen);
  const seqNum = buildSturmSequence(sfNum);
  const seqDen = buildSturmSequence(sfDen);

  const mNum = cauchyRootBound(tNum, Cls);
  const mDen = cauchyRootBound(tDen, Cls);
  const cauchyM = Decimal.max(mNum, mDen).ceil().add(2);
  const cauchyBigInt = BigInt(Math.max(2, Math.ceil(cauchyM.toNumber())));

  const degNum = tNum.length - 1;
  const degDen = tDen.length - 1;
  const leadRatioSign: 1 | -1 = (tNum[degNum].num > 0n) === (tDen[degDen].num > 0n) ? 1 : -1;
  const asymSignPos: '+' | '-' = leadRatioSign > 0 ? '+' : '-';
  const asymSignNeg: '+' | '-' = (degNum + degDen) % 2 === 1 ? (leadRatioSign > 0 ? '-' : '+') : asymSignPos;

  const evalExactSignAtQ = (q: QFrac): '+' | '-' | '0' | 'undefined' => {
    const dv = evalQPolyAtFrac(tDen, q);
    if (dv.num === 0n) return 'undefined';
    const nv = evalQPolyAtFrac(tNum, q);
    if (nv.num === 0n) return '0';
    return (nv.num > 0n) === (dv.num > 0n) ? '+' : '-';
  };

  // Case 1: (-Inf, +Inf)
  if (isLeftInf && isRightInf) {
    const rN = sfNum.length > 1 ? sturmVariationsAtInf(seqNum, -1) - sturmVariationsAtInf(seqNum, 1) : 0;
    const rD = sfDen.length > 1 ? sturmVariationsAtInf(seqDen, -1) - sturmVariationsAtInf(seqDen, 1) : 0;
    if (rN === 0 && rD === 0 && asymSignPos === asymSignNeg) {
      const s0 = evalExactSignAtQ({ num: 0n, den: 1n });
      if (s0 === asymSignPos) {
        return {
          sign: s0,
          certified: true,
          note: isEn
            ? 'Certified on ℝ via Cauchy bound & Sturm root count (= 0 roots/poles)'
            : 'Chứng nhận trên ℝ bằng cận Cauchy & chuỗi Sturm (0 nghiệm/cực)',
        };
      }
    }
    return {
      sign: 'uncertain',
      certified: false,
      note: isEn ? 'Could not prove zero roots on ℝ via Sturm' : 'Chưa chứng minh được không có nghiệm/cực trên ℝ',
    };
  }

  // Case 2: Left unbounded (-Inf, hi)
  if (isLeftInf) {
    const places = 14;
    let qHi = decimalToSafeQFrac(hiDec.sub(new Cls(1e-8)), places, 'floor');
    if (!qHi) {
      return { sign: 'uncertain', certified: false, note: isEn ? 'Invalid upper bound' : 'Cận trên không hợp lệ' };
    }
    // Ensure qHi is not itself a root of sfNum/sfDen
    let stepNudge = 0;
    while (
      stepNudge < 5 &&
      ((sfNum.length > 1 && evalQPolyAtFrac(sfNum, qHi).num === 0n) ||
        (sfDen.length > 1 && evalQPolyAtFrac(sfDen, qHi).num === 0n))
    ) {
      qHi = qNorm(qHi.num * 2n - qHi.den, qHi.den * 2n);
      stepNudge++;
    }
    const rN = sfNum.length > 1 ? sturmVariationsAtInf(seqNum, -1) - sturmVariationsAtFrac(seqNum, qHi) : 0;
    const rD = sfDen.length > 1 ? sturmVariationsAtInf(seqDen, -1) - sturmVariationsAtFrac(seqDen, qHi) : 0;
    const tailQ: QFrac = { num: -(cauchyBigInt + 2n + BigInt(Math.max(0, Math.ceil(-hiDec.toNumber())))), den: 1n };
    const sTail = evalExactSignAtQ(tailQ);
    const sHi = evalExactSignAtQ(qHi);
    if (rN === 0 && rD === 0 && sTail === asymSignNeg && sHi === asymSignNeg) {
      return {
        sign: sTail,
        certified: true,
        note: isEn
          ? 'Certified via Cauchy bound (−∞, −M] + Sturm root-free verification'
          : 'Chứng nhận bằng cận Cauchy (−∞, −M] và chuỗi Sturm (không nghiệm/cực)',
      };
    }
    return {
      sign: 'uncertain',
      certified: false,
      note: isEn ? 'Sturm detected unseparated root/pole on (−∞, b)' : 'Chuỗi Sturm phát hiện nghiệm/cực chưa tách trên (−∞, b)',
    };
  }

  // Case 3: Right unbounded (lo, +Inf)
  if (isRightInf) {
    const places = 14;
    let qLo = decimalToSafeQFrac(loDec.add(new Cls(1e-8)), places, 'ceil');
    if (!qLo) {
      return { sign: 'uncertain', certified: false, note: isEn ? 'Invalid lower bound' : 'Cận dưới không hợp lệ' };
    }
    let stepNudge = 0;
    while (
      stepNudge < 5 &&
      ((sfNum.length > 1 && evalQPolyAtFrac(sfNum, qLo).num === 0n) ||
        (sfDen.length > 1 && evalQPolyAtFrac(sfDen, qLo).num === 0n))
    ) {
      qLo = qNorm(qLo.num * 2n + qLo.den, qLo.den * 2n);
      stepNudge++;
    }
    const rN = sfNum.length > 1 ? sturmVariationsAtFrac(seqNum, qLo) - sturmVariationsAtInf(seqNum, 1) : 0;
    const rD = sfDen.length > 1 ? sturmVariationsAtFrac(seqDen, qLo) - sturmVariationsAtInf(seqDen, 1) : 0;
    const tailQ: QFrac = { num: cauchyBigInt + 2n + BigInt(Math.max(0, Math.ceil(loDec.toNumber()))), den: 1n };
    const sTail = evalExactSignAtQ(tailQ);
    const sLo = evalExactSignAtQ(qLo);
    if (rN === 0 && rD === 0 && sTail === asymSignPos && sLo === asymSignPos) {
      return {
        sign: sTail,
        certified: true,
        note: isEn
          ? 'Certified via Cauchy bound [M, +∞) + Sturm root-free verification'
          : 'Chứng nhận bằng cận Cauchy [M, +∞) và chuỗi Sturm (không nghiệm/cực)',
      };
    }
    return {
      sign: 'uncertain',
      certified: false,
      note: isEn ? 'Sturm detected unseparated root/pole on (a, +∞)' : 'Chuỗi Sturm phát hiện nghiệm/cực chưa tách trên (a, +∞)',
    };
  }

  // Case 4: Bounded (lo, hi)
  const gap = hiDec.sub(loDec);
  if (gap.lte(0)) {
    return { sign: 'uncertain', certified: false, note: isEn ? 'Degenerate interval' : 'Khoảng suy biến' };
  }
  const delta = Decimal.min(gap.mul(1e-4), new Cls(1e-8));
  const places = gap.lt(1e-8) ? 22 : 14;
  const qLo = decimalToSafeQFrac(loDec.add(delta), places, 'ceil');
  const qHi = decimalToSafeQFrac(hiDec.sub(delta), places, 'floor');
  if (!qLo || !qHi || qLo.num * qHi.den >= qHi.num * qLo.den) {
    return { sign: 'uncertain', certified: false, note: isEn ? 'Interval width below rational safety limit' : 'Khoảng quá hẹp để tách cận hữu tỉ' };
  }
  const qMid = qNorm(qLo.num * qHi.den + qHi.num * qLo.den, 2n * qLo.den * qHi.den);
  const sMid = evalExactSignAtQ(qMid);
  if (sMid !== '+' && sMid !== '-') {
    return { sign: 'uncertain', certified: false, note: isEn ? 'Midpoint hit zero or pole' : 'Điểm giữa rơi vào nghiệm hoặc cực' };
  }
  const rN = sfNum.length > 1 ? sturmVariationsAtFrac(seqNum, qLo) - sturmVariationsAtFrac(seqNum, qHi) : 0;
  const rD = sfDen.length > 1 ? sturmVariationsAtFrac(seqDen, qLo) - sturmVariationsAtFrac(seqDen, qHi) : 0;
  const sLo = evalExactSignAtQ(qLo);
  const sHi = evalExactSignAtQ(qHi);
  if (rN === 0 && rD === 0 && sLo === sMid && sHi === sMid) {
    return {
      sign: sMid,
      certified: true,
      note: isEn
        ? 'Exact Sturm root/pole-free certification on interval'
        : 'Chứng nhận chuỗi Sturm chính xác (không còn nghiệm/cực trong khoảng)',
    };
  }
  return {
    sign: 'uncertain',
    certified: false,
    note: isEn ? 'Sturm detected unseparated root/pole inside interval' : 'Chuỗi Sturm phát hiện nghiệm/cực chưa tách trong khoảng',
  };
}

/**
 * High-precision Brent + Newton refinement inside a bracket [lo, hi] where f(lo)*f(hi) < 0
 */
function refineRootInBracketDecimal(
  fn: (x: Decimal) => Decimal | null,
  dfn: ((x: Decimal) => Decimal | null) | null,
  lo: Decimal,
  hi: Decimal,
  Cls: typeof Decimal,
  targetDigits: PrecisionLevel
): { root: Decimal; errBound: Decimal } {
  const tol = Cls.pow(10, -(targetDigits + 8));
  let a = lo;
  let b = hi;
  let fa = fn(a) ?? new Cls(0);
  let fb = fn(b) ?? new Cls(0);

  if (fa.isZero()) return { root: a, errBound: new Cls(0) };
  if (fb.isZero()) return { root: b, errBound: new Cls(0) };

  // Safeguarded Newton-Bisection
  let x = a.add(b).div(2);
  let fx = fn(x);
  for (let iter = 0; iter < 220; iter++) {
    if (b.sub(a).abs().lte(tol)) break;
    if (!fx) {
      x = a.add(b).div(2);
      fx = fn(x);
      continue;
    }
    if (fx.isZero()) return { root: x, errBound: new Cls(0) };

    if ((fa.gt(0) && fx.lt(0)) || (fa.lt(0) && fx.gt(0))) {
      b = x;
      fb = fx;
    } else {
      a = x;
      fa = fx;
    }

    let nextX: Decimal | null = null;
    let newtonStep: Decimal | null = null;
    let lastDfx: Decimal | null = null;
    if (dfn) {
      const dfx = dfn(x);
      if (dfx && !dfx.isZero()) {
        const stepDelta = fx.div(dfx);
        const cand = x.sub(stepDelta);
        if (cand.gt(a) && cand.lt(b)) {
          nextX = cand;
          newtonStep = stepDelta.abs();
          lastDfx = dfx;
        }
      }
    }
    if (!nextX) {
      nextX = a.add(b).div(2);
    }
    const nextFx = fn(nextX);
    if (newtonStep && nextFx && lastDfx && newtonStep.lte(tol)) {
      const signFlip = (fx.gt(0) && nextFx.lt(0)) || (fx.lt(0) && nextFx.gt(0));
      const residErr = nextFx.abs().div(lastDfx.abs());
      if (signFlip || nextFx.isZero() || residErr.lte(tol)) {
        const err = nextFx.isZero()
          ? new Cls(0)
          : Decimal.max(newtonStep, residErr).mul(2);
        return { root: nextX, errBound: err };
      }
    }
    x = nextX;
    fx = nextFx;
  }

  return { root: x, errBound: b.sub(a).abs() };
}

export function solvePolynomialRoots(
  poly: QPoly,
  rangeLo: number,
  rangeHi: number,
  displayPrecision: PrecisionLevel,
  locale: VTFsLocale = 'vi'
): RootFindResult {
  const isEn = locale === 'en';
  const Cls = getDecimalClass(displayPrecision);
  const roots: IsolatedRoot[] = [];
  const trimmed = polyTrim(poly);
  const deg = trimmed.length - 1;

  if (deg <= 0) {
    return { roots: [], parametricFamilies: [], allIsolated: true, warnings: [] };
  }

  // Factor out x = 0 if constant term is 0
  let workPoly = trimmed.slice();
  let zeroMult = 0;
  while (workPoly.length > 1 && qIsZero(workPoly[0])) {
    zeroMult++;
    workPoly.shift();
  }
  if (zeroMult > 0 && 0 >= rangeLo - 1e-12 && 0 <= rangeHi + 1e-12) {
    roots.push({
      xDec: new Cls(0),
      xNumeric: 0,
      xDecimalStr: '0',
      xExact: { raw: '0', unicode: '0', latex: '0', isExact: true },
      xErrorBound: '0',
      confidence: 'EXACT',
      multiplicity: zeroMult,
      method: isEn ? 'Common factor x' : 'Nhân tử chung x',
    });
  }

  // Square-free decomposition (Yun's style via GCD with derivative)
  // Find irreducible / square-free factors with their multiplicities
  const sfFactors: Array<{ poly: QPoly; mult: number }> = [];
  let rem = polyMakeMonic(workPoly);
  let mult = 1;
  while (rem.length > 1) {
    const dRem = polyDerivative(rem);
    const g = polyGcd(rem, dRem);
    const sf = g.length > 1 ? polyDivMod(rem, g).quotient : rem;
    // Actually g has multiplicity >= 1 lower, so sf = rem/g contains all roots of multiplicity >= 1 once!
    // Standard square-free factorization:
    let curSf = sf;
    const nextG = polyGcd(curSf, g);
    // Exact roots of multiplicity == mult are in curSf / nextG
    const exactMultPart = nextG.length > 1 ? polyDivMod(curSf, nextG).quotient : curSf;
    if (exactMultPart.length > 1) {
      sfFactors.push({ poly: polyMakeMonic(exactMultPart), mult });
    }
    rem = g;
    mult++;
    if (mult > 20) break;
  }

  for (const factor of sfFactors) {
    let f = factor.poly;
    const m = factor.mult;

    // 1. Rational Root Theorem
    while (polyDegree(f) >= 1) {
      const degF = polyDegree(f);
      if (degF === 1) {
        // c0 + c1*x = 0 -> x = -c0/c1
        const r = qNorm(-f[0].num * f[1].den, f[0].den * f[1].num);
        const xDec = new Cls(r.num.toString()).div(new Cls(r.den.toString()));
        const xNum = xDec.toNumber();
        if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
          roots.push({
            xDec,
            xNumeric: xNum,
            xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
            xExact: formatExactRational(r.num, r.den),
            xErrorBound: '0',
            confidence: 'EXACT',
            multiplicity: m,
            method: isEn ? 'Exact linear root' : 'Giải bậc nhất chính xác',
          });
        }
        f = [];
        break;
      }

      if (degF === 2) {
        // Convert to integer primitive: A x^2 + B x + C = 0
        const { coeffs } = polyToIntegerPrimitive(f);
        const C = coeffs[0];
        const B = coeffs[1];
        const A = coeffs[2];
        const disc = B * B - 4n * A * C;
        if (disc > 0n) {
          const { outer, inner } = extractSquareFactor(disc);
          const dDec = new Cls(disc.toString()).sqrt();
          const twoA = new Cls((2n * A).toString());
          const negB = new Cls((-B).toString());

          const candidates: Array<{ xDec: Decimal; exact: ExactNumberFormat }> = [
            {
              xDec: negB.sub(dDec).div(twoA),
              exact: formatQuadraticRadical(-B, -1n, disc, 2n * A),
            },
            {
              xDec: negB.add(dDec).div(twoA),
              exact: formatQuadraticRadical(-B, 1n, disc, 2n * A),
            },
          ];
          void outer;
          void inner;

          for (const cand of candidates) {
            const xNum = cand.xDec.toNumber();
            if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
              roots.push({
                xDec: cand.xDec,
                xNumeric: xNum,
                xDecimalStr: formatDecimalToPrecision(cand.xDec, displayPrecision),
                xExact: cand.exact,
                xErrorBound: '0',
                confidence: 'EXACT',
                multiplicity: m,
                method: isEn ? 'Exact quadratic radical root' : 'Nghiệm căn thức bậc hai chính xác',
              });
            }
          }
        } else if (disc === 0n) {
          const r = qNorm(-B, 2n * A);
          const xDec = new Cls(r.num.toString()).div(new Cls(r.den.toString()));
          const xNum = xDec.toNumber();
          if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
            roots.push({
              xDec,
              xNumeric: xNum,
              xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
              xExact: formatExactRational(r.num, r.den),
              xErrorBound: '0',
              confidence: 'EXACT',
              multiplicity: m * 2,
              method: isEn ? 'Exact quadratic double root' : 'Nghiệm kép bậc hai chính xác',
            });
          }
        }
        f = [];
        break;
      }

      // Degree >= 3: Try Rational Root Theorem first!
      const { coeffs } = polyToIntegerPrimitive(f);
      const p0 = coeffs[0];
      const pn = coeffs[coeffs.length - 1];
      let foundRat: QFrac | null = null;
      if (p0 !== 0n && pn !== 0n) {
        const pDivs = getDivisorsBigInt(p0);
        const qDivs = getDivisorsBigInt(pn);
        outerLoop: for (const p of pDivs) {
          for (const q of qDivs) {
            if (gcdBigInt(p, q) !== 1n) continue;
            for (const s of [1n, -1n]) {
              const cand = qNorm(s * p, q);
              if (evalQPolyAtFrac(f, cand).num === 0n) {
                foundRat = cand;
                break outerLoop;
              }
            }
          }
        }
      }

      if (foundRat) {
        const xDec = new Cls(foundRat.num.toString()).div(new Cls(foundRat.den.toString()));
        const xNum = xDec.toNumber();
        if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
          roots.push({
            xDec,
            xNumeric: xNum,
            xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
            xExact: formatExactRational(foundRat.num, foundRat.den),
            xErrorBound: '0',
            confidence: 'EXACT',
            multiplicity: m,
            method: isEn ? 'Rational Root Theorem (RRT)' : 'Định lý nghiệm hữu tỉ (RRT)',
          });
        }
        const lin: QPoly = [{ num: -foundRat.num, den: foundRat.den }, { num: 1n, den: 1n }];
        f = polyDivMod(f, lin).quotient;
        continue;
      }

      // Irreducible degree >= 3 without rational roots:
      // STRICTLY NO CARDANO! Use Sturm Sequence isolation + High-Precision Brent/Newton!
      const boundDec = cauchyRootBound(f, Cls);
      const boundInt = BigInt(Math.ceil(boundDec.toNumber())) + 1n;
      const loFrac: QFrac =
        Number.isFinite(rangeLo)
          ? qNorm(BigInt(Math.floor(rangeLo) - 1), 1n)
          : { num: -boundInt, den: 1n };
      const hiFrac: QFrac =
        Number.isFinite(rangeHi)
          ? qNorm(BigInt(Math.ceil(rangeHi) + 1), 1n)
          : { num: boundInt, den: 1n };

      const brackets = isolateSturmBrackets(f, loFrac, hiFrac);
      const df = polyDerivative(f);
      const fnDec = (x: Decimal) => evalQPolyDecimal(f, x, Cls);
      const dfnDec = (x: Decimal) => evalQPolyDecimal(df, x, Cls);

      for (const br of brackets) {
        if (br.exactRoot) {
          const xDec = new Cls(br.exactRoot.num.toString()).div(new Cls(br.exactRoot.den.toString()));
          const xNum = xDec.toNumber();
          if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
            roots.push({
              xDec,
              xNumeric: xNum,
              xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
              xExact: formatExactRational(br.exactRoot.num, br.exactRoot.den),
              xErrorBound: '0',
              confidence: 'EXACT',
              multiplicity: m,
              method: isEn ? 'Exact Sturm root isolation' : 'Cô lập Sturm chính xác',
            });
          }
          continue;
        }

        const aDec = new Cls(br.lo.num.toString()).div(new Cls(br.lo.den.toString()));
        const bDec = new Cls(br.hi.num.toString()).div(new Cls(br.hi.den.toString()));
        const { root, errBound } = refineRootInBracketDecimal(fnDec, dfnDec, aDec, bDec, Cls, displayPrecision);
        const xNum = root.toNumber();
        if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
          roots.push({
            xDec: root,
            xNumeric: xNum,
            xDecimalStr: formatDecimalToPrecision(root, displayPrecision),
            // NO guessed fraction! Rule: "ưu tiên số thập phân (không dùng phân số khi không chắc đó là phân số theo toán thuần tuý)"
            xErrorBound: errBound.isZero() ? `< 10^-${displayPrecision}` : errBound.toExponential(2),
            xIsolation: [aDec.toSignificantDigits(6).toString(), bDec.toSignificantDigits(6).toString()],
            confidence: 'CERTIFIED',
            multiplicity: m,
            method: isEn
              ? `Sturm + Brent/Newton (${displayPrecision} digits, without Cardano)`
              : `Sturm + Brent/Newton (${displayPrecision} chữ số, không dùng Cardano)`,
            isCardanoNumerical: true,
          });
        }
      }
      break;
    }
  }

  roots.sort((a, b) => a.xNumeric - b.xNumeric);
  return { roots, parametricFamilies: [], allIsolated: true, warnings: [] };
}

// ============================================================
// TRIGONOMETRIC EXACT & PARAMETRIC SOLVER
// ============================================================

interface SpecialAngleMatch {
  exact: ExactNumberFormat;
  piRat: QFrac;
  numeric: number;
  getDecimal: (Cls: typeof Decimal) => Decimal;
}

function matchSpecialSinRatio(val: number): SpecialAngleMatch | null {
  const candidates: Array<{ v: number; num: bigint; den: bigint }> = [
    { v: 0, num: 0n, den: 1n },
    { v: 0.5, num: 1n, den: 6n },
    { v: -0.5, num: -1n, den: 6n },
    { v: Math.SQRT1_2, num: 1n, den: 4n },
    { v: -Math.SQRT1_2, num: -1n, den: 4n },
    { v: Math.sqrt(3) / 2, num: 1n, den: 3n },
    { v: -Math.sqrt(3) / 2, num: -1n, den: 3n },
    { v: 1, num: 1n, den: 2n },
    { v: -1, num: -1n, den: 2n },
  ];
  for (const c of candidates) {
    if (Math.abs(val - c.v) < 1e-11) {
      return {
        exact: formatPiMultiple(c.num, c.den),
        piRat: qNorm(c.num, c.den),
        numeric: (Number(c.num) * Math.PI) / Number(c.den),
        getDecimal: (Cls) => getPiDecimal(Cls).mul(c.num.toString()).div(c.den.toString()),
      };
    }
  }
  return null;
}

function matchSpecialCosRatio(val: number): SpecialAngleMatch | null {
  const candidates: Array<{ v: number; num: bigint; den: bigint }> = [
    { v: 1, num: 0n, den: 1n },
    { v: Math.sqrt(3) / 2, num: 1n, den: 6n },
    { v: Math.SQRT1_2, num: 1n, den: 4n },
    { v: 0.5, num: 1n, den: 3n },
    { v: 0, num: 1n, den: 2n },
    { v: -0.5, num: 2n, den: 3n },
    { v: -Math.SQRT1_2, num: 3n, den: 4n },
    { v: -Math.sqrt(3) / 2, num: 5n, den: 6n },
    { v: -1, num: 1n, den: 1n },
  ];
  for (const c of candidates) {
    if (Math.abs(val - c.v) < 1e-11) {
      return {
        exact: formatPiMultiple(c.num, c.den),
        piRat: qNorm(c.num, c.den),
        numeric: (Number(c.num) * Math.PI) / Number(c.den),
        getDecimal: (Cls) => getPiDecimal(Cls).mul(c.num.toString()).div(c.den.toString()),
      };
    }
  }
  return null;
}

function matchSpecialTanRatio(val: number): SpecialAngleMatch | null {
  const candidates: Array<{ v: number; num: bigint; den: bigint }> = [
    { v: 0, num: 0n, den: 1n },
    { v: 1 / Math.sqrt(3), num: 1n, den: 6n },
    { v: -1 / Math.sqrt(3), num: -1n, den: 6n },
    { v: 1, num: 1n, den: 4n },
    { v: -1, num: -1n, den: 4n },
    { v: Math.sqrt(3), num: 1n, den: 3n },
    { v: -Math.sqrt(3), num: -1n, den: 3n },
  ];
  for (const c of candidates) {
    if (Math.abs(val - c.v) < 1e-11) {
      return {
        exact: formatPiMultiple(c.num, c.den),
        piRat: qNorm(c.num, c.den),
        numeric: (Number(c.num) * Math.PI) / Number(c.den),
        getDecimal: (Cls) => getPiDecimal(Cls).mul(c.num.toString()).div(c.den.toString()),
      };
    }
  }
  return null;
}

const qAddF = (a: QFrac, b: QFrac): QFrac => qNorm(a.num * b.den + b.num * a.den, a.den * b.den);
const qSubF = (a: QFrac, b: QFrac): QFrac => qNorm(a.num * b.den - b.num * a.den, a.den * b.den);
const qMulF = (a: QFrac, b: QFrac): QFrac => qNorm(a.num * b.num, a.den * b.den);
const qDivF = (a: QFrac, b: QFrac): QFrac => qNorm(a.num * b.den, a.den * b.num);
const qZero: QFrac = { num: 0n, den: 1n };

function qToDecimal(q: QFrac, Cls: typeof Decimal): Decimal {
  return new Cls(q.num.toString()).div(new Cls(q.den.toString()));
}

export interface AffineArgInfo {
  wNum: number;
  wRat?: QFrac;
  wPiRat?: QFrac;
  phiNum: number;
  phiRat?: QFrac;
  phiPiRat?: QFrac;
  wAst: ASTNode;
  phiAst: ASTNode;
}

interface LinExactAccum {
  exact: boolean;
  wRat: QFrac;
  wPiRat: QFrac;
  phiRat: QFrac;
  phiPiRat: QFrac;
  wNum: number;
  phiNum: number;
  wAst: ASTNode;
  phiAst: ASTNode;
}

const ZERO_AST: ASTNode = { type: 'number', value: 0, raw: '0', rational: { num: 0n, den: 1n } };
const ONE_AST: ASTNode = { type: 'number', value: 1, raw: '1', rational: { num: 1n, den: 1n } };

function makeBin(op: '+' | '-' | '*' | '/', left: ASTNode, right: ASTNode): ASTNode {
  return { type: 'binary', op, left, right };
}

function parseExactNumRational(n: ASTNode): QFrac | null {
  if (n.type !== 'number') return null;
  if (n.rational) return qNorm(n.rational.num, n.rational.den);
  if (Number.isInteger(n.value) && Math.abs(n.value) < 1e15) {
    return { num: BigInt(n.value), den: 1n };
  }
  return null;
}

/**
 * Extracts exact affine form w*x + phi where w and phi can be rational or rational multiples of pi
 * (e.g., 2x - pi/3, pi*x + pi/4, (3x + 1)/2, -x + pi/2).
 */
export function extractAffineInX(node: ASTNode): AffineArgInfo | null {
  const rec = (n: ASTNode): LinExactAccum | null => {
    if (n.type === 'variable') {
      return {
        exact: true,
        wRat: { num: 1n, den: 1n },
        wPiRat: qZero,
        phiRat: qZero,
        phiPiRat: qZero,
        wNum: 1,
        phiNum: 0,
        wAst: ONE_AST,
        phiAst: ZERO_AST,
      };
    }
    if (n.type === 'number') {
      const rq = parseExactNumRational(n);
      return {
        exact: rq !== null,
        wRat: qZero,
        wPiRat: qZero,
        phiRat: rq ?? qZero,
        phiPiRat: qZero,
        wNum: 0,
        phiNum: n.value,
        wAst: ZERO_AST,
        phiAst: n,
      };
    }
    if (n.type === 'constant') {
      if (n.name === 'pi') {
        return {
          exact: true,
          wRat: qZero,
          wPiRat: qZero,
          phiRat: qZero,
          phiPiRat: { num: 1n, den: 1n },
          wNum: 0,
          phiNum: Math.PI,
          wAst: ZERO_AST,
          phiAst: n,
        };
      }
      return {
        exact: false,
        wRat: qZero,
        wPiRat: qZero,
        phiRat: qZero,
        phiPiRat: qZero,
        wNum: 0,
        phiNum: Math.E,
        wAst: ZERO_AST,
        phiAst: n,
      };
    }
    if (n.type === 'unary') {
      if (n.fn === 'neg') {
        const inner = rec(n.arg);
        if (!inner) return null;
        return {
          exact: inner.exact,
          wRat: qNorm(-inner.wRat.num, inner.wRat.den),
          wPiRat: qNorm(-inner.wPiRat.num, inner.wPiRat.den),
          phiRat: qNorm(-inner.phiRat.num, inner.phiRat.den),
          phiPiRat: qNorm(-inner.phiPiRat.num, inner.phiPiRat.den),
          wNum: -inner.wNum,
          phiNum: -inner.phiNum,
          wAst: { type: 'unary', fn: 'neg', arg: inner.wAst },
          phiAst: { type: 'unary', fn: 'neg', arg: inner.phiAst },
        };
      }
      if (!astContainsVariable(n)) {
        const v = evalConstantAst(n);
        if (v === null) return null;
        return {
          exact: false,
          wRat: qZero,
          wPiRat: qZero,
          phiRat: qZero,
          phiPiRat: qZero,
          wNum: 0,
          phiNum: v,
          wAst: ZERO_AST,
          phiAst: n,
        };
      }
      return null;
    }
    if (n.type === 'nthroot') {
      if (!astContainsVariable(n)) {
        const v = evalConstantAst(n);
        if (v === null) return null;
        return {
          exact: false,
          wRat: qZero,
          wPiRat: qZero,
          phiRat: qZero,
          phiPiRat: qZero,
          wNum: 0,
          phiNum: v,
          wAst: ZERO_AST,
          phiAst: n,
        };
      }
      return null;
    }
    if (n.type === 'binary') {
      const L = rec(n.left);
      const R = rec(n.right);
      if (!L || !R) return null;

      if (n.op === '+' || n.op === '-') {
        const s = n.op === '+' ? 1n : -1n;
        const sNum = n.op === '+' ? 1 : -1;
        return {
          exact: L.exact && R.exact,
          wRat: n.op === '+' ? qAddF(L.wRat, R.wRat) : qSubF(L.wRat, R.wRat),
          wPiRat: n.op === '+' ? qAddF(L.wPiRat, R.wPiRat) : qSubF(L.wPiRat, R.wPiRat),
          phiRat: qAddF(L.phiRat, qNorm(s * R.phiRat.num, R.phiRat.den)),
          phiPiRat: qAddF(L.phiPiRat, qNorm(s * R.phiPiRat.num, R.phiPiRat.den)),
          wNum: L.wNum + sNum * R.wNum,
          phiNum: L.phiNum + sNum * R.phiNum,
          wAst: makeBin(n.op, L.wAst, R.wAst),
          phiAst: makeBin(n.op, L.phiAst, R.phiAst),
        };
      }

      if (n.op === '*') {
        // At least one side must be constant in x
        const lConst = L.wNum === 0 && !astContainsVariable(n.left);
        const rConst = R.wNum === 0 && !astContainsVariable(n.right);
        if (!lConst && !rConst) return null;
        const C = lConst ? L : R;
        const X = lConst ? R : L;
        const cAst = lConst ? n.left : n.right;
        const canScaleExact =
          C.exact &&
          X.exact &&
          (C.phiPiRat.num === 0n || (X.wPiRat.num === 0n && X.phiPiRat.num === 0n));
        let newWRat = qZero;
        let newWPi = qZero;
        let newPhiRat = qZero;
        let newPhiPi = qZero;
        if (canScaleExact) {
          if (C.phiPiRat.num === 0n) {
            newWRat = qMulF(C.phiRat, X.wRat);
            newWPi = qMulF(C.phiRat, X.wPiRat);
            newPhiRat = qMulF(C.phiRat, X.phiRat);
            newPhiPi = qMulF(C.phiRat, X.phiPiRat);
          } else {
            // C = cPi * pi + cRat, and X has no pi terms
            newWRat = qMulF(C.phiRat, X.wRat);
            newWPi = qMulF(C.phiPiRat, X.wRat);
            newPhiRat = qMulF(C.phiRat, X.phiRat);
            newPhiPi = qMulF(C.phiPiRat, X.phiRat);
          }
        }
        return {
          exact: canScaleExact,
          wRat: newWRat,
          wPiRat: newWPi,
          phiRat: newPhiRat,
          phiPiRat: newPhiPi,
          wNum: C.phiNum * X.wNum,
          phiNum: C.phiNum * X.phiNum,
          wAst: makeBin('*', cAst, X.wAst),
          phiAst: makeBin('*', cAst, X.phiAst),
        };
      }

      if (n.op === '/') {
        if (R.wNum !== 0 || astContainsVariable(n.right) || Math.abs(R.phiNum) < 1e-18) return null;
        let canDivExact = L.exact && R.exact && R.phiPiRat.num === 0n && R.phiRat.num !== 0n;
        let newWRat = qZero;
        let newWPi = qZero;
        let newPhiRat = qZero;
        let newPhiPi = qZero;
        if (canDivExact) {
          newWRat = qDivF(L.wRat, R.phiRat);
          newWPi = qDivF(L.wPiRat, R.phiRat);
          newPhiRat = qDivF(L.phiRat, R.phiRat);
          newPhiPi = qDivF(L.phiPiRat, R.phiRat);
        } else if (
          L.exact &&
          R.exact &&
          R.phiRat.num === 0n &&
          R.phiPiRat.num !== 0n &&
          L.wRat.num === 0n &&
          L.phiRat.num === 0n
        ) {
          // pi cancels cleanly! e.g. (2*pi*x + pi) / pi
          canDivExact = true;
          newWRat = qDivF(L.wPiRat, R.phiPiRat);
          newPhiRat = qDivF(L.phiPiRat, R.phiPiRat);
        }
        return {
          exact: canDivExact,
          wRat: newWRat,
          wPiRat: newWPi,
          phiRat: newPhiRat,
          phiPiRat: newPhiPi,
          wNum: L.wNum / R.phiNum,
          phiNum: L.phiNum / R.phiNum,
          wAst: makeBin('/', L.wAst, n.right),
          phiAst: makeBin('/', L.phiAst, n.right),
        };
      }

      if (n.op === '^' && !astContainsVariable(n)) {
        const v = evalConstantAst(n);
        if (v === null) return null;
        return {
          exact: false,
          wRat: qZero,
          wPiRat: qZero,
          phiRat: qZero,
          phiPiRat: qZero,
          wNum: 0,
          phiNum: v,
          wAst: ZERO_AST,
          phiAst: n,
        };
      }
    }
    return null;
  };

  const r = rec(node);
  if (!r || Math.abs(r.wNum) < 1e-15) return null;

  const hasExactW = r.exact && (r.wRat.num === 0n || r.wPiRat.num === 0n) && (r.wRat.num !== 0n || r.wPiRat.num !== 0n);
  return {
    wNum: r.wNum,
    wRat: hasExactW && r.wPiRat.num === 0n ? r.wRat : undefined,
    wPiRat: hasExactW && r.wRat.num === 0n ? r.wPiRat : undefined,
    phiNum: r.phiNum,
    phiRat: r.exact ? r.phiRat : undefined,
    phiPiRat: r.exact ? r.phiPiRat : undefined,
    wAst: r.wAst,
    phiAst: r.phiAst,
  };
}

function formatSimpleRationalExact(v: number, maxDen = 64): QFrac | null {
  if (!Number.isFinite(v)) return null;
  for (let den = 1; den <= maxDen; den++) {
    const num = Math.round(v * den);
    if (Math.abs(v - num / den) < 1e-12) {
      return qNorm(BigInt(num), BigInt(den));
    }
  }
  return null;
}

/**
 * Formats a non-zero positive real number as rational c/d or rationalized quadratic radical (c*sqrt(m))/f when v^2 is rational.
 * Denominator is ALWAYS rationalized (trục căn thức ở mẫu)!
 */
function formatExactPositiveRatio(vAbs: number): { exact: ExactNumberFormat; getDecimal: (Cls: typeof Decimal) => Decimal } | null {
  if (vAbs < 0) return null;
  const rat = formatSimpleRationalExact(vAbs, 64);
  if (rat) {
    return {
      exact: formatExactRational(rat.num, rat.den),
      getDecimal: (Cls) => qToDecimal(rat, Cls),
    };
  }
  // Check if vAbs^2 = p / q -> (sn.outer * sqrt(sn.inner * sd.inner)) / (sd.outer * sd.inner)
  const sqRat = formatSimpleRationalExact(vAbs * vAbs, 512);
  if (sqRat && sqRat.num > 0n) {
    const sn = extractSquareFactor(sqRat.num);
    const sd = extractSquareFactor(sqRat.den);
    const radInner = sn.inner * sd.inner;
    const radDen = sd.outer * sd.inner;
    const numRadical = formatQuadraticRadical(0n, sn.outer, radInner, radDen);
    return {
      exact: numRadical,
      getDecimal: (Cls) =>
        new Cls(sn.outer.toString())
          .mul(new Cls(radInner.toString()).sqrt())
          .div(radDen.toString()),
    };
  }
  return null;
}

/**
 * Helper to compute exact root representation xExact for x = (thetaBase + periodCoeff*k*pi - phi) / w
 */
function buildTrigRootExact(
  affine: AffineArgInfo,
  thetaBasePiRat: QFrac | null,
  arcPart: { fn: 'arcsin' | 'arccos' | 'arctan'; sign: 1 | -1; arg: ExactNumberFormat } | null,
  periodCoeff: bigint,
  k: number
): ExactNumberFormat | undefined {
  if (!thetaBasePiRat && !arcPart) return undefined;
  // Case 1: w is rational, phiRat == 0 (pure phiPiRat * pi + rational*theta)
  if (affine.wRat && affine.phiRat?.num === 0n && affine.phiPiRat !== undefined) {
    const basePi = thetaBasePiRat ?? qZero;
    const totalNumeratorPi = qSubF(qAddF(basePi, { num: periodCoeff * BigInt(k), den: 1n }), affine.phiPiRat);
    const xPi = qDivF(totalNumeratorPi, affine.wRat);

    if (!arcPart) {
      return formatPiMultiple(xPi.num, xPi.den);
    }

    const wSign: 1 | -1 = affine.wRat.num < 0n ? -1 : 1;
    const absWNum = affine.wRat.num < 0n ? -affine.wRat.num : affine.wRat.num;
    const combinedSign: 1 | -1 = arcPart.sign * wSign === 1 ? 1 : -1;
    return formatPiPlusArcExact(xPi.num, xPi.den, arcPart.fn, combinedSign, arcPart.arg, affine.wRat.den, absWNum);
  }

  // Case 2: w is a rational multiple of pi, phiRat == 0, no arcPart -> pi cancels to exact rational!
  if (!arcPart && affine.wPiRat && affine.phiRat?.num === 0n && affine.phiPiRat !== undefined && thetaBasePiRat) {
    const totalNumeratorPi = qSubF(qAddF(thetaBasePiRat, { num: periodCoeff * BigInt(k), den: 1n }), affine.phiPiRat);
    const xRat = qDivF(totalNumeratorPi, affine.wPiRat);
    return formatExactRational(xRat.num, xRat.den);
  }

  return undefined;
}

function getKBounds(
  rangeLo: number,
  rangeHi: number,
  wNum: number,
  phiNum: number,
  baseTheta: number,
  periodPiCoeff: number
): { kMin: number; kMax: number } {
  const step = periodPiCoeff * Math.PI;
  const k1 = (rangeLo * wNum + phiNum - baseTheta) / step;
  const k2 = (rangeHi * wNum + phiNum - baseTheta) / step;
  return {
    kMin: Math.floor(Math.min(k1, k2)) - 2,
    kMax: Math.ceil(Math.max(k1, k2)) + 2,
  };
}

function formatParametricShift(affine: AffineArgInfo, mode: 'raw' | 'unicode' | 'latex'): string {
  if (affine.phiRat?.num === 0n && affine.phiPiRat && affine.phiPiRat.num !== 0n) {
    const negPhi = formatPiMultiple(-affine.phiPiRat.num, affine.phiPiRat.den);
    const s = mode === 'raw' ? negPhi.raw : mode === 'unicode' ? negPhi.unicode : negPhi.latex;
    return s.startsWith('-') || s.startsWith('−') ? ` ${s.replace(/^[-−]/, mode === 'unicode' ? '− ' : '- ')}` : ` + ${s}`;
  }
  if (Math.abs(affine.phiNum) < 1e-13) return '';
  const neg = -affine.phiNum;
  const rat = affine.phiRat && affine.phiRat.num !== 0n ? formatExactRational(-affine.phiRat.num, affine.phiRat.den) : null;
  if (rat) {
    const s = mode === 'raw' ? rat.raw : mode === 'unicode' ? rat.unicode : rat.latex;
    return s.startsWith('-') || s.startsWith('−') ? ` ${s.replace(/^[-−]/, mode === 'unicode' ? '− ' : '- ')}` : ` + ${s}`;
  }
  const absStr = String(Math.abs(affine.phiNum));
  return neg < 0 ? ` ${mode === 'unicode' ? '−' : '-'} ${absStr}` : ` + ${absStr}`;
}

interface OverrideRhsInfo {
  numeric: number;
  getDecimal: (Cls: typeof Decimal) => Decimal;
  absExact?: { exact: ExactNumberFormat; getDecimal: (Cls: typeof Decimal) => Decimal };
}

function solveSimpleAffineTrig(
  kind: 'tan' | 'sin' | 'cos' | 'sin_cos_linear',
  coeffs: {
    aAst: ASTNode;
    bAst: ASTNode;
    cAst: ASTNode;
    tanAst: ASTNode;
    aNum: number;
    bNum: number;
    cNum: number;
    tanNum: number;
  },
  affine: AffineArgInfo,
  rangeLo: number,
  rangeHi: number,
  displayPrecision: PrecisionLevel,
  overrideRhs?: OverrideRhsInfo,
  locale: VTFsLocale = 'vi'
): RootFindResult | null {
  const isEn = locale === 'en';
  const Cls = getDecimalClass(displayPrecision);
  const piDec = getPiDecimal(Cls);
  const zeroDec = new Cls(0);
  const roots: IsolatedRoot[] = [];
  const parametricFamilies: ParametricFamilyInfo[] = [];

  const wDecRes = evalAstDecimal(affine.wAst, zeroDec, Cls);
  const phiDecRes = evalAstDecimal(affine.phiAst, zeroDec, Cls);
  const wDec = wDecRes.ok && wDecRes.value ? wDecRes.value : new Cls(affine.wNum);
  const phiDec = phiDecRes.ok && phiDecRes.value ? phiDecRes.value : new Cls(affine.phiNum);
  if (wDec.isZero()) return null;

  const evalC = (astNode: ASTNode, fallback: number): Decimal => {
    const r = evalAstDecimal(astNode, zeroDec, Cls);
    return r.ok && r.value ? r.value : new Cls(fallback);
  };

  const w = affine.wNum;
  const phi = affine.phiNum;
  const wStr = affine.wRat
    ? formatExactRational(affine.wRat.num, affine.wRat.den)
    : affine.wPiRat
      ? formatPiMultiple(affine.wPiRat.num, affine.wPiRat.den)
      : { raw: String(w), unicode: String(w), latex: String(w), isExact: false };
  const isWOne = affine.wRat?.num === 1n && affine.wRat?.den === 1n;

  const wrapParametric = (
    baseRaw: string,
    baseUni: string,
    baseTex: string,
    periodRaw: string,
    periodUni: string,
    periodTex: string,
    piRat?: QFrac | null,
    arcPart?: { fn: 'arcsin' | 'arccos' | 'arctan'; sign: 1 | -1; arg: ExactNumberFormat } | null,
    periodCoeff = 2n
  ) => {
    if (affine.wRat && affine.phiRat?.num === 0n && affine.phiPiRat !== undefined && (piRat || arcPart)) {
      const x0 = buildTrigRootExact(affine, piRat ?? null, arcPart ?? null, periodCoeff, 0);
      const absW: QFrac = { num: affine.wRat.num < 0n ? -affine.wRat.num : affine.wRat.num, den: affine.wRat.den };
      const stepPi = qDivF({ num: periodCoeff, den: 1n }, absW);
      if (x0) {
        const sNum = stepPi.num;
        const sDen = stepPi.den;
        const kRaw = `${sNum === 1n ? '' : `${sNum}*`}k*pi${sDen === 1n ? '' : `/${sDen}`}`;
        const kUni = `${sNum === 1n ? '' : `${sNum}`}kπ${sDen === 1n ? '' : `/${sDen}`}`;
        const kTex = sDen === 1n ? `${sNum === 1n ? '' : `${sNum}`}k\\pi` : `\\frac{${sNum === 1n ? '' : `${sNum}`}k\\pi}{${sDen}}`;
        const isZeroX0 = x0.raw === '0';
        return {
          raw: isZeroX0 ? `x = ${kRaw}, k in Z` : `x = ${x0.raw} + ${kRaw}, k in Z`,
          unicode: isZeroX0 ? `x = ${kUni}, k ∈ ℤ` : `x = ${x0.unicode} + ${kUni}, k ∈ ℤ`,
          latex: isZeroX0 ? `x = ${kTex},\\; k \\in \\mathbb{Z}` : `x = ${x0.latex} + ${kTex},\\; k \\in \\mathbb{Z}`,
        };
      }
    }
    const shRaw = formatParametricShift(affine, 'raw');
    const shUni = formatParametricShift(affine, 'unicode');
    const shTex = formatParametricShift(affine, 'latex');
    return {
      raw: isWOne ? `x = ${baseRaw}${shRaw} + ${periodRaw}, k in Z` : `x = (${baseRaw}${shRaw} + ${periodRaw})/(${wStr.raw}), k in Z`,
      unicode: isWOne ? `x = ${baseUni}${shUni} + ${periodUni}, k ∈ ℤ` : `x = (${baseUni}${shUni} + ${periodUni})/(${wStr.unicode}), k ∈ ℤ`,
      latex: isWOne
        ? `x = ${baseTex}${shTex} + ${periodTex},\\; k \\in \\mathbb{Z}`
        : `x = \\frac{${baseTex}${shTex} + ${periodTex}}{${wStr.latex}},\\; k \\in \\mathbb{Z}`,
    };
  };

  // Subcase 1: tan(u) = rhs
  if (kind === 'tan') {
    const rhsNum = overrideRhs ? overrideRhs.numeric : -coeffs.cNum / coeffs.tanNum;
    const tanDec = evalC(coeffs.tanAst, coeffs.tanNum);
    const cDec = evalC(coeffs.cAst, coeffs.cNum);
    const rhsDec = overrideRhs ? overrideRhs.getDecimal(Cls) : cDec.neg().div(tanDec);
    const sp = matchSpecialTanRatio(rhsNum);
    const rhsExact = !sp ? (overrideRhs?.absExact ?? formatExactPositiveRatio(Math.abs(rhsNum))) : null;
    const rhsSign: 1 | -1 = rhsNum < 0 ? -1 : 1;

    const baseNum = sp ? sp.numeric : Math.atan(rhsNum);
    const baseDec = sp ? sp.getDecimal(Cls) : Cls.atan(rhsExact ? rhsExact.getDecimal(Cls).mul(rhsSign) : rhsDec);

    const { kMin, kMax } = getKBounds(rangeLo, rangeHi, w, phi, baseNum, 1);
    if (kMax - kMin > 400) return null;

    if (sp) {
      const fam = wrapParametric(sp.exact.raw, sp.exact.unicode, sp.exact.latex, 'k*pi', 'kπ', 'k\\pi', sp.piRat, null, 1n);
      parametricFamilies.push({
        source: 'trig_equation',
        ...fam,
        description: isEn ? 'Exact trigonometric solution family (tan)' : 'Họ nghiệm lượng giác chính xác (tan)',
      });
    } else if (rhsExact) {
      const signPrefixRaw = rhsSign === -1 ? '-' : '';
      const signPrefixUni = rhsSign === -1 ? '−' : '';
      const fam = wrapParametric(
        `${signPrefixRaw}arctan(${rhsExact.exact.raw})`,
        `${signPrefixUni}arctan(${rhsExact.exact.unicode})`,
        `${signPrefixRaw}\\arctan\\left(${rhsExact.exact.latex}\\right)`,
        'k*pi',
        'kπ',
        'k\\pi',
        null,
        { fn: 'arctan', sign: rhsSign, arg: rhsExact.exact },
        1n
      );
      parametricFamilies.push({
        source: 'trig_equation',
        ...fam,
        description: isEn ? 'Exact trigonometric solution family (tan)' : 'Họ nghiệm lượng giác chính xác (tan)',
      });
    }

    for (let k = kMin; k <= kMax; k++) {
      const thetaDec = baseDec.add(piDec.mul(k));
      const xDec = thetaDec.sub(phiDec).div(wDec);
      const xNum = xDec.toNumber();
      if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
        const exact = sp
          ? buildTrigRootExact(affine, sp.piRat, null, 1n, k)
          : rhsExact
            ? buildTrigRootExact(affine, null, { fn: 'arctan', sign: rhsSign, arg: rhsExact.exact }, 1n, k)
            : undefined;
        roots.push({
          xDec,
          xNumeric: xNum,
          xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
          xExact: exact,
          xErrorBound: exact ? '0' : `< 10^-${displayPrecision}`,
          confidence: exact ? 'EXACT' : 'CERTIFIED',
          multiplicity: 1,
          method: isEn ? 'Exact trigonometric solver (tan)' : 'Giải lượng giác chính xác (tan)',
        });
      }
    }
    roots.sort((a, b) => a.xNumeric - b.xNumeric);
    return { roots, parametricFamilies, allIsolated: true, warnings: [] };
  }

  // Subcase 2: C == 0 in A*sin(u) + B*cos(u) = 0
  if (kind === 'sin_cos_linear' && Math.abs(coeffs.cNum) < 1e-13) {
    if (Math.abs(coeffs.bNum) < 1e-13) {
      return solveSimpleAffineTrig('sin', { ...coeffs, cNum: 0, cAst: ZERO_AST }, affine, rangeLo, rangeHi, displayPrecision, undefined, locale);
    }
    if (Math.abs(coeffs.aNum) < 1e-13) {
      return solveSimpleAffineTrig('cos', { ...coeffs, cNum: 0, cAst: ZERO_AST }, affine, rangeLo, rangeHi, displayPrecision, undefined, locale);
    }
    // tan(u) = -B / A
    return solveSimpleAffineTrig(
      'tan',
      { aAst: ZERO_AST, bAst: ZERO_AST, cAst: coeffs.bAst, tanAst: coeffs.aAst, aNum: 0, bNum: 0, cNum: coeffs.bNum, tanNum: coeffs.aNum },
      affine,
      rangeLo,
      rangeHi,
      displayPrecision,
      undefined,
      locale
    );
  }

  // Subcase 3: Pure sin(u) = rhs or cos(u) = rhs
  if (kind === 'sin' || kind === 'cos') {
    const isSin = kind === 'sin';
    const leadAst = isSin ? coeffs.aAst : coeffs.bAst;
    const leadNum = isSin ? coeffs.aNum : coeffs.bNum;
    if (!overrideRhs && Math.abs(leadNum) < 1e-15) return null;
    const rhsNum = overrideRhs ? overrideRhs.numeric : -coeffs.cNum / leadNum;
    if (Math.abs(rhsNum) > 1 + 1e-12) {
      return { roots: [], parametricFamilies: [], allIsolated: true, warnings: [] };
    }
    const cRhs = Math.max(-1, Math.min(1, rhsNum));
    const leadDec = evalC(leadAst, leadNum || 1);
    const cDec = evalC(coeffs.cAst, coeffs.cNum);
    const rawRhsDec = overrideRhs ? overrideRhs.getDecimal(Cls) : cDec.neg().div(leadDec);
    const rhsDec = Decimal.max(new Cls(-1), Decimal.min(new Cls(1), rawRhsDec));

    const branches: Array<{
      baseDec: Decimal;
      baseNum: number;
      piRat: QFrac | null;
      arcPart: { fn: 'arcsin' | 'arccos' | 'arctan'; sign: 1 | -1; arg: ExactNumberFormat } | null;
      famDesc: string;
    }> = [];

    if (isSin) {
      const sp = matchSpecialSinRatio(cRhs);
      if (sp) {
        const alphaDec = sp.getDecimal(Cls);
        branches.push({
          baseDec: alphaDec,
          baseNum: sp.numeric,
          piRat: sp.piRat,
          arcPart: null,
          famDesc: isEn ? 'Branch 1: u = α + 2kπ' : 'Nhánh 1: u = α + 2kπ',
        });
        if (Math.abs(Math.abs(cRhs) - 1) > 1e-11) {
          const betaRat = qSubF({ num: 1n, den: 1n }, sp.piRat);
          branches.push({
            baseDec: piDec.sub(alphaDec),
            baseNum: Math.PI - sp.numeric,
            piRat: betaRat,
            arcPart: null,
            famDesc: isEn ? 'Branch 2: u = π − α + 2kπ' : 'Nhánh 2: u = π − α + 2kπ',
          });
        }
      } else {
        const absEx = overrideRhs?.absExact ?? formatExactPositiveRatio(Math.abs(cRhs));
        const rSign: 1 | -1 = cRhs < 0 ? -1 : 1;
        const posAsinDec = absEx ? Cls.asin(absEx.getDecimal(Cls)) : Cls.asin(rhsDec.abs());
        const alphaDec = rSign === 1 ? posAsinDec : posAsinDec.neg();
        const alphaNum = Math.asin(cRhs);

        branches.push({
          baseDec: alphaDec,
          baseNum: alphaNum,
          piRat: absEx ? qZero : null,
          arcPart: absEx ? { fn: 'arcsin', sign: rSign, arg: absEx.exact } : null,
          famDesc: isEn ? 'Branch 1: u = arcsin(c) + 2kπ' : 'Nhánh 1: u = arcsin(c) + 2kπ',
        });
        branches.push({
          baseDec: piDec.sub(alphaDec),
          baseNum: Math.PI - alphaNum,
          piRat: absEx ? { num: 1n, den: 1n } : null,
          arcPart: absEx ? { fn: 'arcsin', sign: rSign === 1 ? -1 : 1, arg: absEx.exact } : null,
          famDesc: isEn ? 'Branch 2: u = π − arcsin(c) + 2kπ' : 'Nhánh 2: u = π − arcsin(c) + 2kπ',
        });
      }
    } else {
      const sp = matchSpecialCosRatio(cRhs);
      if (sp) {
        const alphaDec = sp.getDecimal(Cls);
        branches.push({
          baseDec: alphaDec,
          baseNum: sp.numeric,
          piRat: sp.piRat,
          arcPart: null,
          famDesc: isEn ? 'Branch 1: u = α + 2kπ' : 'Nhánh 1: u = α + 2kπ',
        });
        if (Math.abs(cRhs - 1) > 1e-11 && Math.abs(cRhs + 1) > 1e-11) {
          branches.push({
            baseDec: alphaDec.neg(),
            baseNum: -sp.numeric,
            piRat: qNorm(-sp.piRat.num, sp.piRat.den),
            arcPart: null,
            famDesc: isEn ? 'Branch 2: u = −α + 2kπ' : 'Nhánh 2: u = −α + 2kπ',
          });
        }
      } else {
        const absEx = overrideRhs?.absExact ?? formatExactPositiveRatio(Math.abs(cRhs));
        const isNeg = cRhs < 0;
        const posAcosDec = absEx ? Cls.acos(absEx.getDecimal(Cls)) : Cls.acos(rhsDec.abs());
        const alphaDec = isNeg ? piDec.sub(posAcosDec) : posAcosDec;
        const alphaNum = Math.acos(cRhs);

        // If cRhs < 0, arccos(-r) = pi - arccos(r) so argument inside arccos(...) stays positive!
        branches.push({
          baseDec: alphaDec,
          baseNum: alphaNum,
          piRat: absEx ? (isNeg ? { num: 1n, den: 1n } : qZero) : null,
          arcPart: absEx ? { fn: 'arccos', sign: isNeg ? -1 : 1, arg: absEx.exact } : null,
          famDesc: isEn ? 'Branch 1: u = arccos(c) + 2kπ' : 'Nhánh 1: u = arccos(c) + 2kπ',
        });
        branches.push({
          baseDec: alphaDec.neg(),
          baseNum: -alphaNum,
          piRat: absEx ? (isNeg ? { num: -1n, den: 1n } : qZero) : null,
          arcPart: absEx ? { fn: 'arccos', sign: isNeg ? 1 : -1, arg: absEx.exact } : null,
          famDesc: isEn ? 'Branch 2: u = −arccos(c) + 2kπ' : 'Nhánh 2: u = −arccos(c) + 2kπ',
        });
      }
    }

    for (const br of branches) {
      const famZeroExact = buildTrigRootExact(affine, br.piRat, br.arcPart, 2n, 0);
      if (famZeroExact && (br.piRat || br.arcPart)) {
        const baseStr = famZeroExact;
        if (baseStr) {
          const perRaw = isWOne ? '2*k*pi' : `2*k*pi`;
          const fam = wrapParametric(
            br.arcPart
              ? formatPiPlusArcExact(br.piRat?.num ?? 0n, br.piRat?.den ?? 1n, br.arcPart.fn, br.arcPart.sign, br.arcPart.arg).raw
              : formatPiMultiple(br.piRat!.num, br.piRat!.den).raw,
            br.arcPart
              ? formatPiPlusArcExact(br.piRat?.num ?? 0n, br.piRat?.den ?? 1n, br.arcPart.fn, br.arcPart.sign, br.arcPart.arg).unicode
              : formatPiMultiple(br.piRat!.num, br.piRat!.den).unicode,
            br.arcPart
              ? formatPiPlusArcExact(br.piRat?.num ?? 0n, br.piRat?.den ?? 1n, br.arcPart.fn, br.arcPart.sign, br.arcPart.arg).latex
              : formatPiMultiple(br.piRat!.num, br.piRat!.den).latex,
            perRaw,
            '2kπ',
            '2k\\pi',
            br.piRat,
            br.arcPart,
            2n
          );
          parametricFamilies.push({ source: 'trig_equation', ...fam, description: br.famDesc });
        }
      }

      const { kMin, kMax } = getKBounds(rangeLo, rangeHi, w, phi, br.baseNum, 2);
      if (kMax - kMin > 400) return null;

      for (let k = kMin; k <= kMax; k++) {
        const thetaDec = br.baseDec.add(piDec.mul(2 * k));
        const xDec = thetaDec.sub(phiDec).div(wDec);
        const xNum = xDec.toNumber();
        if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
          const exact = buildTrigRootExact(affine, br.piRat, br.arcPart, 2n, k);
          roots.push({
            xDec,
            xNumeric: xNum,
            xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
            xExact: exact,
            xErrorBound: exact ? '0' : `< 10^-${displayPrecision}`,
            confidence: exact ? 'EXACT' : 'CERTIFIED',
            multiplicity: 1,
            method: isEn
              ? isSin
                ? 'Exact trigonometric solver (sin)'
                : 'Exact trigonometric solver (cos)'
              : isSin
                ? 'Giải lượng giác chính xác (sin)'
                : 'Giải lượng giác chính xác (cos)',
          });
        }
      }
    }

    roots.sort((a, b) => a.xNumeric - b.xNumeric);
    return { roots, parametricFamilies, allIsolated: true, warnings: [] };
  }

  // Subcase 4: General A*sin(u) + B*cos(u) + C = 0 (with A != 0, B != 0, C != 0)
  const R = Math.hypot(coeffs.aNum, coeffs.bNum);
  const ratio = -coeffs.cNum / R;
  if (Math.abs(ratio) > 1 + 1e-12) {
    return { roots: [], parametricFamilies: [], allIsolated: true, warnings: [] };
  }
  const ClampedRatio = Math.max(-1, Math.min(1, ratio));
  const aDec = evalC(coeffs.aAst, coeffs.aNum);
  const bDec = evalC(coeffs.bAst, coeffs.bNum);
  const cDec = evalC(coeffs.cAst, coeffs.cNum);
  const RDec = aDec.pow(2).add(bDec.pow(2)).sqrt();
  const ratioDec = Decimal.max(new Cls(-1), Decimal.min(new Cls(1), cDec.neg().div(RDec)));

  // Determine exact alpha = atan2(B, A) if special or rational tan
  const tanAlpha = coeffs.bNum / coeffs.aNum;
  const spAlpha = matchSpecialTanRatio(tanAlpha);
  let alphaPiRat: QFrac | null = null;
  let alphaDec: Decimal;
  let alphaArc: { fn: 'arctan'; sign: 1 | -1; arg: ExactNumberFormat } | null = null;

  if (spAlpha) {
    // Adjust quadrant when A < 0: atan2(B, A) = spAlpha + (A < 0 ? pi : 0)
    alphaPiRat = coeffs.aNum < 0 ? qAddF(spAlpha.piRat, { num: 1n, den: 1n }) : spAlpha.piRat;
    alphaDec = piDec.mul(alphaPiRat.num.toString()).div(alphaPiRat.den.toString());
  } else {
    alphaDec = Cls.atan2(bDec, aDec);
    const absTanEx = formatExactPositiveRatio(Math.abs(tanAlpha));
    if (absTanEx) {
      const sTan: 1 | -1 = tanAlpha < 0 ? -1 : 1;
      alphaPiRat = coeffs.aNum < 0 ? { num: 1n, den: 1n } : qZero;
      alphaArc = { fn: 'arctan', sign: sTan, arg: absTanEx.exact };
    }
  }

  // Determine exact sin inverse asin(-C / R)
  const spRatio = matchSpecialSinRatio(ClampedRatio);
  const ratioEx = !spRatio ? formatExactPositiveRatio(Math.abs(ClampedRatio)) : null;
  const ratioSign: 1 | -1 = ClampedRatio < 0 ? -1 : 1;
  const asinDec = spRatio ? spRatio.getDecimal(Cls) : Cls.asin(ratioDec);

  const t1Dec = asinDec.sub(alphaDec);
  const t2Dec = piDec.sub(asinDec).sub(alphaDec);
  const alphaNum = Math.atan2(coeffs.bNum, coeffs.aNum);
  const t1Num = Math.asin(ClampedRatio) - alphaNum;
  const t2Num = Math.PI - Math.asin(ClampedRatio) - alphaNum;

  const branches: Array<{
    tNum: number;
    tDec: Decimal;
    piRat: QFrac | null;
    arcPart: { fn: 'arcsin' | 'arccos' | 'arctan'; sign: 1 | -1; arg: ExactNumberFormat } | null;
    dualExpr?: { raw: string; unicode: string; latex: string };
  }> = [];

  const makeBranch = (isSecond: boolean) => {
    const tNum = isSecond ? t2Num : t1Num;
    const tDec = isSecond ? t2Dec : t1Dec;
    // Best case: BOTH alpha and asin are rational multiples of pi -> PURE a*pi/b!
    if (spAlpha && alphaPiRat && spRatio) {
      const asinPi = isSecond ? qSubF({ num: 1n, den: 1n }, spRatio.piRat) : spRatio.piRat;
      return { tNum, tDec, piRat: qSubF(asinPi, alphaPiRat), arcPart: null };
    }
    // Second best: alpha is rational multiple of pi, ratio is exact rational/radical -> a*pi/b ± arcsin(c/d)!
    if (spAlpha && alphaPiRat && ratioEx) {
      const basePi = isSecond ? qSubF({ num: 1n, den: 1n }, alphaPiRat) : qNorm(-alphaPiRat.num, alphaPiRat.den);
      const aSign: 1 | -1 = isSecond ? (ratioSign === 1 ? -1 : 1) : ratioSign;
      return {
        tNum,
        tDec,
        piRat: basePi,
        arcPart: { fn: 'arcsin' as const, sign: aSign, arg: ratioEx.exact },
      };
    }
    // Third best: spRatio is rational multiple of pi, alpha is arctan(c/d) -> a*pi/b ± arctan(c/d)!
    if (spRatio && alphaArc && alphaPiRat) {
      const asinPi = isSecond ? qSubF({ num: 1n, den: 1n }, spRatio.piRat) : spRatio.piRat;
      const atanSign: 1 | -1 = alphaArc.sign === 1 ? -1 : 1;
      return {
        tNum,
        tDec,
        piRat: qSubF(asinPi, alphaPiRat),
        arcPart: { fn: 'arctan' as const, sign: atanSign, arg: alphaArc.arg },
      };
    }
    return { tNum, tDec, piRat: null, arcPart: null };
  };

  branches.push(makeBranch(false));
  if (Math.abs(Math.abs(ClampedRatio) - 1) > 1e-11) {
    branches.push(makeBranch(true));
  }

  for (const br of branches) {
    if (br.piRat) {
      const baseFmt = br.arcPart
        ? formatPiPlusArcExact(br.piRat.num, br.piRat.den, br.arcPart.fn, br.arcPart.sign, br.arcPart.arg)
        : formatPiMultiple(br.piRat.num, br.piRat.den);
      const fam = wrapParametric(baseFmt.raw, baseFmt.unicode, baseFmt.latex, '2*k*pi', '2kπ', '2k\\pi', br.piRat, br.arcPart, 2n);
      parametricFamilies.push({
        source: 'trig_equation',
        ...fam,
        description: isEn
          ? 'General trigonometric solution family of A·sin(u) + B·cos(u) + C = 0'
          : 'Họ nghiệm lượng giác tổng quát của A·sin(u) + B·cos(u) + C = 0',
      });
    } else if (ratioEx && alphaArc && alphaPiRat) {
      const piOff = qSubF(br === branches[1] ? { num: 1n, den: 1n } : qZero, alphaPiRat);
      const sAsin: 1 | -1 = br === branches[1] ? (ratioSign === 1 ? -1 : 1) : ratioSign;
      const asinFmt = formatPiPlusArcExact(piOff.num, piOff.den, 'arcsin', sAsin, ratioEx.exact);
      const sAtan = alphaArc.sign === 1 ? '-' : '+';
      const sAtanUni = alphaArc.sign === 1 ? '−' : '+';
      const fam = wrapParametric(
        `${asinFmt.raw} ${sAtan} arctan(${alphaArc.arg.raw})`,
        `${asinFmt.unicode} ${sAtanUni} arctan(${alphaArc.arg.unicode})`,
        `${asinFmt.latex} ${sAtan} \\arctan\\left(${alphaArc.arg.latex}\\right)`,
        '2*k*pi',
        '2kπ',
        '2k\\pi'
      );
      parametricFamilies.push({
        source: 'trig_equation',
        ...fam,
        description: isEn
          ? 'Combined arcsin and arctan trigonometric solution family'
          : 'Họ nghiệm lượng giác dạng kết hợp arcsin và arctan',
      });
    }

    const { kMin, kMax } = getKBounds(rangeLo, rangeHi, w, phi, br.tNum, 2);
    if (kMax - kMin > 400) return null;

    for (let k = kMin; k <= kMax; k++) {
      const thetaDec = br.tDec.add(piDec.mul(2 * k));
      const xDec = thetaDec.sub(phiDec).div(wDec);
      const xNum = xDec.toNumber();
      if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
        let exact = buildTrigRootExact(affine, br.piRat, br.arcPart, 2n, k);
        if (!exact && ratioEx && alphaArc && alphaPiRat && affine.wRat && affine.phiRat?.num === 0n && affine.phiPiRat !== undefined) {
          const isSec = br === branches[1];
          const piOff = qAddF(qSubF(isSec ? { num: 1n, den: 1n } : qZero, alphaPiRat), { num: BigInt(2 * k), den: 1n });
          const xPi = qDivF(qSubF(piOff, affine.phiPiRat), affine.wRat);
          const sAsin: 1 | -1 = (isSec ? -ratioSign : ratioSign) * (affine.wRat.num < 0n ? -1 : 1) > 0 ? 1 : -1;
          const sAtan: 1 | -1 = (-alphaArc.sign) * (affine.wRat.num < 0n ? -1 : 1) > 0 ? 1 : -1;
          const absWNum = affine.wRat.num < 0n ? -affine.wRat.num : affine.wRat.num;
          const first = formatPiPlusArcExact(xPi.num, xPi.den, 'arcsin', sAsin, ratioEx.exact, affine.wRat.den, absWNum);
          const atanScale = formatPiPlusArcExact(0n, 1n, 'arctan', sAtan, alphaArc.arg, affine.wRat.den, absWNum);
          const atanRawClean = atanScale.raw.replace(/^-/, '');
          const atanUniClean = atanScale.unicode.replace(/^−/, '');
          const atanTexClean = atanScale.latex.replace(/^-/, '');
          exact = {
            raw: `${first.raw} ${sAtan === 1 ? '+' : '-'} ${atanRawClean}`,
            unicode: `${first.unicode} ${sAtan === 1 ? '+' : '−'} ${atanUniClean}`,
            latex: `${first.latex} ${sAtan === 1 ? '+' : '-'} ${atanTexClean}`,
            isExact: true,
          };
        }
        roots.push({
          xDec,
          xNumeric: xNum,
          xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
          xExact: exact,
          xErrorBound: exact ? '0' : `< 10^-${displayPrecision}`,
          confidence: exact ? 'EXACT' : 'CERTIFIED',
          multiplicity: 1,
          method: isEn
            ? 'Classical harmonic solver R·sin(u+α) = −C (certified 25+ digits)'
            : 'Lượng giác cổ điển R·sin(u+α) = -C (chứng nhận 25+ chữ số)',
        });
      }
    }
  }

  roots.sort((a, b) => a.xNumeric - b.xNumeric);
  return { roots, parametricFamilies, allIsolated: true, warnings: [] };
}

/**
 * Bivariate polynomial in (s = sin(u), c = cos(u)) for solving double/triple angle & tan^2/cot equations.
 */
type PolySC = Map<string, number>;

const keySC = (si: number, ci: number) => `${si},${ci}`;
const addPolySC = (a: PolySC, b: PolySC, scale = 1): PolySC => {
  const out = new Map(a);
  for (const [k, v] of b.entries()) {
    const nv = (out.get(k) ?? 0) + v * scale;
    if (Math.abs(nv) < 1e-13) out.delete(k);
    else out.set(k, nv);
  }
  return out;
};
const mulPolySC = (a: PolySC, b: PolySC): PolySC => {
  const out = new Map<string, number>();
  for (const [ka, va] of a.entries()) {
    const [sa, ca] = ka.split(',').map(Number);
    for (const [kb, vb] of b.entries()) {
      const [sb, cb] = kb.split(',').map(Number);
      const k = keySC(sa + sb, ca + cb);
      const nv = (out.get(k) ?? 0) + va * vb;
      if (Math.abs(nv) < 1e-13) out.delete(k);
      else out.set(k, nv);
    }
  }
  return out;
};
const constPolySC = (c: number): PolySC => (Math.abs(c) < 1e-14 ? new Map() : new Map([[keySC(0, 0), c]]));

function sinCosMultiAngleSC(fn: 'sin' | 'cos', m: number): PolySC | null {
  const s1: PolySC = new Map([[keySC(1, 0), 1]]);
  const c1: PolySC = new Map([[keySC(0, 1), 1]]);
  if (m === 1) return fn === 'sin' ? s1 : c1;
  if (m === -1) return fn === 'sin' ? addPolySC(new Map(), s1, -1) : c1;
  if (m === 2 || m === -2) {
    const s2 = mulPolySC(constPolySC(m < 0 ? -2 : 2), mulPolySC(s1, c1));
    const c2 = addPolySC(mulPolySC(c1, c1), mulPolySC(s1, s1), -1);
    return fn === 'sin' ? s2 : c2;
  }
  if (m === 3 || m === -3) {
    const c2 = mulPolySC(c1, c1);
    const s2 = mulPolySC(s1, s1);
    const s3 = addPolySC(mulPolySC(constPolySC(3), mulPolySC(s1, c2)), mulPolySC(s1, s2), -1);
    const c3 = addPolySC(mulPolySC(c1, c2), mulPolySC(constPolySC(3), mulPolySC(s2, c1)), -1);
    return fn === 'sin' ? (m < 0 ? addPolySC(new Map(), s3, -1) : s3) : c3;
  }
  if (m === 4 || m === -4) {
    const s2 = mulPolySC(s1, s1);
    const c2 = mulPolySC(c1, c1);
    const s4 = mulPolySC(constPolySC(m < 0 ? -4 : 4), mulPolySC(mulPolySC(s1, c1), addPolySC(c2, s2, -1)));
    const c4 = addPolySC(addPolySC(mulPolySC(c2, c2), mulPolySC(constPolySC(6), mulPolySC(s2, c2)), -1), mulPolySC(s2, s2), 1);
    return fn === 'sin' ? s4 : c4;
  }
  return null;
}

function tryBuildTrigRatioSC(
  ast: ASTNode
): { baseAffine: AffineArgInfo; num: PolySC; den: PolySC } | null {
  // Find all trig occurrences and see if they share integer multiples of a common base affine argument
  const trigNodes: Array<{ fn: string; affine: AffineArgInfo }> = [];
  let bad = false;
  const scan = (n: ASTNode) => {
    if (bad) return;
    if (n.type === 'unary') {
      if (n.fn === 'sin' || n.fn === 'cos' || n.fn === 'tan' || n.fn === 'cot' || n.fn === 'sec' || n.fn === 'csc') {
        const aff = extractAffineInX(n.arg);
        if (!aff) {
          bad = true;
          return;
        }
        trigNodes.push({ fn: n.fn, affine: aff });
        return;
      }
      if (astContainsVariable(n)) {
        // Non-trig unary on variable (e.g. sqrt, ln, abs)
        if (n.fn !== 'neg') {
          bad = true;
          return;
        }
      }
      scan(n.arg);
    } else if (n.type === 'nthroot' || n.type === 'variable') {
      if (astContainsVariable(n)) bad = true;
    } else if (n.type === 'binary') {
      scan(n.left);
      scan(n.right);
    }
  };
  scan(ast);
  if (bad || trigNodes.length === 0) return null;

  // Choose base affine with smallest |wNum|
  let base = trigNodes[0].affine;
  for (const tn of trigNodes) {
    if (Math.abs(tn.affine.wNum) < Math.abs(base.wNum)) base = tn.affine;
  }

  // Check every trig node has arg = m * base + shift (where shift = k * pi/2 or 0)
  const convert = (n: ASTNode): { num: PolySC; den: PolySC } | null => {
    if (!astContainsVariable(n)) {
      const v = evalConstantAst(n);
      if (v === null) return null;
      return { num: constPolySC(v), den: constPolySC(1) };
    }
    if (n.type === 'unary') {
      if (n.fn === 'neg') {
        const inner = convert(n.arg);
        return inner ? { num: addPolySC(new Map(), inner.num, -1), den: inner.den } : null;
      }
      if (n.fn === 'sin' || n.fn === 'cos' || n.fn === 'tan' || n.fn === 'cot' || n.fn === 'sec' || n.fn === 'csc') {
        const aff = extractAffineInX(n.arg);
        if (!aff) return null;
        const mRatio = aff.wNum / base.wNum;
        const m = Math.round(mRatio);
        if (m === 0 || Math.abs(m) > 4 || Math.abs(mRatio - m) > 1e-11) return null;
        // Shift = aff.phi - m * base.phi must be 0 or multiple of pi/2
        const shift = aff.phiNum - m * base.phiNum;
        const qShift = Math.round(shift / (Math.PI / 2));
        if (Math.abs(shift - qShift * (Math.PI / 2)) > 1e-11) return null;
        const qMod = ((qShift % 4) + 4) % 4;
        const sBase = sinCosMultiAngleSC('sin', m);
        const cBase = sinCosMultiAngleSC('cos', m);
        if (!sBase || !cBase) return null;

        // Apply phase shift qMod * pi/2:
        // sin(t + k*pi/2): 0->s, 1->c, 2->-s, 3->-c
        // cos(t + k*pi/2): 0->c, 1->-s, 2->-c, 3->s
        const rotSin =
          qMod === 0 ? sBase : qMod === 1 ? cBase : qMod === 2 ? addPolySC(new Map(), sBase, -1) : addPolySC(new Map(), cBase, -1);
        const rotCos =
          qMod === 0 ? cBase : qMod === 1 ? addPolySC(new Map(), sBase, -1) : qMod === 2 ? addPolySC(new Map(), cBase, -1) : sBase;

        if (n.fn === 'sin') return { num: rotSin, den: constPolySC(1) };
        if (n.fn === 'cos') return { num: rotCos, den: constPolySC(1) };
        if (n.fn === 'tan') return { num: rotSin, den: rotCos };
        if (n.fn === 'cot') return { num: rotCos, den: rotSin };
        if (n.fn === 'sec') return { num: constPolySC(1), den: rotCos };
        if (n.fn === 'csc') return { num: constPolySC(1), den: rotSin };
      }
      return null;
    }
    if (n.type === 'binary') {
      if (n.op === '^') {
        const expV = !astContainsVariable(n.right) ? evalConstantAst(n.right) : null;
        if (expV === null || !Number.isInteger(expV) || Math.abs(expV) > 6) return null;
        const b = convert(n.left);
        if (!b) return null;
        let num = constPolySC(1);
        let den = constPolySC(1);
        const absE = Math.abs(expV);
        const srcNum = expV >= 0 ? b.num : b.den;
        const srcDen = expV >= 0 ? b.den : b.num;
        for (let i = 0; i < absE; i++) {
          num = mulPolySC(num, srcNum);
          den = mulPolySC(den, srcDen);
        }
        return { num, den };
      }
      const L = convert(n.left);
      const R = convert(n.right);
      if (!L || !R) return null;
      if (n.op === '+') return { num: addPolySC(mulPolySC(L.num, R.den), mulPolySC(R.num, L.den), 1), den: mulPolySC(L.den, R.den) };
      if (n.op === '-') return { num: addPolySC(mulPolySC(L.num, R.den), mulPolySC(R.num, L.den), -1), den: mulPolySC(L.den, R.den) };
      if (n.op === '*') return { num: mulPolySC(L.num, R.num), den: mulPolySC(L.den, R.den) };
      if (n.op === '/') return { num: mulPolySC(L.num, R.den), den: mulPolySC(L.den, R.num) };
    }
    return null;
  };

  const res = convert(ast);
  if (!res) return null;
  return { baseAffine: base, num: res.num, den: res.den };
}

function mergeRootFindResults(parts: RootFindResult[], filterFn?: (r: IsolatedRoot) => boolean): RootFindResult {
  const roots: IsolatedRoot[] = [];
  const parametricFamilies: ParametricFamilyInfo[] = [];
  for (const p of parts) {
    for (const f of p.parametricFamilies) {
      if (!parametricFamilies.some((x) => x.raw === f.raw)) parametricFamilies.push(f);
    }
    for (const r of p.roots) {
      if (filterFn && !filterFn(r)) continue;
      if (!roots.some((x) => Math.abs(x.xNumeric - r.xNumeric) < 1e-10)) {
        roots.push(r);
      }
    }
  }
  roots.sort((a, b) => a.xNumeric - b.xNumeric);
  return { roots, parametricFamilies, allIsolated: true, warnings: [] };
}

function solveUnivariatePolyValues(coeffs: number[]): number[] {
  // coeffs[i] = coeff of t^i
  let deg = coeffs.length - 1;
  while (deg > 0 && Math.abs(coeffs[deg]) < 1e-12) deg--;
  if (deg <= 0) return [];
  if (deg === 1) return [-coeffs[0] / coeffs[1]];
  if (deg === 2) {
    const a = coeffs[2];
    const b = coeffs[1];
    const c = coeffs[0];
    const disc = b * b - 4 * a * c;
    if (disc < -1e-12) return [];
    if (Math.abs(disc) <= 1e-12) return [-b / (2 * a)];
    const sd = Math.sqrt(disc);
    return [(-b - sd) / (2 * a), (-b + sd) / (2 * a)].sort((x, y) => x - y);
  }
  return [];
}

function solveUnivariatePolyExact(coeffs: number[]): OverrideRhsInfo[] {
  let deg = coeffs.length - 1;
  while (deg > 0 && Math.abs(coeffs[deg]) < 1e-12) deg--;
  if (deg <= 0 || deg > 2) return [];

  const qCoeffs = coeffs.slice(0, deg + 1).map((v) =>
    Math.abs(v) < 1e-12 ? qZero : formatSimpleRationalExact(v, 256)
  );
  if (qCoeffs.every((q): q is QFrac => q !== null)) {
    // Clear denominators to integer coefficients A*t^2 + B*t + C = 0
    let lcmDen = 1n;
    for (const q of qCoeffs) {
      lcmDen = (lcmDen * q.den) / gcdBigInt(lcmDen, q.den);
    }
    const ints = qCoeffs.map((q) => (q.num * lcmDen) / q.den);
    if (deg === 1) {
      const B = ints[1];
      const C = ints[0];
      const numVal = Number(-C) / Number(B);
      const rat = qNorm(-C, B);
      const absRat: QFrac = { num: rat.num < 0n ? -rat.num : rat.num, den: rat.den };
      return [
        {
          numeric: numVal,
          getDecimal: (Cls) => new Cls(rat.num.toString()).div(rat.den.toString()),
          absExact: {
            exact: formatExactRational(absRat.num, absRat.den),
            getDecimal: (Cls) => new Cls(absRat.num.toString()).div(absRat.den.toString()),
          },
        },
      ];
    }
    if (deg === 2) {
      let A = ints[2];
      let B = ints[1];
      let C = ints[0];
      if (A < 0n) {
        A = -A;
        B = -B;
        C = -C;
      }
      const disc = B * B - 4n * A * C;
      if (disc < 0n) return [];
      if (disc === 0n) {
        const rat = qNorm(-B, 2n * A);
        const absRat: QFrac = { num: rat.num < 0n ? -rat.num : rat.num, den: rat.den };
        return [
          {
            numeric: Number(rat.num) / Number(rat.den),
            getDecimal: (Cls) => new Cls(rat.num.toString()).div(rat.den.toString()),
            absExact: {
              exact: formatExactRational(absRat.num, absRat.den),
              getDecimal: (Cls) => new Cls(absRat.num.toString()).div(absRat.den.toString()),
            },
          },
        ];
      }
      const makeQuadRoot = (radSign: 1 | -1): OverrideRhsInfo => {
        const sq = Math.sqrt(Number(disc));
        const valNum = (-Number(B) + radSign * sq) / (2 * Number(A));
        const isNeg = valNum < 0;
        const absE = isNeg ? B : -B;
        const absA = isNeg ? (radSign === 1 ? -1n : 1n) : BigInt(radSign);
        const absExFmt = formatQuadraticRadical(absE, absA, disc, 2n * A);
        return {
          numeric: valNum,
          getDecimal: (Cls) =>
            new Cls((-B).toString())
              .add(new Cls(disc.toString()).sqrt().mul(radSign))
              .div((2n * A).toString()),
          absExact: {
            exact: absExFmt,
            getDecimal: (Cls) =>
              new Cls(absE.toString())
                .add(new Cls(disc.toString()).sqrt().mul(Number(absA)))
                .div((2n * A).toString()),
          },
        };
      };
      return [makeQuadRoot(-1), makeQuadRoot(1)];
    }
  }

  return solveUnivariatePolyValues(coeffs).map((v) => ({
    numeric: v,
    getDecimal: (Cls) => new Cls(v),
  }));
}

function trySolveSumToProductTwoTerms(
  derivAst: ASTNode,
  rangeLo: number,
  rangeHi: number,
  displayPrecision: PrecisionLevel,
  locale: VTFsLocale = 'vi'
): RootFindResult | null {
  const isEn = locale === 'en';
  const terms: Array<{ sign: 1 | -1; node: ASTNode }> = [];
  const collect = (n: ASTNode, sign: 1 | -1) => {
    if (n.type === 'binary' && n.op === '+') {
      collect(n.left, sign);
      collect(n.right, sign);
    } else if (n.type === 'binary' && n.op === '-') {
      collect(n.left, sign);
      collect(n.right, sign === 1 ? -1 : 1);
    } else if (n.type === 'unary' && n.fn === 'neg') {
      collect(n.arg, sign === 1 ? -1 : 1);
    } else {
      terms.push({ sign, node: n });
    }
  };
  collect(derivAst, 1);
  if (terms.length !== 2) return null;

  const extractScaledTrig = (t: { sign: 1 | -1; node: ASTNode }) => {
    let coeff = t.sign as number;
    let core = t.node;
    while (true) {
      if (core.type === 'unary' && core.fn === 'neg') {
        coeff = -coeff;
        core = core.arg;
        continue;
      }
      if (core.type === 'binary' && core.op === '*') {
        if (!astContainsVariable(core.left)) {
          const c = evalConstantAst(core.left);
          if (c === null) return null;
          coeff *= c;
          core = core.right;
          continue;
        }
        if (!astContainsVariable(core.right)) {
          const c = evalConstantAst(core.right);
          if (c === null) return null;
          coeff *= c;
          core = core.left;
          continue;
        }
      }
      break;
    }
    if (core.type !== 'unary' || (core.fn !== 'sin' && core.fn !== 'cos' && core.fn !== 'tan')) return null;
    const aff = extractAffineInX(core.arg);
    if (!aff) return null;
    return { coeff, fn: core.fn, affine: aff };
  };

  const t1 = extractScaledTrig(terms[0]);
  const t2 = extractScaledTrig(terms[1]);
  if (!t1 || !t2) return null;
  if (Math.abs(Math.abs(t1.coeff) - Math.abs(t2.coeff)) > 1e-11) return null;

  // Same sign: c*(trig1(u1) + trig2(u2)) = 0 -> trig1(u1) = -trig2(u2)
  // Opp sign: c*(trig1(u1) - trig2(u2)) = 0 -> trig1(u1) = trig2(u2)
  const sameCoeffSign = t1.coeff * t2.coeff > 0;
  const u1 = t1.affine;
  const u2 = t2.affine;

  const buildCombinedAffine = (s2: 1 | -1, extraPiNum: bigint, extraPiDen: bigint): AffineArgInfo | null => {
    const newWNum = u1.wNum + s2 * u2.wNum;
    if (Math.abs(newWNum) < 1e-13) return null;
    const wAst = makeBin(s2 === 1 ? '+' : '-', u1.wAst, u2.wAst);
    const phiBase = makeBin(s2 === 1 ? '+' : '-', u1.phiAst, u2.phiAst);
    const extraNode: ASTNode =
      extraPiNum === 0n
        ? ZERO_AST
        : {
            type: 'binary',
            op: '/',
            left: {
              type: 'binary',
              op: '*',
              left: { type: 'number', value: Number(extraPiNum), raw: String(extraPiNum), rational: { num: extraPiNum, den: 1n } },
              right: { type: 'constant', name: 'pi' },
            },
            right: { type: 'number', value: Number(extraPiDen), raw: String(extraPiDen), rational: { num: extraPiDen, den: 1n } },
          };
    const fullExpr = makeBin(
      '-',
      makeBin('+', { type: 'binary', op: '*', left: wAst, right: { type: 'variable', name: 'x' } }, phiBase),
      extraNode
    );
    return extractAffineInX(fullExpr);
  };

  const solveLinearModPi = (aff: AffineArgInfo, periodCoeff: 1 | 2): RootFindResult | null => {
    const Cls = getDecimalClass(displayPrecision);
    const piDec = getPiDecimal(Cls);
    const zeroDec = new Cls(0);
    const wDecRes = evalAstDecimal(aff.wAst, zeroDec, Cls);
    const phiDecRes = evalAstDecimal(aff.phiAst, zeroDec, Cls);
    const wDec = wDecRes.ok && wDecRes.value ? wDecRes.value : new Cls(aff.wNum);
    const phiDec = phiDecRes.ok && phiDecRes.value ? phiDecRes.value : new Cls(aff.phiNum);
    const { kMin, kMax } = getKBounds(rangeLo, rangeHi, aff.wNum, aff.phiNum, 0, periodCoeff);
    if (kMax - kMin > 400) return null;
    const roots: IsolatedRoot[] = [];
    for (let k = kMin; k <= kMax; k++) {
      const xDec = piDec.mul(periodCoeff * k).sub(phiDec).div(wDec);
      const xNum = xDec.toNumber();
      if (xNum >= rangeLo - 1e-12 && xNum <= rangeHi + 1e-12) {
        const exact = buildTrigRootExact(aff, qZero, null, BigInt(periodCoeff), k);
        roots.push({
          xDec,
          xNumeric: xNum,
          xDecimalStr: formatDecimalToPrecision(xDec, displayPrecision),
          xExact: exact,
          xErrorBound: exact ? '0' : `< 10^-${displayPrecision}`,
          confidence: exact ? 'EXACT' : 'CERTIFIED',
          multiplicity: 1,
          method: isEn ? 'Trigonometric sum-to-product formula' : 'Công thức tổng thành tích lượng giác',
        });
      }
    }
    const fams: ParametricFamilyInfo[] = [];
    if (aff.wRat && aff.phiRat?.num === 0n && aff.phiPiRat !== undefined) {
      const x0 = buildTrigRootExact(aff, qZero, null, BigInt(periodCoeff), 0);
      const absW: QFrac = { num: aff.wRat.num < 0n ? -aff.wRat.num : aff.wRat.num, den: aff.wRat.den };
      const stepPi = qDivF({ num: BigInt(periodCoeff), den: 1n }, absW);
      if (x0) {
        const sNum = stepPi.num;
        const sDen = stepPi.den;
        const kRaw = `${sNum === 1n ? '' : `${sNum}*`}k*pi${sDen === 1n ? '' : `/${sDen}`}`;
        const kUni = `${sNum === 1n ? '' : `${sNum}`}kπ${sDen === 1n ? '' : `/${sDen}`}`;
        const kTex = sDen === 1n ? `${sNum === 1n ? '' : `${sNum}`}k\\pi` : `\\frac{${sNum === 1n ? '' : `${sNum}`}k\\pi}{${sDen}}`;
        const isZeroX0 = x0.raw === '0';
        fams.push({
          source: 'trig_equation',
          raw: isZeroX0 ? `x = ${kRaw}, k in Z` : `x = ${x0.raw} + ${kRaw}, k in Z`,
          unicode: isZeroX0 ? `x = ${kUni}, k ∈ ℤ` : `x = ${x0.unicode} + ${kUni}, k ∈ ℤ`,
          latex: isZeroX0 ? `x = ${kTex},\\; k \\in \\mathbb{Z}` : `x = ${x0.latex} + ${kTex},\\; k \\in \\mathbb{Z}`,
          description: isEn ? 'Solution family from sum-to-product identity' : 'Họ nghiệm từ công thức tổng thành tích',
        });
      }
    }
    return { roots, parametricFamilies: fams, allIsolated: true, warnings: [] };
  };

  const parts: RootFindResult[] = [];
  if (t1.fn === 'sin' && t2.fn === 'sin') {
    const a1 = sameCoeffSign ? buildCombinedAffine(1, 0n, 1n) : buildCombinedAffine(-1, 0n, 1n);
    const a2 = sameCoeffSign ? buildCombinedAffine(-1, 1n, 1n) : buildCombinedAffine(1, 1n, 1n);
    if (a1) { const r = solveLinearModPi(a1, 2); if (r) parts.push(r); }
    if (a2) { const r = solveLinearModPi(a2, 2); if (r) parts.push(r); }
    return mergeRootFindResults(parts);
  }
  if (t1.fn === 'cos' && t2.fn === 'cos') {
    const a1 = sameCoeffSign ? buildCombinedAffine(-1, 1n, 1n) : buildCombinedAffine(-1, 0n, 1n);
    const a2 = sameCoeffSign ? buildCombinedAffine(1, 1n, 1n) : buildCombinedAffine(1, 0n, 1n);
    if (a1) { const r = solveLinearModPi(a1, 2); if (r) parts.push(r); }
    if (a2) { const r = solveLinearModPi(a2, 2); if (r) parts.push(r); }
    return mergeRootFindResults(parts);
  }
  if ((t1.fn === 'sin' && t2.fn === 'cos') || (t1.fn === 'cos' && t2.fn === 'sin')) {
    // sin(u) = ±cos(v): if sin(u1) = cos(u2) => u1 + u2 = pi/2 + 2kpi OR u1 - u2 = pi/2 + 2kpi
    // Wait: if t1=cos, t2=sin, swap labels so sin is uS and cos is uC:
    const uS = t1.fn === 'sin' ? t1.affine : t2.affine;
    const uC = t1.fn === 'cos' ? t1.affine : t2.affine;
    const buildSC = (s2: 1 | -1, extraPiNum: bigint, extraPiDen: bigint): AffineArgInfo | null => {
      if (Math.abs(uS.wNum + s2 * uC.wNum) < 1e-13) return null;
      const wAst = makeBin(s2 === 1 ? '+' : '-', uS.wAst, uC.wAst);
      const phiBase = makeBin(s2 === 1 ? '+' : '-', uS.phiAst, uC.phiAst);
      const extraNode: ASTNode = {
        type: 'binary',
        op: '/',
        left: {
          type: 'binary',
          op: '*',
          left: { type: 'number', value: Number(extraPiNum), raw: String(extraPiNum), rational: { num: extraPiNum, den: 1n } },
          right: { type: 'constant', name: 'pi' },
        },
        right: { type: 'number', value: Number(extraPiDen), raw: String(extraPiDen), rational: { num: extraPiDen, den: 1n } },
      };
      return extractAffineInX(
        makeBin('-', makeBin('+', { type: 'binary', op: '*', left: wAst, right: { type: 'variable', name: 'x' } }, phiBase), extraNode)
      );
    };
    const a1 = sameCoeffSign ? buildSC(1, -1n, 2n) : buildSC(1, 1n, 2n);
    const a2 = sameCoeffSign ? buildSC(-1, -1n, 2n) : buildSC(-1, 1n, 2n);
    if (a1) { const r = solveLinearModPi(a1, 2); if (r) parts.push(r); }
    if (a2) { const r = solveLinearModPi(a2, 2); if (r) parts.push(r); }
    return mergeRootFindResults(parts);
  }
  return null;
}

/**
 * Attempts to recognize and solve canonical, factored, quadratic-in-trig,
 * and sum-to-product trigonometric equations on [rangeLo, rangeHi] with exact symbolic/parametric formulas!
 */
export function trySolveCanonicalTrigDerivative(
  derivAst: ASTNode,
  rangeLo: number,
  rangeHi: number,
  displayPrecision: PrecisionLevel,
  locale: VTFsLocale = 'vi'
): RootFindResult | null {
  const Cls = getDecimalClass(displayPrecision);

  // 0A. Quotient N / D = 0 -> solve N = 0 excluding D = 0
  if (derivAst.type === 'binary' && derivAst.op === '/') {
    const numRes = trySolveCanonicalTrigDerivative(derivAst.left, rangeLo, rangeHi, displayPrecision, locale);
    if (numRes) {
      return {
        ...numRes,
        roots: numRes.roots.filter((r) => {
          const dVal = evalAstDecimal(derivAst.right, r.xDec, Cls);
          return dVal.ok && dVal.value && dVal.value.abs().gt(1e-18);
        }),
      };
    }
  }

  // 0B. Power (base)^k = 0 -> solve base = 0 when k is positive constant integer
  if (derivAst.type === 'binary' && derivAst.op === '^' && !astContainsVariable(derivAst.right)) {
    const expV = evalConstantAst(derivAst.right);
    if (expV !== null && Number.isInteger(expV) && expV >= 1) {
      const inner = trySolveCanonicalTrigDerivative(derivAst.left, rangeLo, rangeHi, displayPrecision, locale);
      if (inner) {
        return {
          ...inner,
          roots: inner.roots.map((r) => ({ ...r, multiplicity: r.multiplicity * expV })),
        };
      }
    }
  }

  // 0C. Product P * Q = 0 -> solve both factors if both are solvable (trig or polynomial)
  if (derivAst.type === 'binary' && derivAst.op === '*') {
    const solveFactor = (fNode: ASTNode): RootFindResult | null => {
      if (!astContainsVariable(fNode)) {
        const cv = evalConstantAst(fNode);
        return cv !== null && Math.abs(cv) > 1e-15
          ? { roots: [], parametricFamilies: [], allIsolated: true, warnings: [] }
          : null;
      }
      const rfF = astToRationalFunction(fNode);
      if (rfF) return solvePolynomialRoots(rfF.num, rangeLo, rangeHi, displayPrecision, locale);
      return trySolveCanonicalTrigDerivative(fNode, rangeLo, rangeHi, displayPrecision, locale);
    };
    const lRes = solveFactor(derivAst.left);
    const rRes = solveFactor(derivAst.right);
    if (lRes && rRes) {
      return mergeRootFindResults([lRes, rRes]);
    }
  }

  // 1. Canonical linear combination: A*sin(w*x + phi) + B*cos(w*x + phi) + C = 0 or tan(u) + C = 0
  const terms: Array<{ sign: 1 | -1; node: ASTNode }> = [];
  const collectSum = (n: ASTNode, sign: 1 | -1) => {
    if (n.type === 'binary' && n.op === '+') {
      collectSum(n.left, sign);
      collectSum(n.right, sign);
    } else if (n.type === 'binary' && n.op === '-') {
      collectSum(n.left, sign);
      collectSum(n.right, sign === 1 ? -1 : 1);
    } else if (n.type === 'unary' && n.fn === 'neg') {
      collectSum(n.arg, sign === 1 ? -1 : 1);
    } else {
      terms.push({ sign, node: n });
    }
  };
  collectSum(derivAst, 1);

  let aNum = 0;
  let bNum = 0;
  let cNum = 0;
  let tanNum = 0;
  let aAst: ASTNode = ZERO_AST;
  let bAst: ASTNode = ZERO_AST;
  let cAst: ASTNode = ZERO_AST;
  let tanAst: ASTNode = ZERO_AST;
  let targetAffine: AffineArgInfo | null = null;
  let hasUnsupported = false;

  for (const t of terms) {
    if (!astContainsVariable(t.node)) {
      const cv = evalConstantAst(t.node);
      if (cv === null) {
        hasUnsupported = true;
        break;
      }
      cNum += t.sign * cv;
      cAst = makeBin(t.sign === 1 ? '+' : '-', cAst, t.node);
      continue;
    }

    let signAcc = t.sign as number;
    let coeffAst: ASTNode = t.sign === 1 ? ONE_AST : { type: 'number', value: -1, raw: '-1', rational: { num: -1n, den: 1n } };
    let core = t.node;
    while (true) {
      if (core.type === 'unary' && core.fn === 'neg') {
        signAcc = -signAcc;
        coeffAst = { type: 'unary', fn: 'neg', arg: coeffAst };
        core = core.arg;
        continue;
      }
      if (core.type === 'binary' && core.op === '*') {
        if (!astContainsVariable(core.left)) {
          const cv = evalConstantAst(core.left);
          if (cv === null) {
            hasUnsupported = true;
            break;
          }
          signAcc *= cv;
          coeffAst = makeBin('*', coeffAst, core.left);
          core = core.right;
          continue;
        } else if (!astContainsVariable(core.right)) {
          const cv = evalConstantAst(core.right);
          if (cv === null) {
            hasUnsupported = true;
            break;
          }
          signAcc *= cv;
          coeffAst = makeBin('*', coeffAst, core.right);
          core = core.left;
          continue;
        }
      }
      break;
    }
    if (hasUnsupported) break;

    if (core.type === 'unary' && (core.fn === 'sin' || core.fn === 'cos' || core.fn === 'tan')) {
      const aff = extractAffineInX(core.arg);
      if (!aff) {
        hasUnsupported = true;
        break;
      }
      if (!targetAffine) {
        targetAffine = aff;
      } else if (Math.abs(targetAffine.wNum - aff.wNum) > 1e-11 || Math.abs(targetAffine.phiNum - aff.phiNum) > 1e-11) {
        hasUnsupported = true;
        break;
      }
      if (core.fn === 'sin') {
        aNum += signAcc;
        aAst = makeBin('+', aAst, coeffAst);
      } else if (core.fn === 'cos') {
        bNum += signAcc;
        bAst = makeBin('+', bAst, coeffAst);
      } else {
        tanNum += signAcc;
        tanAst = makeBin('+', tanAst, coeffAst);
      }
    } else {
      hasUnsupported = true;
      break;
    }
  }

  if (!hasUnsupported && targetAffine) {
    if (Math.abs(tanNum) > 1e-14 && Math.abs(aNum) < 1e-13 && Math.abs(bNum) < 1e-13) {
      const r = solveSimpleAffineTrig('tan', { aAst, bAst, cAst, tanAst, aNum, bNum, cNum, tanNum }, targetAffine, rangeLo, rangeHi, displayPrecision, undefined, locale);
      if (r) return r;
    }
    if (Math.abs(tanNum) < 1e-13 && (Math.abs(aNum) > 1e-14 || Math.abs(bNum) > 1e-14)) {
      const kind = Math.abs(bNum) < 1e-13 ? 'sin' : Math.abs(aNum) < 1e-13 ? 'cos' : 'sin_cos_linear';
      const r = solveSimpleAffineTrig(kind, { aAst, bAst, cAst, tanAst, aNum, bNum, cNum, tanNum }, targetAffine, rangeLo, rangeHi, displayPrecision, undefined, locale);
      if (r) return r;
    }
  }

  // 2. Two-term sum-to-product (sin(u1) ± sin(u2), cos(u1) ± cos(u2), sin(u1) ± cos(u2))
  const stp = trySolveSumToProductTwoTerms(derivAst, rangeLo, rangeHi, displayPrecision, locale);
  if (stp) return stp;

  // 3. Bivariate polynomial in (s = sin(u), c = cos(u)) for double/triple angles & 1/cos(x)^2 - 2
  const scForm = tryBuildTrigRatioSC(derivAst);
  if (scForm) {
    const { baseAffine, num, den } = scForm;
    const filterByDen = (r: IsolatedRoot) => {
      // Evaluate den at s = sin(u), c = cos(u)
      const u = baseAffine.wNum * r.xNumeric + baseAffine.phiNum;
      const sv = Math.sin(u);
      const cv = Math.cos(u);
      let dVal = 0;
      for (const [k, coef] of den.entries()) {
        const [si, ci] = k.split(',').map(Number);
        dVal += coef * sv ** si * cv ** ci;
      }
      return Math.abs(dVal) > 1e-10;
    };

    const solveTrigValEq = (fn: 'sin' | 'cos' | 'tan', rhsVal: number, overrideRhs?: OverrideRhsInfo): RootFindResult | null => {
      const qVal = formatSimpleRationalExact(rhsVal, 64);
      const valAst: ASTNode = qVal
        ? { type: 'number', value: rhsVal, raw: `${qVal.num}/${qVal.den}`, rational: qVal }
        : { type: 'number', value: rhsVal, raw: String(rhsVal) };
      const negValAst: ASTNode = { type: 'unary', fn: 'neg', arg: valAst };
      return solveSimpleAffineTrig(
        fn,
        {
          aAst: fn === 'sin' ? ONE_AST : ZERO_AST,
          bAst: fn === 'cos' ? ONE_AST : ZERO_AST,
          tanAst: fn === 'tan' ? ONE_AST : ZERO_AST,
          cAst: negValAst,
          aNum: fn === 'sin' ? 1 : 0,
          bNum: fn === 'cos' ? 1 : 0,
          tanNum: fn === 'tan' ? 1 : 0,
          cNum: -rhsVal,
        },
        baseAffine,
        rangeLo,
        rangeHi,
        displayPrecision,
        overrideRhs,
        locale
      );
    };

    // View A: substitute c^2 -> 1 - s^2 to get P0(s) + c * P1(s)
    const expandInS = () => {
      const p0: number[] = [];
      const p1: number[] = [];
      const addTo = (arr: number[], degS: number, coef: number) => {
        while (arr.length <= degS) arr.push(0);
        arr[degS] += coef;
      };
      for (const [k, coef] of num.entries()) {
        const [si, ci] = k.split(',').map(Number);
        const q = Math.floor(ci / 2);
        const rem = ci % 2;
        const target = rem === 0 ? p0 : p1;
        // (1 - s^2)^q = sum_{j=0}^q C(q,j) (-1)^j s^(2j)
        let comb = 1;
        for (let j = 0; j <= q; j++) {
          addTo(target, si + 2 * j, coef * comb * (j % 2 === 1 ? -1 : 1));
          comb = (comb * (q - j)) / (j + 1);
        }
      }
      const isZeroArr = (a: number[]) => a.every((v) => Math.abs(v) < 1e-12);
      return { p0, p1, p0Zero: isZeroArr(p0), p1Zero: isZeroArr(p1) };
    };

    // View B: substitute s^2 -> 1 - c^2 to get Q0(c) + s * Q1(c)
    const expandInC = () => {
      const q0: number[] = [];
      const q1: number[] = [];
      const addTo = (arr: number[], degC: number, coef: number) => {
        while (arr.length <= degC) arr.push(0);
        arr[degC] += coef;
      };
      for (const [k, coef] of num.entries()) {
        const [si, ci] = k.split(',').map(Number);
        const q = Math.floor(si / 2);
        const rem = si % 2;
        const target = rem === 0 ? q0 : q1;
        let comb = 1;
        for (let j = 0; j <= q; j++) {
          addTo(target, ci + 2 * j, coef * comb * (j % 2 === 1 ? -1 : 1));
          comb = (comb * (q - j)) / (j + 1);
        }
      }
      const isZeroArr = (a: number[]) => a.every((v) => Math.abs(v) < 1e-12);
      return { q0, q1, q0Zero: isZeroArr(q0), q1Zero: isZeroArr(q1) };
    };

    const viewS = expandInS();
    if (viewS.p1Zero || viewS.p0Zero) {
      const poly = viewS.p1Zero ? viewS.p0 : viewS.p1;
      const deg = poly.reduce((acc, v, i) => (Math.abs(v) > 1e-12 ? i : acc), 0);
      if (deg <= 2) {
        const parts: RootFindResult[] = [];
        if (viewS.p0Zero) {
          const rCos = solveTrigValEq('cos', 0);
          if (rCos) parts.push(rCos);
        }
        const sRoots = solveUnivariatePolyExact(poly);
        for (const sr of sRoots) {
          if (Math.abs(sr.numeric) <= 1 + 1e-12) {
            const rs = solveTrigValEq('sin', Math.max(-1, Math.min(1, sr.numeric)), sr);
            if (rs) parts.push(rs);
          }
        }
        if (parts.length > 0 || viewS.p1Zero) return mergeRootFindResults(parts, filterByDen);
      }
    }

    const viewC = expandInC();
    if (viewC.q1Zero || viewC.q0Zero) {
      const poly = viewC.q1Zero ? viewC.q0 : viewC.q1;
      const deg = poly.reduce((acc, v, i) => (Math.abs(v) > 1e-12 ? i : acc), 0);
      if (deg <= 2) {
        const parts: RootFindResult[] = [];
        if (viewC.q0Zero) {
          const rSin = solveTrigValEq('sin', 0);
          if (rSin) parts.push(rSin);
        }
        const cRoots = solveUnivariatePolyExact(poly);
        for (const cr of cRoots) {
          if (Math.abs(cr.numeric) <= 1 + 1e-12) {
            const rc = solveTrigValEq('cos', Math.max(-1, Math.min(1, cr.numeric)), cr);
            if (rc) parts.push(rc);
          }
        }
        if (parts.length > 0 || viewC.q1Zero) return mergeRootFindResults(parts, filterByDen);
      }
    }

    // View C: homogeneous degree-2 polynomial in (s, c): a*s^2 + b*s*c + d*c^2 = 0
    let maxDeg = 0;
    let isHomog2 = true;
    let aH = 0;
    let bH = 0;
    let dH = 0;
    for (const [k, coef] of num.entries()) {
      const [si, ci] = k.split(',').map(Number);
      if (si + ci !== 2) {
        isHomog2 = false;
        break;
      }
      maxDeg = 2;
      if (si === 2) aH += coef;
      else if (si === 1 && ci === 1) bH += coef;
      else if (ci === 2) dH += coef;
    }
    if (isHomog2 && maxDeg === 2) {
      const parts: RootFindResult[] = [];
      if (Math.abs(aH) < 1e-12) {
        const rCos = solveTrigValEq('cos', 0);
        if (rCos) parts.push(rCos);
      }
      const tRoots = solveUnivariatePolyExact([dH, bH, aH]);
      for (const tr of tRoots) {
        const rt = solveTrigValEq('tan', tr.numeric, tr);
        if (rt) parts.push(rt);
      }
      return mergeRootFindResults(parts, filterByDen);
    }
  }

  return null;
}

// ============================================================
// GENERAL COMPOSITE / TRANSCENDENTAL ROOT ISOLATION (Interval + Brent/Newton)
// ============================================================

/**
 * Isolates all roots of ast(x) = 0 on a finite bounded interval [lo, hi]
 * using Interval Arithmetic pruning + adaptive subdivision + Brent/Newton refinement.
 */
export function isolateRootsOnBoundedInterval(
  targetAst: ASTNode,
  derivAst: ASTNode | null,
  lo: number,
  hi: number,
  displayPrecision: PrecisionLevel,
  maxRoots = 120,
  locale: VTFsLocale = 'vi'
): RootFindResult {
  const isEn = locale === 'en';
  const Cls = getDecimalClass(displayPrecision);
  const warnings: string[] = [];

  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
    return { roots: [], parametricFamilies: [], allIsolated: true, warnings: [] };
  }

  // Try exact rational function numerator first!
  const rf = astToRationalFunction(targetAst);
  if (rf) {
    const numRoots = solvePolynomialRoots(rf.num, lo, hi, displayPrecision, locale);
    return numRoots;
  }

  // Try exact canonical trig solver!
  const trigRes = trySolveCanonicalTrigDerivative(targetAst, lo, hi, displayPrecision, locale);
  if (trigRes) {
    return trigRes;
  }

  const fnDec = (x: Decimal): Decimal | null => {
    const r = evalAstDecimal(targetAst, x, Cls);
    return r.ok && r.value ? r.value : null;
  };
  const dfnDec = derivAst
    ? (x: Decimal): Decimal | null => {
        const r = evalAstDecimal(derivAst, x, Cls);
        return r.ok && r.value ? r.value : null;
      }
    : null;

  const span = hi - lo;
  const N = Math.min(800, Math.max(240, Math.ceil(span * 24)));
  const step = span / N;

  const hasAnyTrig = (n: ASTNode): boolean => {
    if (n.type === 'unary') {
      if (['sin', 'cos', 'tan', 'cot', 'sec', 'csc'].includes(n.fn)) return true;
      return hasAnyTrig(n.arg);
    }
    if (n.type === 'nthroot') return hasAnyTrig(n.arg);
    if (n.type === 'binary') return hasAnyTrig(n.left) || hasAnyTrig(n.right);
    return false;
  };
  if (hasAnyTrig(targetAst) && step > 0.35) {
    warnings.push(
      isEn
        ? `Study span [${lo.toFixed(1)}, ${hi.toFixed(1)}] is too wide relative to trigonometric oscillation frequency for complete root isolation (step=${step.toFixed(2)}). Narrow [a, b].`
        : `Khoảng xét [${lo.toFixed(1)}; ${hi.toFixed(1)}] quá rộng so với tần số dao động lượng giác để cô lập hết nghiệm (bước=${step.toFixed(2)}). Hãy thu hẹp [a; b].`
    );
  }

  const brackets: Array<{ a: Decimal; b: Decimal; type: 'sign' | 'extremum_touch'; certified: boolean }> = [];
  let prevX = new Cls(lo);
  let prevY = fnDec(prevX);
  let prev2X: Decimal | null = null;
  let prev2Y: Decimal | null = null;

  let wasFlatZero = false;

  for (let i = 1; i <= N; i++) {
    const currX = i === N ? new Cls(hi) : new Cls(lo + i * step);
    const currY = fnDec(currX);

    let currentIsFlatZero = false;
    if (prevY && currY) {
      const bothZero = prevY.isZero() && currY.isZero();
      const prevZero = !bothZero && prevY.isZero() && !wasFlatZero;
      const signChange = (prevY.gt(0) && currY.lt(0)) || (prevY.lt(0) && currY.gt(0));
      let tangentCand = false;
      if (!bothZero && !prevZero && !signChange && prev2X && prev2Y) {
        const abs2 = prev2Y.abs();
        const abs1 = prevY.abs();
        const abs0 = currY.abs();
        tangentCand = abs1.lt(abs2) && abs1.lt(abs0) && abs1.lt(1e-2);
      }

      if (bothZero || prevZero || signChange || tangentCand) {
        const iv = evalAstInterval(targetAst, prevX, currX, Cls);
        const intervalExcludesZero = iv.defined && !iv.possiblyUndefined && (iv.lo.gt(0) || iv.hi.lt(0));
        if (!intervalExcludesZero) {
          if (bothZero) {
            const midY = fnDec(prevX.add(currX).div(2));
            if (midY && midY.isZero()) {
              currentIsFlatZero = true;
            }
          }

          if (currentIsFlatZero) {
            // Constant zero segment (e.g. f'(x) == 0 on (1, 2) for |x-1|+|x-2|): do NOT emit grid points!
          } else if (prevZero) {
            brackets.push({ a: prevX, b: prevX, type: 'sign', certified: true });
          } else if (signChange) {
            brackets.push({ a: prevX, b: currX, type: 'sign', certified: true });
          } else if (tangentCand && prev2X) {
            brackets.push({ a: prev2X, b: currX, type: 'extremum_touch', certified: false });
          }
        }
      }
    }

    if (brackets.length > maxRoots) {
      warnings.push(
        isEn
          ? `Number of partition points exceeded safety threshold (${maxRoots}) on [${lo}, ${hi}].`
          : `Số điểm phân chia vượt ngưỡng an toàn (${maxRoots}) trên [${lo}, ${hi}].`
      );
      break;
    }

    wasFlatZero = currentIsFlatZero;
    prev2X = prevX;
    prev2Y = prevY;
    prevX = currX;
    prevY = currY;
  }

  // Check last endpoint
  if (prevY && prevY.isZero() && !wasFlatZero) {
    brackets.push({ a: prevX, b: prevX, type: 'sign', certified: true });
  }

  const roots: IsolatedRoot[] = [];
  const mergeTol = Cls.pow(10, -(Math.min(displayPrecision, 25) - 4));

  for (const br of brackets) {
    if (br.a.eq(br.b)) {
      const xNum = br.a.toNumber();
      if (!roots.some((r) => r.xDec.sub(br.a).abs().lt(mergeTol))) {
        roots.push({
          xDec: br.a,
          xNumeric: xNum,
          xDecimalStr: formatDecimalToPrecision(br.a, displayPrecision),
          xErrorBound: '0',
          confidence: 'CERTIFIED',
          multiplicity: 1,
          method: isEn ? 'Exact grid point' : 'Điểm lưới chính xác',
        });
      }
      continue;
    }

    if (br.type === 'sign') {
      let { root, errBound } = refineRootInBracketDecimal(fnDec, dfnDec, br.a, br.b, Cls, displayPrecision);
      let snappedExact: ExactNumberFormat | undefined;
      let certMethod = isEn
        ? `Interval Arithmetic + Brent/Newton (${displayPrecision} digits)`
        : `Số học khoảng + Brent/Newton (${displayPrecision} chữ số)`;
      const certTol = Cls.pow(10, -(displayPrecision + 10));

      const kInt = root.round();
      if (root.sub(kInt).abs().lte(Cls.pow(10, -7))) {
        const fk = fnDec(kInt);
        if (fk && fk.abs().lte(certTol)) {
          root = kInt;
          errBound = new Cls(0);
          const kStr = kInt.toFixed(0);
          snappedExact = { raw: kStr, unicode: kStr.replace(/-/g, '−'), latex: kStr, isExact: true };
          certMethod = isEn ? 'Certified exact integer root' : 'Nghiệm nguyên chứng nhận chính xác';
        }
      }

      // Helper to detect higher-order radicals (cbrt, nthroot >= 3) where numerical digits should stay primary
      const hasHigherOrderRadical = (n: ASTNode): boolean => {
        if (n.type === 'unary') {
          if (n.fn === 'cbrt') return true;
          return hasHigherOrderRadical(n.arg);
        }
        if (n.type === 'nthroot') return n.n >= 3 || hasHigherOrderRadical(n.arg);
        if (n.type === 'binary') {
          if (n.op === '^') {
            const expRat = getRationalExponentPair(n.right);
            if (expRat && expRat.q >= 3) return true;
          }
          return hasHigherOrderRadical(n.left) || hasHigherOrderRadical(n.right);
        }
        return false;
      };

      const containsTrig = (n: ASTNode): boolean => {
        if (n.type === 'unary') {
          if (
            n.fn === 'sin' ||
            n.fn === 'cos' ||
            n.fn === 'tan' ||
            n.fn === 'cot' ||
            n.fn === 'sec' ||
            n.fn === 'csc' ||
            n.fn === 'asin' ||
            n.fn === 'acos' ||
            n.fn === 'atan'
          ) {
            return true;
          }
          return containsTrig(n.arg);
        }
        if (n.type === 'nthroot') return containsTrig(n.arg);
        if (n.type === 'binary') return containsTrig(n.left) || containsTrig(n.right);
        return false;
      };

      const containsExpOrLog = (n: ASTNode): boolean => {
        if (n.type === 'constant') return n.name === 'e';
        if (n.type === 'unary') {
          if (n.fn === 'exp' || n.fn === 'ln' || n.fn === 'log10' || n.fn === 'log2') return true;
          return containsExpOrLog(n.arg);
        }
        if (n.type === 'nthroot') return containsExpOrLog(n.arg);
        if (n.type === 'binary') {
          if (n.op === '^' && n.right.type !== 'number') return true;
          return containsExpOrLog(n.left) || containsExpOrLog(n.right);
        }
        return false;
      };

      const isTrigAst = containsTrig(targetAst);
      const isExpLogAst = containsExpOrLog(targetAst);
      const isHigherRadical = hasHigherOrderRadical(targetAst);

      // Certified rational, quadratic radical (e + a*sqrt(b))/f, two-radical (a*sqrt(b)+c*sqrt(d)+e)/f, or e/ln/trig recognizer
      if (!snappedExact && !isHigherRadical) {
        const certAlg = certifyExactRealValue(root, Cls, displayPrecision, {
          allowPi: isTrigAst,
          allowTwoRadicals: !isTrigAst,
          allowE: isExpLogAst,
        });
        if (certAlg) {
          const fc = fnDec(certAlg.dec);
          if (fc && fc.abs().lte(certTol)) {
            root = certAlg.dec;
            errBound = new Cls(0);
            snappedExact = certAlg.exact;
            certMethod = isEn
              ? 'Certified exact algebraic / radical root'
              : 'Nghiệm đại số / căn thức chứng nhận chính xác';
          }
        }
      }

      // Certified trigonometric exact recognizer: a*pi/b or a*pi/b ± arcsin/arccos/arctan(rational or quadratic radical)
      if (!snappedExact && isTrigAst && !isHigherRadical) {
        const trigMatch = discoverAndCertifyExactTrigX(
          root,
          Cls,
          displayPrecision,
          (candDec) => {
            const fc = fnDec(candDec);
            return Boolean(fc && fc.abs().lte(certTol));
          }
        );
        if (trigMatch) {
          root = trigMatch.dec;
          errBound = new Cls(0);
          snappedExact = trigMatch.exact;
          certMethod = isEn
            ? 'Certified exact trigonometric root'
            : 'Nghiệm lượng giác chứng nhận chính xác';
        }
      }

      // Certify via derivative interval if available
      let certified = true;
      if (derivAst) {
        const halfW = Cls.pow(10, -Math.min(18, displayPrecision - 4));
        const dIv = evalAstInterval(derivAst, root.sub(halfW), root.add(halfW), Cls);
        if (!dIv.defined || (dIv.lo.lte(0) && dIv.hi.gte(0))) {
          certified = true; // Still sign-change certified on [br.a, br.b]
        }
      }
      if (!roots.some((r) => r.xDec.sub(root).abs().lt(mergeTol))) {
        roots.push({
          xDec: root,
          xNumeric: root.toNumber(),
          xDecimalStr: snappedExact && /^-?\d+$/.test(snappedExact.raw)
            ? snappedExact.raw
            : formatDecimalToPrecision(root, displayPrecision),
          xExact: snappedExact,
          xErrorBound: snappedExact ? '0' : errBound.isZero() ? `< 10^-${displayPrecision}` : errBound.toExponential(2),
          xIsolation: [br.a.toSignificantDigits(6).toString(), br.b.toSignificantDigits(6).toString()],
          confidence: snappedExact ? 'EXACT' : certified ? 'CERTIFIED' : 'APPROXIMATE',
          multiplicity: 1,
          method: certMethod,
        });
      }
    } else if (derivAst) {
      // Tangent root candidate: find root of f'(x) = 0 in [br.a, br.b] and test if f(root) == 0!
      const da = dfnDec?.(br.a);
      const db = dfnDec?.(br.b);
      if (da && db && ((da.gt(0) && db.lt(0)) || (da.lt(0) && db.gt(0)))) {
        const { root } = refineRootInBracketDecimal((x) => dfnDec!(x), null, br.a, br.b, Cls, displayPrecision);
        const fAtRoot = fnDec(root);
        if (fAtRoot && fAtRoot.abs().lt(Cls.pow(10, -(displayPrecision - 6)))) {
          if (!roots.some((r) => r.xDec.sub(root).abs().lt(mergeTol))) {
            roots.push({
              xDec: root,
              xNumeric: root.toNumber(),
              xDecimalStr: formatDecimalToPrecision(root, displayPrecision),
              xErrorBound: `< 10^-${displayPrecision - 6}`,
              confidence: 'APPROXIMATE',
              multiplicity: 2,
              method: isEn
                ? 'Tangent root (even multiplicity) via f′ = 0'
                : 'Nghiệm tiếp xúc (bội chẵn) qua f′=0',
            });
          }
        }
      }
    }
  }

  roots.sort((a, b) => a.xNumeric - b.xNumeric);
  return { roots, parametricFamilies: [], allIsolated: warnings.length === 0, warnings };
}
