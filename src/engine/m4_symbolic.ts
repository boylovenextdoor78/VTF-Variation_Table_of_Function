import { astEqual, gcdBigInt } from './m1_parser';
import { ASTNode } from './types';

// ============================================================
// M14 FORMULA TEXT ENCODER (Raw Text · Unicode · LaTeX)
// ============================================================

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '-': '⁻',
};

function toSuperscript(s: string): string {
  return s
    .split('')
    .map((c) => SUPERSCRIPT_DIGITS[c] ?? c)
    .join('');
}

function precedence(node: ASTNode): number {
  if (node.type === 'number') return node.value < 0 ? 3 : 5;
  if (node.type === 'constant' || node.type === 'variable') return 5;
  if (node.type === 'unary') return node.fn === 'neg' ? 3 : 5;
  if (node.type === 'nthroot') return 5;
  switch (node.op) {
    case '+':
    case '-':
      return 1;
    case '*':
    case '/':
      return 2;
    case '^':
      return 4;
  }
}

export function encodeAstRaw(node: ASTNode): string {
  const rec = (n: ASTNode, parentPrec = 0, isRightSub = false): string => {
    const p = precedence(n);
    let str = '';
    switch (n.type) {
      case 'number':
        str = n.raw;
        break;
      case 'constant':
        str = n.name;
        break;
      case 'variable':
        str = n.name;
        break;
      case 'unary':
        if (n.fn === 'neg') {
          str = `-${rec(n.arg, 3, true)}`;
        } else {
          const fnName = n.fn === 'asin' ? 'arcsin' : n.fn === 'acos' ? 'arccos' : n.fn === 'atan' ? 'arctan' : n.fn;
          str = `${fnName}(${rec(n.arg, 0, false)})`;
        }
        break;
      case 'nthroot':
        str = `nthroot(${n.n}, ${rec(n.arg, 0, false)})`;
        break;
      case 'binary': {
        if (n.op === '*') {
          // Clean display for coefficient * var/func e.g. 2*x -> 2x or keep explicit * in raw?
          // PDF §12 shows: f(x) = sqrt(x^2 - 4) + abs(x - 1); Example A: (6x^3 - 9x - 3)/(x - 1)
          const l = rec(n.left, 2, false);
          const r = rec(n.right, 2, true);
          if (
            (n.left.type === 'number' || n.left.type === 'constant') &&
            (n.right.type === 'variable' || (n.right.type === 'binary' && n.right.op === '^' && n.right.left.type === 'variable'))
          ) {
            str = `${l}${r}`;
          } else {
            str = `${l}*${r}`;
          }
        } else if (n.op === '/') {
          str = `${rec(n.left, 2, false)}/${rec(n.right, 3, true)}`;
        } else if (n.op === '^') {
          const baseNeedsParens = n.left.type === 'binary' || n.left.type === 'unary' || (n.left.type === 'number' && n.left.value < 0);
          const lStr = baseNeedsParens ? `(${rec(n.left, 0, false)})` : rec(n.left, 4, false);
          const rStr = n.right.type === 'binary' || (n.right.type === 'unary' && n.right.fn === 'neg') ? `(${rec(n.right, 0, false)})` : rec(n.right, 4, true);
          str = `${lStr}^${rStr}`;
        } else {
          const lStr = rec(n.left, 1, false);
          const rStr = rec(n.right, n.op === '-' ? 2 : 1, true);
          str = `${lStr} ${n.op} ${rStr}`;
        }
        break;
      }
    }
    const needParens = p < parentPrec || (isRightSub && p === parentPrec && n.type === 'binary' && (n.op === '-' || n.op === '/'));
    return needParens ? `(${str})` : str;
  };
  return rec(node);
}

export function encodeAstUnicode(node: ASTNode): string {
  const rec = (n: ASTNode, parentPrec = 0, isRightSub = false): string => {
    const p = precedence(n);
    let str = '';
    switch (n.type) {
      case 'number':
        str = n.raw.replace(/-/g, '−');
        break;
      case 'constant':
        str = n.name === 'pi' ? 'π' : 'e';
        break;
      case 'variable':
        str = n.name;
        break;
      case 'unary':
        if (n.fn === 'neg') {
          str = `−${rec(n.arg, 3, true)}`;
        } else if (n.fn === 'abs') {
          str = `|${rec(n.arg, 0, false)}|`;
        } else if (n.fn === 'sqrt') {
          const inner = rec(n.arg, 0, false);
          str = n.arg.type === 'variable' || (n.arg.type === 'number' && n.arg.value >= 0) ? `√${inner}` : `√(${inner})`;
        } else if (n.fn === 'cbrt') {
          str = `∛(${rec(n.arg, 0, false)})`;
        } else {
          const fnName = n.fn === 'asin' ? 'arcsin' : n.fn === 'acos' ? 'arccos' : n.fn === 'atan' ? 'arctan' : n.fn;
          str = `${fnName}(${rec(n.arg, 0, false)})`;
        }
        break;
      case 'nthroot':
        str = `${toSuperscript(String(n.n))}√(${rec(n.arg, 0, false)})`;
        break;
      case 'binary': {
        if (n.op === '*') {
          const l = rec(n.left, 2, false);
          const r = rec(n.right, 2, true);
          if (
            (n.left.type === 'number' || n.left.type === 'constant') &&
            (n.right.type === 'variable' ||
              n.right.type === 'unary' ||
              (n.right.type === 'binary' && n.right.op === '^' && n.right.left.type === 'variable'))
          ) {
            str = `${l}${r}`;
          } else {
            str = `${l}·${r}`;
          }
        } else if (n.op === '/') {
          str = `${rec(n.left, 2, false)}/${rec(n.right, 3, true)}`;
        } else if (n.op === '^') {
          const baseNeedsParens = n.left.type === 'binary' || n.left.type === 'unary' || (n.left.type === 'number' && n.left.value < 0);
          const lStr = baseNeedsParens ? `(${rec(n.left, 0, false)})` : rec(n.left, 4, false);
          if (n.right.type === 'number' && Number.isInteger(n.right.value) && n.right.value >= 0 && n.right.value <= 99) {
            str = `${lStr}${toSuperscript(String(n.right.value))}`;
          } else {
            const rStr = n.right.type === 'binary' || (n.right.type === 'unary' && n.right.fn === 'neg') ? `(${rec(n.right, 0, false)})` : rec(n.right, 4, true);
            str = `${lStr}^${rStr}`;
          }
        } else {
          const lStr = rec(n.left, 1, false);
          const rStr = rec(n.right, n.op === '-' ? 2 : 1, true);
          str = `${lStr} ${n.op === '-' ? '−' : '+'} ${rStr}`;
        }
        break;
      }
    }
    const needParens = p < parentPrec || (isRightSub && p === parentPrec && n.type === 'binary' && (n.op === '-' || n.op === '/'));
    return needParens ? `(${str})` : str;
  };
  return rec(node);
}

