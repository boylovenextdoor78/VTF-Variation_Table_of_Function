import Decimal from 'decimal.js';
import { gcdBigInt } from './m1_parser';
import { QFrac, qNorm } from './m4_symbolic';
import {
  evalAstDecimal,
  extractSquareFactor,
  formatExactRational,
  formatPiMultiple,
  formatPiPlusArcExact,
  formatQuadraticRadical,
  getEDecimal,
  getPiDecimal,
} from './m5_numerical';
import { ASTNode, ExactNumberFormat, PrecisionLevel } from './types';

// ============================================================
// QUADRATIC NUMBER FIELD Q[sqrt(d)] EXACT ARITHMETIC
// Represents (a + b * sqrt(d)) / den, den > 0, d >= 1 square-free
// Denominators are ALWAYS rationalized via conjugate multiplication!
// ============================================================

export interface QuadFieldVal {
  a: bigint;
  b: bigint;
  d: bigint;
  den: bigint;
}

export const QUAD_ZERO: QuadFieldVal = { a: 0n, b: 0n, d: 1n, den: 1n };
export const QUAD_ONE: QuadFieldVal = { a: 1n, b: 0n, d: 1n, den: 1n };

const MAX_QUAD_DIGITS = 72;

function isBigIntWithinGuard(v: bigint): boolean {
  const s = v < 0n ? (-v).toString() : v.toString();
  return s.length <= MAX_QUAD_DIGITS;
}

export function bigIntSqrtExact(n: bigint): bigint | null {
  if (n < 0n) return null;
  if (n === 0n || n === 1n) return n;
  // Newton's method in BigInt
  let x0 = n;
  let x1 = (x0 + n / x0) >> 1n;
  while (x1 < x0) {
    x0 = x1;
    x1 = (x0 + n / x0) >> 1n;
  }
  return x0 * x0 === n ? x0 : null;
}

export function quadNormalize(a: bigint, b: bigint, d: bigint, den: bigint): QuadFieldVal | null {
  if (den === 0n) return null;
  if (den < 0n) {
    a = -a;
    b = -b;
    den = -den;
  }
  if (d < 0n) return null;
  if (b === 0n || d === 0n) {
    b = 0n;
    d = 1n;
  } else {
    const sf = extractSquareFactor(d);
    b *= sf.outer;
    d = sf.inner;
    if (d === 1n) {
      a += b;
      b = 0n;
    }
  }
  if (a === 0n && b === 0n) return QUAD_ZERO;
  const g = gcdBigInt(gcdBigInt(a, b), den);
  a /= g;
  b /= g;
  den /= g;
  if (!isBigIntWithinGuard(a) || !isBigIntWithinGuard(b) || !isBigIntWithinGuard(d) || !isBigIntWithinGuard(den)) {
    return null;
  }
  return { a, b, d, den };
}

export function quadFromRational(num: bigint, den: bigint): QuadFieldVal | null {
  return quadNormalize(num, 0n, 1n, den);
}

export function quadAdd(x: QuadFieldVal, y: QuadFieldVal): QuadFieldVal | null {
  if (x.b === 0n && y.b === 0n) {
    return quadNormalize(x.a * y.den + y.a * x.den, 0n, 1n, x.den * y.den);
  }
  if (x.b === 0n) {
    return quadNormalize(x.a * y.den + y.a * x.den, y.b * x.den, y.d, x.den * y.den);
  }
  if (y.b === 0n) {
    return quadNormalize(x.a * y.den + y.a * x.den, x.b * y.den, x.d, x.den * y.den);
  }
  if (x.d !== y.d) return null;
  return quadNormalize(x.a * y.den + y.a * x.den, x.b * y.den + y.b * x.den, x.d, x.den * y.den);
}

export function quadNeg(x: QuadFieldVal): QuadFieldVal {
  return { a: -x.a, b: -x.b, d: x.d, den: x.den };
}

export function quadSub(x: QuadFieldVal, y: QuadFieldVal): QuadFieldVal | null {
  return quadAdd(x, quadNeg(y));
}

export function quadMul(x: QuadFieldVal, y: QuadFieldVal): QuadFieldVal | null {
  if (x.b === 0n) {
    return quadNormalize(x.a * y.a, x.a * y.b, y.d, x.den * y.den);
  }
  if (y.b === 0n) {
    return quadNormalize(x.a * y.a, x.b * y.a, x.d, x.den * y.den);
  }
  if (x.d !== y.d) return null;
  const d = x.d;
  return quadNormalize(
    x.a * y.a + x.b * y.b * d,
    x.a * y.b + x.b * y.a,
    d,
    x.den * y.den
  );
}

export function quadDiv(x: QuadFieldVal, y: QuadFieldVal): QuadFieldVal | null {
  if (y.a === 0n && y.b === 0n) return null;
  if (y.b === 0n) {
    return quadNormalize(x.a * y.den, x.b * y.den, x.d, x.den * y.a);
  }
  if (x.b !== 0n && x.d !== y.d) return null;
  const d = y.d;
  // Multiply numerator & denominator by conjugate (y.a - y.b * sqrt(d))
  const normDen = y.a * y.a - y.b * y.b * d;
  if (normDen === 0n) return null;
  const numA = y.den * (x.a * y.a - x.b * y.b * d);
  const numB = y.den * (x.b * y.a - x.a * y.b);
  return quadNormalize(numA, numB, d, x.den * normDen);
}

export function quadPowInt(x: QuadFieldVal, exp: number): QuadFieldVal | null {
  if (!Number.isInteger(exp) || Math.abs(exp) > 24) return null;
  if (exp === 0) return QUAD_ONE;
  if (exp < 0) {
    const pos = quadPowInt(x, -exp);
    return pos ? quadDiv(QUAD_ONE, pos) : null;
  }
  let base: QuadFieldVal | null = x;
  let res: QuadFieldVal | null = QUAD_ONE;
  let e = exp;
  while (e > 0) {
    if (e & 1) {
      res = quadMul(res, base);
      if (!res) return null;
    }
    e >>= 1;
    if (e > 0) {
      base = quadMul(base, base);
      if (!base) return null;
    }
  }
  return res;
}

