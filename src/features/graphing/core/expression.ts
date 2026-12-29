import { ASTNode } from '../../../engine/types';

export type StudioCurveKind = 'explicit_y' | 'explicit_x' | 'polar' | 'implicit' | 'inequality';
export type InequalityOp = '<' | '<=' | '>' | '>=';

export type StudioAst =
  | { type: 'num'; v: number }
  | { type: 'const'; name: 'pi' | 'e' }
  | { type: 'var'; name: 'x' | 'y' | 'theta' }
  | { type: 'neg'; arg: StudioAst }
  | { type: 'fn'; fn: string; arg: StudioAst }
  | { type: 'nthroot'; n: number; arg: StudioAst }
  | { type: 'bin'; op: '+' | '-' | '*' | '/' | '^'; l: StudioAst; r: StudioAst };

export interface ParsedStudioExpr {
  ok: boolean;
  kind?: StudioCurveKind;
  ineqOp?: InequalityOp;
  ast?: StudioAst;
  lhsAst?: StudioAst;
  rhsAst?: StudioAst;
  error?: string;
}

const STUDIO_FUNCS = new Set([
  'sin', 'cos', 'tan', 'tg', 'cot', 'cotg', 'ctg', 'sec', 'csc', 'cosec',
  'asin', 'arcsin', 'acos', 'arccos', 'atan', 'arctan', 'arctg', 'acot', 'arccot', 'arcctg',
  'sinh', 'cosh', 'tanh', 'coth', 'sech', 'csch', 'arsinh', 'asinh', 'arcosh', 'acosh', 'artanh', 'atanh',
  'ln', 'log', 'log10', 'lg', 'log2', 'exp', 'sqrt', 'cbrt', 'abs',
]);

function realPow(base: number, exp: number): number {
  if (!Number.isFinite(base) || !Number.isFinite(exp)) return NaN;
  if (base >= 0) {
    if (base === 0 && exp <= 0) return exp === 0 ? 1 : NaN;
    return Math.pow(base, exp);
  }
  if (Number.isInteger(exp)) return Math.pow(base, exp);
  // Support odd-denominator rationals like 1/3, 2/3, -1/3
  for (let q = 3; q <= 15; q += 2) {
    const p = Math.round(exp * q);
    if (Math.abs(exp - p / q) < 1e-12) {
      const mag = Math.pow(-base, p / q);
      return Math.abs(p) % 2 === 1 ? -mag : mag;
    }
  }
  return NaN;
}

function evalStudioFn(fn: string, a: number): number {
  if (!Number.isFinite(a)) return NaN;
  switch (fn) {
    case 'sin': return Math.sin(a);
    case 'cos': return Math.cos(a);
    case 'tan': case 'tg': return Math.abs(Math.cos(a)) < 1e-12 ? NaN : Math.tan(a);
    case 'cot': case 'cotg': case 'ctg': return Math.abs(Math.sin(a)) < 1e-12 ? NaN : Math.cos(a) / Math.sin(a);
    case 'sec': return Math.abs(Math.cos(a)) < 1e-12 ? NaN : 1 / Math.cos(a);
    case 'csc': case 'cosec': return Math.abs(Math.sin(a)) < 1e-12 ? NaN : 1 / Math.sin(a);
    case 'asin': case 'arcsin': return a < -1 || a > 1 ? NaN : Math.asin(a);
    case 'acos': case 'arccos': return a < -1 || a > 1 ? NaN : Math.acos(a);
    case 'atan': case 'arctan': case 'arctg': return Math.atan(a);
    case 'acot': case 'arccot': case 'arcctg': return a === 0 ? Math.PI / 2 : Math.atan(1 / a) + (a < 0 ? Math.PI : 0);
    case 'sinh': return Math.sinh(a);
    case 'cosh': return Math.cosh(a);
    case 'tanh': return Math.tanh(a);
    case 'coth': return Math.abs(a) < 1e-12 ? NaN : 1 / Math.tanh(a);
    case 'sech': return 1 / Math.cosh(a);
    case 'csch': return Math.abs(a) < 1e-12 ? NaN : 1 / Math.sinh(a);
    case 'arsinh': case 'asinh': return Math.asinh(a);
    case 'arcosh': case 'acosh': return a < 1 ? NaN : Math.acosh(a);
    case 'artanh': case 'atanh': return a <= -1 || a >= 1 ? NaN : Math.atanh(a);
    case 'ln': return a <= 0 ? NaN : Math.log(a);
    case 'log': case 'log10': case 'lg': return a <= 0 ? NaN : Math.log10(a);
    case 'log2': return a <= 0 ? NaN : Math.log2(a);
    case 'exp': return Math.exp(a);
    case 'sqrt': return a < 0 ? NaN : Math.sqrt(a);
    case 'cbrt': return Math.cbrt(a);
    case 'abs': return Math.abs(a);
    default: return NaN;
  }
}

