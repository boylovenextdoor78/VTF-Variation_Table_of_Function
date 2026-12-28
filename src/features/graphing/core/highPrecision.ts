import Decimal from 'decimal.js';
import { ASTNode } from '../../../engine/types';
import { StudioAst } from './expression';

/**
 * Internal working precision (64 significant digits) so that rounding from the
 * 26th digit to the 25th digit is trustworthy even for cusps and tangent roots
 * where |h(x)| scales like O((x - r)^2).
 */
export const BigD = Decimal.clone({
  precision: 64,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 30,
});

export type BigDValue = InstanceType<typeof BigD>;

const PI_64 = BigD.acos(-1);
const E_64 = BigD.exp(1);
const ZERO_TOL = new BigD('1e-45');
const PHI_INV_64 = new BigD(5).sqrt().minus(1).div(2);

/**
 * Rounds a high-precision value from the 26th significant digit to the 25th
 * significant digit (ROUND_HALF_UP). Strips insignificant trailing zeros after
 * the decimal point so integers and exact dyadic fractions look clean.
 */
export function formatSigDigits25(
  val: BigDValue | number | string,
  options?: { unicodeMinus?: boolean }
): string {
  const unicodeMinus = options?.unicodeMinus ?? true;
  let d: BigDValue;
  try {
    d = val instanceof BigD ? val : new BigD(val);
  } catch {
    return '—';
  }
  if (!d.isFinite()) return '—';
  if (d.isZero() || d.abs().lt(ZERO_TOL)) return '0';

  const rounded = d.toSignificantDigits(25, Decimal.ROUND_HALF_UP);
  // Format without unnecessary scientific notation for normal mathematical magnitudes
  const abs = rounded.abs();
  let s: string;
  if (abs.gte('1e-10') && abs.lt('1e25')) {
    s = rounded.toFixed();
    if (s.includes('.')) {
      s = s.replace(/\.?0+$/, '');
    }
  } else {
    s = rounded.toExponential(24).replace(/\.?0+e/, 'e');
  }

  if (s === '-0') s = '0';
  return unicodeMinus ? s.replace(/-/g, '−') : s;
}

export function isBigDFiniteReasonable(d: BigDValue | null | undefined): d is BigDValue {
  if (!d || !d.isFinite()) return false;
  return d.abs().lt('1e15');
}