export function encodeAstLatex(node: ASTNode): string {
  const rec = (n: ASTNode, parentPrec = 0, isRightSub = false): string => {
    const p = precedence(n);
    let str = '';
    switch (n.type) {
      case 'number':
        str = n.raw;
        break;
      case 'constant':
        str = n.name === 'pi' ? '\\pi' : 'e';
        break;
      case 'variable':
        str = n.name;
        break;
      case 'unary':
        if (n.fn === 'neg') {
          str = `-${rec(n.arg, 3, true)}`;
        } else if (n.fn === 'abs') {
          str = `\\left|${rec(n.arg, 0, false)}\\right|`;
        } else if (n.fn === 'sqrt') {
          str = `\\sqrt{${rec(n.arg, 0, false)}}`;
        } else if (n.fn === 'cbrt') {
          str = `\\sqrt[3]{${rec(n.arg, 0, false)}}`;
        } else if (n.fn === 'exp') {
          str = `e^{${rec(n.arg, 0, false)}}`;
        } else {
          const latexFnMap: Record<string, string> = {
            sin: '\\sin',
            cos: '\\cos',
            tan: '\\tan',
            cot: '\\cot',
            sec: '\\sec',
            csc: '\\csc',
            asin: '\\arcsin',
            acos: '\\arccos',
            atan: '\\arctan',
            ln: '\\ln',
            log10: '\\log_{10}',
            log2: '\\log_2',
          };
          str = `${latexFnMap[n.fn] ?? n.fn}\\left(${rec(n.arg, 0, false)}\\right)`;
        }
        break;
      case 'nthroot':
        str = `\\sqrt[${n.n}]{${rec(n.arg, 0, false)}}`;
        break;
      case 'binary': {
        if (n.op === '/') {
          return `\\frac{${rec(n.left, 0, false)}}{${rec(n.right, 0, false)}}`;
        } else if (n.op === '*') {
          const l = rec(n.left, 2, false);
          const r = rec(n.right, 2, true);
          if (
            (n.left.type === 'number' || n.left.type === 'constant') &&
            (n.right.type === 'variable' ||
              n.right.type === 'unary' ||
              (n.right.type === 'binary' && n.right.op === '^' && n.right.left.type === 'variable'))
          ) {
            str = `${l}${r}`;
          } else {
            str = `${l} \\cdot ${r}`;
          }
        } else if (n.op === '^') {
          const baseNeedsParens = n.left.type === 'binary' || n.left.type === 'unary' || (n.left.type === 'number' && n.left.value < 0);
          const lStr = baseNeedsParens ? `\\left(${rec(n.left, 0, false)}\\right)` : rec(n.left, 4, false);
          str = `${lStr}^{${rec(n.right, 0, false)}}`;
        } else {
          const lStr = rec(n.left, 1, false);
          const rStr = rec(n.right, n.op === '-' ? 2 : 1, true);
          str = `${lStr} ${n.op} ${rStr}`;
        }
        break;
      }
    }
    const needParens = p < parentPrec || (isRightSub && p === parentPrec && n.type === 'binary' && n.op === '-');
    return needParens ? `\\left(${str}\\right)` : str;
  };
  return rec(node);
}

// ============================================================
// M4 EXACT RATIONAL & POLYNOMIAL ALGEBRA (BigInt Q[x])
// ============================================================

export interface QFrac {
  num: bigint;
  den: bigint;
}

export function qNorm(num: bigint, den: bigint): QFrac {
  if (den === 0n) throw new Error('Division by zero in rational');
  if (num === 0n) return { num: 0n, den: 1n };
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcdBigInt(num, den);
  return { num: num / g, den: den / g };
}

export const Q_ZERO: QFrac = { num: 0n, den: 1n };
export const Q_ONE: QFrac = { num: 1n, den: 1n };

export function qAdd(a: QFrac, b: QFrac): QFrac {
  return qNorm(a.num * b.den + b.num * a.den, a.den * b.den);
}
export function qSub(a: QFrac, b: QFrac): QFrac {
  return qNorm(a.num * b.den - b.num * a.den, a.den * b.den);
}
export function qMul(a: QFrac, b: QFrac): QFrac {
  return qNorm(a.num * b.num, a.den * b.den);
}
export function qDiv(a: QFrac, b: QFrac): QFrac {
  return qNorm(a.num * b.den, a.den * b.num);
}
export function qNeg(a: QFrac): QFrac {
  return { num: -a.num, den: a.den };
}
export function qIsZero(a: QFrac): boolean {
  return a.num === 0n;
}