export function compileEngineAstFloat64(node: ASTNode): (x: number) => number {
  switch (node.type) {
    case 'number': { const v = node.value; return () => v; }
    case 'constant': { const v = node.name === 'pi' ? Math.PI : Math.E; return () => v; }
    case 'variable': return (x) => x;
    case 'unary': {
      const argFn = compileEngineAstFloat64(node.arg);
      if (node.fn === 'neg') return (x) => -argFn(x);
      const fnName = node.fn;
      return (x) => evalStudioFn(fnName, argFn(x));
    }
    case 'nthroot': {
      const argFn = compileEngineAstFloat64(node.arg);
      const n = node.n;
      return (x) => {
        const v = argFn(x);
        if (!Number.isFinite(v)) return NaN;
        if (n % 2 === 0 && v < 0) return NaN;
        return v < 0 ? -Math.pow(-v, 1 / n) : Math.pow(v, 1 / n);
      };
    }
    case 'binary': {
      const lFn = compileEngineAstFloat64(node.left);
      const rFn = compileEngineAstFloat64(node.right);
      switch (node.op) {
        case '+': return (x) => lFn(x) + rFn(x);
        case '-': return (x) => lFn(x) - rFn(x);
        case '*': return (x) => lFn(x) * rFn(x);
        case '/': return (x) => { const r = rFn(x); return r === 0 ? NaN : lFn(x) / r; };
        case '^': return (x) => realPow(lFn(x), rFn(x));
      }
    }
  }
}

export function evalStudioAst(ast: StudioAst, x: number, y = 0, theta = 0): number {
  switch (ast.type) {
    case 'num': return ast.v;
    case 'const': return ast.name === 'pi' ? Math.PI : Math.E;
    case 'var': return ast.name === 'x' ? x : ast.name === 'y' ? y : theta;
    case 'neg': return -evalStudioAst(ast.arg, x, y, theta);
    case 'fn': return evalStudioFn(ast.fn, evalStudioAst(ast.arg, x, y, theta));
    case 'nthroot': {
      const v = evalStudioAst(ast.arg, x, y, theta);
      if (!Number.isFinite(v) || (ast.n % 2 === 0 && v < 0)) return NaN;
      return v < 0 ? -Math.pow(-v, 1 / ast.n) : Math.pow(v, 1 / ast.n);
    }
    case 'bin': {
      const l = evalStudioAst(ast.l, x, y, theta);
      const r = evalStudioAst(ast.r, x, y, theta);
      switch (ast.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r === 0 ? NaN : l / r;
        case '^': return realPow(l, r);
      }
    }
  }
}

interface STok { t: 'num' | 'id' | 'op' | 'lp' | 'rp' | 'pipe' | 'comma'; v: string }

function normalizeStudioText(raw: string): string {
  return raw
    .trim()
    .replace(/√/g, 'sqrt')
    .replace(/π/g, 'pi')
    .replace(/θ/g, 'theta')
    .replace(/[−–—]/g, '-')
    .replace(/[·×⋅]/g, '*')
    .replace(/÷/g, '/')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (seq) => {
      const map: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
      return `^(${seq.split('').map((c) => map[c] ?? c).join('')})`;
    });
}