export function quadFieldToDecimal(x: QuadFieldVal, Cls: typeof Decimal): Decimal {
  const aDec = new Cls(x.a.toString());
  const denDec = new Cls(x.den.toString());
  if (x.b === 0n || x.d === 1n) {
    return aDec.div(denDec);
  }
  const bDec = new Cls(x.b.toString()).mul(new Cls(x.d.toString()).sqrt());
  return aDec.add(bDec).div(denDec);
}

export function quadSqrt(x: QuadFieldVal): QuadFieldVal | null {
  const Cls = Decimal.clone({ precision: 60 });
  const dec = quadFieldToDecimal(x, Cls);
  if (dec.isNegative()) {
    if (dec.abs().lt(Cls.pow(10, -45))) return QUAD_ZERO;
    return null;
  }
  if (dec.isZero()) return QUAD_ZERO;

  if (x.b === 0n) {
    // sqrt(a / den) = (sn.outer * sqrt(sn.inner * sd.inner)) / (sd.outer * sd.inner)
    const sn = extractSquareFactor(x.a);
    const sd = extractSquareFactor(x.den);
    return quadNormalize(0n, sn.outer, sn.inner * sd.inner, sd.outer * sd.inner);
  }

  // Denesting sqrt((a + b*sqrt(d)) / den) if a^2 - b^2*d = s^2 is a square
  const normSq = x.a * x.a - x.b * x.b * x.d;
  const s = bigIntSqrtExact(normSq);
  if (s === null) return null;
  // u = sqrt((a + s) / (2*den)), v = sign(b) * sqrt((a - s) / (2*den))
  const twoDen = 2n * x.den;
  const leftNum = x.a + s;
  const rightNum = x.a - s;
  if (leftNum < 0n || rightNum < 0n) return null;
  const q1 = quadSqrt({ a: leftNum, b: 0n, d: 1n, den: twoDen });
  const q2 = quadSqrt({ a: rightNum, b: 0n, d: 1n, den: twoDen });
  if (!q1 || !q2) return null;
  return x.b >= 0n ? quadAdd(q1, q2) : quadSub(q1, q2);
}

export function quadFieldToExactFormat(x: QuadFieldVal): ExactNumberFormat {
  return formatQuadraticRadical(x.a, x.b, x.d, x.den);
}

/**
 * Evaluates an AST in the exact quadratic field Q[sqrt(d)], rationalizing all denominators.
 */
export function evalAstInQuadraticField(ast: ASTNode, xQuad: QuadFieldVal): QuadFieldVal | null {
  const Cls = Decimal.clone({ precision: 60 });

  const parseNumToQuad = (n: ASTNode): QuadFieldVal | null => {
    if (n.type !== 'number') return null;
    if (n.rational) return quadFromRational(n.rational.num, n.rational.den);
    if (Number.isInteger(n.value) && Math.abs(n.value) < 1e15) {
      return quadFromRational(BigInt(n.value), 1n);
    }
    const clean = n.raw.trim();
    const m = /^(-?)(\d+)\.(\d+)$/.exec(clean);
    if (m && m[3].length <= 9) {
      const sign = m[1] === '-' ? -1n : 1n;
      const den = 10n ** BigInt(m[3].length);
      const num = sign * (BigInt(m[2]) * den + BigInt(m[3]));
      return quadFromRational(num, den);
    }
    return null;
  };

  const rec = (n: ASTNode): QuadFieldVal | null => {
    switch (n.type) {
      case 'variable':
        return xQuad;
      case 'constant':
        return null;
      case 'number':
        return parseNumToQuad(n);
      case 'unary': {
        const arg = rec(n.arg);
        if (!arg) return null;
        if (n.fn === 'neg') return quadNeg(arg);
        if (n.fn === 'abs') {
          const dec = quadFieldToDecimal(arg, Cls);
          return dec.isNegative() ? quadNeg(arg) : arg;
        }
        if (n.fn === 'sqrt') {
          const sq = quadSqrt(arg);
          if (!sq) return null;
          // Ensure compatibility if xQuad already carries a different sqrt(d)
          if (xQuad.b !== 0n && sq.b !== 0n && sq.d !== xQuad.d) return null;
          return sq;
        }
        return null;
      }
      case 'nthroot': {
        if (n.n !== 2) return null;
        const arg = rec(n.arg);
        if (!arg) return null;
        const sq = quadSqrt(arg);
        if (!sq) return null;
        if (xQuad.b !== 0n && sq.b !== 0n && sq.d !== xQuad.d) return null;
        return sq;
      }
      case 'binary': {
        if (n.op === '^') {
          const base = rec(n.left);
          if (!base) return null;
          const expQuad = rec(n.right);
          if (!expQuad || expQuad.b !== 0n) return null;
          if (expQuad.den === 1n) {
            const eNum = Number(expQuad.a);
            if (!Number.isSafeInteger(eNum)) return null;
            return quadPowInt(base, eNum);
          }
          if (expQuad.den === 2n) {
            const eNum = Number(expQuad.a);
            if (!Number.isSafeInteger(eNum) || Math.abs(eNum) > 15) return null;
            const sq = quadSqrt(base);
            if (!sq) return null;
            if (xQuad.b !== 0n && sq.b !== 0n && sq.d !== xQuad.d) return null;
            return quadPowInt(sq, eNum);
          }
          return null;
        }
        const L = rec(n.left);
        const R = rec(n.right);
        if (!L || !R) return null;
        if (n.op === '+') return quadAdd(L, R);
        if (n.op === '-') return quadSub(L, R);
        if (n.op === '*') return quadMul(L, R);
        if (n.op === '/') return quadDiv(L, R);
        return null;
      }
    }
  };

  try {
    return rec(ast);
  } catch {
    return null;
  }
}