// Coefficients [c_0, c_1, ..., c_d] representing c_0 + c_1*x + ... + c_d*x^d
export type QPoly = QFrac[];

export function polyTrim(p: QPoly): QPoly {
  const out = p.slice();
  while (out.length > 0 && qIsZero(out[out.length - 1])) {
    out.pop();
  }
  return out;
}

export function polyDegree(p: QPoly): number {
  const t = polyTrim(p);
  return t.length - 1;
}

export function polyAdd(a: QPoly, b: QPoly): QPoly {
  const len = Math.max(a.length, b.length);
  const res: QPoly = [];
  for (let i = 0; i < len; i++) {
    res.push(qAdd(a[i] ?? Q_ZERO, b[i] ?? Q_ZERO));
  }
  return polyTrim(res);
}

export function polySub(a: QPoly, b: QPoly): QPoly {
  const len = Math.max(a.length, b.length);
  const res: QPoly = [];
  for (let i = 0; i < len; i++) {
    res.push(qSub(a[i] ?? Q_ZERO, b[i] ?? Q_ZERO));
  }
  return polyTrim(res);
}

export function polyMul(a: QPoly, b: QPoly): QPoly {
  if (a.length === 0 || b.length === 0) return [];
  const res: QPoly = new Array(a.length + b.length - 1).fill(Q_ZERO);
  for (let i = 0; i < a.length; i++) {
    if (qIsZero(a[i])) continue;
    for (let j = 0; j < b.length; j++) {
      res[i + j] = qAdd(res[i + j], qMul(a[i], b[j]));
    }
  }
  return polyTrim(res);
}

export function polyPow(a: QPoly, exp: number): QPoly {
  let res: QPoly = [Q_ONE];
  let base = polyTrim(a);
  let e = exp;
  while (e > 0) {
    if (e % 2 === 1) res = polyMul(res, base);
    base = polyMul(base, base);
    e = Math.floor(e / 2);
  }
  return res;
}

export function polyDivMod(a: QPoly, b: QPoly): { quotient: QPoly; remainder: QPoly } {
  const dividend = polyTrim(a);
  const divisor = polyTrim(b);
  if (divisor.length === 0) throw new Error('Polynomial division by zero');
  const degB = divisor.length - 1;
  const leadB = divisor[degB];

  const rem = dividend.slice();
  const quot: QPoly = new Array(Math.max(0, dividend.length - degB)).fill(Q_ZERO);

  for (let k = rem.length - 1; k >= degB; k--) {
    const c = rem[k];
    if (qIsZero(c)) continue;
    const factor = qDiv(c, leadB);
    quot[k - degB] = factor;
    for (let j = 0; j <= degB; j++) {
      rem[k - degB + j] = qSub(rem[k - degB + j], qMul(factor, divisor[j]));
    }
  }

  return { quotient: polyTrim(quot), remainder: polyTrim(rem) };
}

export function polyDerivative(p: QPoly): QPoly {
  if (p.length <= 1) return [];
  const res: QPoly = [];
  for (let i = 1; i < p.length; i++) {
    res.push(qMul(p[i], { num: BigInt(i), den: 1n }));
  }
  return polyTrim(res);
}

export function polyMakeMonic(p: QPoly): QPoly {
  const t = polyTrim(p);
  if (t.length === 0) return [];
  const lead = t[t.length - 1];
  return t.map((c) => qDiv(c, lead));
}

export function polyGcd(a: QPoly, b: QPoly): QPoly {
  let x = polyTrim(a);
  let y = polyTrim(b);
  while (y.length > 0) {
    const { remainder } = polyDivMod(x, y);
    x = y;
    y = remainder;
  }
  return x.length > 0 ? polyMakeMonic(x) : [];
}

/**
 * Clears denominators to produce primitive integer polynomial Z[x] with positive leading coeff.
 */
export function polyToIntegerPrimitive(p: QPoly): { coeffs: bigint[]; scaleDen: bigint } {
  const t = polyTrim(p);
  if (t.length === 0) return { coeffs: [], scaleDen: 1n };
  let lcmDen = 1n;
  for (const c of t) {
    const g = gcdBigInt(lcmDen, c.den);
    lcmDen = (lcmDen / g) * c.den;
  }
  let ints = t.map((c) => (c.num * (lcmDen / c.den)));
  let gAll = 0n;
  for (const v of ints) {
    if (v !== 0n) gAll = gAll === 0n ? (v < 0n ? -v : v) : gcdBigInt(gAll, v);
  }
  if (gAll > 1n) {
    ints = ints.map((v) => v / gAll);
  }
  if (ints[ints.length - 1] < 0n) {
    ints = ints.map((v) => -v);
  }
  return { coeffs: ints, scaleDen: lcmDen };
}