function parseSingleStudioExpr(input: string): { ok: boolean; ast?: StudioAst; vars: Set<string>; error?: string } {
  const s = normalizeStudioText(input);
  if (!s) return { ok: false, vars: new Set(), error: 'Empty expression' };

  const rawToks: STok[] = [];
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(s[i + 1] ?? ''))) {
      const st = i++;
      while (i < s.length && /[\d.]/.test(s[i])) i++;
      rawToks.push({ t: 'num', v: s.slice(st, i) });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const st = i++;
      while (i < s.length && /[a-zA-Z0-9_]/.test(s[i])) i++;
      const id = s.slice(st, i);
      const low = id.toLowerCase();
      if (low !== 'pi' && low !== 'e' && low !== 'theta' && !STUDIO_FUNCS.has(low) && low !== 'nthroot' && id.length === 2 && /^[xy]{2}$/i.test(id)) {
        rawToks.push({ t: 'id', v: id[0] }, { t: 'id', v: id[1] });
      } else {
        rawToks.push({ t: 'id', v: id });
      }
      continue;
    }
    if ('+-*/^'.includes(ch)) { rawToks.push({ t: 'op', v: ch }); i++; continue; }
    if ('([{'.includes(ch)) { rawToks.push({ t: 'lp', v: '(' }); i++; continue; }
    if (')]}'.includes(ch)) { rawToks.push({ t: 'rp', v: ')' }); i++; continue; }
    if (ch === '|') { rawToks.push({ t: 'pipe', v: '|' }); i++; continue; }
    if (ch === ',') { rawToks.push({ t: 'comma', v: ',' }); i++; continue; }
    return { ok: false, vars: new Set(), error: `Invalid character '${ch}'` };
  }

  // Convert |...| to abs(...)
  const piped: STok[] = [];
  let depth = 0;
  for (const tok of rawToks) {
    if (tok.t !== 'pipe') { piped.push(tok); continue; }
    const prev = piped[piped.length - 1];
    const prevEnd = prev && (prev.t === 'num' || prev.t === 'id' || prev.t === 'rp');
    if (depth > 0 && prevEnd) { piped.push({ t: 'rp', v: ')' }); depth--; }
    else { piped.push({ t: 'id', v: 'abs' }, { t: 'lp', v: '(' }); depth++; }
  }
  if (depth !== 0) return { ok: false, vars: new Set(), error: 'Unbalanced |...|' };

  // Insert implicit *
  const toks: STok[] = [];
  for (let i = 0; i < piped.length; i++) {
    const c = piped[i];
    if (i > 0) {
      const p = piped[i - 1];
      const pIsFn = p.t === 'id' && (STUDIO_FUNCS.has(p.v.toLowerCase()) || p.v.toLowerCase() === 'nthroot');
      const pEnd = p.t === 'num' || p.t === 'rp' || (p.t === 'id' && !pIsFn);
      const cStart = c.t === 'num' || c.t === 'lp' || c.t === 'id';
      if (pEnd && cStart) toks.push({ t: 'op', v: '*' });
    }
    toks.push(c);
  }

  let pos = 0;
  const vars = new Set<string>();
  const peek = () => toks[pos];
  const next = () => toks[pos++];

  function parseAdd(): StudioAst {
    let n = parseMul();
    while (peek()?.t === 'op' && (peek()!.v === '+' || peek()!.v === '-')) {
      const op = next().v as '+' | '-';
      n = { type: 'bin', op, l: n, r: parseMul() };
    }
    return n;
  }
  function parseMul(): StudioAst {
    let n = parseUnary();
    while (peek()?.t === 'op' && (peek()!.v === '*' || peek()!.v === '/')) {
      const op = next().v as '*' | '/';
      n = { type: 'bin', op, l: n, r: parseUnary() };
    }
    return n;
  }
  function parseUnary(): StudioAst {
    if (peek()?.t === 'op' && peek()!.v === '-') { next(); return { type: 'neg', arg: parseUnary() }; }
    if (peek()?.t === 'op' && peek()!.v === '+') { next(); return parseUnary(); }
    return parsePow();
  }
  function parsePow(): StudioAst {
    const base = parsePrim();
    if (peek()?.t === 'op' && peek()!.v === '^') {
      next();
      return { type: 'bin', op: '^', l: base, r: parseUnary() };
    }
    return base;
  }
  function parsePrim(): StudioAst {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');
    if (t.t === 'num') {
      next();
      const v = Number(t.v);
      if (!Number.isFinite(v)) throw new Error('Invalid number');
      return { type: 'num', v };
    }
    if (t.t === 'lp') {
      next();
      const inner = parseAdd();
      if (peek()?.t !== 'rp') throw new Error('Missing )');
      next();
      return inner;
    }
    if (t.t === 'id') {
      next();
      const low = t.v.toLowerCase();
      if (low === 'pi') return { type: 'const', name: 'pi' };
      if (low === 'e') return { type: 'const', name: 'e' };
      if (low === 'nthroot') {
        if (next()?.t !== 'lp') throw new Error('nthroot(...) expected');
        const nAst = parseAdd();
        if (next()?.t !== 'comma') throw new Error('nthroot(n, expr) expected');
        const arg = parseAdd();
        if (next()?.t !== 'rp') throw new Error('Missing )');
        if (nAst.type !== 'num' || !Number.isInteger(nAst.v) || nAst.v < 2) throw new Error('Invalid root index');
        return { type: 'nthroot', n: nAst.v, arg };
      }
      if (STUDIO_FUNCS.has(low)) {
        let powExp: StudioAst | null = null;
        if (peek()?.t === 'op' && peek()!.v === '^') { next(); powExp = parseUnary(); }
        if (next()?.t !== 'lp') throw new Error(`${t.v}(...) expected`);
        const arg = parseAdd();
        if (next()?.t !== 'rp') throw new Error('Missing )');
        const fnNode: StudioAst = { type: 'fn', fn: low, arg };
        return powExp ? { type: 'bin', op: '^', l: fnNode, r: powExp } : fnNode;
      }
      if (low === 'x' || low === 'y' || low === 'theta') {
        vars.add(low);
        return { type: 'var', name: low };
      }
      throw new Error(`Unsupported symbol '${t.v}'`);
    }
    throw new Error(`Unexpected token '${t.v}'`);
  }

  try {
    const ast = parseAdd();
    if (pos < toks.length) return { ok: false, vars, error: `Unexpected '${toks[pos].v}'` };
    return { ok: true, ast, vars };
  } catch (err) {
    return { ok: false, vars, error: err instanceof Error ? err.message : 'Syntax error' };
  }
}