/**
 * Parses a canonical ExactNumberFormat back into QuadFieldVal if it represents
 * an integer, rational p/q, or quadratic radical (e + a*sqrt(b))/f.
 */
export function parseQuadraticExactFormat(exact?: ExactNumberFormat): QuadFieldVal | null {
  if (!exact || !exact.isExact) return null;
  const s = exact.raw.replace(/\s+/g, '');
  if (!s || /pi|e\b|sin|cos|tan|arc|ln|log/i.test(s)) return null;

  // 1. Plain rational or integer: (-?p)(/q)?
  const ratM = /^(-?\d+)(?:\/(\d+))?$/.exec(s);
  if (ratM) {
    return quadFromRational(BigInt(ratM[1]), ratM[2] ? BigInt(ratM[2]) : 1n);
  }

  // 2. Unwrap outer (...) / f if present
  let numStr = s;
  let den = 1n;
  const divM = /^\((.+)\)\/(\d+)$/.exec(s);
  if (divM) {
    numStr = divM[1];
    den = BigInt(divM[2]);
  } else {
    const simpleDivM = /^([^/]+)\/(\d+)$/.exec(s);
    if (simpleDivM) {
      numStr = simpleDivM[1];
      den = BigInt(simpleDivM[2]);
    }
  }

  // 3. Pure radical: [+-]?(coeff*?)*sqrt(d)
  const pureM = /^([+-]?)(\d*)\*?sqrt\((\d+)\)$/.exec(numStr);
  if (pureM) {
    const sign = pureM[1] === '-' ? -1n : 1n;
    const coef = pureM[2] ? BigInt(pureM[2]) : 1n;
    return quadNormalize(0n, sign * coef, BigInt(pureM[3]), den);
  }

  // 4. Shifted radical: e (+|-) (coeff*?)*sqrt(d)
  const shiftM = /^([+-]?\d+)([+-])(\d*)\*?sqrt\((\d+)\)$/.exec(numStr);
  if (shiftM) {
    const e = BigInt(shiftM[1]);
    const sign = shiftM[2] === '-' ? -1n : 1n;
    const coef = shiftM[3] ? BigInt(shiftM[3]) : 1n;
    return quadNormalize(e, sign * coef, BigInt(shiftM[4]), den);
  }

  return null;
}

// ============================================================
// FORMATTER FOR (a*sqrt(b) + c*sqrt(d) + e) / f
// ============================================================

export function formatTwoQuadraticRadicals(
  e: bigint,
  a: bigint,
  b: bigint,
  c: bigint,
  d: bigint,
  f: bigint
): ExactNumberFormat {
  if (f < 0n) {
    e = -e;
    a = -a;
    c = -c;
    f = -f;
  }
  if (a !== 0n && b > 0n) {
    const sf1 = extractSquareFactor(b);
    a *= sf1.outer;
    b = sf1.inner;
    if (b === 1n) {
      e += a;
      a = 0n;
    }
  } else {
    a = 0n;
    b = 1n;
  }

  if (c !== 0n && d > 0n) {
    const sf2 = extractSquareFactor(d);
    c *= sf2.outer;
    d = sf2.inner;
    if (d === 1n) {
      e += c;
      c = 0n;
    }
  } else {
    c = 0n;
    d = 1n;
  }

  if (a !== 0n && c !== 0n && b === d) {
    return formatQuadraticRadical(e, a + c, b, f);
  }
  if (a === 0n && c === 0n) return formatExactRational(e, f);
  if (a === 0n) return formatQuadraticRadical(e, c, d, f);
  if (c === 0n) return formatQuadraticRadical(e, a, b, f);

  if (b > d) {
    [a, c] = [c, a];
    [b, d] = [d, b];
  }

  const g = gcdBigInt(gcdBigInt(e, a), gcdBigInt(c, f));
  e /= g;
  a /= g;
  c /= g;
  f /= g;

  const formatRadTerm = (coef: bigint, rad: bigint, isFirst: boolean, mode: 'raw' | 'unicode' | 'latex'): string => {
    const absC = coef < 0n ? -coef : coef;
    const cStr = absC === 1n ? '' : absC.toString();
    const mul = absC === 1n ? '' : mode === 'raw' ? '*' : '';
    const rStr = mode === 'raw' ? `sqrt(${rad})` : mode === 'unicode' ? `√${rad}` : `\\sqrt{${rad}}`;
    const body = `${cStr}${mul}${rStr}`;
    if (isFirst) {
      return coef < 0n ? `${mode === 'unicode' ? '−' : '-'}${body}` : body;
    }
    return coef < 0n ? ` ${mode === 'unicode' ? '−' : '-'} ${body}` : ` + ${body}`;
  };

  const buildNum = (mode: 'raw' | 'unicode' | 'latex'): string => {
    const t1 = formatRadTerm(a, b, true, mode);
    const t2 = formatRadTerm(c, d, false, mode);
    if (e === 0n) return `${t1}${t2}`;
    const ePart = e < 0n
      ? ` ${mode === 'unicode' ? '−' : '-'} ${(-e).toString()}`
      : ` + ${e.toString()}`;
    return `${t1}${t2}${ePart}`;
  };

  const rawNum = buildNum('raw');
  const uniNum = buildNum('unicode');
  const texNum = buildNum('latex');

  if (f === 1n) {
    return { raw: rawNum, unicode: uniNum, latex: texNum, isExact: true };
  }
  return {
    raw: `(${rawNum})/${f}`,
    unicode: `(${uniNum})/${f}`,
    latex: `\\frac{${texNum}}{${f}}`,
    isExact: true,
  };
}

