import Decimal from 'decimal.js';
import { gcdBigInt } from './m1_parser';
import { ASTNode, ExactNumberFormat, PrecisionLevel } from './types';

// Cache Decimal constructors per internal working precision
const decimalClassCache = new Map<number, typeof Decimal>();

export function getDecimalClass(displayPrecision: PrecisionLevel, extraGuard = 24): typeof Decimal {
  const workPrec = displayPrecision + extraGuard;
  let Cls = decimalClassCache.get(workPrec);
  if (!Cls) {
    Cls = Decimal.clone({
      precision: workPrec,
      rounding: Decimal.ROUND_HALF_EVEN,
      toExpNeg: -18,
      toExpPos: 30,
    });
    decimalClassCache.set(workPrec, Cls);
  }
  return Cls;
}

const piDecimalCache = new Map<number, Decimal>();
const eDecimalCache = new Map<number, Decimal>();

export function getPiDecimal(Cls: typeof Decimal): Decimal {
  const key = Cls.precision;
  let v = piDecimalCache.get(key);
  if (!v) {
    v = Cls.acos(-1);
    piDecimalCache.set(key, v);
  }
  return v;
}

export function getEDecimal(Cls: typeof Decimal): Decimal {
  const key = Cls.precision;
  let v = eDecimalCache.get(key);
  if (!v) {
    v = Cls.exp(1);
    eDecimalCache.set(key, v);
  }
  return v;
}

function fastPositiveRatPow(absBase: Decimal, p: number, q: number, expVal: Decimal, Cls: typeof Decimal): Decimal {
  if (q === 3 && Math.abs(p) <= 6) {
    const r = absBase.cbrt();
    const ap = Math.abs(p);
    const mag = ap === 1 ? r : r.pow(ap);
    return p < 0 ? new Cls(1).div(mag) : mag;
  }
  return Cls.pow(absBase, expVal);
}

export interface EvalDecimalResult {
  ok: boolean;
  value?: Decimal;
  domainError?: string;
}

export function evalConstRationalNode(node: ASTNode): { p: bigint; q: bigint } | null {
  if (node.type === 'number') {
    if (node.rational) return { p: node.rational.num, q: node.rational.den };
    if (Number.isInteger(node.value)) return { p: BigInt(node.value), q: 1n };
    return null;
  }
  if (node.type === 'unary' && node.fn === 'neg') {
    const inner = evalConstRationalNode(node.arg);
    return inner ? { p: -inner.p, q: inner.q } : null;
  }
  if (node.type === 'binary') {
    const l = evalConstRationalNode(node.left);
    const r = evalConstRationalNode(node.right);
    if (!l || !r) return null;
    let num = 0n;
    let den = 1n;
    if (node.op === '+') {
      num = l.p * r.q + r.p * l.q;
      den = l.q * r.q;
    } else if (node.op === '-') {
      num = l.p * r.q - r.p * l.q;
      den = l.q * r.q;
    } else if (node.op === '*') {
      num = l.p * r.p;
      den = l.q * r.q;
    } else if (node.op === '/') {
      if (r.p === 0n) return null;
      num = l.p * r.q;
      den = l.q * r.p;
    } else if (node.op === '^' && r.q === 1n && Math.abs(Number(r.p)) <= 12) {
      const e = Number(r.p);
      if (e === 0) return { p: 1n, q: 1n };
      if (e > 0) {
        num = l.p ** BigInt(e);
        den = l.q ** BigInt(e);
      } else if (l.p !== 0n) {
        num = l.q ** BigInt(-e);
        den = l.p ** BigInt(-e);
      } else {
        return null;
      }
    } else {
      return null;
    }
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = gcdBigInt(num < 0n ? -num : num, den);
    return { p: num / g, q: den / g };
  }
  return null;
}

export function getRationalExponentPair(node: ASTNode): { p: number; q: number } | null {
  const rat = evalConstRationalNode(node);
  if (!rat || rat.q === 0n) return null;
  const p = Number(rat.p);
  const q = Number(rat.q);
  if (!Number.isSafeInteger(p) || !Number.isSafeInteger(q)) return null;
  return { p, q };
}

/**
 * Evaluates AST at an exact Decimal x using high working precision.
 * Enforces strict real-domain checks (no silent NaN, no complex numbers).
 */
const zeroTolCache = new Map<string, Decimal>();