const STUDIO_ALL_TRIG_FNS = new Set([
  'sin', 'cos', 'tan', 'tg', 'cot', 'cotg', 'ctg', 'sec', 'csc', 'cosec',
  'asin', 'arcsin', 'acos', 'arccos', 'atan', 'arctan', 'arctg', 'acot', 'arccot', 'arcctg',
]);

/**
 * Strictly AST-based check for whether a StudioAst contains ANY trigonometric or
 * inverse trigonometric function at any depth.
 */
export function studioAstContainsTrig(node: StudioAst | null | undefined): boolean {
  if (!node) return false;
  switch (node.type) {
    case 'num':
    case 'const':
    case 'var':
      return false;
    case 'neg':
    case 'nthroot':
      return studioAstContainsTrig(node.arg);
    case 'fn':
      if (STUDIO_ALL_TRIG_FNS.has(node.fn.toLowerCase())) return true;
      return studioAstContainsTrig(node.arg);
    case 'bin':
      return studioAstContainsTrig(node.l) || studioAstContainsTrig(node.r);
  }
}

function astContainsVar(node: StudioAst, target: 'x' | 'y' | 'theta'): boolean {
  switch (node.type) {
    case 'num':
    case 'const':
      return false;
    case 'var':
      return node.name === target;
    case 'neg':
    case 'fn':
    case 'nthroot':
      return astContainsVar(node.arg, target);
    case 'bin':
      return astContainsVar(node.l, target) || astContainsVar(node.r, target);
  }
}

function isZeroNum(node: StudioAst): boolean {
  return node.type === 'num' && node.v === 0;
}

function isOneNum(node: StudioAst): boolean {
  return node.type === 'num' && node.v === 1;
}

function makeNeg(a: StudioAst): StudioAst {
  if (isZeroNum(a)) return { type: 'num', v: 0 };
  if (a.type === 'neg') return a.arg;
  if (a.type === 'num') return { type: 'num', v: -a.v };
  return { type: 'neg', arg: a };
}