// ============================================================
// CERTIFIED REAL-VALUE & FORMULA DISCOVERY (NO UNPROVEN FRACTIONS!)
// ============================================================

/**
 * Continued-fraction rational recognizer verified at full working precision <= tol.
 */
export function recognizeRationalDecimal(
  val: Decimal,
  Cls: typeof Decimal,
  maxDen: bigint,
  tol: Decimal
): QFrac | null {
  if (!val.isFinite()) return null;
  if (val.abs().lte(tol)) return { num: 0n, den: 1n };

  const sign = val.isNegative() ? -1n : 1n;
  let x = val.abs();

  let pPrev = 1n;
  let qPrev = 0n;
  let a0 = BigInt(x.floor().toFixed(0));
  let pCurr = a0;
  let qCurr = 1n;

  if (qCurr <= maxDen) {
    const cand = new Cls((sign * pCurr).toString()).div(qCurr.toString());
    if (val.sub(cand).abs().lte(tol)) return qNorm(sign * pCurr, qCurr);
  }

  let rem = x.sub(new Cls(a0.toString()));
  for (let step = 0; step < 32; step++) {
    if (rem.abs().lte(tol)) break;
    x = new Cls(1).div(rem);
    if (!x.isFinite() || x.gt(1e12)) break;
    const ak = BigInt(x.floor().toFixed(0));
    const pNext = ak * pCurr + pPrev;
    const qNext = ak * qCurr + qPrev;
    if (qNext > maxDen) break;

    const cand = new Cls((sign * pNext).toString()).div(qNext.toString());
    if (val.sub(cand).abs().lte(tol)) {
      return qNorm(sign * pNext, qNext);
    }

    pPrev = pCurr;
    qPrev = qCurr;
    pCurr = pNext;
    qCurr = qNext;
    rem = x.sub(new Cls(ak.toString()));
  }

  return null;
}

/**
 * 3D LLL lattice reduction over Z^4 to find small integer quadratic relations
 * C + B*v + A*v^2 = 0 for algebraic numbers (e + a*sqrt(b))/f.
 */
function findQuadraticIntegerRelations(val: Decimal, Cls: typeof Decimal): Array<[bigint, bigint, bigint]> {
  // Use 24-digit scaled integer column
  const S = new Cls('10000000000000000000000'); // 10^22
  const s1 = BigInt(S.toFixed(0));
  const sV = BigInt(val.mul(S).round().toFixed(0));
  const sV2 = BigInt(val.pow(2).mul(S).round().toFixed(0));

  const basis: Array<[bigint, bigint, bigint, bigint]> = [
    [1n, 0n, 0n, s1],
    [0n, 1n, 0n, sV],
    [0n, 0n, 1n, sV2],
  ];

  // Standard 3-vector LLL with exact BigInt row operations
  const dim = 3;
  let k = 1;
  let guard = 0;

  while (k < dim && guard < 80) {
    guard++;
    // Gram-Schmidt orthogonalization in float64 (sufficient for rounding mu & Lovasz)
    const gs: Array<[number, number, number, number]> = [];
    const mu: number[][] = Array.from({ length: dim }, () => new Array(dim).fill(0));
    const B: number[] = new Array(dim).fill(0);

    for (let i = 0; i < dim; i++) {
      let w0 = Number(basis[i][0]);
      let w1 = Number(basis[i][1]);
      let w2 = Number(basis[i][2]);
      let w3 = Number(basis[i][3]);
      for (let j = 0; j < i; j++) {
        const bj = B[j];
        if (bj < 1e-18) continue;
        const mij =
          (Number(basis[i][0]) * gs[j][0] +
            Number(basis[i][1]) * gs[j][1] +
            Number(basis[i][2]) * gs[j][2] +
            Number(basis[i][3]) * gs[j][3]) / bj;
        mu[i][j] = mij;
        w0 -= mij * gs[j][0];
        w1 -= mij * gs[j][1];
        w2 -= mij * gs[j][2];
        w3 -= mij * gs[j][3];
      }
      gs.push([w0, w1, w2, w3]);
      B[i] = w0 * w0 + w1 * w1 + w2 * w2 + w3 * w3;
    }

    // Size reduce basis[k] against j = k-1 .. 0
    let modified = false;
    for (let j = k - 1; j >= 0; j--) {
      if (Math.abs(mu[k][j]) > 0.5) {
        const q = BigInt(Math.round(mu[k][j]));
        if (q !== 0n) {
          basis[k] = [
            basis[k][0] - q * basis[j][0],
            basis[k][1] - q * basis[j][1],
            basis[k][2] - q * basis[j][2],
            basis[k][3] - q * basis[j][3],
          ];
          modified = true;
        }
      }
    }

    // Recompute GS for Lovasz condition at k only when basis[k] changed
    let BCheck = B;
    let muCheck = mu;
    if (modified) {
      const gs2: Array<[number, number, number, number]> = [];
      BCheck = new Array(dim).fill(0);
      muCheck = Array.from({ length: dim }, () => new Array(dim).fill(0));
      for (let i = 0; i <= k; i++) {
        let w0 = Number(basis[i][0]);
        let w1 = Number(basis[i][1]);
        let w2 = Number(basis[i][2]);
        let w3 = Number(basis[i][3]);
        for (let j = 0; j < i; j++) {
          const bj = BCheck[j];
          if (bj < 1e-18) continue;
          const mij =
            (Number(basis[i][0]) * gs2[j][0] +
              Number(basis[i][1]) * gs2[j][1] +
              Number(basis[i][2]) * gs2[j][2] +
              Number(basis[i][3]) * gs2[j][3]) /
            bj;
          muCheck[i][j] = mij;
          w0 -= mij * gs2[j][0];
          w1 -= mij * gs2[j][1];
          w2 -= mij * gs2[j][2];
          w3 -= mij * gs2[j][3];
        }
        gs2.push([w0, w1, w2, w3]);
        BCheck[i] = w0 * w0 + w1 * w1 + w2 * w2 + w3 * w3;
      }
    }

    const lhs = BCheck[k];
    const rhs = (0.75 - muCheck[k][k - 1] * muCheck[k][k - 1]) * BCheck[k - 1];
    if (lhs < rhs) {
      const tmp = basis[k];
      basis[k] = basis[k - 1];
      basis[k - 1] = tmp;
      k = Math.max(1, k - 1);
    } else {
      k++;
    }
  }

  return basis.map((row) => [row[0], row[1], row[2]]);
}