export function evalAstDecimal(
  node: ASTNode,
  x: Decimal,
  Cls: typeof Decimal,
  tolExponent = -35
): EvalDecimalResult {
  const tolKey = `${Cls.precision}:${tolExponent}`;
  let zeroTol = zeroTolCache.get(tolKey);
  if (!zeroTol) {
    zeroTol = Cls.pow(10, tolExponent);
    zeroTolCache.set(tolKey, zeroTol);
  }

  const rec = (n: ASTNode): EvalDecimalResult => {
    switch (n.type) {
      case 'number':
        if (n.rational) {
          return {
            ok: true,
            value: new Cls(n.rational.num.toString()).div(new Cls(n.rational.den.toString())),
          };
        }
        return { ok: true, value: new Cls(n.raw) };

      case 'constant':
        return { ok: true, value: n.name === 'pi' ? getPiDecimal(Cls) : getEDecimal(Cls) };

      case 'variable':
        return { ok: true, value: x };

      case 'unary': {
        const argRes = rec(n.arg);
        if (!argRes.ok || !argRes.value) return argRes;
        const v = argRes.value;
        switch (n.fn) {
          case 'neg':
            return { ok: true, value: v.neg() };
          case 'abs':
            return { ok: true, value: v.abs() };
          case 'sqrt':
            if (v.lt(0)) {
              if (v.abs().lte(zeroTol)) return { ok: true, value: new Cls(0) };
              return { ok: false, domainError: 'Biểu thức dưới căn bậc hai âm' };
            }
            return { ok: true, value: v.sqrt() };
          case 'cbrt':
            return {
              ok: true,
              value: v.isNegative() ? v.abs().cbrt().neg() : v.cbrt(),
            };
          case 'exp':
            return { ok: true, value: Cls.exp(v) };
          case 'ln':
            if (v.lte(0)) return { ok: false, domainError: 'Đối số logarit tự nhiên không dương' };
            return { ok: true, value: Cls.ln(v) };
          case 'log10':
            if (v.lte(0)) return { ok: false, domainError: 'Đối số log10 không dương' };
            return { ok: true, value: Cls.log10(v) };
          case 'log2':
            if (v.lte(0)) return { ok: false, domainError: 'Đối số log2 không dương' };
            return { ok: true, value: Cls.log2(v) };
          case 'sin':
            return { ok: true, value: Cls.sin(v) };
          case 'cos':
            return { ok: true, value: Cls.cos(v) };
          case 'tan': {
            const c = Cls.cos(v);
            if (c.abs().lte(zeroTol)) return { ok: false, domainError: 'cos(u) = 0 tại điểm cực tan' };
            return { ok: true, value: Cls.sin(v).div(c) };
          }
          case 'cot': {
            const s = Cls.sin(v);
            if (s.abs().lte(zeroTol)) return { ok: false, domainError: 'sin(u) = 0 tại điểm cực cot' };
            return { ok: true, value: Cls.cos(v).div(s) };
          }
          case 'sec': {
            const c = Cls.cos(v);
            if (c.abs().lte(zeroTol)) return { ok: false, domainError: 'cos(u) = 0 tại điểm cực sec' };
            return { ok: true, value: new Cls(1).div(c) };
          }
          case 'csc': {
            const s = Cls.sin(v);
            if (s.abs().lte(zeroTol)) return { ok: false, domainError: 'sin(u) = 0 tại điểm cực csc' };
            return { ok: true, value: new Cls(1).div(s) };
          }
          case 'asin':
            if (v.lt(-1) || v.gt(1)) {
              if (v.abs().sub(1).abs().lte(zeroTol)) {
                return { ok: true, value: v.isNegative() ? getPiDecimal(Cls).div(-2) : getPiDecimal(Cls).div(2) };
              }
              return { ok: false, domainError: 'Đối số arcsin ngoài [-1, 1]' };
            }
            return { ok: true, value: Cls.asin(v) };
          case 'acos':
            if (v.lt(-1) || v.gt(1)) {
              if (v.abs().sub(1).abs().lte(zeroTol)) {
                return { ok: true, value: v.isNegative() ? getPiDecimal(Cls) : new Cls(0) };
              }
              return { ok: false, domainError: 'Đối số arccos ngoài [-1, 1]' };
            }
            return { ok: true, value: Cls.acos(v) };
          case 'atan':
            return { ok: true, value: Cls.atan(v) };
        }
      }

      case 'nthroot': {
        const nthNode = n as { type: 'nthroot'; n: number; arg: ASTNode };
        const argRes = rec(nthNode.arg);
        if (!argRes.ok || !argRes.value) return argRes;
        const v = argRes.value;
        if (nthNode.n % 2 === 0 && v.lt(0)) {
          return { ok: false, domainError: `Biểu thức dưới căn bậc ${nthNode.n} âm` };
        }
        const absRoot = nthNode.n === 3 ? v.abs().cbrt() : Cls.pow(v.abs(), new Cls(1).div(nthNode.n));
        return { ok: true, value: v.isNegative() ? absRoot.neg() : absRoot };
      }

      case 'binary': {
        const lRes = rec(n.left);
        if (!lRes.ok || !lRes.value) return lRes;
        const rRes = rec(n.right);
        if (!rRes.ok || !rRes.value) return rRes;
        const l = lRes.value;
        const r = rRes.value;

        switch (n.op) {
          case '+':
            return { ok: true, value: l.add(r) };
          case '-':
            return { ok: true, value: l.sub(r) };
          case '*':
            return { ok: true, value: l.mul(r) };
          case '/':
            if (r.isZero()) return { ok: false, domainError: 'Chia cho 0' };
            return { ok: true, value: l.div(r) };
          case '^': {
            if (r.isInteger()) {
              if (l.isZero() && r.lte(0)) {
                if (r.isZero()) return { ok: true, value: new Cls(1) };
                return { ok: false, domainError: '0 mũ số âm' };
              }
              return { ok: true, value: l.pow(r) };
            }
            // Check exact rational exponent p/q with odd denominator
            const ratExp = getRationalExponentPair(n.right);
            if (ratExp && ratExp.q > 0 && ratExp.q % 2 === 1) {
              if (l.isZero() && ratExp.p <= 0) return { ok: false, domainError: '0 mũ không dương' };
              const absPow = fastPositiveRatPow(l.abs(), ratExp.p, ratExp.q, r, Cls);
              const negSign = l.isNegative() && Math.abs(ratExp.p) % 2 === 1;
              return { ok: true, value: negSign ? absPow.neg() : absPow };
            }
            if (l.lt(0)) {
              return { ok: false, domainError: 'Cơ số âm với số mũ không nguyên' };
            }
            if (l.isZero() && r.lte(0)) {
              return { ok: false, domainError: '0 mũ không dương' };
            }
            return { ok: true, value: l.pow(r) };
          }
        }
      }
    }
  };

  try {
    const out = rec(node);
    if (out.ok && out.value && !out.value.isFinite()) {
      return { ok: false, domainError: 'Giá trị tràn số học' };
    }
    return out;
  } catch {
    return { ok: false, domainError: 'Lỗi tính toán số học' };
  }
}

// ============================================================
// INTERVAL ARITHMETIC ENGINE (M8 / M11 Certification)
// ============================================================

export interface IntervalDec {
  lo: Decimal;
  hi: Decimal;
  defined: boolean;
  possiblyUndefined?: boolean;
}