function makeAdd(l: StudioAst, r: StudioAst): StudioAst {
  if (isZeroNum(l)) return r;
  if (isZeroNum(r)) return l;
  if (l.type === 'num' && r.type === 'num') return { type: 'num', v: l.v + r.v };
  return { type: 'bin', op: '+', l, r };
}

function makeSub(l: StudioAst, r: StudioAst): StudioAst {
  if (isZeroNum(r)) return l;
  if (isZeroNum(l)) return makeNeg(r);
  if (l.type === 'num' && r.type === 'num') return { type: 'num', v: l.v - r.v };
  return { type: 'bin', op: '-', l, r };
}

function makeMul(l: StudioAst, r: StudioAst): StudioAst {
  if (isZeroNum(l) || isZeroNum(r)) return { type: 'num', v: 0 };
  if (isOneNum(l)) return r;
  if (isOneNum(r)) return l;
  if (l.type === 'num' && r.type === 'num') return { type: 'num', v: l.v * r.v };
  return { type: 'bin', op: '*', l, r };
}

function makeDiv(l: StudioAst, r: StudioAst): StudioAst {
  if (isZeroNum(l)) return { type: 'num', v: 0 };
  if (isOneNum(r)) return l;
  if (r.type === 'num' && r.v === -1) return makeNeg(l);
  if (l.type === 'num' && r.type === 'num' && r.v !== 0) return { type: 'num', v: l.v / r.v };
  return { type: 'bin', op: '/', l, r };
}

/**
 * Extracts linear form a(x)*y + b(x) when an AST is strictly affine in y.
 * Returns null if y appears nonlinearly (e.g. y^2, sin(y), x*y^2).
 */