export function astToRationalFunction(node: ASTNode): { num: QPoly; den: QPoly } | null {
  switch (node.type) {
    case 'number':
      if (!node.rational) return null;
      return { num: [qNorm(node.rational.num, node.rational.den)], den: [Q_ONE] };
    case 'constant':
      return null;
    case 'variable':
      return { num: [Q_ZERO, Q_ONE], den: [Q_ONE] };
    case 'unary':
      if (node.fn === 'neg') {
        const inner = astToRationalFunction(node.arg);
        if (!inner) return null;
        return { num: inner.num.map(qNeg), den: inner.den };
      }
      return null;
    case 'nthroot':
      return null;
    case 'binary': {
      if (node.op === '^') {
        if (node.right.type !== 'number' || !node.right.rational || node.right.rational.den !== 1n) {
          return null;
        }
        const expVal = Number(node.right.rational.num);
        if (!Number.isInteger(expVal) || Math.abs(expVal) > 16) return null;
        const base = astToRationalFunction(node.left);
        if (!base) return null;
        if (expVal === 0) return { num: [Q_ONE], den: [Q_ONE] };
        if (expVal > 0) {
          return { num: polyPow(base.num, expVal), den: polyPow(base.den, expVal) };
        } else {
          if (base.num.length === 0) return null;
          return { num: polyPow(base.den, -expVal), den: polyPow(base.num, -expVal) };
        }
      }
      const l = astToRationalFunction(node.left);
      const r = astToRationalFunction(node.right);
      if (!l || !r) return null;
      if (node.op === '+') {
        return {
          num: polyAdd(polyMul(l.num, r.den), polyMul(r.num, l.den)),
          den: polyMul(l.den, r.den),
        };
      }
      if (node.op === '-') {
        return {
          num: polySub(polyMul(l.num, r.den), polyMul(r.num, l.den)),
          den: polyMul(l.den, r.den),
        };
      }
      if (node.op === '*') {
        return {
          num: polyMul(l.num, r.num),
          den: polyMul(l.den, r.den),
        };
      }
      if (node.op === '/') {
        if (r.num.length === 0) return null;
        return {
          num: polyMul(l.num, r.den),
          den: polyMul(l.den, r.num),
        };
      }
      return null;
    }
  }
}

export function polyToAst(p: QPoly): ASTNode {
  const t = polyTrim(p);
  if (t.length === 0) return { type: 'number', value: 0, raw: '0', rational: { num: 0n, den: 1n } };

  const makeRationalNode = (q: QFrac): ASTNode => {
    const val = Number(q.num) / Number(q.den);
    if (q.den === 1n) {
      return { type: 'number', value: val, raw: q.num.toString(), rational: q };
    }
    return {
      type: 'binary',
      op: '/',
      left: { type: 'number', value: Number(q.num), raw: q.num.toString(), rational: { num: q.num, den: 1n } },
      right: { type: 'number', value: Number(q.den), raw: q.den.toString(), rational: { num: q.den, den: 1n } },
    };
  };

  let acc: ASTNode | null = null;
  for (let deg = t.length - 1; deg >= 0; deg--) {
    const c = t[deg];
    if (qIsZero(c)) continue;
    const isNeg = c.num < 0n;
    const absC: QFrac = { num: isNeg ? -c.num : c.num, den: c.den };

    let term: ASTNode;
    if (deg === 0) {
      term = makeRationalNode(absC);
    } else {
      const varPow: ASTNode =
        deg === 1
          ? { type: 'variable', name: 'x' }
          : {
              type: 'binary',
              op: '^',
              left: { type: 'variable', name: 'x' },
              right: { type: 'number', value: deg, raw: String(deg), rational: { num: BigInt(deg), den: 1n } },
            };
      if (absC.num === 1n && absC.den === 1n) {
        term = varPow;
      } else {
        term = { type: 'binary', op: '*', left: makeRationalNode(absC), right: varPow };
      }
    }

    if (!acc) {
      acc = isNeg
        ? term.type === 'number'
          ? makeRationalNode(c)
          : { type: 'unary', fn: 'neg', arg: term }
        : term;
    } else {
      acc = { type: 'binary', op: isNeg ? '-' : '+', left: acc, right: term };
    }
  }
  return acc ?? { type: 'number', value: 0, raw: '0', rational: { num: 0n, den: 1n } };
}

// ============================================================
// M4 SYMBOLIC DIFFERENTIATION & SIMPLIFICATION
// ============================================================

function numNode(n: number): ASTNode {
  return {
    type: 'number',
    value: n,
    raw: String(n),
    rational: Number.isInteger(n) ? { num: BigInt(n), den: 1n } : undefined,
  };
}

function rationalNode(num: bigint, den: bigint): ASTNode {
  const q = qNorm(num, den);
  if (q.den === 1n) {
    return { type: 'number', value: Number(q.num), raw: q.num.toString(), rational: q };
  }
  return {
    type: 'binary',
    op: '/',
    left: { type: 'number', value: Number(q.num), raw: q.num.toString(), rational: { num: q.num, den: 1n } },
    right: { type: 'number', value: Number(q.den), raw: q.den.toString(), rational: { num: q.den, den: 1n } },
  };
}

function asQFracNode(a: ASTNode): QFrac | null {
  if (a.type === 'number' && a.rational) return a.rational;
  if (a.type === 'unary' && a.fn === 'neg') {
    const inner = asQFracNode(a.arg);
    return inner ? qNeg(inner) : null;
  }
  if (a.type === 'binary' && a.op === '/') {
    const ln = asQFracNode(a.left);
    const rn = asQFracNode(a.right);
    if (ln && rn && rn.num !== 0n) return qNorm(ln.num * rn.den, ln.den * rn.num);
  }
  return null;
}

function makeQNode(q: QFrac): ASTNode {
  return rationalNode(q.num, q.den);
}

function splitProductScalar(node: ASTNode): { coeff: QFrac; factors: ASTNode[] } {
  const q = asQFracNode(node);
  if (q) return { coeff: q, factors: [] };
  if (node.type === 'unary' && node.fn === 'neg') {
    const inner = splitProductScalar(node.arg);
    return { coeff: qNeg(inner.coeff), factors: inner.factors };
  }
  if (node.type === 'binary' && node.op === '*') {
    const l = splitProductScalar(node.left);
    const r = splitProductScalar(node.right);
    return { coeff: qMul(l.coeff, r.coeff), factors: [...l.factors, ...r.factors] };
  }
  return { coeff: Q_ONE, factors: [node] };
}