export interface CertifiedExactMatch {
  exact: ExactNumberFormat;
  dec: Decimal;
  quad?: QuadFieldVal;
}

/**
 * Recognizes and certifies rationals p/q, pure quadratic radicals ±(p/q)√b,
 * and shifted quadratic radicals (e + a√b)/f at full precision <= certTol.
 */
export function recognizeQuadraticRadicalDecimal(
  val: Decimal,
  Cls: typeof Decimal,
  certTol: Decimal
): CertifiedExactMatch | null {
  if (!val.isFinite()) return null;

  // 1. Check integer or rational p/q (maxDen = 4096)
  const rat = recognizeRationalDecimal(val, Cls, 4096n, certTol);
  if (rat) {
    const qVal = quadFromRational(rat.num, rat.den)!;
    return {
      exact: formatExactRational(rat.num, rat.den),
      dec: new Cls(rat.num.toString()).div(rat.den.toString()),
      quad: qVal,
    };
  }

  // 2. Check pure ±sqrt(p/q) via v^2
  if (val.abs().lt(1e6)) {
    const sqTol = certTol.mul(val.abs().mul(2).add(1));
    const sqRat = recognizeRationalDecimal(val.pow(2), Cls, 2048n, sqTol);
    if (sqRat && sqRat.num > 0n) {
      const sn = extractSquareFactor(sqRat.num);
      const sd = extractSquareFactor(sqRat.den);
      const qVal = quadNormalize(
        0n,
        val.isNegative() ? -sn.outer : sn.outer,
        sn.inner * sd.inner,
        sd.outer * sd.inner
      );
      if (qVal) {
        const dec = quadFieldToDecimal(qVal, Cls);
        if (val.sub(dec).abs().lte(certTol)) {
          return { exact: quadFieldToExactFormat(qVal), dec, quad: qVal };
        }
      }
    }
  }

  // 3. General degree-2 algebraic (e + a*sqrt(b))/f via 3D BigInt LLL
  if (val.abs().gt(1e5)) return null;
  const rels = findQuadraticIntegerRelations(val, Cls);
  for (const [C, B, A] of rels) {
    const absA = A < 0n ? -A : A;
    const absB = B < 0n ? -B : B;
    const absC = C < 0n ? -C : C;
    if (absA === 0n || absA > 2000n || absB > 5000n || absC > 5000n) continue;
    const disc = B * B - 4n * A * C;
    if (disc <= 0n) continue;

    for (const sgn of [1n, -1n] as const) {
      const qCand = quadNormalize(-B, sgn, disc, 2n * A);
      if (!qCand) continue;
      const dec = quadFieldToDecimal(qCand, Cls);
      if (val.sub(dec).abs().lte(certTol)) {
        return {
          exact: quadFieldToExactFormat(qCand),
          dec,
          quad: qCand,
        };
      }
    }
  }

  return null;
}

/**
 * Recognizes and certifies two-radical form (a*sqrt(b) + c*sqrt(d) + e)/f
 * by shifting by small rationals q = e/f and denesting (v - q)^2 = (p + m*sqrt(r))/k.
 */
export function recognizeTwoRadicalDecimal(
  val: Decimal,
  Cls: typeof Decimal,
  certTol: Decimal
): CertifiedExactMatch | null {
  if (!val.isFinite() || val.abs().gt(1000)) return null;

  const shiftDens = [1n, 2n, 3n, 4n];
  const triedQ = new Set<string>(['0/1']);
  const approxCenter = Math.round(val.toNumber());

  const candidateShifts: QFrac[] = [{ num: 0n, den: 1n }];
  for (const f of shiftDens) {
    const maxOffset = Math.min(Number(f) * 2, 6);
    for (let n = approxCenter * Number(f) - maxOffset; n <= approxCenter * Number(f) + maxOffset; n++) {
      const q = qNorm(BigInt(n), f);
      const key = `${q.num}/${q.den}`;
      if (!triedQ.has(key)) {
        triedQ.add(key);
        candidateShifts.push(q);
      }
    }
  }

  for (const q of candidateShifts) {
    const qDec = new Cls(q.num.toString()).div(q.den.toString());
    const w = val.sub(qDec);
    if (w.abs().lt(1e-12) || w.abs().gt(50)) continue;
    const wSqTol = certTol.mul(w.abs().mul(2).add(1));
    const wSq = recognizeQuadraticRadicalDecimal(w.pow(2), Cls, wSqTol);
    if (!wSq || !wSq.quad || wSq.quad.b === 0n) continue;

    // w^2 = (p + m*sqrt(r)) / k with k > 0
    const { a: p, b: m, d: r, den: k } = wSq.quad;
    if (p <= 0n) continue;
    const disc2 = p * p - m * m * r;
    const s = bigIntSqrtExact(disc2);
    if (s === null) continue;

    const twoK = 2n * k;
    const pPlus = p + s;
    const pMinus = p - s;
    if (pPlus <= 0n || pMinus <= 0n) continue;

    const sf1 = extractSquareFactor(pPlus * twoK);
    const sf2 = extractSquareFactor(pMinus * twoK);
    // sqrt(pPlus / twoK) = sf1.outer * sqrt(sf1.inner) / twoK
    // sqrt(pMinus / twoK) = sf2.outer * sqrt(sf2.inner) / twoK
    const overallSign = w.isNegative() ? -1n : 1n;
    const c1 = overallSign * sf1.outer;
    const c2 = overallSign * (m >= 0n ? 1n : -1n) * sf2.outer;

    // Combine q = q.num/q.den with (c1*sqrt(d1) + c2*sqrt(d2))/twoK
    const gDen = gcdBigInt(q.den, twoK);
    const lcmDen = (q.den / gDen) * twoK;
    const eTerm = q.num * (lcmDen / q.den);
    const s1 = lcmDen / twoK;

    const exact = formatTwoQuadraticRadicals(eTerm, c1 * s1, sf1.inner, c2 * s1, sf2.inner, lcmDen);
    const dec = qDec
      .add(
        new Cls((c1 * s1).toString())
          .mul(new Cls(sf1.inner.toString()).sqrt())
          .add(new Cls((c2 * s1).toString()).mul(new Cls(sf2.inner.toString()).sqrt()))
          .div(lcmDen.toString())
      );

    if (val.sub(dec).abs().lte(certTol)) {
      return { exact, dec };
    }
  }

  return null;
}

