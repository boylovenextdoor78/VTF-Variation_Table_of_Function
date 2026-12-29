import { ASTNode, PeriodicityInfo, UnaryFuncName } from '../../../engine/types';

export interface PeriodicAsymptoteRule {
  x0: number;
  step: number;
}

export interface PeriodicTrigMeta {
  isTruePeriodicTrig: boolean;
  periodNumeric?: number;
  asymptotes: PeriodicAsymptoteRule[];
}

const TRIG_FNS = new Set<UnaryFuncName>(['sin', 'cos', 'tan', 'cot', 'sec', 'csc']);
const INV_TRIG_FNS = new Set<UnaryFuncName>(['asin', 'acos', 'atan', 'acot']);

/**
 * Strictly AST-based check for whether an expression contains ANY trigonometric or
 * inverse trigonometric function (sin, cos, tan, cot, sec, csc, asin, acos, atan, acot)
 * at any depth (compositions, products, sums, powers, roots).
 */
export function astContainsTrig(node: ASTNode | null | undefined): boolean {
  if (!node) return false;
  switch (node.type) {
    case 'number':
    case 'constant':
    case 'variable':
      return false;
    case 'unary':
      if (TRIG_FNS.has(node.fn) || INV_TRIG_FNS.has(node.fn)) return true;
      return astContainsTrig(node.arg);
    case 'nthroot':
      return astContainsTrig(node.arg);
    case 'binary':
      return astContainsTrig(node.left) || astContainsTrig(node.right);
  }
}

function hasVarX(node: ASTNode): boolean {
  switch (node.type) {
    case 'variable':
      return node.name === 'x';
    case 'number':
    case 'constant':
      return false;
    case 'unary':
    case 'nthroot':
      return hasVarX(node.arg);
    case 'binary':
      return hasVarX(node.left) || hasVarX(node.right);
  }
}

/**
 * Extracts linear form a*x + b if node is strictly affine in x.
 * Returns null if nonlinear (e.g. x^2, sqrt(x), 1/x, sin(x), etc.).
 */
export function extractLinearAffine(node: ASTNode): { a: number; b: number } | null {
  switch (node.type) {
    case 'number':
      return Number.isFinite(node.value) ? { a: 0, b: node.value } : null;
    case 'constant':
      return { a: 0, b: node.name === 'pi' ? Math.PI : Math.E };
    case 'variable':
      return node.name === 'x' ? { a: 1, b: 0 } : null;
    case 'unary': {
      const inner = extractLinearAffine(node.arg);
      if (!inner) return null;
      if (node.fn === 'neg') return { a: -inner.a, b: -inner.b };
      if (inner.a !== 0) return null;
      const v = evalConstantNode(node);
      return Number.isFinite(v) ? { a: 0, b: v } : null;
    }
    case 'nthroot': {
      if (hasVarX(node.arg)) return null;
      const v = evalConstantNode(node);
      return Number.isFinite(v) ? { a: 0, b: v } : null;
    }
    case 'binary': {
      const L = extractLinearAffine(node.left);
      const R = extractLinearAffine(node.right);
      if (!L || !R) return null;
      if (node.op === '+') return { a: L.a + R.a, b: L.b + R.b };
      if (node.op === '-') return { a: L.a - R.a, b: L.b - R.b };
      if (node.op === '*') {
        if (L.a !== 0 && R.a !== 0) return null;
        if (L.a === 0) return { a: L.b * R.a, b: L.b * R.b };
        return { a: L.a * R.b, b: L.b * R.b };
      }
      if (node.op === '/') {
        if (R.a !== 0 || Math.abs(R.b) < 1e-15) return null;
        return { a: L.a / R.b, b: L.b / R.b };
      }
      if (node.op === '^') {
        if (R.a !== 0) return null;
        if (L.a === 0) {
          const val = Math.pow(L.b, R.b);
          return Number.isFinite(val) ? { a: 0, b: val } : null;
        }
        if (Math.abs(R.b - 1) < 1e-12) return L;
        if (Math.abs(R.b) < 1e-12) return { a: 0, b: 1 };
        return null;
      }
      return null;
    }
  }
}