function buildPositiveProduct(factors: ASTNode[]): ASTNode | null {
  if (factors.length === 0) return null;
  // Combine identical bases with strictly positive integer exponents (>= 1) so domains never widen.
  const entries: Array<{ base: ASTNode; exp: number; kindRank: number }> = [];
  const getRank = (b: ASTNode): number => {
    if (b.type === 'constant') return 0;
    if (b.type === 'variable') return 1;
    return 2;
  };

  for (const f of factors) {
    let base = f;
    let exp = 1;
    if (
      f.type === 'binary' &&
      f.op === '^' &&
      f.right.type === 'number' &&
      f.right.rational &&
      f.right.rational.den === 1n &&
      f.right.rational.num >= 1n &&
      f.right.rational.num <= 64n
    ) {
      base = f.left;
      exp = Number(f.right.rational.num);
    }
    const existing = entries.find((e) => astEqual(e.base, base));
    if (existing) {
      existing.exp += exp;
    } else {
      entries.push({ base, exp, kindRank: getRank(base) });
    }
  }

  entries.sort((a, b) => a.kindRank - b.kindRank);
  const combined = entries.map((e) =>
    e.exp === 1 ? e.base : ({ type: 'binary', op: '^', left: e.base, right: numNode(e.exp) } as ASTNode)
  );
  return combined.reduce((acc, cur) => ({ type: 'binary', op: '*', left: acc, right: cur }));
}

function buildScaledBody(absCoeff: QFrac, body: ASTNode | null): ASTNode {
  if (!body) return makeQNode(absCoeff);
  if (absCoeff.num === 1n && absCoeff.den === 1n) return body;
  if (absCoeff.den === 1n) {
    return { type: 'binary', op: '*', left: makeQNode(absCoeff), right: body };
  }
  const numNodePart: ASTNode =
    absCoeff.num === 1n ? body : { type: 'binary', op: '*', left: rationalNode(absCoeff.num, 1n), right: body };
  return { type: 'binary', op: '/', left: numNodePart, right: rationalNode(absCoeff.den, 1n) };
}

function wrapSign(isNeg: boolean, node: ASTNode): ASTNode {
  if (!isNeg) return node;
  if (node.type === 'number') {
    return {
      type: 'number',
      value: -node.value,
      raw: node.value === 0 ? '0' : node.raw.startsWith('-') ? node.raw.slice(1) : `-${node.raw}`,
      rational: node.rational ? qNeg(node.rational) : undefined,
    };
  }
  if (node.type === 'unary' && node.fn === 'neg') return node.arg;
  return { type: 'unary', fn: 'neg', arg: node };
}

function flattenAdditiveTerms(node: ASTNode): Array<{ coeff: QFrac; body: ASTNode | null }> {
  if (node.type === 'binary' && node.op === '+') {
    return [...flattenAdditiveTerms(node.left), ...flattenAdditiveTerms(node.right)];
  }
  if (node.type === 'binary' && node.op === '-') {
    const rightTerms = flattenAdditiveTerms(node.right).map((t) => ({ coeff: qNeg(t.coeff), body: t.body }));
    return [...flattenAdditiveTerms(node.left), ...rightTerms];
  }
  if (node.type === 'unary' && node.fn === 'neg') {
    return flattenAdditiveTerms(node.arg).map((t) => ({ coeff: qNeg(t.coeff), body: t.body }));
  }
  const { coeff, factors } = splitProductScalar(node);
  const body = buildPositiveProduct(factors);
  return [{ coeff, body }];
}

function integerTermGcd(node: ASTNode): bigint {
  const terms = flattenAdditiveTerms(node);
  let g = 0n;
  for (const t of terms) {
    if (qIsZero(t.coeff)) continue;
    if (t.coeff.den !== 1n) return 1n;
    const absN = t.coeff.num < 0n ? -t.coeff.num : t.coeff.num;
    g = g === 0n ? absN : gcdBigInt(g, absN);
  }
  return g === 0n ? 1n : g;
}

function divideAdditiveByInt(node: ASTNode, divisor: bigint): ASTNode {
  const terms = flattenAdditiveTerms(node).map((t) => ({
    coeff: qNorm(t.coeff.num, t.coeff.den * divisor),
    body: t.body,
  }));
  return rebuildAdditiveTerms(terms);
}

function rebuildAdditiveTerms(rawTerms: Array<{ coeff: QFrac; body: ASTNode | null }>): ASTNode {
  const grouped: Array<{ coeff: QFrac; body: ASTNode | null }> = [];
  for (const t of rawTerms) {
    if (qIsZero(t.coeff)) continue;
    const hit = grouped.find((g) => (g.body === null && t.body === null) || (g.body !== null && t.body !== null && astEqual(g.body, t.body)));
    if (hit) {
      hit.coeff = qAdd(hit.coeff, t.coeff);
    } else {
      grouped.push({ coeff: t.coeff, body: t.body });
    }
  }
  const nonZero = grouped.filter((g) => !qIsZero(g.coeff));
  if (nonZero.length === 0) return numNode(0);

  // Prefer starting with a positive term if any exist (turns -sin(x) + x*cos(x) into x*cos(x) - sin(x))
  const firstPosIdx = nonZero.findIndex((t) => t.coeff.num > 0n);
  if (firstPosIdx > 0) {
    const [posTerm] = nonZero.splice(firstPosIdx, 1);
    nonZero.unshift(posTerm);
  }

  let acc: ASTNode | null = null;
  for (const t of nonZero) {
    const isNeg = t.coeff.num < 0n;
    const absC: QFrac = { num: isNeg ? -t.coeff.num : t.coeff.num, den: t.coeff.den };
    const magNode = buildScaledBody(absC, t.body);
    if (!acc) {
      acc = wrapSign(isNeg, magNode);
    } else {
      acc = { type: 'binary', op: isNeg ? '-' : '+', left: acc, right: magNode };
    }
  }
  return acc ?? numNode(0);
}