/**
 * Recognizes compact exact analytic constants involving e and ln:
 * e^k, a/e^b, a*e^b/q, e^{-1/e}, -e^{-1/e}, e^{-e}, ±ln(a), ±ln(a/b),
 * strictly verified at full working precision (<= certTol).
 */
export function recognizeAnalyticConstantE(
  val: Decimal,
  Cls: typeof Decimal,
  certTol: Decimal
): CertifiedExactMatch | null {
  if (!val.isFinite()) return null;
  const eDec = getEDecimal(Cls);
  const absVal = val.abs();
  const isNeg = val.isNegative();
  const signRaw = isNeg ? '-' : '';
  const signUni = isNeg ? '−' : '';
  const signTex = isNeg ? '-' : '';

  const checkCandidate = (
    candPos: Decimal,
    rawPos: string,
    uniPos: string,
    texPos: string
  ): CertifiedExactMatch | null => {
    const signedCand = isNeg ? candPos.neg() : candPos;
    if (val.sub(signedCand).abs().lte(certTol)) {
      return {
        exact: {
          raw: `${signRaw}${rawPos}`,
          unicode: `${signUni}${uniPos}`,
          latex: `${signTex}${texPos}`,
          isExact: true,
        },
        dec: signedCand,
      };
    }
    return null;
  };

  // 1. Special tower constants: e^{-1/e}, e^{-e}, e^{1/e}, e^e
  const invE = new Cls(1).div(eDec);
  const towers: Array<[Decimal, string, string, string]> = [
    [Cls.exp(invE.neg()), 'e^(-1/e)', 'e^(−1/e)', 'e^{-1/e}'],
    [Cls.exp(eDec.neg()), 'e^(-e)', 'e^(−e)', 'e^{-e}'],
    [Cls.exp(invE), 'e^(1/e)', 'e^(1/e)', 'e^{1/e}'],
    [Cls.exp(eDec), 'e^e', 'e^e', 'e^{e}'],
  ];
  for (const [c, r, u, tx] of towers) {
    const hit = checkCandidate(c, r, u, tx);
    if (hit) return hit;
  }

  // 2. Simple rationals times e^k: (p/q)*e^k or p/(q*e^|k|), |k| in {1, 2, 3}, 1 <= p,q <= 12
  for (const k of [1, -1, 2, -2, 3, -3]) {
    const ek = Cls.exp(k);
    const ratio = absVal.div(ek);
    const pq = recognizeRationalDecimal(ratio, Cls, 12n, certTol.div(ek.gt(1) ? ek : new Cls(1)));
    if (pq && pq.num > 0n && pq.num <= 12n && pq.den <= 12n) {
      const p = pq.num;
      const q = pq.den;
      const candPos = ek.mul(p.toString()).div(q.toString());
      if (k > 0) {
        const eRaw = k === 1 ? 'e' : `e^${k}`;
        const eUni = k === 1 ? 'e' : `e${k === 2 ? '²' : '³'}`;
        const eTex = k === 1 ? 'e' : `e^{${k}}`;
        if (q === 1n) {
          const pRaw = p === 1n ? '' : `${p}*`;
          const pStr = p === 1n ? '' : `${p}`;
          const hit = checkCandidate(candPos, `${pRaw}${eRaw}`, `${pStr}${eUni}`, `${pStr}${eTex}`);
          if (hit) return hit;
        } else {
          const pRaw = p === 1n ? '' : `${p}*`;
          const pStr = p === 1n ? '' : `${p}`;
          const hit = checkCandidate(
            candPos,
            `${pRaw}${eRaw}/${q}`,
            `${pStr}${eUni}/${q}`,
            `\\frac{${pStr}${eTex}}{${q}}`
          );
          if (hit) return hit;
        }
      } else {
        const posK = -k;
        const eRaw = posK === 1 ? 'e' : `e^${posK}`;
        const eUni = posK === 1 ? 'e' : `e${posK === 2 ? '²' : '³'}`;
        const eTex = posK === 1 ? 'e' : `e^{${posK}}`;
        const qStr = q === 1n ? '' : `${q}`;
        const qRaw = q === 1n ? '' : `${q}*`;
        const hit = checkCandidate(
          candPos,
          `${p}/(${qRaw}${eRaw})`,
          `${p}/${qStr}${eUni}`,
          `\\frac{${p}}{${qStr}${eTex}}`
        );
        if (hit) return hit;
      }
    }
  }

  // 3. Simple logarithms: ±ln(p/q) (1 <= p,q <= 12)
  if (absVal.gt(0) && absVal.lt(5)) {
    const expV = Cls.exp(absVal);
    const pq = recognizeRationalDecimal(expV, Cls, 12n, certTol.mul(expV.add(1)));
    if (pq && pq.num > 1n && pq.num <= 12n && pq.den <= 12n) {
      const argDec = new Cls(pq.num.toString()).div(pq.den.toString());
      const lnDec = Cls.ln(argDec);
      if (pq.den === 1n) {
        const hit = checkCandidate(lnDec, `ln(${pq.num})`, `ln(${pq.num})`, `\\ln(${pq.num})`);
        if (hit) return hit;
      } else {
        const hit = checkCandidate(
          lnDec,
          `ln(${pq.num}/${pq.den})`,
          `ln(${pq.num}/${pq.den})`,
          `\\ln\\left(\\frac{${pq.num}}{${pq.den}}\\right)`
        );
        if (hit) return hit;
      }
    }
  }

  return null;
}