function evalConstantNode(node: ASTNode): number {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'constant':
      return node.name === 'pi' ? Math.PI : Math.E;
    case 'variable':
      return NaN;
    case 'nthroot': {
      const v = evalConstantNode(node.arg);
      if (!Number.isFinite(v)) return NaN;
      if (node.n % 2 === 0 && v < 0) return NaN;
      return v < 0 ? -Math.pow(-v, 1 / node.n) : Math.pow(v, 1 / node.n);
    }
    case 'unary': {
      const v = evalConstantNode(node.arg);
      if (!Number.isFinite(v)) return NaN;
      switch (node.fn) {
        case 'neg': return -v;
        case 'sin': return Math.sin(v);
        case 'cos': return Math.cos(v);
        case 'tan': return Math.tan(v);
        case 'cot': return Math.cos(v) / Math.sin(v);
        case 'sec': return 1 / Math.cos(v);
        case 'csc': return 1 / Math.sin(v);
        case 'asin': return Math.asin(v);
        case 'acos': return Math.acos(v);
        case 'atan': return Math.atan(v);
        case 'acot': return Math.atan2(1, v);
        case 'sinh': return Math.sinh(v);
        case 'cosh': return Math.cosh(v);
        case 'tanh': return Math.tanh(v);
        case 'ln': return Math.log(v);
        case 'log10': return Math.log10(v);
        case 'log2': return Math.log2(v);
        case 'exp': return Math.exp(v);
        case 'sqrt': return Math.sqrt(v);
        case 'cbrt': return Math.cbrt(v);
        case 'abs': return Math.abs(v);
      }
    }
    case 'binary': {
      const l = evalConstantNode(node.left);
      const r = evalConstantNode(node.right);
      if (!Number.isFinite(l) || !Number.isFinite(r)) return NaN;
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        case '^': return Math.pow(l, r);
      }
    }
  }
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function lcmInt(a: number, b: number): number {
  return (Math.abs(a * b) / gcdInt(a, b)) || 1;
}

function toRational(x: number, maxDen = 64): { p: number; q: number } | null {
  if (!Number.isFinite(x)) return null;
  const ax = Math.abs(x);
  if (ax < 1e-12) return { p: 0, q: 1 };
  let bestP = 1;
  let bestQ = 1;
  let bestErr = Infinity;
  for (let q = 1; q <= maxDen; q++) {
    const p = Math.round(ax * q);
    if (p === 0) continue;
    const err = Math.abs(ax - p / q);
    if (err < bestErr) {
      bestErr = err;
      bestP = p;
      bestQ = q;
      if (err < 1e-9) break;
    }
  }
  if (bestErr > 1e-6 * Math.max(1, ax)) return null;
  const g = gcdInt(bestP, bestQ);
  return { p: (x < 0 ? -1 : 1) * (bestP / g), q: bestQ / g };
}

/**
 * Computes exact period of a list of base periods expressed as multiples of π (or real numbers).
 */
function combinePeriods(periods: number[]): number | undefined {
  if (periods.length === 0) return undefined;
  const base = periods[0];
  if (!Number.isFinite(base) || base <= 0) return undefined;
  let lcmNum = 1;
  let gcdDen = 1;
  for (let i = 0; i < periods.length; i++) {
    const ratio = periods[i] / base;
    const rat = toRational(ratio, 48);
    if (!rat || rat.p <= 0) return undefined;
    if (i === 0) {
      lcmNum = rat.p;
      gcdDen = rat.q;
    } else {
      lcmNum = lcmInt(lcmNum, rat.p);
      gcdDen = gcdInt(gcdDen, rat.q);
    }
  }
  const res = (base * lcmNum) / gcdDen;
  return Number.isFinite(res) && res > 1e-6 && res < 1e5 ? res : undefined;
}

/**
 * Detects whether an AST represents a TRUE periodic trigonometric function:
 * - Contains at least one sin/cos/tan/cot/sec/csc with affine argument a*x + b (a != 0).
 * - Contains NO inverse trig (asin/acos/atan/acot).
 * - Contains NO free x outside linear-arg trig nodes (excludes x+sin(x), x*sin(x), sin(x^2), sin(sqrt(x)), cos(1/x)).
 * - Exposes repeating vertical asymptote rules for tan/cot/sec/csc.
 */