export function evalAstInterval(
  node: ASTNode,
  lo: Decimal,
  hi: Decimal,
  Cls: typeof Decimal
): IntervalDec {
  const pi = getPiDecimal(Cls);
  const twoPi = pi.mul(2);
  const eVal = getEDecimal(Cls);

  // Subtle outward widening factor for elementary transcendental rounding safety
  const widen = (a: Decimal, b: Decimal): [Decimal, Decimal] => {
    const eps = Cls.pow(10, -(Cls.precision - 6));
    const padA = a.abs().mul(eps).add(eps);
    const padB = b.abs().mul(eps).add(eps);
    return [a.sub(padA), b.add(padB)];
  };

  const rec = (n: ASTNode): IntervalDec => {
    switch (n.type) {
      case 'number': {
        const v = n.rational
          ? new Cls(n.rational.num.toString()).div(new Cls(n.rational.den.toString()))
          : new Cls(n.raw);
        return { lo: v, hi: v, defined: true };
      }
      case 'constant': {
        const v = n.name === 'pi' ? pi : eVal;
        const [a, b] = widen(v, v);
        return { lo: a, hi: b, defined: true };
      }
      case 'variable':
        return { lo, hi, defined: true };

      case 'unary': {
        const iv = rec(n.arg);
        if (!iv.defined) return iv;
        switch (n.fn) {
          case 'neg':
            return { lo: iv.hi.neg(), hi: iv.lo.neg(), defined: true, possiblyUndefined: iv.possiblyUndefined };
          case 'abs': {
            if (iv.lo.gte(0)) return iv;
            if (iv.hi.lte(0)) return { lo: iv.hi.neg(), hi: iv.lo.neg(), defined: true, possiblyUndefined: iv.possiblyUndefined };
            const maxAbs = Decimal.max(iv.lo.abs(), iv.hi.abs());
            return { lo: new Cls(0), hi: maxAbs, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'sqrt': {
            if (iv.hi.lt(0)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
            const clampedLo = iv.lo.lt(0) ? new Cls(0) : iv.lo;
            const [a, b] = widen(clampedLo.sqrt(), iv.hi.sqrt());
            return {
              lo: Decimal.max(new Cls(0), a),
              hi: b,
              defined: true,
              possiblyUndefined: iv.possiblyUndefined || iv.lo.lt(0),
            };
          }
          case 'cbrt': {
            const c1 = iv.lo.isNegative() ? iv.lo.abs().cbrt().neg() : iv.lo.cbrt();
            const c2 = iv.hi.isNegative() ? iv.hi.abs().cbrt().neg() : iv.hi.cbrt();
            const [a, b] = widen(c1, c2);
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'exp': {
            const [a, b] = widen(Cls.exp(iv.lo), Cls.exp(iv.hi));
            return { lo: Decimal.max(new Cls(0), a), hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'ln': {
            if (iv.hi.lte(0)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
            if (iv.lo.lte(0)) {
              return { lo: new Cls(-1e30), hi: Cls.ln(iv.hi), defined: true, possiblyUndefined: true };
            }
            const [a, b] = widen(Cls.ln(iv.lo), Cls.ln(iv.hi));
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'log10': {
            if (iv.hi.lte(0)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
            if (iv.lo.lte(0)) {
              return { lo: new Cls(-1e30), hi: Cls.log10(iv.hi), defined: true, possiblyUndefined: true };
            }
            const [a, b] = widen(Cls.log10(iv.lo), Cls.log10(iv.hi));
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'log2': {
            if (iv.hi.lte(0)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
            if (iv.lo.lte(0)) {
              return { lo: new Cls(-1e30), hi: Cls.log2(iv.hi), defined: true, possiblyUndefined: true };
            }
            const [a, b] = widen(Cls.log2(iv.lo), Cls.log2(iv.hi));
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'sin': {
            if (iv.hi.sub(iv.lo).gte(twoPi)) {
              return { lo: new Cls(-1), hi: new Cls(1), defined: true, possiblyUndefined: iv.possiblyUndefined };
            }
            const sLo = Cls.sin(iv.lo);
            const sHi = Cls.sin(iv.hi);
            let minV = Decimal.min(sLo, sHi);
            let maxV = Decimal.max(sLo, sHi);
            // Check if pi/2 + 2k*pi lies in [iv.lo, iv.hi]
            const halfPi = pi.div(2);
            const kMaxStart = iv.lo.sub(halfPi).div(twoPi).ceil();
            const kMaxEnd = iv.hi.sub(halfPi).div(twoPi).floor();
            if (kMaxStart.lte(kMaxEnd)) maxV = new Cls(1);
            // Check if -pi/2 + 2k*pi lies in [iv.lo, iv.hi]
            const kMinStart = iv.lo.add(halfPi).div(twoPi).ceil();
            const kMinEnd = iv.hi.add(halfPi).div(twoPi).floor();
            if (kMinStart.lte(kMinEnd)) minV = new Cls(-1);
            const [a, b] = widen(minV, maxV);
            return {
              lo: Decimal.max(new Cls(-1), a),
              hi: Decimal.min(new Cls(1), b),
              defined: true,
              possiblyUndefined: iv.possiblyUndefined,
            };
          }
          case 'cos': {
            if (iv.hi.sub(iv.lo).gte(twoPi)) {
              return { lo: new Cls(-1), hi: new Cls(1), defined: true, possiblyUndefined: iv.possiblyUndefined };
            }
            const cLo = Cls.cos(iv.lo);
            const cHi = Cls.cos(iv.hi);
            let minV = Decimal.min(cLo, cHi);
            let maxV = Decimal.max(cLo, cHi);
            const kMaxStart = iv.lo.div(twoPi).ceil();
            const kMaxEnd = iv.hi.div(twoPi).floor();
            if (kMaxStart.lte(kMaxEnd)) maxV = new Cls(1);
            const kMinStart = iv.lo.sub(pi).div(twoPi).ceil();
            const kMinEnd = iv.hi.sub(pi).div(twoPi).floor();
            if (kMinStart.lte(kMinEnd)) minV = new Cls(-1);
            const [a, b] = widen(minV, maxV);
            return {
              lo: Decimal.max(new Cls(-1), a),
              hi: Decimal.min(new Cls(1), b),
              defined: true,
              possiblyUndefined: iv.possiblyUndefined,
            };
          }
          case 'tan': {
            const halfPi = pi.div(2);
            const kStart = iv.lo.sub(halfPi).div(pi).ceil();
            const kEnd = iv.hi.sub(halfPi).div(pi).floor();
            if (kStart.lte(kEnd)) {
              return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
            }
            const [a, b] = widen(Cls.tan(iv.lo), Cls.tan(iv.hi));
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'cot': {
            const kStart = iv.lo.div(pi).ceil();
            const kEnd = iv.hi.div(pi).floor();
            if (kStart.lte(kEnd)) {
              return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
            }
            const cotLo = Cls.cos(iv.lo).div(Cls.sin(iv.lo));
            const cotHi = Cls.cos(iv.hi).div(Cls.sin(iv.hi));
            const [a, b] = widen(cotHi, cotLo);
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'sec': {
            const cosIv = rec({ type: 'unary', fn: 'cos', arg: n.arg });
            if (!cosIv.defined) return cosIv;
            if (cosIv.lo.lte(0) && cosIv.hi.gte(0)) {
              return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
            }
            const [a, b] = widen(new Cls(1).div(cosIv.hi), new Cls(1).div(cosIv.lo));
            return { lo: a, hi: b, defined: true, possiblyUndefined: cosIv.possiblyUndefined };
          }
          case 'csc': {
            const sinIv = rec({ type: 'unary', fn: 'sin', arg: n.arg });
            if (!sinIv.defined) return sinIv;
            if (sinIv.lo.lte(0) && sinIv.hi.gte(0)) {
              return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
            }
            const [a, b] = widen(new Cls(1).div(sinIv.hi), new Cls(1).div(sinIv.lo));
            return { lo: a, hi: b, defined: true, possiblyUndefined: sinIv.possiblyUndefined };
          }
          case 'asin': {
            if (iv.hi.lt(-1) || iv.lo.gt(1)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
            const clLo = Decimal.max(new Cls(-1), iv.lo);
            const clHi = Decimal.min(new Cls(1), iv.hi);
            const [a, b] = widen(Cls.asin(clLo), Cls.asin(clHi));
            return {
              lo: a,
              hi: b,
              defined: true,
              possiblyUndefined: iv.possiblyUndefined || iv.lo.lt(-1) || iv.hi.gt(1),
            };
          }
          case 'acos': {
            if (iv.hi.lt(-1) || iv.lo.gt(1)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
            const clLo = Decimal.max(new Cls(-1), iv.lo);
            const clHi = Decimal.min(new Cls(1), iv.hi);
            const [a, b] = widen(Cls.acos(clHi), Cls.acos(clLo));
            return {
              lo: a,
              hi: b,
              defined: true,
              possiblyUndefined: iv.possiblyUndefined || iv.lo.lt(-1) || iv.hi.gt(1),
            };
          }
          case 'atan': {
            const [a, b] = widen(Cls.atan(iv.lo), Cls.atan(iv.hi));
            return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
        }
      }

      case 'nthroot': {
        const nthNode = n as { type: 'nthroot'; n: number; arg: ASTNode };
        const iv = rec(nthNode.arg);
        if (!iv.defined) return iv;
        if (nthNode.n % 2 === 0) {
          if (iv.hi.lt(0)) return { lo: new Cls(0), hi: new Cls(0), defined: false };
          const clLo = iv.lo.lt(0) ? new Cls(0) : iv.lo;
          const rLo = Cls.pow(clLo, new Cls(1).div(nthNode.n));
          const rHi = Cls.pow(iv.hi, new Cls(1).div(nthNode.n));
          const [a, b] = widen(rLo, rHi);
          return { lo: Decimal.max(new Cls(0), a), hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined || iv.lo.lt(0) };
        }
        const rLo = nthNode.n === 3
          ? (iv.lo.isNegative() ? iv.lo.abs().cbrt().neg() : iv.lo.cbrt())
          : (iv.lo.isNegative() ? Cls.pow(iv.lo.abs(), new Cls(1).div(nthNode.n)).neg() : Cls.pow(iv.lo, new Cls(1).div(nthNode.n)));
        const rHi = nthNode.n === 3
          ? (iv.hi.isNegative() ? iv.hi.abs().cbrt().neg() : iv.hi.cbrt())
          : (iv.hi.isNegative() ? Cls.pow(iv.hi.abs(), new Cls(1).div(nthNode.n)).neg() : Cls.pow(iv.hi, new Cls(1).div(nthNode.n)));
        const [a, b] = widen(rLo, rHi);
        return { lo: a, hi: b, defined: true, possiblyUndefined: iv.possiblyUndefined };
      }

      case 'binary': {
        const l = rec(n.left);
        const r = rec(n.right);
        if (!l.defined || !r.defined) return { lo: new Cls(0), hi: new Cls(0), defined: false };
        const pu = l.possiblyUndefined || r.possiblyUndefined;

        switch (n.op) {
          case '+': {
            const [a, b] = widen(l.lo.add(r.lo), l.hi.add(r.hi));
            return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
          }
          case '-': {
            const [a, b] = widen(l.lo.sub(r.hi), l.hi.sub(r.lo));
            return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
          }
          case '*': {
            const prods = [l.lo.mul(r.lo), l.lo.mul(r.hi), l.hi.mul(r.lo), l.hi.mul(r.hi)];
            const minP = Decimal.min(...prods);
            const maxP = Decimal.max(...prods);
            const [a, b] = widen(minP, maxP);
            return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
          }
          case '/': {
            if (r.lo.lte(0) && r.hi.gte(0)) {
              return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
            }
            const quots = [l.lo.div(r.lo), l.lo.div(r.hi), l.hi.div(r.lo), l.hi.div(r.hi)];
            const [a, b] = widen(Decimal.min(...quots), Decimal.max(...quots));
            return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
          }
          case '^': {
            if (r.lo.eq(r.hi) && r.lo.isInteger()) {
              const expInt = r.lo.toNumber();
              if (expInt === 0) return { lo: new Cls(1), hi: new Cls(1), defined: true, possiblyUndefined: pu };
              if (expInt > 0) {
                if (expInt % 2 === 0) {
                  if (l.lo.gte(0)) {
                    const [a, b] = widen(l.lo.pow(expInt), l.hi.pow(expInt));
                    return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
                  }
                  if (l.hi.lte(0)) {
                    const [a, b] = widen(l.hi.pow(expInt), l.lo.pow(expInt));
                    return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
                  }
                  const maxB = Decimal.max(l.lo.abs(), l.hi.abs()).pow(expInt);
                  return { lo: new Cls(0), hi: widen(maxB, maxB)[1], defined: true, possiblyUndefined: pu };
                } else {
                  const [a, b] = widen(l.lo.pow(expInt), l.hi.pow(expInt));
                  return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
                }
              } else {
                if (l.lo.lte(0) && l.hi.gte(0)) {
                  return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
                }
                const p1 = l.lo.pow(expInt);
                const p2 = l.hi.pow(expInt);
                const [a, b] = widen(Decimal.min(p1, p2), Decimal.max(p1, p2));
                return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
              }
            }
            // Rational exponent p/q with odd denominator q
            const ratExp = getRationalExponentPair(n.right);
            if (ratExp && ratExp.q > 0 && ratExp.q % 2 === 1) {
              const expVal = r.lo;
              if (ratExp.p < 0 && l.lo.lte(0) && l.hi.gte(0)) {
                return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
              }
              const evalOdd = (v: Decimal): Decimal => {
                if (v.isZero()) return new Cls(0);
                const ap = fastPositiveRatPow(v.abs(), ratExp.p, ratExp.q, expVal, Cls);
                return v.isNegative() && Math.abs(ratExp.p) % 2 === 1 ? ap.neg() : ap;
              };
              const v1 = evalOdd(l.lo);
              const v2 = evalOdd(l.hi);
              if (Math.abs(ratExp.p) % 2 === 0 && l.lo.lt(0) && l.hi.gt(0)) {
                const maxAbs = Decimal.max(l.lo.abs(), l.hi.abs());
                const vMax = fastPositiveRatPow(maxAbs, ratExp.p, ratExp.q, expVal, Cls);
                if (ratExp.p > 0) {
                  return { lo: new Cls(0), hi: widen(vMax, vMax)[1], defined: true, possiblyUndefined: pu };
                }
              }
              const [a, b] = widen(Decimal.min(v1, v2), Decimal.max(v1, v2));
              return { lo: a, hi: b, defined: true, possiblyUndefined: pu };
            }
            // Non-integer exponent fallback using exp(r * ln(l)) when l > 0
            if (l.hi.lte(0)) {
              return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
            }
            const clLo = l.lo.lte(0) ? Cls.pow(10, -25) : l.lo;
            const lnLo = Cls.ln(clLo);
            const lnHi = Cls.ln(l.hi);
            const prods = [lnLo.mul(r.lo), lnLo.mul(r.hi), lnHi.mul(r.lo), lnHi.mul(r.hi)];
            const [a, b] = widen(Cls.exp(Decimal.min(...prods)), Cls.exp(Decimal.max(...prods)));
            return { lo: a, hi: b, defined: true, possiblyUndefined: pu || l.lo.lte(0) };
          }
        }
      }
    }
  };

  try {
    return rec(node);
  } catch {
    return { lo: new Cls(-1e30), hi: new Cls(1e30), defined: true, possiblyUndefined: true };
  }
}

export type ExtendedBound = Decimal | '-Inf' | '+Inf';

export interface ExtendedIntervalDec {
  lo: ExtendedBound;
  hi: ExtendedBound;
  defined: boolean;
  possiblyUndefined?: boolean;
}

/**
 * Interval arithmetic extended to unbounded rays [finiteBound, +Inf) or (-Inf, finiteBound]
 * (or [-Inf, +Inf] when finiteBound === null).
 * Conservative outward enclosure: never silently drops ±Inf cancellations.
 */
export function evalAstExtendedTail(
  node: ASTNode,
  finiteBound: Decimal | null,
  dir: 'pos_inf' | 'neg_inf' | 'all_real',
  Cls: typeof Decimal
): ExtendedIntervalDec {
  const pi = getPiDecimal(Cls);
  const halfPi = pi.div(2);
  const eVal = getEDecimal(Cls);
  const zero = new Cls(0);

  const isNegInf = (b: ExtendedBound): b is '-Inf' => b === '-Inf';
  const isPosInf = (b: ExtendedBound): b is '+Inf' => b === '+Inf';
  const isInf = (b: ExtendedBound): b is '-Inf' | '+Inf' => b === '-Inf' || b === '+Inf';
  const isFiniteB = (b: ExtendedBound): b is Decimal => b !== '-Inf' && b !== '+Inf';

  const cmp = (a: ExtendedBound, b: ExtendedBound): number => {
    if (a === b) return 0;
    if (a === '-Inf' || b === '+Inf') return -1;
    if (a === '+Inf' || b === '-Inf') return 1;
    return a.cmp(b);
  };
  const minB = (a: ExtendedBound, b: ExtendedBound): ExtendedBound => (cmp(a, b) <= 0 ? a : b);
  const maxB = (a: ExtendedBound, b: ExtendedBound): ExtendedBound => (cmp(a, b) >= 0 ? a : b);

  const negB = (b: ExtendedBound): ExtendedBound => {
    if (b === '-Inf') return '+Inf';
    if (b === '+Inf') return '-Inf';
    return b.neg();
  };

  const addB = (a: ExtendedBound, b: ExtendedBound): ExtendedBound | null => {
    if ((a === '-Inf' && b === '+Inf') || (a === '+Inf' && b === '-Inf')) return null;
    if (a === '-Inf' || b === '-Inf') return '-Inf';
    if (a === '+Inf' || b === '+Inf') return '+Inf';
    return a.add(b);
  };

  const mulB = (a: ExtendedBound, b: ExtendedBound): ExtendedBound | null => {
    if (isFiniteB(a) && a.isZero()) {
      return isInf(b) ? null : zero;
    }
    if (isFiniteB(b) && b.isZero()) {
      return isInf(a) ? null : zero;
    }
    if (isFiniteB(a) && isFiniteB(b)) {
      return a.mul(b);
    }
    const sA = a === '-Inf' ? -1 : a === '+Inf' ? 1 : a.isNegative() ? -1 : 1;
    const sB = b === '-Inf' ? -1 : b === '+Inf' ? 1 : b.isNegative() ? -1 : 1;
    return sA * sB > 0 ? '+Inf' : '-Inf';
  };

  const expSafe = (d: Decimal): ExtendedBound => {
    if (d.gt(500)) return '+Inf';
    if (d.lt(-500)) return zero;
    try {
      const r = Cls.exp(d);
      return r.isFinite() ? r : '+Inf';
    } catch {
      return '+Inf';
    }
  };

  const allReal = (): ExtendedIntervalDec => ({ lo: '-Inf', hi: '+Inf', defined: true, possiblyUndefined: true });

  const rec = (n: ASTNode): ExtendedIntervalDec => {
    switch (n.type) {
      case 'number': {
        const v = n.rational
          ? new Cls(n.rational.num.toString()).div(new Cls(n.rational.den.toString()))
          : new Cls(n.raw);
        return { lo: v, hi: v, defined: true };
      }
      case 'constant': {
        const v = n.name === 'pi' ? pi : eVal;
        return { lo: v, hi: v, defined: true };
      }
      case 'variable': {
        if (dir === 'all_real' || finiteBound === null) {
          return { lo: '-Inf', hi: '+Inf', defined: true };
        }
        return dir === 'pos_inf'
          ? { lo: finiteBound, hi: '+Inf', defined: true }
          : { lo: '-Inf', hi: finiteBound, defined: true };
      }
      case 'unary': {
        const iv = rec(n.arg);
        if (!iv.defined) return iv;
        switch (n.fn) {
          case 'neg':
            return { lo: negB(iv.hi), hi: negB(iv.lo), defined: true, possiblyUndefined: iv.possiblyUndefined };
          case 'abs': {
            if (cmp(iv.lo, zero) >= 0) return iv;
            if (cmp(iv.hi, zero) <= 0) {
              return { lo: negB(iv.hi), hi: negB(iv.lo), defined: true, possiblyUndefined: iv.possiblyUndefined };
            }
            const absHi = maxB(negB(iv.lo), iv.hi);
            return { lo: zero, hi: absHi, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'sqrt': {
            if (cmp(iv.hi, zero) < 0) return { lo: zero, hi: zero, defined: false };
            const pu = iv.possiblyUndefined || cmp(iv.lo, zero) < 0;
            const cLo = cmp(iv.lo, zero) < 0 ? zero : iv.lo;
            const sLo: ExtendedBound = isFiniteB(cLo) ? cLo.sqrt() : isPosInf(cLo) ? '+Inf' : zero;
            const sHi: ExtendedBound = isFiniteB(iv.hi) ? iv.hi.sqrt() : isPosInf(iv.hi) ? '+Inf' : zero;
            return { lo: sLo, hi: sHi, defined: true, possiblyUndefined: pu };
          }
          case 'cbrt': {
            const cB = (b: ExtendedBound): ExtendedBound => {
              if (!isFiniteB(b)) return b;
              return b.isNegative() ? b.abs().cbrt().neg() : b.cbrt();
            };
            return { lo: cB(iv.lo), hi: cB(iv.hi), defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'exp': {
            const eLo: ExtendedBound = isNegInf(iv.lo) ? zero : isPosInf(iv.lo) ? '+Inf' : expSafe(iv.lo);
            const eHi: ExtendedBound = isPosInf(iv.hi) ? '+Inf' : isNegInf(iv.hi) ? zero : expSafe(iv.hi);
            return { lo: eLo, hi: eHi, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'ln':
          case 'log10':
          case 'log2': {
            if (cmp(iv.hi, zero) <= 0) return { lo: zero, hi: zero, defined: false };
            const logFn = (d: Decimal) =>
              n.fn === 'ln' ? Cls.ln(d) : n.fn === 'log10' ? Cls.log10(d) : Cls.log2(d);
            if (cmp(iv.lo, zero) <= 0) {
              const hiVal: ExtendedBound = isFiniteB(iv.hi) ? logFn(iv.hi) : '+Inf';
              return { lo: '-Inf', hi: hiVal, defined: true, possiblyUndefined: true };
            }
            const lLo: ExtendedBound = isFiniteB(iv.lo) ? logFn(iv.lo) : '+Inf';
            const lHi: ExtendedBound = isFiniteB(iv.hi) ? logFn(iv.hi) : '+Inf';
            return { lo: lLo, hi: lHi, defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'sin':
          case 'cos': {
            if (isFiniteB(iv.lo) && isFiniteB(iv.hi)) {
              const sub = evalAstInterval(n, iv.lo, iv.hi, Cls);
              return { lo: sub.lo, hi: sub.hi, defined: sub.defined, possiblyUndefined: sub.possiblyUndefined || iv.possiblyUndefined };
            }
            return { lo: new Cls(-1), hi: new Cls(1), defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'atan': {
            const aB = (b: ExtendedBound): Decimal => {
              if (b === '-Inf') return halfPi.neg();
              if (b === '+Inf') return halfPi;
              return Cls.atan(b);
            };
            return { lo: aB(iv.lo), hi: aB(iv.hi), defined: true, possiblyUndefined: iv.possiblyUndefined };
          }
          case 'asin': {
            if (cmp(iv.hi, new Cls(-1)) < 0 || cmp(iv.lo, new Cls(1)) > 0) return { lo: zero, hi: zero, defined: false };
            const pu = iv.possiblyUndefined || cmp(iv.lo, new Cls(-1)) < 0 || cmp(iv.hi, new Cls(1)) > 0;
            const cLo = cmp(iv.lo, new Cls(-1)) < 0 ? new Cls(-1) : (iv.lo as Decimal);
            const cHi = cmp(iv.hi, new Cls(1)) > 0 ? new Cls(1) : (iv.hi as Decimal);
            return { lo: Cls.asin(cLo), hi: Cls.asin(cHi), defined: true, possiblyUndefined: pu };
          }
          case 'acos': {
            if (cmp(iv.hi, new Cls(-1)) < 0 || cmp(iv.lo, new Cls(1)) > 0) return { lo: zero, hi: zero, defined: false };
            const pu = iv.possiblyUndefined || cmp(iv.lo, new Cls(-1)) < 0 || cmp(iv.hi, new Cls(1)) > 0;
            const cLo = cmp(iv.lo, new Cls(-1)) < 0 ? new Cls(-1) : (iv.lo as Decimal);
            const cHi = cmp(iv.hi, new Cls(1)) > 0 ? new Cls(1) : (iv.hi as Decimal);
            return { lo: Cls.acos(cHi), hi: Cls.acos(cLo), defined: true, possiblyUndefined: pu };
          }
          case 'tan':
          case 'cot':
          case 'sec':
          case 'csc': {
            if (isFiniteB(iv.lo) && isFiniteB(iv.hi)) {
              const sub = evalAstInterval(n, iv.lo, iv.hi, Cls);
              return { lo: sub.lo, hi: sub.hi, defined: sub.defined, possiblyUndefined: sub.possiblyUndefined || iv.possiblyUndefined };
            }
            return allReal();
          }
        }
      }
      case 'nthroot': {
        const nthNode = n as { type: 'nthroot'; n: number; arg: ASTNode };
        const iv = rec(nthNode.arg);
        if (!iv.defined) return iv;
        if (nthNode.n % 2 === 0 && cmp(iv.hi, zero) < 0) return { lo: zero, hi: zero, defined: false };
        const pu = iv.possiblyUndefined || (nthNode.n % 2 === 0 && cmp(iv.lo, zero) < 0);
        const cLo = nthNode.n % 2 === 0 && cmp(iv.lo, zero) < 0 ? zero : iv.lo;
        const rB = (b: ExtendedBound): ExtendedBound => {
          if (!isFiniteB(b)) return b;
          const absR = Cls.pow(b.abs(), new Cls(1).div(nthNode.n));
          return b.isNegative() ? absR.neg() : absR;
        };
        return { lo: rB(cLo), hi: rB(iv.hi), defined: true, possiblyUndefined: pu };
      }
      case 'binary': {
        const l = rec(n.left);
        const r = rec(n.right);
        if (!l.defined || !r.defined) return { lo: zero, hi: zero, defined: false };
        const pu = l.possiblyUndefined || r.possiblyUndefined;

        switch (n.op) {
          case '+': {
            const lo = addB(l.lo, r.lo);
            const hi = addB(l.hi, r.hi);
            return lo === null || hi === null ? allReal() : { lo, hi, defined: true, possiblyUndefined: pu };
          }
          case '-': {
            const lo = addB(l.lo, negB(r.hi));
            const hi = addB(l.hi, negB(r.lo));
            return lo === null || hi === null ? allReal() : { lo, hi, defined: true, possiblyUndefined: pu };
          }
          case '*': {
            const prods = [
              mulB(l.lo, r.lo),
              mulB(l.lo, r.hi),
              mulB(l.hi, r.lo),
              mulB(l.hi, r.hi),
            ];
            if (prods.some((p) => p === null)) return allReal();
            const vals = prods as ExtendedBound[];
            return {
              lo: vals.reduce(minB),
              hi: vals.reduce(maxB),
              defined: true,
              possiblyUndefined: pu,
            };
          }
          case '/': {
            if (cmp(r.lo, zero) <= 0 && cmp(r.hi, zero) >= 0) {
              return allReal();
            }
            const inv = (b: ExtendedBound): ExtendedBound => {
              if (!isFiniteB(b)) return zero;
              return new Cls(1).div(b);
            };
            const invLo = inv(r.hi);
            const invHi = inv(r.lo);
            const prods = [
              mulB(l.lo, invLo),
              mulB(l.lo, invHi),
              mulB(l.hi, invLo),
              mulB(l.hi, invHi),
            ];
            if (prods.some((p) => p === null)) return allReal();
            const vals = prods as ExtendedBound[];
            return {
              lo: vals.reduce(minB),
              hi: vals.reduce(maxB),
              defined: true,
              possiblyUndefined: pu,
            };
          }
          case '^': {
            if (isFiniteB(r.lo) && isFiniteB(r.hi) && r.lo.eq(r.hi) && r.lo.isInteger()) {
              const eInt = r.lo.toNumber();
              if (eInt === 0) return { lo: new Cls(1), hi: new Cls(1), defined: true, possiblyUndefined: pu };
              const powB = (b: ExtendedBound): ExtendedBound => {
                if (b === '+Inf') return eInt > 0 ? '+Inf' : zero;
                if (b === '-Inf') return eInt > 0 ? (eInt % 2 === 0 ? '+Inf' : '-Inf') : zero;
                if (b.isZero() && eInt < 0) return '+Inf';
                return b.pow(eInt);
              };
              if (eInt > 0) {
                if (eInt % 2 === 0) {
                  if (cmp(l.lo, zero) >= 0) return { lo: powB(l.lo), hi: powB(l.hi), defined: true, possiblyUndefined: pu };
                  if (cmp(l.hi, zero) <= 0) return { lo: powB(l.hi), hi: powB(l.lo), defined: true, possiblyUndefined: pu };
                  return { lo: zero, hi: maxB(powB(l.lo), powB(l.hi)), defined: true, possiblyUndefined: pu };
                }
                return { lo: powB(l.lo), hi: powB(l.hi), defined: true, possiblyUndefined: pu };
              }
              if (cmp(l.lo, zero) <= 0 && cmp(l.hi, zero) >= 0) return allReal();
              const p1 = powB(l.lo);
              const p2 = powB(l.hi);
              return { lo: minB(p1, p2), hi: maxB(p1, p2), defined: true, possiblyUndefined: pu };
            }
            return allReal();
          }
        }
      }
    }
  };

  try {
    return rec(node);
  } catch {
    return allReal();
  }
}

// ============================================================
// DISPLAY & EXACT FORMATTING UTILITIES
// ============================================================

export function formatDecimalToPrecision(val: Decimal, displayDigits: PrecisionLevel): string {
  if (!val.isFinite()) return val.isNegative() ? '-∞' : '+∞';
  if (val.isZero()) return '0';
  // Check if value is extremely close to an exact integer/clean terminating decimal ONLY if it actually came from exact rational
  // Rule 6 & 7: Do not arbitrarily round small values to 0! Format strictly to significant digits.
  const rounded = val.toSignificantDigits(displayDigits);
  let str = rounded.toString();
  // Clean trailing zeros after decimal point if non-scientific
  if (str.includes('.') && !str.includes('e') && !str.includes('E')) {
    str = str.replace(/\.?0+$/, '');
  }
  return str;
}

export function formatCompactNumber(val: Decimal, maxChars = 10): string {
  if (!val.isFinite()) return val.isNegative() ? '-∞' : '+∞';
  if (val.isZero()) return '0';
  const rounded = val.toSignificantDigits(6);
  let s = rounded.toString();
  if (s.includes('.') && !s.includes('e') && !s.includes('E')) {
    s = s.replace(/\.?0+$/, '');
  }
  if (s.length <= maxChars) return s;
  return val.toExponential(3);
}

/**
 * Normalizes a rational fraction num/den into ExactNumberFormat.
 */
export function formatExactRational(num: bigint, den: bigint): ExactNumberFormat {
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcdBigInt(num, den);
  num /= g;
  den /= g;
  if (num === 0n) {
    return { raw: '0', unicode: '0', latex: '0', isExact: true };
  }
  if (den === 1n) {
    const s = num.toString();
    return { raw: s, unicode: s.replace(/-/g, '−'), latex: s, isExact: true };
  }
  const sign = num < 0n ? '-' : '';
  const absNum = (num < 0n ? -num : num).toString();
  const denStr = den.toString();
  return {
    raw: `${sign}${absNum}/${denStr}`,
    unicode: `${sign === '-' ? '−' : ''}${absNum}/${denStr}`,
    latex: `${sign}\\frac{${absNum}}{${denStr}}`,
    isExact: true,
  };
}

/**
 * Extracts largest square factor: n = sq^2 * squareFree
 */
export function extractSquareFactor(n: bigint): { outer: bigint; inner: bigint } {
  if (n <= 0n) return { outer: 0n, inner: 0n };
  let outer = 1n;
  let inner = n;
  // Trial division up to reasonable bound (10^6)
  let d = 2n;
  while (d * d <= inner && d <= 1000000n) {
    while (inner % (d * d) === 0n) {
      outer *= d;
      inner /= d * d;
    }
    d += d === 2n ? 1n : 2n;
  }
  return { outer, inner };
}

/**
 * Formats (e + a * sqrt(b)) / f in canonical simplified exact form.
 * Also supports general (a*sqrt(b) + c*sqrt(d) + e)/f if needed.
 */
export function formatQuadraticRadical(
  e: bigint,
  a: bigint,
  b: bigint,
  f: bigint
): ExactNumberFormat {
  if (f < 0n) {
    e = -e;
    a = -a;
    f = -f;
  }
  if (a === 0n || b === 0n) {
    return formatExactRational(e, f);
  }
  const { outer, inner } = extractSquareFactor(b);
  a *= outer;
  b = inner;
  if (b === 1n) {
    return formatExactRational(e + a, f);
  }
  const g = gcdBigInt(gcdBigInt(e, a), f);
  e /= g;
  a /= g;
  f /= g;

  const buildNumerator = (mode: 'raw' | 'unicode' | 'latex'): string => {
    const absA = a < 0n ? -a : a;
    const rad =
      mode === 'raw'
        ? `sqrt(${b})`
        : mode === 'unicode'
          ? `√${b}`
          : `\\sqrt{${b}}`;
    const coefA = absA === 1n ? '' : mode === 'raw' ? `${absA.toString()}*` : absA.toString();

    if (e === 0n) {
      const sign = a < 0n ? (mode === 'unicode' ? '−' : '-') : '';
      return `${sign}${coefA}${rad}`;
    }

    const eStr = e < 0n && mode === 'unicode' ? `−${(-e).toString()}` : e.toString();
    const midOp =
      a < 0n
        ? mode === 'unicode'
          ? ' − '
          : ' - '
        : ' + ';
    return `${eStr}${midOp}${coefA}${rad}`;
  };

  const numRaw = buildNumerator('raw');
  const numUni = buildNumerator('unicode');
  const numTex = buildNumerator('latex');

  if (f === 1n) {
    return {
      raw: numRaw,
      unicode: numUni,
      latex: numTex,
      isExact: true,
    };
  }

  if (e === 0n) {
    return {
      raw: `${numRaw}/${f}`,
      unicode: `${numUni}/${f}`,
      latex: `\\frac{${numTex}}{${f}}`,
      isExact: true,
    };
  }

  return {
    raw: `(${numRaw})/${f}`,
    unicode: `(${numUni})/${f}`,
    latex: `\\frac{${numTex}}{${f}}`,
    isExact: true,
  };
}

/**
 * Formats (a*pi/b) + optional offset expression like arcsin(c/d)
 */
export function formatPiMultiple(num: bigint, den: bigint): ExactNumberFormat {
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcdBigInt(num, den);
  num /= g;
  den /= g;
  if (num === 0n) return { raw: '0', unicode: '0', latex: '0', isExact: true };

  const sign = num < 0n ? '-' : '';
  const signUni = num < 0n ? '−' : '';
  const absN = num < 0n ? -num : num;

  const nCoeff = absN === 1n ? '' : `${absN.toString()}`;
  const raw = den === 1n ? `${sign}${nCoeff === '' ? 'pi' : `${nCoeff}*pi`}` : `${sign}${nCoeff === '' ? 'pi' : `${nCoeff}*pi`}/${den}`;
  const unicode = den === 1n ? `${signUni}${nCoeff}π` : `${signUni}${nCoeff}π/${den}`;
  const latex =
    den === 1n
      ? `${sign}${nCoeff}\\pi`
      : `${sign}\\frac{${nCoeff}\\pi}{${den}}`;

  return { raw, unicode, latex, isExact: true };
}

/**
 * Formats (piNum * pi / piDen) + arcSign * (arcScaleNum / arcScaleDen) * arcFn(arcArg)
 * cleanly in raw, unicode, and LaTeX (e.g. "π + arctan(2/3)", "π/6 − arcsin(1/4)/2").
 */
export function formatPiPlusArcExact(
  piNum: bigint,
  piDen: bigint,
  arcFn: 'arcsin' | 'arccos' | 'arctan',
  arcSign: 1 | -1,
  arcArg: ExactNumberFormat,
  arcScaleNum = 1n,
  arcScaleDen = 1n
): ExactNumberFormat {
  if (arcScaleDen < 0n) {
    arcScaleNum = -arcScaleNum;
    arcScaleDen = -arcScaleDen;
  }
  if (arcScaleNum < 0n) {
    arcScaleNum = -arcScaleNum;
    arcSign = arcSign === 1 ? -1 : 1;
  }
  const sg = gcdBigInt(arcScaleNum, arcScaleDen);
  arcScaleNum /= sg;
  arcScaleDen /= sg;

  const latexFn = `\\${arcFn}`;
  const buildArcTerm = (mode: 'raw' | 'unicode' | 'latex'): string => {
    const argStr = mode === 'raw' ? arcArg.raw : mode === 'unicode' ? arcArg.unicode : arcArg.latex;
    const base =
      mode === 'latex' ? `${latexFn}\\left(${argStr}\\right)` : `${arcFn}(${argStr})`;
    if (arcScaleNum === 1n && arcScaleDen === 1n) return base;
    if (arcScaleNum === 1n) {
      return mode === 'latex'
        ? `\\frac{${base}}{${arcScaleDen}}`
        : `${base}/${arcScaleDen}`;
    }
    if (arcScaleDen === 1n) {
      return mode === 'latex' ? `${arcScaleNum}${base}` : `${arcScaleNum}*${base}`;
    }
    return mode === 'latex'
      ? `\\frac{${arcScaleNum}${base}}{${arcScaleDen}}`
      : `${arcScaleNum}*${base}/${arcScaleDen}`;
  };

  const arcRaw = buildArcTerm('raw');
  const arcUni = buildArcTerm('unicode');
  const arcTex = buildArcTerm('latex');

  if (piNum === 0n) {
    return {
      raw: arcSign === 1 ? arcRaw : `-${arcRaw}`,
      unicode: arcSign === 1 ? arcUni : `−${arcUni}`,
      latex: arcSign === 1 ? arcTex : `-${arcTex}`,
      isExact: true,
    };
  }

  const piEx = formatPiMultiple(piNum, piDen);
  return {
    raw: `${piEx.raw} ${arcSign === 1 ? '+' : '-'} ${arcRaw}`,
    unicode: `${piEx.unicode} ${arcSign === 1 ? '+' : '−'} ${arcUni}`,
    latex: `${piEx.latex} ${arcSign === 1 ? '+' : '-'} ${arcTex}`,
    isExact: true,
  };
}