export function simplifyAst(node: ASTNode): ASTNode {
  const rec = (n: ASTNode): ASTNode => {
    if (n.type === 'unary') {
      const arg = rec(n.arg);
      if (n.fn === 'neg') {
        if (arg.type === 'number') {
          return wrapSign(true, arg);
        }
        if (arg.type === 'unary' && arg.fn === 'neg') return arg.arg;
        if (arg.type === 'binary' && (arg.op === '+' || arg.op === '-')) {
          return rebuildAdditiveTerms(flattenAdditiveTerms(arg).map((t) => ({ coeff: qNeg(t.coeff), body: t.body })));
        }
      }
      return { ...n, arg };
    }

    if (n.type === 'binary') {
      const l = rec(n.left);
      const r = rec(n.right);

      // Exact rational folding (handles nested rational fractions like 1/3 - 1 -> -2/3)
      const lq = asQFracNode(l);
      const rq = asQFracNode(r);
      if (lq && rq) {
        if (n.op === '+') return makeQNode(qAdd(lq, rq));
        if (n.op === '-') return makeQNode(qSub(lq, rq));
        if (n.op === '*') return makeQNode(qMul(lq, rq));
        if (n.op === '/' && rq.num !== 0n) return makeQNode(qDiv(lq, rq));
        if (n.op === '^' && rq.den === 1n && lq.num !== 0n && Math.abs(Number(rq.num)) <= 12) {
          const e = Number(rq.num);
          if (e === 0) return numNode(1);
          if (e > 0) return rationalNode(lq.num ** BigInt(e), lq.den ** BigInt(e));
          return rationalNode(lq.den ** BigInt(-e), lq.num ** BigInt(-e));
        }
      }

      const isZero = (a: ASTNode) => a.type === 'number' && a.value === 0;
      const isOne = (a: ASTNode) => a.type === 'number' && a.value === 1;
      const isNegOne = (a: ASTNode) => a.type === 'number' && a.value === -1;

      if (n.op === '+' || n.op === '-') {
        const rightTerms =
          n.op === '-'
            ? flattenAdditiveTerms(r).map((t) => ({ coeff: qNeg(t.coeff), body: t.body }))
            : flattenAdditiveTerms(r);
        return rebuildAdditiveTerms([...flattenAdditiveTerms(l), ...rightTerms]);
      }

      if (n.op === '*') {
        if (isZero(l) || isZero(r)) return numNode(0);
        if (isOne(l)) return r;
        if (isOne(r)) return l;
        if (isNegOne(l)) return rec({ type: 'unary', fn: 'neg', arg: r });
        if (isNegOne(r)) return rec({ type: 'unary', fn: 'neg', arg: l });

        // Combine quotient factors cleanly: A * (B / C) -> (A * B) / C
        if (l.type === 'binary' && l.op === '/' && r.type === 'binary' && r.op === '/') {
          return rec({
            type: 'binary',
            op: '/',
            left: { type: 'binary', op: '*', left: l.left, right: r.left },
            right: { type: 'binary', op: '*', left: l.right, right: r.right },
          });
        }
        if (r.type === 'binary' && r.op === '/') {
          return rec({
            type: 'binary',
            op: '/',
            left: { type: 'binary', op: '*', left: l, right: r.left },
            right: r.right,
          });
        }
        if (l.type === 'binary' && l.op === '/') {
          return rec({
            type: 'binary',
            op: '/',
            left: { type: 'binary', op: '*', left: l.left, right: r },
            right: l.right,
          });
        }

        const sl = splitProductScalar(l);
        const sr = splitProductScalar(r);
        const totalCoeff = qMul(sl.coeff, sr.coeff);
        if (qIsZero(totalCoeff)) return numNode(0);
        const body = buildPositiveProduct([...sl.factors, ...sr.factors]);
        const isNeg = totalCoeff.num < 0n;
        const absC: QFrac = { num: isNeg ? -totalCoeff.num : totalCoeff.num, den: totalCoeff.den };
        return wrapSign(isNeg, buildScaledBody(absC, body));
      }

      if (n.op === '/') {
        if (isZero(l)) return numNode(0);
        if (isOne(r)) return l;
        if (isNegOne(r)) return rec({ type: 'unary', fn: 'neg', arg: l });
        if (!containsVar(l) && astEqual(l, r)) return numNode(1);

        // Flatten nested (a / b) / c -> a / (b * c); only flatten a / (b / c) when c is constant (domain safe)
        if (l.type === 'binary' && l.op === '/') {
          return rec({
            type: 'binary',
            op: '/',
            left: l.left,
            right: { type: 'binary', op: '*', left: l.right, right: r },
          });
        }
        if (r.type === 'binary' && r.op === '/' && !containsVar(r.right)) {
          return rec({
            type: 'binary',
            op: '/',
            left: { type: 'binary', op: '*', left: l, right: r.right },
            right: r.left,
          });
        }

        // Cancel purely numeric factors across numerator and denominator (never cancel variable factors!)
        const sl = splitProductScalar(l);
        const sr = splitProductScalar(r);
        if (!qIsZero(sr.coeff)) {
          const q = qDiv(sl.coeff, sr.coeff);
          const isNeg = q.num < 0n;
          const absNum = isNeg ? -q.num : q.num;
          const numBody = buildPositiveProduct(sl.factors);
          const denBody = buildPositiveProduct(sr.factors);

          let numAst = buildScaledBody({ num: absNum, den: 1n }, numBody);
          let denAst = denBody ? buildScaledBody({ num: q.den, den: 1n }, denBody) : rationalNode(q.den, 1n);

          // Also cancel positive integer GCD across additive terms (e.g., 2 / (2x + 2) -> 1 / (x + 1))
          const gNum = integerTermGcd(numAst);
          const gDen = integerTermGcd(denAst);
          const gShared = gcdBigInt(gNum, gDen);
          if (gShared > 1n) {
            numAst = divideAdditiveByInt(numAst, gShared);
            denAst = divideAdditiveByInt(denAst, gShared);
          }

          if (denAst.type === 'number' && denAst.value === 1) {
            return wrapSign(isNeg, numAst);
          }
          if (denAst.type === 'number' && denAst.value === -1) {
            return wrapSign(!isNeg, numAst);
          }
          return wrapSign(isNeg, { type: 'binary', op: '/', left: numAst, right: denAst });
        }
      }

      if (n.op === '^') {
        if (isZero(r)) return numNode(1);
        if (isOne(r)) return l;
        if (isZero(l)) return numNode(0);
        if (isOne(l)) return numNode(1);
        // Fold (u^a)^b -> u^(a*b) strictly for positive integers a, b >= 1 (preserves domain & branch cuts)
        if (
          l.type === 'binary' &&
          l.op === '^' &&
          l.right.type === 'number' &&
          l.right.rational?.den === 1n &&
          l.right.rational.num >= 1n &&
          r.type === 'number' &&
          r.rational?.den === 1n &&
          r.rational.num >= 1n
        ) {
          const prod = l.right.rational.num * r.rational.num;
          if (prod <= 64n) {
            return { type: 'binary', op: '^', left: l.left, right: rationalNode(prod, 1n) };
          }
        }
      }
      return { type: 'binary', op: n.op, left: l, right: r };
    }
    return n;
  };

  const cur = rec(node);
  // If entire simplified AST is a polynomial, write it in clean canonical descending-power form!
  const rf = astToRationalFunction(cur);
  if (rf && rf.den.length === 1 && rf.den[0].num === 1n && rf.den[0].den === 1n) {
    return polyToAst(rf.num);
  }
  return cur;
}