export function detectPeriodicTrigMeta(
  ast: ASTNode | null | undefined,
  modelPeriodicity?: PeriodicityInfo
): PeriodicTrigMeta {
  if (!ast) return { isTruePeriodicTrig: false, asymptotes: [] };

  let hasInvTrig = false;
  let hasTrigWithX = false;
  let hasInvalidX = false;
  const rawPeriods: number[] = [];
  const asymptotes: PeriodicAsymptoteRule[] = [];

  const addAsymptote = (x0: number, step: number) => {
    if (!Number.isFinite(x0) || !Number.isFinite(step) || step <= 1e-9) return;
    const normX0 = ((x0 % step) + step) % step;
    const exists = asymptotes.some(
      (a) => Math.abs(a.step - step) < 1e-7 && Math.min(Math.abs(a.x0 - normX0), Math.abs(Math.abs(a.x0 - normX0) - step)) < 1e-7
    );
    if (!exists) asymptotes.push({ x0: normX0, step });
  };

  const walk = (node: ASTNode, insideValidTrig: boolean) => {
    if (hasInvTrig || hasInvalidX) return;
    switch (node.type) {
      case 'number':
      case 'constant':
        return;
      case 'variable':
        if (node.name === 'x' && !insideValidTrig) {
          hasInvalidX = true;
        }
        return;
      case 'nthroot':
        walk(node.arg, insideValidTrig);
        return;
      case 'binary':
        walk(node.left, insideValidTrig);
        walk(node.right, insideValidTrig);
        return;
      case 'unary': {
        if (INV_TRIG_FNS.has(node.fn)) {
          hasInvTrig = true;
          return;
        }
        if (TRIG_FNS.has(node.fn)) {
          if (!hasVarX(node.arg)) {
            return;
          }
          const lin = extractLinearAffine(node.arg);
          if (!lin || Math.abs(lin.a) < 1e-12) {
            hasInvalidX = true;
            return;
          }
          hasTrigWithX = true;
          const absA = Math.abs(lin.a);
          if (node.fn === 'tan' || node.fn === 'cot') {
            rawPeriods.push(Math.PI / absA);
          } else {
            rawPeriods.push((2 * Math.PI) / absA);
          }
          if (node.fn === 'tan' || node.fn === 'sec') {
            addAsymptote((Math.PI / 2 - lin.b) / lin.a, Math.PI / absA);
          } else if (node.fn === 'cot' || node.fn === 'csc') {
            addAsymptote(-lin.b / lin.a, Math.PI / absA);
          }
          return;
        }
        walk(node.arg, insideValidTrig);
      }
    }
  };

  walk(ast, false);

  if (hasInvTrig || hasInvalidX || !hasTrigWithX) {
    return { isTruePeriodicTrig: false, asymptotes: [] };
  }

  // Prefer the exact engine periodicity when available & finite, otherwise LCM of trig periods
  let periodNumeric: number | undefined;
  if (
    modelPeriodicity?.isPeriodic &&
    typeof modelPeriodicity.periodNumeric === 'number' &&
    Number.isFinite(modelPeriodicity.periodNumeric) &&
    modelPeriodicity.periodNumeric > 1e-6
  ) {
    periodNumeric = modelPeriodicity.periodNumeric;
  } else {
    periodNumeric = combinePeriods(rawPeriods);
  }

  if (!periodNumeric || !Number.isFinite(periodNumeric) || periodNumeric <= 0) {
    return { isTruePeriodicTrig: false, asymptotes: [] };
  }

  return {
    isTruePeriodicTrig: true,
    periodNumeric,
    asymptotes,
  };
}

/**
 * Formats a numeric value as an exact reduced multiple of π when it lies within tol of n·π/d (d ∈ {1,2,3,4,6,12}).
 */
export function formatExactPiMultiple(val: number, tol = 1e-6): string | null {
  if (!Number.isFinite(val)) return null;
  if (Math.abs(val) < tol) return '0';
  const ratio = val / Math.PI;
  const dens = [1, 2, 3, 4, 6, 12];
  for (const d of dens) {
    const n = Math.round(ratio * d);
    if (n === 0) continue;
    if (Math.abs(ratio - n / d) < tol) {
      const g = gcdInt(n, d);
      const rn = n / g;
      const rd = d / g;
      const sign = rn < 0 ? '−' : '';
      const absN = Math.abs(rn);
      const coeff = absN === 1 ? '' : String(absN);
      return rd === 1 ? `${sign}${coeff}π` : `${sign}${coeff}π/${rd}`;
    }
  }
  return null;
}

/**
 * Formats a coordinate value concisely, preferring reduced π fractions when appropriate.
 */
export function formatSmartCoord(val: number, preferPi = false, decimals = 3): string {
  if (!Number.isFinite(val)) return '—';
  const clean = Math.abs(val) < 1e-10 ? 0 : val;
  if (clean === 0) return '0';
  if (preferPi) {
    const piStr = formatExactPiMultiple(clean, 1e-5);
    if (piStr) return piStr;
  }
  const rounded = Number(clean.toFixed(decimals));
  if (rounded === 0) return '0';
  return String(rounded).replace('-', '−');
}