function realPowDec(base: BigDValue, exp: BigDValue): BigDValue | null {
  if (!base.isFinite() || !exp.isFinite()) return null;
  if (base.isZero()) {
    if (exp.isZero()) return new BigD(1);
    if (exp.gt(0)) return new BigD(0);
    return null;
  }
  if (base.gt(0)) {
    try {
      const r = base.pow(exp);
      return r.isFinite() ? r : null;
    } catch {
      return null;
    }
  }
  // Negative base: allow integer exponents and odd-denominator rationals
  if (exp.isInteger()) {
    try {
      const r = base.pow(exp);
      return r.isFinite() ? r : null;
    } catch {
      return null;
    }
  }
  const expNum = exp.toNumber();
  for (let q = 3; q <= 15; q += 2) {
    const p = Math.round(expNum * q);
    if (exp.minus(new BigD(p).div(q)).abs().lt('1e-12')) {
      try {
        const mag = base.abs().pow(new BigD(p).div(q));
        return Math.abs(p) % 2 === 1 ? mag.neg() : mag;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function evalFnDec(fn: string, a: BigDValue): BigDValue | null {
  if (!a.isFinite()) return null;
  try {
    switch (fn) {
      case 'sin':
        return a.sin();
      case 'cos':
        return a.cos();
      case 'tan':
      case 'tg': {
        const c = a.cos();
        if (c.abs().lt('1e-45')) return null;
        return a.sin().div(c);
      }
      case 'cot':
      case 'cotg':
      case 'ctg': {
        const s = a.sin();
        if (s.abs().lt('1e-45')) return null;
        return a.cos().div(s);
      }
      case 'sec': {
        const c = a.cos();
        if (c.abs().lt('1e-45')) return null;
        return new BigD(1).div(c);
      }
      case 'csc':
      case 'cosec': {
        const s = a.sin();
        if (s.abs().lt('1e-45')) return null;
        return new BigD(1).div(s);
      }
      case 'asin':
      case 'arcsin':
        if (a.lt(-1) || a.gt(1)) return null;
        return a.asin();
      case 'acos':
      case 'arccos':
        if (a.lt(-1) || a.gt(1)) return null;
        return a.acos();
      case 'atan':
      case 'arctan':
      case 'arctg':
        return a.atan();
      case 'acot':
      case 'arccot':
      case 'arcctg':
        if (a.isZero()) return PI_64.div(2);
        return new BigD(1).div(a).atan().plus(a.lt(0) ? PI_64 : 0);
      case 'sinh':
        return a.sinh();
      case 'cosh':
        return a.cosh();
      case 'tanh':
        return a.tanh();
      case 'coth': {
        if (a.abs().lt('1e-45')) return null;
        return new BigD(1).div(a.tanh());
      }
      case 'sech':
        return new BigD(1).div(a.cosh());
      case 'csch': {
        const sh = a.sinh();
        if (sh.abs().lt('1e-45')) return null;
        return new BigD(1).div(sh);
      }
      case 'arsinh':
      case 'asinh':
        return a.asinh();
      case 'arcosh':
      case 'acosh':
        if (a.lt(1)) return null;
        return a.acosh();
      case 'artanh':
      case 'atanh':
        if (a.lte(-1) || a.gte(1)) return null;
        return a.atanh();
      case 'ln':
        if (a.lte(0)) return null;
        return a.ln();
      case 'log':
      case 'log10':
      case 'lg':
        if (a.lte(0)) return null;
        return a.log(10);
      case 'log2':
        if (a.lte(0)) return null;
        return a.log(2);
      case 'exp':
        if (a.abs().gt(500)) return null;
        return a.exp();
      case 'sqrt':
        if (a.lt(0)) return null;
        return a.sqrt();
      case 'cbrt':
        return a.cbrt();
      case 'abs':
        return a.abs();
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function evalStudioAstDecimal(
  ast: StudioAst,
  x: BigDValue,
  y: BigDValue = new BigD(0),
  theta: BigDValue = new BigD(0)
): BigDValue | null {
  switch (ast.type) {
    case 'num':
      return new BigD(ast.v);
    case 'const':
      return ast.name === 'pi' ? PI_64 : E_64;
    case 'var':
      return ast.name === 'x' ? x : ast.name === 'y' ? y : theta;
    case 'neg': {
      const v = evalStudioAstDecimal(ast.arg, x, y, theta);
      return v ? v.neg() : null;
    }
    case 'fn': {
      const v = evalStudioAstDecimal(ast.arg, x, y, theta);
      return v ? evalFnDec(ast.fn, v) : null;
    }
    case 'nthroot': {
      const v = evalStudioAstDecimal(ast.arg, x, y, theta);
      if (!v) return null;
      if (ast.n % 2 === 0 && v.lt(0)) return null;
      if (v.isZero()) return new BigD(0);
      const exp = new BigD(1).div(ast.n);
      const mag = v.abs().pow(exp);
      return v.lt(0) ? mag.neg() : mag;
    }
    case 'bin': {
      const l = evalStudioAstDecimal(ast.l, x, y, theta);
      const r = evalStudioAstDecimal(ast.r, x, y, theta);
      if (!l || !r) return null;
      switch (ast.op) {
        case '+':
          return l.plus(r);
        case '-':
          return l.minus(r);
        case '*':
          return l.times(r);
        case '/':
          if (r.abs().lt('1e-55')) return null;
          return l.div(r);
        case '^':
          return realPowDec(l, r);
      }
    }
  }
}

export function evalEngineAstDecimal(node: ASTNode, x: BigDValue): BigDValue | null {
  switch (node.type) {
    case 'number':
      return new BigD(node.value);
    case 'constant':
      return node.name === 'pi' ? PI_64 : E_64;
    case 'variable':
      return x;
    case 'unary': {
      const arg = evalEngineAstDecimal(node.arg, x);
      if (!arg) return null;
      if (node.fn === 'neg') return arg.neg();
      return evalFnDec(node.fn, arg);
    }
    case 'nthroot': {
      const arg = evalEngineAstDecimal(node.arg, x);
      if (!arg) return null;
      if (node.n % 2 === 0 && arg.lt(0)) return null;
      if (arg.isZero()) return new BigD(0);
      const mag = arg.abs().pow(new BigD(1).div(node.n));
      return arg.lt(0) ? mag.neg() : mag;
    }
    case 'binary': {
      const l = evalEngineAstDecimal(node.left, x);
      const r = evalEngineAstDecimal(node.right, x);
      if (!l || !r) return null;
      switch (node.op) {
        case '+':
          return l.plus(r);
        case '-':
          return l.minus(r);
        case '*':
          return l.times(r);
        case '/':
          if (r.abs().lt('1e-55')) return null;
          return l.div(r);
        case '^':
          return realPowDec(l, r);
      }
    }
  }
}

/**
 * Checks if x is genuinely exact at a nearby clean value (integer / half-integer / 0)
 * by verifying in 64-digit arithmetic that the residual stays strictly zero (< 1e-45).
 */
export function verifyExactCleanX(
  xApprox: BigDValue,
  checkFn: (x: BigDValue) => boolean
): BigDValue | null {
  const num = xApprox.toNumber();
  const candidates: BigDValue[] = [];
  if (Math.abs(num) < 1e-5) candidates.push(new BigD(0));
  const nearInt = Math.round(num);
  if (Math.abs(num - nearInt) < 1e-5) candidates.push(new BigD(nearInt));
  const nearHalf = Math.round(num * 2) / 2;
  if (Math.abs(num - nearHalf) < 1e-5 && nearHalf !== nearInt) candidates.push(new BigD(nearHalf));
  for (const c of candidates) {
    if (checkFn(c)) return c;
  }
  return null;
}

/**
 * High-precision bisection for a sign-change root h(x) = 0 in 64-digit arithmetic.
 * Returns x accurate to > 32 significant digits.
 */
export function bisectRootDecimal(
  hFn: (x: BigDValue) => BigDValue | null,
  aInit: number,
  bInit: number,
  iters = 120
): BigDValue | null {
  let a = new BigD(aInit);
  let b = new BigD(bInit);
  if (a.gt(b)) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  let fa = hFn(a);
  let fb = hFn(b);
  if (!isBigDFiniteReasonable(fa) || !isBigDFiniteReasonable(fb)) return null;
  if (fa.abs().lt('1e-45')) return a;
  if (fb.abs().lt('1e-45')) return b;
  if (fa.times(fb).gt(0)) return null;

  const tolX = new BigD('1e-32');
  for (let i = 0; i < iters; i++) {
    const mid = a.plus(b).div(2);
    const scale = BigD.max(1, mid.abs());
    if (b.minus(a).lt(tolX.times(scale))) return mid;
    const fm = hFn(mid);
    if (!isBigDFiniteReasonable(fm)) return null;
    if (fm.abs().lt('1e-45')) return mid;
    if (fa.times(fm).lte(0)) {
      b = mid;
      fb = fm;
    } else {
      a = mid;
      fa = fm;
    }
  }
  return a.plus(b).div(2);
}

/**
 * High-precision golden-section minimizer in 64-digit arithmetic.
 * Accurate to > 28 significant digits even on flat tangent roots and cusps.
 */
export function goldenSectionMinDecimal(
  fn: (x: BigDValue) => BigDValue | null,
  loInit: number,
  hiInit: number,
  iters = 150
): { x: BigDValue; v: BigDValue } | null {
  let a = new BigD(loInit);
  let b = new BigD(hiInit);
  if (a.gt(b)) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  let c = b.minus(PHI_INV_64.times(b.minus(a)));
  let d = a.plus(PHI_INV_64.times(b.minus(a)));
  let fc = fn(c);
  let fd = fn(d);
  if (!isBigDFiniteReasonable(fc) || !isBigDFiniteReasonable(fd)) return null;

  const tolX = new BigD('1e-31');
  for (let i = 0; i < iters; i++) {
    const scale = BigD.max(1, a.abs(), b.abs());
    if (b.minus(a).lt(tolX.times(scale))) break;
    if (fc.lte(fd)) {
      b = d;
      d = c;
      fd = fc;
      c = b.minus(PHI_INV_64.times(b.minus(a)));
      fc = fn(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a.plus(PHI_INV_64.times(b.minus(a)));
      fd = fn(d);
    }
    if (!isBigDFiniteReasonable(fc) || !isBigDFiniteReasonable(fd)) return null;
  }

  const xMid = a.plus(b).div(2);
  const vMid = fn(xMid);
  if (!isBigDFiniteReasonable(vMid)) return null;
  if (fc.lte(vMid) && fc.lte(fd)) return { x: c, v: fc };
  if (fd.lte(vMid) && fd.lte(fc)) return { x: d, v: fd };
  return { x: xMid, v: vMid };
}

/**
 * High-precision domain boundary bisection in 64-digit arithmetic.
 */
export function bisectDomainEdgeDecimal(
  fn: (x: BigDValue) => BigDValue | null,
  xInInit: number,
  xOutInit: number,
  iters = 120
): { x: BigDValue; y: BigDValue } | null {
  let lo = new BigD(xInInit);
  let hi = new BigD(xOutInit);
  let lastX = lo;
  let lastY = fn(lo);
  if (!isBigDFiniteReasonable(lastY)) return null;

  const tolX = new BigD('1e-32');
  for (let i = 0; i < iters; i++) {
    const mid = lo.plus(hi).div(2);
    const scale = BigD.max(1, mid.abs());
    if (hi.minus(lo).abs().lt(tolX.times(scale))) break;
    const ym = fn(mid);
    if (isBigDFiniteReasonable(ym)) {
      lo = mid;
      lastX = mid;
      lastY = ym;
    } else {
      hi = mid;
    }
  }
  return { x: lastX, y: lastY };
}