export interface DerivativeResult {
  ast: ASTNode;
  nonDiffConditions: string[];
}

export function differentiateAst(node: ASTNode): DerivativeResult {
  const nonDiffConditions: string[] = [];

  const diff = (n: ASTNode): ASTNode => {
    switch (n.type) {
      case 'number':
      case 'constant':
        return numNode(0);
      case 'variable':
        return numNode(1);

      case 'unary': {
        const u = n.arg;
        const du = diff(u);
        switch (n.fn) {
          case 'neg':
            return { type: 'unary', fn: 'neg', arg: du };
          case 'sin':
            return { type: 'binary', op: '*', left: { type: 'unary', fn: 'cos', arg: u }, right: du };
          case 'cos':
            return {
              type: 'binary',
              op: '*',
              left: { type: 'unary', fn: 'neg', arg: { type: 'unary', fn: 'sin', arg: u } },
              right: du,
            };
          case 'tan':
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: { type: 'binary', op: '^', left: { type: 'unary', fn: 'cos', arg: u }, right: numNode(2) },
            };
          case 'cot':
            return {
              type: 'binary',
              op: '/',
              left: { type: 'unary', fn: 'neg', arg: du },
              right: { type: 'binary', op: '^', left: { type: 'unary', fn: 'sin', arg: u }, right: numNode(2) },
            };
          case 'sec':
            return {
              type: 'binary',
              op: '*',
              left: {
                type: 'binary',
                op: '*',
                left: { type: 'unary', fn: 'sec', arg: u },
                right: { type: 'unary', fn: 'tan', arg: u },
              },
              right: du,
            };
          case 'csc':
            return {
              type: 'binary',
              op: '*',
              left: {
                type: 'unary',
                fn: 'neg',
                arg: {
                  type: 'binary',
                  op: '*',
                  left: { type: 'unary', fn: 'csc', arg: u },
                  right: { type: 'unary', fn: 'cot', arg: u },
                },
              },
              right: du,
            };
          case 'asin':
            nonDiffConditions.push(`|${encodeAstRaw(u)}| = 1`);
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: {
                type: 'unary',
                fn: 'sqrt',
                arg: { type: 'binary', op: '-', left: numNode(1), right: { type: 'binary', op: '^', left: u, right: numNode(2) } },
              },
            };
          case 'acos':
            nonDiffConditions.push(`|${encodeAstRaw(u)}| = 1`);
            return {
              type: 'binary',
              op: '/',
              left: { type: 'unary', fn: 'neg', arg: du },
              right: {
                type: 'unary',
                fn: 'sqrt',
                arg: { type: 'binary', op: '-', left: numNode(1), right: { type: 'binary', op: '^', left: u, right: numNode(2) } },
              },
            };
          case 'atan':
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: { type: 'binary', op: '+', left: numNode(1), right: { type: 'binary', op: '^', left: u, right: numNode(2) } },
            };
          case 'exp':
            return { type: 'binary', op: '*', left: { type: 'unary', fn: 'exp', arg: u }, right: du };
          case 'ln':
            return { type: 'binary', op: '/', left: du, right: u };
          case 'log10':
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: { type: 'binary', op: '*', left: u, right: { type: 'unary', fn: 'ln', arg: numNode(10) } },
            };
          case 'log2':
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: { type: 'binary', op: '*', left: u, right: { type: 'unary', fn: 'ln', arg: numNode(2) } },
            };
          case 'sqrt':
            nonDiffConditions.push(`${encodeAstRaw(u)} = 0`);
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: { type: 'binary', op: '*', left: numNode(2), right: { type: 'unary', fn: 'sqrt', arg: u } },
            };
          case 'cbrt':
            nonDiffConditions.push(`${encodeAstRaw(u)} = 0`);
            return {
              type: 'binary',
              op: '/',
              left: du,
              right: {
                type: 'binary',
                op: '*',
                left: numNode(3),
                right: {
                  type: 'binary',
                  op: '^',
                  left: { type: 'unary', fn: 'cbrt', arg: u },
                  right: numNode(2),
                },
              },
            };
          case 'abs':
            nonDiffConditions.push(`${encodeAstRaw(u)} = 0`);
            return {
              type: 'binary',
              op: '*',
              left: { type: 'binary', op: '/', left: u, right: { type: 'unary', fn: 'abs', arg: u } },
              right: du,
            };
        }
      }

      case 'nthroot': {
        const nthNode = n as { type: 'nthroot'; n: number; arg: ASTNode };
        nonDiffConditions.push(`${encodeAstRaw(nthNode.arg)} = 0`);
        const u = nthNode.arg;
        const du = diff(u);
        return {
          type: 'binary',
          op: '/',
          left: du,
          right: {
            type: 'binary',
            op: '*',
            left: numNode(nthNode.n),
            right: {
              type: 'binary',
              op: '^',
              left: { type: 'nthroot', n: nthNode.n, arg: u },
              right: numNode(nthNode.n - 1),
            },
          },
        };
      }

      case 'binary': {
        const u = n.left;
        const v = n.right;
        const du = diff(u);
        const dv = diff(v);
        switch (n.op) {
          case '+':
            return { type: 'binary', op: '+', left: du, right: dv };
          case '-':
            return { type: 'binary', op: '-', left: du, right: dv };
          case '*':
            return {
              type: 'binary',
              op: '+',
              left: { type: 'binary', op: '*', left: du, right: v },
              right: { type: 'binary', op: '*', left: u, right: dv },
            };
          case '/':
            return {
              type: 'binary',
              op: '/',
              left: {
                type: 'binary',
                op: '-',
                left: { type: 'binary', op: '*', left: du, right: v },
                right: { type: 'binary', op: '*', left: u, right: dv },
              },
              right: { type: 'binary', op: '^', left: v, right: numNode(2) },
            };
          case '^': {
            const vHasX = containsVar(v);
            const uHasX = containsVar(u);
            if (!uHasX && !vHasX) return numNode(0);
            if (!vHasX) {
              // u^c -> c * u^(c-1) * du
              const cMinus1 = simplifyAst({ type: 'binary', op: '-', left: v, right: numNode(1) });
              return {
                type: 'binary',
                op: '*',
                left: {
                  type: 'binary',
                  op: '*',
                  left: v,
                  right: { type: 'binary', op: '^', left: u, right: cMinus1 },
                },
                right: du,
              };
            }
            if (!uHasX) {
              // a^v -> a^v * ln(a) * dv
              return {
                type: 'binary',
                op: '*',
                left: {
                  type: 'binary',
                  op: '*',
                  left: n,
                  right: { type: 'unary', fn: 'ln', arg: u },
                },
                right: dv,
              };
            }
            // u^v -> u^v * (dv * ln(u) + v * du / u)
            return {
              type: 'binary',
              op: '*',
              left: n,
              right: {
                type: 'binary',
                op: '+',
                left: { type: 'binary', op: '*', left: dv, right: { type: 'unary', fn: 'ln', arg: u } },
                right: {
                  type: 'binary',
                  op: '/',
                  left: { type: 'binary', op: '*', left: v, right: du },
                  right: u,
                },
              },
            };
          }
        }
      }
    }
  };

  let rawDeriv = diff(node);
  // If original node is rational function P/Q, compute exact canonical rational derivative (P'Q - PQ')/Q^2!
  const rf = astToRationalFunction(node);
  if (rf) {
    const g = polyGcd(rf.num, rf.den);
    // Keep original denominator condition, but for derivative formula simplify common polynomial factor cleanly
    const numP = rf.num;
    const denQ = rf.den;
    const derivNum = polySub(polyMul(polyDerivative(numP), denQ), polyMul(numP, polyDerivative(denQ)));
    const derivDen = polyMul(denQ, denQ);
    const gDeriv = polyGcd(derivNum, derivDen);
    const simpNum = gDeriv.length > 1 ? polyDivMod(derivNum, gDeriv).quotient : derivNum;
    const simpDen = gDeriv.length > 1 ? polyDivMod(derivDen, gDeriv).quotient : derivDen;
    if (simpDen.length === 1 && simpDen[0].num === 1n && simpDen[0].den === 1n) {
      rawDeriv = polyToAst(simpNum);
    } else if (simpDen.length === 1) {
      const scaled = simpNum.map((c) => qDiv(c, simpDen[0]));
      rawDeriv = polyToAst(scaled);
    } else {
      rawDeriv = { type: 'binary', op: '/', left: polyToAst(simpNum), right: polyToAst(simpDen) };
    }
    void g;
  } else {
    rawDeriv = simplifyAst(rawDeriv);
  }

  return {
    ast: rawDeriv,
    nonDiffConditions: Array.from(new Set(nonDiffConditions)),
  };
}

function containsVar(n: ASTNode): boolean {
  if (n.type === 'variable') return true;
  if (n.type === 'unary' || n.type === 'nthroot') return containsVar(n.arg);
  if (n.type === 'binary') return containsVar(n.left) || containsVar(n.right);
  return false;
}