/**
 * Full high-precision formula certifier for non-Cardano exact values (x or y = f(x)).
 * Checks rationals, quadratic radicals, two-radical forms, optional e/ln constants, and optional r*pi + algebraic forms.
 */
export function certifyExactRealValue(
  val: Decimal,
  Cls: typeof Decimal,
  precision: PrecisionLevel,
  opts: { allowPi?: boolean; allowTwoRadicals?: boolean; allowE?: boolean } = {}
): CertifiedExactMatch | null {
  if (!val.isFinite()) return null;
  const certTol = Cls.pow(10, -(precision + 8));

  // 1. Zero or exact integer
  if (val.abs().lte(certTol)) {
    return {
      exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
      dec: new Cls(0),
      quad: QUAD_ZERO,
    };
  }
  const kInt = val.round();
  if (val.sub(kInt).abs().lte(certTol) && kInt.abs().lt(1e15)) {
    const ki = BigInt(kInt.toFixed(0));
    return {
      exact: formatExactRational(ki, 1n),
      dec: kInt,
      quad: quadFromRational(ki, 1n)!,
    };
  }

  // 2. Rationals & single quadratic radicals (e + a*sqrt(b))/f
  const quadMatch = recognizeQuadraticRadicalDecimal(val, Cls, certTol);
  if (quadMatch) return quadMatch;

  // 3. Two-radical sums (a*sqrt(b) + c*sqrt(d) + e)/f
  if (opts.allowTwoRadicals) {
    const twoMatch = recognizeTwoRadicalDecimal(val, Cls, certTol);
    if (twoMatch) return twoMatch;
  }

  // 4. Pi multiples and r*pi + algebraic (e.g. pi/12 + sqrt(3)/2, 1 - pi/2, -sqrt(3) - 4*pi/3)
  if (opts.allowPi) {
    const piDec = getPiDecimal(Cls);
    const piRat = recognizeRationalDecimal(val.div(piDec), Cls, 72n, certTol.div(piDec));
    if (piRat && piRat.num !== 0n) {
      const dec = piDec.mul(piRat.num.toString()).div(piRat.den.toString());
      if (val.sub(dec).abs().lte(certTol)) {
        return { exact: formatPiMultiple(piRat.num, piRat.den), dec };
      }
    }

    const piDens = [1n, 2n, 3n, 4n, 6n, 8n, 12n];
    const testedPi = new Set<string>();
    const vApprox = val.toNumber();
    for (const den of piDens) {
      const nCenter = Math.round((vApprox / Math.PI) * Number(den));
      for (let off = -4; off <= 4; off++) {
        const nInt = nCenter + off;
        if (nInt === 0) continue;
        const rPi = qNorm(BigInt(nInt), den);
        const key = `${rPi.num}/${rPi.den}`;
        if (testedPi.has(key)) continue;
        testedPi.add(key);

        const piTermDec = piDec.mul(rPi.num.toString()).div(rPi.den.toString());
        const rem = val.sub(piTermDec);
        if (rem.abs().gt(20)) continue;

        // Fast check: rational remainder or pure sqrt(p/q) remainder
        const remRat = recognizeRationalDecimal(rem, Cls, 256n, certTol);
        if (remRat && remRat.num !== 0n) {
          const remDec = new Cls(remRat.num.toString()).div(remRat.den.toString());
          const candDec = piTermDec.add(remDec);
          if (val.sub(candDec).abs().lte(certTol)) {
            const piEx = formatPiMultiple(rPi.num, rPi.den);
            const absNum = remRat.num < 0n ? -remRat.num : remRat.num;
            const algAbsEx = formatExactRational(absNum, remRat.den);
            return {
              exact: combinePiAndAlgExact(piEx, algAbsEx, remRat.num > 0n),
              dec: candDec,
            };
          }
        }

        const remSqRat = recognizeRationalDecimal(rem.pow(2), Cls, 256n, certTol.mul(rem.abs().mul(2).add(1)));
        if (remSqRat && remSqRat.num > 0n) {
          const sn = extractSquareFactor(remSqRat.num);
          const sd = extractSquareFactor(remSqRat.den);
          const qRemAbs = quadNormalize(0n, sn.outer, sn.inner * sd.inner, sd.outer * sd.inner);
          if (qRemAbs) {
            const remAbsDec = quadFieldToDecimal(qRemAbs, Cls);
            const remDec = rem.isNegative() ? remAbsDec.neg() : remAbsDec;
            const candDec = piTermDec.add(remDec);
            if (val.sub(candDec).abs().lte(certTol)) {
              const piEx = formatPiMultiple(rPi.num, rPi.den);
              const algAbsEx = quadFieldToExactFormat(qRemAbs);
              return {
                exact: combinePiAndAlgExact(piEx, algAbsEx, !rem.isNegative()),
                dec: candDec,
              };
            }
          }
        }
      }
    }
  }

  // 5. Compact analytic constants involving e or ln (e, 1/e, -1/e, e^{-1/e}, e^{-e}, ln(a/b), a/e^b)
  if (opts.allowE) {
    const eMatch = recognizeAnalyticConstantE(val, Cls, certTol);
    if (eMatch) return eMatch;
  }

  return null;
}