function extractLinearY(node: StudioAst): { a: StudioAst; b: StudioAst } | null {
  if (!astContainsVar(node, 'y')) {
    return { a: { type: 'num', v: 0 }, b: node };
  }
  switch (node.type) {
    case 'var':
      return node.name === 'y' ? { a: { type: 'num', v: 1 }, b: { type: 'num', v: 0 } } : { a: { type: 'num', v: 0 }, b: node };
    case 'neg': {
      const inner = extractLinearY(node.arg);
      if (!inner) return null;
      return { a: makeNeg(inner.a), b: makeNeg(inner.b) };
    }
    case 'bin': {
      if (node.op === '+') {
        const l = extractLinearY(node.l);
        const r = extractLinearY(node.r);
        if (!l || !r) return null;
        return { a: makeAdd(l.a, r.a), b: makeAdd(l.b, r.b) };
      }
      if (node.op === '-') {
        const l = extractLinearY(node.l);
        const r = extractLinearY(node.r);
        if (!l || !r) return null;
        return { a: makeSub(l.a, r.a), b: makeSub(l.b, r.b) };
      }
      if (node.op === '*') {
        const lHasY = astContainsVar(node.l, 'y');
        const rHasY = astContainsVar(node.r, 'y');
        if (lHasY && rHasY) return null;
        if (!lHasY) {
          const r = extractLinearY(node.r);
          if (!r) return null;
          return { a: makeMul(node.l, r.a), b: makeMul(node.l, r.b) };
        }
        const l = extractLinearY(node.l);
        if (!l) return null;
        return { a: makeMul(l.a, node.r), b: makeMul(l.b, node.r) };
      }
      if (node.op === '/') {
        if (astContainsVar(node.r, 'y')) return null;
        const l = extractLinearY(node.l);
        if (!l) return null;
        return { a: makeDiv(l.a, node.r), b: makeDiv(l.b, node.r) };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Safely converts F(x, y) = 0 into explicit y = f(x) when F is linear in y
 * and either the coefficient a(x) is a nonzero constant or the term b(x)
 * is a nonzero constant (so no vertical component a(x)=0, b(x)=0 is lost).
 */
function trySolveExplicitY(fAst: StudioAst): StudioAst | null {
  if (!astContainsVar(fAst, 'y') || astContainsVar(fAst, 'theta')) return null;
  const lin = extractLinearY(fAst);
  if (!lin || isZeroNum(lin.a)) return null;

  const aHasX = astContainsVar(lin.a, 'x');
  const bHasX = astContainsVar(lin.b, 'x');
  if (!aHasX) {
    const aVal = evalStudioAst(lin.a, 0, 0, 0);
    if (!Number.isFinite(aVal) || Math.abs(aVal) < 1e-12) return null;
    return makeDiv(makeNeg(lin.b), lin.a);
  }
  if (!bHasX) {
    const bVal = evalStudioAst(lin.b, 0, 0, 0);
    if (!Number.isFinite(bVal) || Math.abs(bVal) < 1e-12) return null;
    return makeDiv(makeNeg(lin.b), lin.a);
  }
  return null;
}

export function parseStudioEntry(rawInput: string): ParsedStudioExpr {
  const s = normalizeStudioText(rawInput);
  if (!s) return { ok: false, error: 'Empty input' };

  const ineqMatch = /^(.*?)(<=|>=|<|>)(.*)$/.exec(s);
  if (ineqMatch) {
    const op = ineqMatch[2] as InequalityOp;
    const lhs = parseSingleStudioExpr(ineqMatch[1]);
    const rhs = parseSingleStudioExpr(ineqMatch[3]);
    if (!lhs.ok || !lhs.ast || !rhs.ok || !rhs.ast) {
      return { ok: false, error: lhs.error || rhs.error || 'Invalid inequality' };
    }
    return {
      ok: true,
      kind: 'inequality',
      ineqOp: op,
      ast: { type: 'bin', op: '-', l: lhs.ast, r: rhs.ast },
      lhsAst: lhs.ast,
      rhsAst: rhs.ast,
    };
  }

  const eqIdx = s.indexOf('=');
  if (eqIdx >= 0) {
    const leftRaw = s.slice(0, eqIdx).trim();
    const rightRaw = s.slice(eqIdx + 1).trim();
    const leftLow = leftRaw.toLowerCase();

    if (leftLow === 'y' || leftLow === 'f(x)') {
      const r = parseSingleStudioExpr(rightRaw);
      if (!r.ok || !r.ast) return { ok: false, error: r.error };
      if (r.vars.has('y') || r.vars.has('theta')) return { ok: false, error: 'Explicit y=f(x) only uses variable x' };
      return { ok: true, kind: 'explicit_y', ast: r.ast };
    }
    if (leftLow === 'x' || leftLow === 'g(y)') {
      const r = parseSingleStudioExpr(rightRaw);
      if (!r.ok || !r.ast) return { ok: false, error: r.error };
      if (r.vars.has('x') || r.vars.has('theta')) return { ok: false, error: 'Explicit x=g(y) only uses variable y' };
      return { ok: true, kind: 'explicit_x', ast: r.ast };
    }
    if (leftLow === 'r' || leftLow === 'r(theta)') {
      const r = parseSingleStudioExpr(rightRaw);
      if (!r.ok || !r.ast) return { ok: false, error: r.error };
      if (r.vars.has('x') || r.vars.has('y')) return { ok: false, error: 'Polar r=f(θ) only uses θ/theta' };
      return { ok: true, kind: 'polar', ast: r.ast };
    }

    const lhs = parseSingleStudioExpr(leftRaw);
    const rhs = parseSingleStudioExpr(rightRaw);
    if (!lhs.ok || !lhs.ast || !rhs.ok || !rhs.ast) {
      return { ok: false, error: lhs.error || rhs.error || 'Invalid equation' };
    }
    const diffAst: StudioAst = { type: 'bin', op: '-', l: lhs.ast, r: rhs.ast };
    const solvedY = trySolveExplicitY(diffAst);
    if (solvedY) {
      return { ok: true, kind: 'explicit_y', ast: solvedY };
    }
    return {
      ok: true,
      kind: 'implicit',
      ast: diffAst,
    };
  }

  const single = parseSingleStudioExpr(s);
  if (!single.ok || !single.ast) return { ok: false, error: single.error };
  if (single.vars.has('y')) {
    const solvedY = trySolveExplicitY(single.ast);
    if (solvedY) {
      return { ok: true, kind: 'explicit_y', ast: solvedY };
    }
    return { ok: true, kind: 'implicit', ast: single.ast };
  }
  return { ok: true, kind: 'explicit_y', ast: single.ast };
}