function combinePiAndAlgExact(
  piEx: ExactNumberFormat,
  algAbsEx: ExactNumberFormat,
  algPositive: boolean
): ExactNumberFormat {
  if (algPositive) {
    return {
      raw: `${piEx.raw} + ${algAbsEx.raw}`,
      unicode: `${piEx.unicode} + ${algAbsEx.unicode}`,
      latex: `${piEx.latex} + ${algAbsEx.latex}`,
      isExact: true,
    };
  }
  return {
    raw: `${piEx.raw} - ${algAbsEx.raw}`,
    unicode: `${piEx.unicode} − ${algAbsEx.unicode}`,
    latex: `${piEx.latex} - ${algAbsEx.latex}`,
    isExact: true,
  };
}

/**
 * Discovers and certifies exact trig or inverse-trig x formulas:
 * a*pi/b or a*pi/b ± (1/t)*arcsin/arccos/arctan(arg), where arg can be rational OR quadratic radical!
 * Requires verifyFn(candDec) === true (e.g. |f'(candDec)| <= 10^-(precision + 10)).
 */
export function discoverAndCertifyExactTrigX(
  xDec: Decimal,
  Cls: typeof Decimal,
  precision: PrecisionLevel,
  verifyFn: (candDec: Decimal) => boolean
): { exact: ExactNumberFormat; dec: Decimal } | null {
  if (!xDec.isFinite()) return null;
  const certTol = Cls.pow(10, -(precision + 8));
  const piDec = getPiDecimal(Cls);

  // 1. Pure rational multiple a*pi/b
  const piRat = recognizeRationalDecimal(xDec.div(piDec), Cls, 48n, Cls.pow(10, -10));
  if (piRat) {
    const cand = piDec.mul(piRat.num.toString()).div(piRat.den.toString());
    if (verifyFn(cand)) {
      return { exact: formatPiMultiple(piRat.num, piRat.den), dec: cand };
    }
  }

  // 2. Inverse trig: u = t * x = a*pi/b ± arc(arg), for t in [1, 2, 3, 4, 6]
  for (const t of [1, 2, 3, 4, 6]) {
    const uDec = xDec.mul(t);
    const sVal = Cls.sin(uDec);
    const cVal = Cls.cos(uDec);

    const trigChecks: Array<{ fn: 'arcsin' | 'arccos' | 'arctan'; valDec: Decimal }> = [
      { fn: 'arcsin', valDec: sVal },
      { fn: 'arccos', valDec: cVal },
    ];
    if (cVal.abs().gt(1e-6)) {
      trigChecks.push({ fn: 'arctan', valDec: sVal.div(cVal) });
    }

    for (const chk of trigChecks) {
      const algMatch = recognizeQuadraticRadicalDecimal(chk.valDec.abs(), Cls, Cls.pow(10, -10));
      if (!algMatch || algMatch.dec.isZero()) continue;
      if ((chk.fn === 'arcsin' || chk.fn === 'arccos') && algMatch.dec.gt(1)) continue;

      const baseArcDec =
        chk.fn === 'arcsin'
          ? Cls.asin(algMatch.dec)
          : chk.fn === 'arccos'
            ? Cls.acos(algMatch.dec)
            : Cls.atan(algMatch.dec);

      for (const sgn of [1, -1] as const) {
        const diffPi = uDec.sub(sgn === 1 ? baseArcDec : baseArcDec.neg()).div(piDec);
        const aRat = recognizeRationalDecimal(diffPi, Cls, 24n, Cls.pow(10, -9));
        if (!aRat) continue;

        const candU = piDec.mul(aRat.num.toString()).div(aRat.den.toString()).add(sgn === 1 ? baseArcDec : baseArcDec.neg());
        const candX = candU.div(t);
        if (candX.sub(xDec).abs().lte(Cls.pow(10, -8)) && verifyFn(candX)) {
          const finalPi = qNorm(aRat.num, aRat.den * BigInt(t));
          const exact = formatPiPlusArcExact(
            finalPi.num,
            finalPi.den,
            chk.fn,
            sgn,
            algMatch.exact,
            1n,
            BigInt(t)
          );
          return { exact, dec: candX };
        }
      }
    }
  }

  return null;
}

/**
 * Normalizes any parsed exact AST (e.g., from Wolfram|Alpha like "1/sqrt(2)", "cos^(-1)(1/sqrt(6))")
 * so that ALL square-root denominators are rationalized and clean canonical formatting is produced.
 */
export function rationalizeAndFormatExactAst(
  ast: ASTNode,
  Cls: typeof Decimal,
  precision: PrecisionLevel
): ExactNumberFormat | null {
  const ev = evalAstDecimal(ast, new Cls(0), Cls);
  if (!ev.ok || !ev.value) return null;
  const valDec = ev.value;

  // First try exact algebraic / pi+alg certification directly (handles 1/sqrt(2) -> sqrt(2)/2, (3-sqrt(6))/3, pi/4, 1-pi/2, etc.)
  const directCert = certifyExactRealValue(valDec, Cls, precision, {
    allowPi: true,
    allowTwoRadicals: true,
  });
  if (directCert) return directCert.exact;

  // Next try exact trig / inverse-trig form verified strictly against valDec itself!
  const trigCert = discoverAndCertifyExactTrigX(
    valDec,
    Cls,
    precision,
    (candDec) => candDec.sub(valDec).abs().lte(Cls.pow(10, -(precision + 8)))
  );
  if (trigCert) return trigCert.exact;

  return null;
}
