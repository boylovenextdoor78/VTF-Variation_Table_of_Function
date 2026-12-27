import { evalAstDecimal, getDecimalClass } from './m5_numerical';
import { analyzeFunctionVTFs } from './m7_to_m12_analysis';
import { MathematicalDataModel, SpecialPoint, VTFsLocale } from './types';

// ============================================================
// PHẦN 1: MÔ HÌNH DỮ LIỆU ĐẦU VÀO & ĐẦU RA (STRICT SCHEMA)
// ============================================================

export type NumOrInf = number | '+Inf' | '-Inf';
export type Bracket = '[' | '(' | ']' | ')' | 'none';

export type IntersectionMode =
  | 'direct_m' // f(x) = m
  | 'param_expr_gm' // f(x) = g(m)
  | 'abs_outer_f' // |f(x)| = m hoặc |f(x)| = g(m)
  | 'abs_inner_x' // f(|x|) = m hoặc f(|x|) = g(m)
  | 'composite_u_x'; // f(u(x)) = m (ghép trục qua biến trung gian t = u(x))

export interface MonotonicSegment {
  id: string;
  xStart: NumOrInf;
  xEnd: NumOrInf;
  xStartBracket: Bracket;
  xEndBracket: Bracket;
  yStart: NumOrInf;
  yEnd: NumOrInf;
  canHitStartAsRoot: boolean;
  canHitEndAsRoot: boolean;
  inDomain: boolean;
  yStartLabel?: string;
  yEndLabel?: string;
  xStartLabel?: string;
  xEndLabel?: string;
}

export interface CompositeMappingRule {
  xStart: NumOrInf;
  xEnd: NumOrInf;
  xStartBracket: Bracket;
  xEndBracket: Bracket;
  inDomain: boolean;
  tStart: NumOrInf;
  tEnd: NumOrInf;
  tStartBracket: Bracket;
  tEndBracket: Bracket;
  canHitTStartAsRoot: boolean;
  canHitTEndAsRoot: boolean;
}

export interface IntersectionHit {
  segmentId: string;
  cutY: number;
  xApprox: NumOrInf;
  visualXRatio: number;
  isTangent: boolean;
  isBoundaryHit: boolean;
  note: string;
}

export interface IntersectionEvaluation {
  mode: IntersectionMode;
  mValue: number;
  cutLevel: number;
  rootCount: number | 'Inf';
  hits: IntersectionHit[];
  degenerateInfiniteSegments: string[];
  explanation: string;
}

export interface SummaryIntervalCase {
  id: string;
  label: string;
  type: 'interval' | 'point';
  minBound: NumOrInf;
  maxBound: NumOrInf;
  sampleM: number;
  sampleCutLevel: number;
  rootCount: number | 'Inf';
  summaryText: string;
  displayValue?: string;
}

// ============================================================
// NUMERIC / BOUND COMPARISON HELPERS
// ============================================================

const EPS_Y = 1e-9;
const EPS_FLAT = 1e-12;

export function compareNumOrInf(a: NumOrInf, b: NumOrInf): number {
  if (a === b) return 0;
  if (a === '-Inf' || b === '+Inf') return -1;
  if (a === '+Inf' || b === '-Inf') return 1;
  if (Math.abs((a as number) - (b as number)) < 1e-12) return 0;
  return (a as number) < (b as number) ? -1 : 1;
}

function negNumOrInf(v: NumOrInf): NumOrInf {
  if (v === '+Inf') return '-Inf';
  if (v === '-Inf') return '+Inf';
  return v === 0 ? 0 : -v;
}

function flipBracket(b: Bracket): Bracket {
  if (b === '[') return ']';
  if (b === ']') return '[';
  if (b === '(') return ')';
  if (b === ')') return '(';
  return 'none';
}

export function formatNumCompact(v: NumOrInf, locale: VTFsLocale = 'vi'): string {
  if (v === '+Inf') return '+∞';
  if (v === '-Inf') return '−∞';
  const n = Math.abs(v) < 1e-12 ? 0 : v;
  const rounded = Math.round(n * 1e6) / 1e6;
  const s = Number.isInteger(rounded) ? rounded.toString() : Number(rounded.toFixed(4)).toString();
  return locale === 'vi' || locale === 'en' ? s.replace(/-/g, '−') : s;
}

function formatIntervalPair(
  lVal: NumOrInf,
  rVal: NumOrInf,
  lIncl: boolean,
  rIncl: boolean,
  locale: VTFsLocale,
  lLabelOverride?: string,
  rLabelOverride?: string
): string {
  const lStr = lLabelOverride ?? formatNumCompact(lVal, locale);
  const rStr = rLabelOverride ?? formatNumCompact(rVal, locale);
  if (locale === 'en') {
    return `${lIncl ? '[' : ']'}${lStr}, ${rStr}${rIncl ? ']' : '['}`;
  }
  return `${lIncl ? '[' : '('}${lStr}; ${rStr}${rIncl ? ']' : ')'}`;
}

// ============================================================
// SAFE RECURSIVE-DESCENT EXPRESSION PARSER FOR g(m) (NO eval!)
// ============================================================

type GExprNode =
  | { type: 'num'; val: number }
  | { type: 'var' }
  | { type: 'neg'; arg: GExprNode }
  | { type: 'fn'; name: string; arg: GExprNode }
  | { type: 'bin'; op: '+' | '-' | '*' | '/' | '^'; left: GExprNode; right: GExprNode };

interface GToken {
  type: 'num' | 'ident' | 'op' | 'lparen' | 'rparen' | 'pipe';
  val: string;
}

const G_ALLOWED_FUNCS = new Set([
  'sin',
  'cos',
  'tan',
  'tg',
  'cot',
  'cotg',
  'ctg',
  'asin',
  'arcsin',
  'acos',
  'arccos',
  'atan',
  'arctan',
  'sqrt',
  'cbrt',
  'abs',
  'exp',
  'ln',
  'log',
  'log10',
  'lg',
  'log2',
]);

function tokenizeParamExpr(input: string): GToken[] {
  const s = input
    .trim()
    .replace(/^\s*(?:g\s*\(\s*m\s*\)|y)\s*=\s*/i, '')
    .replace(/√/g, 'sqrt')
    .replace(/π/g, 'pi')
    .replace(/[−–—]/g, '-')
    .replace(/[·×⋅]/g, '*')
    .replace(/÷/g, '/');

  const raw: GToken[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < s.length && /\d/.test(s[i + 1]))) {
      const start = i;
      i++;
      while (i < s.length && /[\d.]/.test(s[i])) i++;
      raw.push({ type: 'num', val: s.slice(start, i) });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < s.length && /[a-zA-Z0-9_]/.test(s[i])) i++;
      const word = s.slice(start, i).toLowerCase();
      if (word !== 'm' && word !== 'pi' && word !== 'e' && !G_ALLOWED_FUNCS.has(word)) {
        // Check implicit prefix like 2m or msin(m)
        const mFn = /^m(sin|cos|tan|cot|asin|acos|atan|sqrt|cbrt|abs|exp|ln|log|log10|log2)$/i.exec(word);
        if (mFn) {
          raw.push({ type: 'ident', val: 'm' });
          raw.push({ type: 'ident', val: mFn[1] });
          continue;
        }
        throw new Error(`Unsupported symbol in g(m): ${word}`);
      }
      raw.push({ type: 'ident', val: word });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', val: ch });
      i++;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      raw.push({ type: 'lparen', val: '(' });
      i++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      raw.push({ type: 'rparen', val: ')' });
      i++;
      continue;
    }
    if (ch === '|') {
      raw.push({ type: 'pipe', val: '|' });
      i++;
      continue;
    }
    throw new Error(`Invalid character in g(m): ${ch}`);
  }

  // Convert |...| to abs(...)
  const piped: GToken[] = [];
  let pipeDepth = 0;
  for (const tok of raw) {
    if (tok.type === 'pipe') {
      const prev = piped[piped.length - 1];
      const opensAbs =
        !prev ||
        prev.type === 'op' ||
        prev.type === 'lparen' ||
        (prev.type === 'ident' && G_ALLOWED_FUNCS.has(prev.val));
      if (opensAbs || pipeDepth === 0) {
        piped.push({ type: 'ident', val: 'abs' });
        piped.push({ type: 'lparen', val: '(' });
        pipeDepth++;
      } else {
        piped.push({ type: 'rparen', val: ')' });
        pipeDepth--;
      }
    } else {
      piped.push(tok);
    }
  }
  if (pipeDepth !== 0) throw new Error('Unbalanced |...| in g(m)');

  // Insert implicit multiplication
  const out: GToken[] = [];
  const canEnd = (t: GToken) =>
    t.type === 'num' || t.type === 'rparen' || (t.type === 'ident' && !G_ALLOWED_FUNCS.has(t.val));
  const canStart = (t: GToken) => t.type === 'num' || t.type === 'lparen' || t.type === 'ident';

  for (const tok of piped) {
    const prev = out[out.length - 1];
    if (prev && canEnd(prev) && canStart(tok)) {
      out.push({ type: 'op', val: '*' });
    }
    out.push(tok);
  }
  return out;
}

export function compileParametricExpression(expr: string): {
  ok: boolean;
  fn?: (m: number) => number;
  error?: string;
} {
  if (!expr.trim()) return { ok: false, error: 'Empty expression' };
  try {
    const tokens = tokenizeParamExpr(expr);
    if (tokens.length === 0) return { ok: false, error: 'Empty expression' };
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];

    const parseAddSub = (): GExprNode => {
      let left = parseMulDiv();
      while (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
        const op = next().val as '+' | '-';
        left = { type: 'bin', op, left, right: parseMulDiv() };
      }
      return left;
    };

    const parseMulDiv = (): GExprNode => {
      let left = parseUnary();
      while (peek()?.type === 'op' && (peek()!.val === '*' || peek()!.val === '/')) {
        const op = next().val as '*' | '/';
        left = { type: 'bin', op, left, right: parseUnary() };
      }
      return left;
    };

    const parseUnary = (): GExprNode => {
      if (peek()?.type === 'op' && peek()!.val === '-') {
        next();
        return { type: 'neg', arg: parseUnary() };
      }
      if (peek()?.type === 'op' && peek()!.val === '+') {
        next();
        return parseUnary();
      }
      return parsePow();
    };

    const parsePow = (): GExprNode => {
      const base = parsePrimary();
      if (peek()?.type === 'op' && peek()!.val === '^') {
        next();
        return { type: 'bin', op: '^', left: base, right: parseUnary() };
      }
      return base;
    };

    const parsePrimary = (): GExprNode => {
      const t = next();
      if (!t) throw new Error('Unexpected end of expression');
      if (t.type === 'num') {
        const v = Number(t.val);
        if (!Number.isFinite(v)) throw new Error(`Invalid number: ${t.val}`);
        return { type: 'num', val: v };
      }
      if (t.type === 'lparen') {
        const inner = parseAddSub();
        if (peek()?.type !== 'rparen') throw new Error('Missing closing parenthesis )');
        next();
        return inner;
      }
      if (t.type === 'ident') {
        if (t.val === 'm') return { type: 'var' };
        if (t.val === 'pi') return { type: 'num', val: Math.PI };
        if (t.val === 'e') return { type: 'num', val: Math.E };
        if (G_ALLOWED_FUNCS.has(t.val)) {
          if (peek()?.type === 'lparen') {
            next();
            const arg = parseAddSub();
            if (peek()?.type !== 'rparen') throw new Error(`Missing ) after ${t.val}`);
            next();
            return { type: 'fn', name: t.val, arg };
          }
          const arg = parsePrimary();
          return { type: 'fn', name: t.val, arg };
        }
      }
      throw new Error(`Unexpected token: ${t.val}`);
    };

    const ast = parseAddSub();
    if (pos < tokens.length) {
      return { ok: false, error: `Unexpected token '${tokens[pos].val}'` };
    }

    const evalAst = (node: GExprNode, m: number): number => {
      switch (node.type) {
        case 'num':
          return node.val;
        case 'var':
          return m;
        case 'neg':
          return -evalAst(node.arg, m);
        case 'bin': {
          const l = evalAst(node.left, m);
          const r = evalAst(node.right, m);
          if (!Number.isFinite(l) || !Number.isFinite(r)) return NaN;
          if (node.op === '+') return l + r;
          if (node.op === '-') return l - r;
          if (node.op === '*') return l * r;
          if (node.op === '/') return Math.abs(r) < 1e-14 ? NaN : l / r;
          if (node.op === '^') {
            if (l < 0 && !Number.isInteger(r)) return NaN;
            return Math.pow(l, r);
          }
          return NaN;
        }
        case 'fn': {
          const a = evalAst(node.arg, m);
          if (!Number.isFinite(a)) return NaN;
          switch (node.name) {
            case 'sin':
              return Math.sin(a);
            case 'cos':
              return Math.cos(a);
            case 'tan':
            case 'tg': {
              const c = Math.cos(a);
              return Math.abs(c) < 1e-12 ? NaN : Math.tan(a);
            }
            case 'cot':
            case 'cotg':
            case 'ctg': {
              const sn = Math.sin(a);
              return Math.abs(sn) < 1e-12 ? NaN : Math.cos(a) / sn;
            }
            case 'asin':
            case 'arcsin':
              return a < -1 || a > 1 ? NaN : Math.asin(a);
            case 'acos':
            case 'arccos':
              return a < -1 || a > 1 ? NaN : Math.acos(a);
            case 'atan':
            case 'arctan':
              return Math.atan(a);
            case 'sqrt':
              return a < 0 ? NaN : Math.sqrt(a);
            case 'cbrt':
              return Math.cbrt(a);
            case 'abs':
              return Math.abs(a);
            case 'exp':
              return Math.exp(a);
            case 'ln':
            case 'log':
              return a <= 0 ? NaN : Math.log(a);
            case 'log10':
            case 'lg':
              return a <= 0 ? NaN : Math.log10(a);
            case 'log2':
              return a <= 0 ? NaN : Math.log2(a);
            default:
              return NaN;
          }
        }
      }
    };

    return {
      ok: true,
      fn: (m: number) => evalAst(ast, m),
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Invalid g(m) expression',
    };
  }
}

// ============================================================
// BRIDGE: MathematicalDataModel -> MonotonicSegment[]
// ============================================================

function specialPointYForSide(pt: SpecialPoint, side: 'left' | 'right'): NumOrInf {
  if (pt.isInfinity === 'neg') {
    const lim = pt.rightLimit;
    if (!lim) return '-Inf';
    if (lim.kind === 'pos_inf') return '+Inf';
    if (lim.kind === 'neg_inf') return '-Inf';
    return typeof lim.numeric === 'number' && Number.isFinite(lim.numeric) ? lim.numeric : '-Inf';
  }
  if (pt.isInfinity === 'pos') {
    const lim = pt.leftLimit;
    if (!lim) return '+Inf';
    if (lim.kind === 'pos_inf') return '+Inf';
    if (lim.kind === 'neg_inf') return '-Inf';
    return typeof lim.numeric === 'number' && Number.isFinite(lim.numeric) ? lim.numeric : '+Inf';
  }
  if (pt.inDomain && pt.fExists && pt.fValue && Number.isFinite(pt.fValue.numeric)) {
    return pt.fValue.numeric;
  }
  const lim = side === 'left' ? pt.leftLimit : pt.rightLimit;
  if (!lim) return '+Inf';
  if (lim.kind === 'pos_inf') return '+Inf';
  if (lim.kind === 'neg_inf') return '-Inf';
  if (typeof lim.numeric === 'number' && Number.isFinite(lim.numeric)) return lim.numeric;
  return '+Inf';
}

function pointCompactYLabel(pt: SpecialPoint, side: 'left' | 'right'): string | undefined {
  if (pt.isInfinity === 'neg') return pt.yRightAlias ?? pt.rightLimit?.displayUnicode;
  if (pt.isInfinity === 'pos') return pt.yLeftAlias ?? pt.leftLimit?.displayUnicode;
  if (pt.inDomain && pt.fExists) {
    if (pt.yAlias) return pt.yAlias;
    return pt.fValue?.exact?.unicode ?? pt.fValue?.decimalStr;
  }
  return side === 'left'
    ? (pt.yLeftAlias ?? pt.leftLimit?.displayUnicode)
    : (pt.yRightAlias ?? pt.rightLimit?.displayUnicode);
}

function pointCompactXLabel(pt: SpecialPoint): string {
  if (pt.isInfinity === 'neg') return '−∞';
  if (pt.isInfinity === 'pos') return '+∞';
  return pt.alias ?? pt.xExact?.unicode ?? pt.xDecimal;
}

export function extractMonotonicSegmentsFromModel(model: MathematicalDataModel): MonotonicSegment[] {
  const pts = model.criticalPoints;
  const ivs = model.intervals;
  if (pts.length === 0) return [];

  if (ivs.length === 0 && pts.length === 1) {
    const p = pts[0];
    if (p.inDomain && p.fExists && p.fValue) {
      const yVal = p.fValue.numeric;
      return [
        {
          id: 'seg_0',
          xStart: p.xNumeric,
          xEnd: p.xNumeric,
          xStartBracket: '[',
          xEndBracket: ']',
          yStart: yVal,
          yEnd: yVal,
          canHitStartAsRoot: true,
          canHitEndAsRoot: true,
          inDomain: true,
          xStartLabel: pointCompactXLabel(p),
          xEndLabel: pointCompactXLabel(p),
          yStartLabel: pointCompactYLabel(p, 'left'),
          yEndLabel: pointCompactYLabel(p, 'right'),
        },
      ];
    }
  }

  const segs: MonotonicSegment[] = [];
  for (let i = 0; i < ivs.length; i++) {
    const iv = ivs[i];
    const lp = pts[i];
    const rp = pts[i + 1];
    if (!lp || !rp) continue;

    const xStart: NumOrInf = lp.isInfinity === 'neg' ? '-Inf' : lp.isInfinity === 'pos' ? '+Inf' : lp.xNumeric;
    const xEnd: NumOrInf = rp.isInfinity === 'neg' ? '-Inf' : rp.isInfinity === 'pos' ? '+Inf' : rp.xNumeric;

    const xStartBracket: Bracket = lp.isInfinity ? 'none' : lp.inDomain ? '[' : '(';
    const xEndBracket: Bracket = rp.isInfinity ? 'none' : rp.inDomain ? ']' : ')';

    const yStart = iv.inDomain ? specialPointYForSide(lp, 'right') : 0;
    const yEnd = iv.inDomain ? specialPointYForSide(rp, 'left') : 0;

    const canHitStartAsRoot =
      iv.inDomain &&
      typeof yStart === 'number' &&
      !lp.isInfinity &&
      lp.inDomain &&
      lp.fExists &&
      xStartBracket === '[';

    const canHitEndAsRoot =
      iv.inDomain &&
      typeof yEnd === 'number' &&
      !rp.isInfinity &&
      rp.inDomain &&
      rp.fExists &&
      xEndBracket === ']';

    segs.push({
      id: iv.id || `seg_${i}`,
      xStart,
      xEnd,
      xStartBracket,
      xEndBracket,
      yStart,
      yEnd,
      canHitStartAsRoot,
      canHitEndAsRoot,
      inDomain: iv.inDomain,
      xStartLabel: pointCompactXLabel(lp),
      xEndLabel: pointCompactXLabel(rp),
      yStartLabel: iv.inDomain ? pointCompactYLabel(lp, 'right') : undefined,
      yEndLabel: iv.inDomain ? pointCompactYLabel(rp, 'left') : undefined,
    });
  }
  return segs;
}

export function evaluateExactFAtZero(model: MathematicalDataModel): NumOrInf | undefined {
  if (!model.ast) return undefined;
  try {
    const Cls = getDecimalClass(25);
    const res = evalAstDecimal(model.ast, new Cls(0), Cls);
    if (res.ok && res.value && res.value.isFinite()) {
      return res.value.toNumber();
    }
  } catch {
    // Ignore
  }
  return undefined;
}

// ============================================================
// PHẦN 2.3: TRANSFORM |f(x)| (abs_outer_f)
// ============================================================

function estimateZeroXOnCrossing(xA: NumOrInf, xB: NumOrInf, yA: NumOrInf, yB: NumOrInf): NumOrInf {
  if (typeof xA === 'number' && typeof xB === 'number' && typeof yA === 'number' && typeof yB === 'number') {
    const t = Math.abs(yA) / (Math.abs(yA) + Math.abs(yB));
    return xA + t * (xB - xA);
  }
  if (typeof xA === 'number' && xB === '+Inf') return xA + 1;
  if (xA === '-Inf' && typeof xB === 'number') return xB - 1;
  if (xA === '-Inf' && xB === '+Inf') return 0;
  return 0;
}

export function transformAbsOuter(segments: MonotonicSegment[], locale: VTFsLocale = 'vi'): MonotonicSegment[] {
  const out: MonotonicSegment[] = [];

  for (const seg of segments) {
    if (!seg.inDomain) {
      out.push({ ...seg });
      continue;
    }

    const yS = seg.yStart;
    const yE = seg.yEnd;

    const crossesZeroFinite = typeof yS === 'number' && typeof yE === 'number' && yS * yE < 0;
    const crossesZeroNegInfWithPos =
      (yS === '-Inf' && typeof yE === 'number' && yE > EPS_Y) ||
      (typeof yS === 'number' && yS > EPS_Y && yE === '-Inf');
    const crossesZeroPosInfWithNeg =
      (yS === '+Inf' && typeof yE === 'number' && yE < -EPS_Y) ||
      (typeof yS === 'number' && yS < -EPS_Y && yE === '+Inf');
    const crossesZeroMixedInf =
      (yS === '-Inf' && yE === '+Inf') || (yS === '+Inf' && yE === '-Inf');

    if (crossesZeroFinite || crossesZeroNegInfWithPos || crossesZeroPosInfWithNeg || crossesZeroMixedInf) {
      const xZero = estimateZeroXOnCrossing(seg.xStart, seg.xEnd, yS, yE);
      const xZeroLbl = formatNumCompact(xZero, locale);

      const newYS: NumOrInf = yS === '-Inf' ? '+Inf' : yS === '+Inf' ? '+Inf' : Math.abs(yS as number);
      const newYE: NumOrInf = yE === '-Inf' ? '+Inf' : yE === '+Inf' ? '+Inf' : Math.abs(yE as number);

      out.push({
        id: `${seg.id}_absL`,
        xStart: seg.xStart,
        xEnd: xZero,
        xStartBracket: seg.xStartBracket,
        xEndBracket: ']',
        yStart: newYS,
        yEnd: 0,
        canHitStartAsRoot: typeof yS === 'number' ? seg.canHitStartAsRoot : false,
        canHitEndAsRoot: true,
        inDomain: true,
        xStartLabel: seg.xStartLabel,
        xEndLabel: xZeroLbl,
        yStartLabel: typeof yS === 'number' ? formatNumCompact(newYS, locale) : '+∞',
        yEndLabel: '0',
      });

      out.push({
        id: `${seg.id}_absR`,
        xStart: xZero,
        xEnd: seg.xEnd,
        xStartBracket: '[',
        xEndBracket: seg.xEndBracket,
        yStart: 0,
        yEnd: newYE,
        canHitStartAsRoot: true,
        canHitEndAsRoot: typeof yE === 'number' ? seg.canHitEndAsRoot : false,
        inDomain: true,
        xStartLabel: xZeroLbl,
        xEndLabel: seg.xEndLabel,
        yStartLabel: '0',
        yEndLabel: typeof yE === 'number' ? formatNumCompact(newYE, locale) : '+∞',
      });
    } else {
      const newYS: NumOrInf = yS === '-Inf' ? '+Inf' : yS === '+Inf' ? '+Inf' : Math.abs(yS as number);
      const newYE: NumOrInf = yE === '-Inf' ? '+Inf' : yE === '+Inf' ? '+Inf' : Math.abs(yE as number);
      out.push({
        ...seg,
        id: `${seg.id}_abs`,
        yStart: newYS,
        yEnd: newYE,
        canHitStartAsRoot: typeof yS === 'number' ? seg.canHitStartAsRoot : false,
        canHitEndAsRoot: typeof yE === 'number' ? seg.canHitEndAsRoot : false,
        yStartLabel: newYS === '+Inf' ? '+∞' : formatNumCompact(newYS, locale),
        yEndLabel: newYE === '+Inf' ? '+∞' : formatNumCompact(newYE, locale),
      });
    }
  }

  return out;
}

// ============================================================
// PHẦN 2.4: TRANSFORM f(|x|) (abs_inner_x)
// ============================================================

export function transformAbsInner(
  segments: MonotonicSegment[],
  valueAtZeroOverride?: NumOrInf,
  locale: VTFsLocale = 'vi'
): MonotonicSegment[] {
  const rightSegs: MonotonicSegment[] = [];

  for (const seg of segments) {
    const cmpEndZero = compareNumOrInf(seg.xEnd, 0);
    const cmpStartZero = compareNumOrInf(seg.xStart, 0);

    // Completely strictly negative segment (x <= 0) -> discard for f(|x|)
    if (cmpEndZero <= 0 && !(cmpStartZero === 0 && cmpEndZero === 0)) {
      continue;
    }

    // Straddles x = 0: xStart < 0 < xEnd -> slice from 0 to xEnd
    if (cmpStartZero < 0 && cmpEndZero > 0) {
      let y0: NumOrInf =
        valueAtZeroOverride !== undefined
          ? valueAtZeroOverride
          : seg.yStart === '-Inf' || seg.yStart === '+Inf' || seg.yEnd === '-Inf' || seg.yEnd === '+Inf'
            ? typeof seg.yStart === 'number'
              ? seg.yStart
              : typeof seg.yEnd === 'number'
                ? seg.yEnd
                : 0
            : typeof seg.xStart === 'number' && typeof seg.xEnd === 'number'
              ? (() => {
                  const t = (0 - seg.xStart) / (seg.xEnd - seg.xStart);
                  return (seg.yStart as number) + t * ((seg.yEnd as number) - (seg.yStart as number));
                })()
              : typeof seg.yStart === 'number' && typeof seg.yEnd === 'number'
                ? ((seg.yStart as number) + (seg.yEnd as number)) / 2
                : 0;

      rightSegs.push({
        id: `${seg.id}_pos0`,
        xStart: 0,
        xEnd: seg.xEnd,
        xStartBracket: seg.inDomain ? '[' : '(',
        xEndBracket: seg.xEndBracket,
        yStart: y0,
        yEnd: seg.yEnd,
        canHitStartAsRoot: seg.inDomain && typeof y0 === 'number',
        canHitEndAsRoot: seg.canHitEndAsRoot,
        inDomain: seg.inDomain,
        xStartLabel: '0',
        xEndLabel: seg.xEndLabel,
        yStartLabel: typeof y0 === 'number' ? formatNumCompact(y0, locale) : formatNumCompact(y0, locale),
        yEndLabel: seg.yEndLabel,
      });
    } else {
      rightSegs.push({
        ...seg,
        id: `${seg.id}_R`,
      });
    }
  }

  if (rightSegs.length === 0) return [];

  // Mirror rightSegs across x = 0 in reverse order to construct x <= 0
  const leftSegs: MonotonicSegment[] = [];
  for (let i = rightSegs.length - 1; i >= 0; i--) {
    const r = rightSegs[i];
    leftSegs.push({
      id: `${r.id}_mirrorL`,
      xStart: negNumOrInf(r.xEnd),
      xEnd: negNumOrInf(r.xStart),
      xStartBracket: flipBracket(r.xEndBracket),
      xEndBracket: flipBracket(r.xStartBracket),
      yStart: r.yEnd,
      yEnd: r.yStart,
      canHitStartAsRoot: r.canHitEndAsRoot,
      canHitEndAsRoot: r.canHitStartAsRoot,
      inDomain: r.inDomain,
      xStartLabel: r.xEnd === '+Inf' ? '−∞' : r.xEnd === '-Inf' ? '+∞' : formatNumCompact(negNumOrInf(r.xEnd), locale),
      xEndLabel: r.xStart === '+Inf' ? '−∞' : r.xStart === '-Inf' ? '+∞' : formatNumCompact(negNumOrInf(r.xStart), locale),
      yStartLabel: r.yEndLabel,
      yEndLabel: r.yStartLabel,
    });
  }

  return [...leftSegs, ...rightSegs];
}

// ============================================================
// PHẦN 2.5: COMPOSITE GHÉP TRỤC f(u(x)) (composite_u_x)
// ============================================================

function interpolateValueAtT(seg: MonotonicSegment, t: NumOrInf): NumOrInf {
  if (compareNumOrInf(t, seg.xStart) === 0) return seg.yStart;
  if (compareNumOrInf(t, seg.xEnd) === 0) return seg.yEnd;
  if (
    typeof t === 'number' &&
    typeof seg.xStart === 'number' &&
    typeof seg.xEnd === 'number' &&
    typeof seg.yStart === 'number' &&
    typeof seg.yEnd === 'number'
  ) {
    const frac = (t - seg.xStart) / (seg.xEnd - seg.xStart);
    return seg.yStart + Math.max(0, Math.min(1, frac)) * (seg.yEnd - seg.yStart);
  }
  if (typeof seg.yStart === 'number' && typeof seg.yEnd === 'number') {
    return (seg.yStart + seg.yEnd) / 2;
  }
  return typeof seg.yStart === 'number' ? seg.yStart : seg.yEnd;
}

function canHitSegAtT(seg: MonotonicSegment, t: NumOrInf): boolean {
  if (!seg.inDomain) return false;
  if (compareNumOrInf(t, seg.xStart) === 0) return seg.canHitStartAsRoot;
  if (compareNumOrInf(t, seg.xEnd) === 0) return seg.canHitEndAsRoot;
  return compareNumOrInf(t, seg.xStart) > 0 && compareNumOrInf(t, seg.xEnd) < 0;
}

function mapTBackToX(rule: CompositeMappingRule, t: NumOrInf): NumOrInf {
  if (compareNumOrInf(t, rule.tStart) === 0) return rule.xStart;
  if (compareNumOrInf(t, rule.tEnd) === 0) return rule.xEnd;
  if (
    typeof rule.xStart === 'number' &&
    typeof rule.xEnd === 'number' &&
    typeof rule.tStart === 'number' &&
    typeof rule.tEnd === 'number' &&
    typeof t === 'number'
  ) {
    const denom = rule.tEnd - rule.tStart;
    if (Math.abs(denom) < 1e-12) return rule.xStart;
    const frac = (t - rule.tStart) / denom;
    return rule.xStart + Math.max(0, Math.min(1, frac)) * (rule.xEnd - rule.xStart);
  }
  if (typeof rule.xStart === 'number' && rule.xEnd === '+Inf') return rule.xStart + 1;
  if (rule.xStart === '-Inf' && typeof rule.xEnd === 'number') return rule.xEnd - 1;
  return 0;
}

export function buildCompositeSegments(
  baseSegments: MonotonicSegment[],
  rules: CompositeMappingRule[],
  locale: VTFsLocale = 'vi'
): MonotonicSegment[] {
  const out: MonotonicSegment[] = [];
  let seq = 0;

  for (const rule of rules) {
    if (!rule.inDomain) {
      out.push({
        id: `comp_${seq++}`,
        xStart: rule.xStart,
        xEnd: rule.xEnd,
        xStartBracket: rule.xStartBracket,
        xEndBracket: rule.xEndBracket,
        yStart: 0,
        yEnd: 0,
        canHitStartAsRoot: false,
        canHitEndAsRoot: false,
        inDomain: false,
        xStartLabel: formatNumCompact(rule.xStart, locale),
        xEndLabel: formatNumCompact(rule.xEnd, locale),
      });
      continue;
    }

    const dir = compareNumOrInf(rule.tEnd, rule.tStart);
    if (dir === 0) {
      // Constant u(x) = t0 over [xStart, xEnd]
      const host = baseSegments.find(
        (s) => s.inDomain && compareNumOrInf(rule.tStart, s.xStart) >= 0 && compareNumOrInf(rule.tStart, s.xEnd) <= 0
      );
      if (!host || !canHitSegAtT(host, rule.tStart)) {
        out.push({
          id: `comp_${seq++}`,
          xStart: rule.xStart,
          xEnd: rule.xEnd,
          xStartBracket: rule.xStartBracket,
          xEndBracket: rule.xEndBracket,
          yStart: 0,
          yEnd: 0,
          canHitStartAsRoot: false,
          canHitEndAsRoot: false,
          inDomain: false,
        });
      } else {
        const yConst = interpolateValueAtT(host, rule.tStart);
        out.push({
          id: `comp_${seq++}`,
          xStart: rule.xStart,
          xEnd: rule.xEnd,
          xStartBracket: rule.xStartBracket,
          xEndBracket: rule.xEndBracket,
          yStart: yConst,
          yEnd: yConst,
          canHitStartAsRoot: rule.canHitTStartAsRoot,
          canHitEndAsRoot: rule.canHitTEndAsRoot,
          inDomain: true,
          xStartLabel: formatNumCompact(rule.xStart, locale),
          xEndLabel: formatNumCompact(rule.xEnd, locale),
          yStartLabel: formatNumCompact(yConst, locale),
          yEndLabel: formatNumCompact(yConst, locale),
        });
      }
      continue;
    }

    const goingUp = dir > 0;
    const tMin = goingUp ? rule.tStart : rule.tEnd;
    const tMax = goingUp ? rule.tEnd : rule.tStart;

    const orderedBase = goingUp ? baseSegments.slice() : baseSegments.slice().reverse();
    for (const baseSeg of orderedBase) {
      // Overlap [tMin, tMax] with [baseSeg.xStart, baseSeg.xEnd]
      const ovLo = compareNumOrInf(tMin, baseSeg.xStart) >= 0 ? tMin : baseSeg.xStart;
      const ovHi = compareNumOrInf(tMax, baseSeg.xEnd) <= 0 ? tMax : baseSeg.xEnd;
      if (compareNumOrInf(ovLo, ovHi) >= 0) continue;

      const tFrom = goingUp ? ovLo : ovHi;
      const tTo = goingUp ? ovHi : ovLo;

      const xFrom = mapTBackToX(rule, tFrom);
      const xTo = mapTBackToX(rule, tTo);

      const isRuleStart = compareNumOrInf(tFrom, rule.tStart) === 0;
      const isRuleEnd = compareNumOrInf(tTo, rule.tEnd) === 0;

      if (!baseSeg.inDomain) {
        out.push({
          id: `comp_${seq++}`,
          xStart: xFrom,
          xEnd: xTo,
          xStartBracket: isRuleStart ? rule.xStartBracket : '(',
          xEndBracket: isRuleEnd ? rule.xEndBracket : ')',
          yStart: 0,
          yEnd: 0,
          canHitStartAsRoot: false,
          canHitEndAsRoot: false,
          inDomain: false,
          xStartLabel: formatNumCompact(xFrom, locale),
          xEndLabel: formatNumCompact(xTo, locale),
        });
        continue;
      }

      const yFrom = interpolateValueAtT(baseSeg, tFrom);
      const yTo = interpolateValueAtT(baseSeg, tTo);

      const hitFrom =
        typeof yFrom === 'number' &&
        canHitSegAtT(baseSeg, tFrom) &&
        (!isRuleStart || rule.canHitTStartAsRoot);
      const hitTo =
        typeof yTo === 'number' &&
        canHitSegAtT(baseSeg, tTo) &&
        (!isRuleEnd || rule.canHitTEndAsRoot);

      out.push({
        id: `comp_${seq++}`,
        xStart: xFrom,
        xEnd: xTo,
        xStartBracket: isRuleStart ? rule.xStartBracket : hitFrom ? '[' : '(',
        xEndBracket: isRuleEnd ? rule.xEndBracket : hitTo ? ']' : ')',
        yStart: yFrom,
        yEnd: yTo,
        canHitStartAsRoot: hitFrom,
        canHitEndAsRoot: hitTo,
        inDomain: true,
        xStartLabel: formatNumCompact(xFrom, locale),
        xEndLabel: formatNumCompact(xTo, locale),
        yStartLabel: formatNumCompact(yFrom, locale),
        yEndLabel: formatNumCompact(yTo, locale),
      });
    }
  }

  return out;
}

/**
 * Uses VTFs engine on an inner expression u(x) to derive CompositeMappingRule[] automatically.
 */
export function buildCompositeRulesFromInnerExpr(
  uExpr: string,
  locale: VTFsLocale = 'vi'
): { ok: boolean; rules: CompositeMappingRule[]; uFormula: string; error?: string } {
  const uModel = analyzeFunctionVTFs(
    uExpr,
    { mode: 'auto_real', aText: '-5', bText: '5', aInclusive: true, bInclusive: true },
    25,
    locale
  );
  if (!uModel.supported || uModel.criticalPoints.length === 0) {
    return {
      ok: false,
      rules: [],
      uFormula: uExpr,
      error: uModel.statusSummary,
    };
  }
  const uSegs = extractMonotonicSegmentsFromModel(uModel);
  const rules: CompositeMappingRule[] = uSegs.map((s) => ({
    xStart: s.xStart,
    xEnd: s.xEnd,
    xStartBracket: s.xStartBracket,
    xEndBracket: s.xEndBracket,
    inDomain: s.inDomain,
    tStart: s.yStart,
    tEnd: s.yEnd,
    tStartBracket: s.canHitStartAsRoot ? '[' : s.xStart === '-Inf' || s.xStart === '+Inf' ? 'none' : '(',
    tEndBracket: s.canHitEndAsRoot ? ']' : s.xEnd === '-Inf' || s.xEnd === '+Inf' ? 'none' : ')',
    canHitTStartAsRoot: s.canHitStartAsRoot,
    canHitTEndAsRoot: s.canHitEndAsRoot,
  }));
  return { ok: true, rules, uFormula: uModel.unicodeFormula };
}

// ============================================================
// PHẦN 3: CORE INTERSECTION ENGINE (CHUẨN XÁC & KHỬ TRÙNG)
// ============================================================

export interface HitExtended extends IntersectionHit {
  segmentIndex: number;
  alpha: number;
}

export function evaluateIntersection(
  cutLevel: number,
  segments: MonotonicSegment[],
  options?: {
    mode?: IntersectionMode;
    mValue?: number;
    locale?: VTFsLocale;
    gExprInvalidReason?: string;
    gExprFormatted?: string;
  }
): IntersectionEvaluation {
  const mode = options?.mode ?? 'direct_m';
  const mValue = options?.mValue ?? cutLevel;
  const locale = options?.locale ?? 'vi';
  const isEn = locale === 'en';

  if (options?.gExprInvalidReason) {
    return {
      mode,
      mValue,
      cutLevel: NaN,
      rootCount: 0,
      hits: [],
      degenerateInfiniteSegments: [],
      explanation: options.gExprInvalidReason,
    };
  }

  if (!Number.isFinite(cutLevel)) {
    return {
      mode,
      mValue,
      cutLevel,
      rootCount: 0,
      hits: [],
      degenerateInfiniteSegments: [],
      explanation: isEn
        ? `At m = ${formatNumCompact(mValue, locale)}, cut level diverges to infinity -> 0 finite roots.`
        : `Tại m = ${formatNumCompact(mValue, locale)}, mức cắt tiến ra vô cực -> 0 nghiệm hữu hạn.`,
    };
  }

  if (mode === 'abs_outer_f' && cutLevel < -EPS_Y) {
    return {
      mode,
      mValue,
      cutLevel,
      rootCount: 0,
      hits: [],
      degenerateInfiniteSegments: [],
      explanation: isEn
        ? `Since |f(x)| ≥ 0 for all x and cut level = ${formatNumCompact(cutLevel, locale)} < 0, the equation has 0 roots.`
        : `Vì |f(x)| ≥ 0 với mọi x và mức cắt = ${formatNumCompact(cutLevel, locale)} < 0 nên phương trình vô nghiệm (0 nghiệm).`,
    };
  }

  const activeSegsIndices: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].inDomain) activeSegsIndices.push(i);
  }

  if (activeSegsIndices.length === 0) {
    return {
      mode,
      mValue,
      cutLevel,
      rootCount: 0,
      hits: [],
      degenerateInfiniteSegments: [],
      explanation: isEn
        ? 'No in-domain monotonic branches available -> 0 roots.'
        : 'Không có nhánh biến thiên hợp lệ trong miền xác định -> 0 nghiệm.',
    };
  }

  const totalSegs = Math.max(1, segments.length);
  const rawHits: HitExtended[] = [];
  const degenerateInfiniteSegments: string[] = [];

  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    if (!seg.inDomain) continue;

    const { yStart, yEnd } = seg;

    const interpolateX = (alpha: number): NumOrInf => {
      if (alpha <= 1e-9) return seg.xStart;
      if (alpha >= 1 - 1e-9) return seg.xEnd;
      if (typeof seg.xStart === 'number' && typeof seg.xEnd === 'number') {
        return seg.xStart + alpha * (seg.xEnd - seg.xStart);
      }
      if (typeof seg.xStart === 'number' && seg.xEnd === '+Inf') {
        return seg.xStart + (alpha / (1 - Math.min(0.95, alpha)));
      }
      if (seg.xStart === '-Inf' && typeof seg.xEnd === 'number') {
        return seg.xEnd - ((1 - alpha) / Math.max(0.05, alpha));
      }
      return (alpha - 0.5) * 4;
    };

    const segBaseRatio = idx / totalSegs;
    const segSpanRatio = 1 / totalSegs;

    if (typeof yStart === 'number' && typeof yEnd === 'number') {
      if (typeof seg.xStart === 'number' && typeof seg.xEnd === 'number' && Math.abs(seg.xEnd - seg.xStart) < EPS_FLAT) {
        if (Math.abs(cutLevel - yStart) <= EPS_Y && seg.canHitStartAsRoot) {
          rawHits.push({
            segmentId: seg.id,
            segmentIndex: idx,
            alpha: 0.5,
            cutY: cutLevel,
            xApprox: seg.xStart,
            visualXRatio: segBaseRatio + 0.5 * segSpanRatio,
            isTangent: false,
            isBoundaryHit: true,
            note: isEn
              ? `Single domain point root x = ${formatNumCompact(seg.xStart, locale)}`
              : `Nghiệm tại điểm miền đơn x = ${formatNumCompact(seg.xStart, locale)}`,
          });
        }
        continue;
      }

      if (Math.abs(yStart - yEnd) < EPS_FLAT) {
        if (Math.abs(cutLevel - yStart) <= EPS_Y) {
          degenerateInfiniteSegments.push(seg.id);
        }
        continue;
      }

      const yMin = Math.min(yStart, yEnd);
      const yMax = Math.max(yStart, yEnd);

      if (cutLevel > yMin + EPS_Y && cutLevel < yMax - EPS_Y) {
        const alpha = Math.max(0, Math.min(1, (cutLevel - yStart) / (yEnd - yStart)));
        const xAp = interpolateX(alpha);
        rawHits.push({
          segmentId: seg.id,
          segmentIndex: idx,
          alpha,
          cutY: cutLevel,
          xApprox: xAp,
          visualXRatio: segBaseRatio + alpha * segSpanRatio,
          isTangent: false,
          isBoundaryHit: false,
          note: isEn
            ? `Interior crossing on branch (${seg.id})`
            : `Cắt bên trong nhánh (${seg.id})`,
        });
      } else if (Math.abs(cutLevel - yStart) <= EPS_Y) {
        if (seg.canHitStartAsRoot) {
          rawHits.push({
            segmentId: seg.id,
            segmentIndex: idx,
            alpha: 0,
            cutY: cutLevel,
            xApprox: seg.xStart,
            visualXRatio: segBaseRatio,
            isTangent: false,
            isBoundaryHit: true,
            note: isEn
              ? `Touches valid start boundary x = ${formatNumCompact(seg.xStart, locale)}`
              : `Chạm biên đầu hợp lệ x = ${formatNumCompact(seg.xStart, locale)}`,
          });
        }
      } else if (Math.abs(cutLevel - yEnd) <= EPS_Y) {
        if (seg.canHitEndAsRoot) {
          rawHits.push({
            segmentId: seg.id,
            segmentIndex: idx,
            alpha: 1,
            cutY: cutLevel,
            xApprox: seg.xEnd,
            visualXRatio: segBaseRatio + segSpanRatio,
            isTangent: false,
            isBoundaryHit: true,
            note: isEn
              ? `Touches valid end boundary x = ${formatNumCompact(seg.xEnd, locale)}`
              : `Chạm biên cuối hợp lệ x = ${formatNumCompact(seg.xEnd, locale)}`,
          });
        }
      }
    } else if (typeof yStart === 'number' && (yEnd === '+Inf' || yEnd === '-Inf')) {
      const strictlyInside = yEnd === '+Inf' ? cutLevel > yStart + EPS_Y : cutLevel < yStart - EPS_Y;
      if (strictlyInside) {
        const alpha = 0.5;
        rawHits.push({
          segmentId: seg.id,
          segmentIndex: idx,
          alpha,
          cutY: cutLevel,
          xApprox: interpolateX(alpha),
          visualXRatio: segBaseRatio + alpha * segSpanRatio,
          isTangent: false,
          isBoundaryHit: false,
          note: isEn
            ? `Interior crossing on unbounded branch (${seg.id})`
            : `Cắt bên trong nhánh vô hạn (${seg.id})`,
        });
      } else if (Math.abs(cutLevel - yStart) <= EPS_Y && seg.canHitStartAsRoot) {
        rawHits.push({
          segmentId: seg.id,
          segmentIndex: idx,
          alpha: 0,
          cutY: cutLevel,
          xApprox: seg.xStart,
          visualXRatio: segBaseRatio,
          isTangent: false,
          isBoundaryHit: true,
          note: isEn
            ? `Touches start boundary x = ${formatNumCompact(seg.xStart, locale)}`
            : `Chạm đầu mút hợp lệ x = ${formatNumCompact(seg.xStart, locale)}`,
        });
      }
    } else if ((yStart === '+Inf' || yStart === '-Inf') && typeof yEnd === 'number') {
      const strictlyInside = yStart === '+Inf' ? cutLevel > yEnd + EPS_Y : cutLevel < yEnd - EPS_Y;
      if (strictlyInside) {
        const alpha = 0.5;
        rawHits.push({
          segmentId: seg.id,
          segmentIndex: idx,
          alpha,
          cutY: cutLevel,
          xApprox: interpolateX(alpha),
          visualXRatio: segBaseRatio + alpha * segSpanRatio,
          isTangent: false,
          isBoundaryHit: false,
          note: isEn
            ? `Interior crossing on unbounded branch (${seg.id})`
            : `Cắt bên trong nhánh vô hạn (${seg.id})`,
        });
      } else if (Math.abs(cutLevel - yEnd) <= EPS_Y && seg.canHitEndAsRoot) {
        rawHits.push({
          segmentId: seg.id,
          segmentIndex: idx,
          alpha: 1,
          cutY: cutLevel,
          xApprox: seg.xEnd,
          visualXRatio: segBaseRatio + segSpanRatio,
          isTangent: false,
          isBoundaryHit: true,
          note: isEn
            ? `Touches end boundary x = ${formatNumCompact(seg.xEnd, locale)}`
            : `Chạm cuối mút hợp lệ x = ${formatNumCompact(seg.xEnd, locale)}`,
        });
      }
    } else {
      // Both endpoints infinite: strictly monotonic between opposite infinities (-Inf <-> +Inf) crosses every finite cutLevel once
      if (yStart !== yEnd) {
        const alpha = 0.5;
        rawHits.push({
          segmentId: seg.id,
          segmentIndex: idx,
          alpha,
          cutY: cutLevel,
          xApprox: interpolateX(alpha),
          visualXRatio: segBaseRatio + alpha * segSpanRatio,
          isTangent: false,
          isBoundaryHit: false,
          note: isEn
            ? `Crosses full-range branch (${seg.id}) from −∞ to +∞`
            : `Cắt qua nhánh đơn điệu từ vô cực (${seg.id})`,
        });
      }
    }
  }

  // Deduplicate hits at shared extremum / branch junctions
  const dedupedHits: IntersectionHit[] = [];
  for (const h of rawHits) {
    const existing = dedupedHits.find(
      (prev) => Math.abs(prev.visualXRatio - h.visualXRatio) < 1e-6 && Math.abs(prev.cutY - h.cutY) < EPS_Y
    );
    if (existing) {
      // Shared junction between two adjacent active segments!
      // Determine if monotonicity actually reversed at this junction (tangent extremum / |·| vertex)
      const segA = segments[h.segmentIndex - 1];
      const segB = segments[h.segmentIndex];
      let reversesDir = true;
      if (segA && segB && segA.inDomain && segB.inDomain) {
        const dyA =
          segA.yEnd === segA.yStart
            ? 0
            : segA.yEnd === '+Inf' || segA.yStart === '-Inf'
              ? 1
              : segA.yEnd === '-Inf' || segA.yStart === '+Inf'
                ? -1
                : (segA.yEnd as number) > (segA.yStart as number)
                  ? 1
                  : -1;
        const dyB =
          segB.yEnd === segB.yStart
            ? 0
            : segB.yEnd === '+Inf' || segB.yStart === '-Inf'
              ? 1
              : segB.yEnd === '-Inf' || segB.yStart === '+Inf'
                ? -1
                : (segB.yEnd as number) > (segB.yStart as number)
                  ? 1
                  : -1;
        reversesDir = dyA * dyB < 0;
      }
      existing.isTangent = reversesDir;
      existing.isBoundaryHit = true;
      existing.note = reversesDir
        ? isEn
          ? `Tangent / vertex root at x = ${formatNumCompact(existing.xApprox, locale)}`
          : `Tiếp xúc tại cực trị / đỉnh x = ${formatNumCompact(existing.xApprox, locale)}`
        : isEn
          ? `Pass-through inflection junction at x = ${formatNumCompact(existing.xApprox, locale)}`
          : `Đi qua điểm nối đơn điệu tại x = ${formatNumCompact(existing.xApprox, locale)}`;
    } else {
      dedupedHits.push({
        segmentId: h.segmentId,
        cutY: h.cutY,
        xApprox: h.xApprox,
        visualXRatio: h.visualXRatio,
        isTangent: h.isTangent,
        isBoundaryHit: h.isBoundaryHit,
        note: h.note,
      });
    }
  }

  const rootCount: number | 'Inf' = degenerateInfiniteSegments.length > 0 ? 'Inf' : dedupedHits.length;

  const prefix =
    mode === 'param_expr_gm'
      ? `m = ${formatNumCompact(mValue, locale)} ⇒ g(m) = ${formatNumCompact(cutLevel, locale)}: `
      : `y = ${formatNumCompact(cutLevel, locale)}: `;

  let explanation: string;
  if (rootCount === 'Inf') {
    explanation = isEn
      ? `${prefix}Infinitely many roots (coincides with horizontal constant branch).`
      : `${prefix}Có vô số nghiệm (đường cắt trùng đoạn hàm hằng nằm ngang).`;
  } else if (rootCount === 0) {
    explanation = isEn ? `${prefix}0 real roots.` : `${prefix}Phương trình vô nghiệm (0 nghiệm).`;
  } else {
    const tangentCount = dedupedHits.filter((h) => h.isTangent).length;
    if (tangentCount > 0) {
      const normalCount = rootCount - tangentCount;
      explanation = isEn
        ? `${prefix}${rootCount} distinct root${rootCount > 1 ? 's' : ''} (${normalCount} crossing, ${tangentCount} tangent/vertex).`
        : `${prefix}${rootCount} nghiệm phân biệt (${normalCount} nghiệm cắt thường, ${tangentCount} nghiệm tiếp xúc/đỉnh).`;
    } else {
      explanation = isEn
        ? `${prefix}${rootCount} distinct root${rootCount > 1 ? 's' : ''}.`
        : `${prefix}${rootCount} nghiệm phân biệt.`;
    }
  }

  return {
    mode,
    mValue,
    cutLevel,
    rootCount,
    hits: dedupedHits,
    degenerateInfiniteSegments,
    explanation,
  };
}

// ============================================================
// PHẦN 4: BẢNG BIỆN LUẬN TỰ ĐỘNG THEO THAM SỐ m
// ============================================================

interface YThresholdEntry {
  val: number;
  label?: string;
}

function isExactThresholdDisplayLabel(lbl?: string): lbl is string {
  if (!lbl) return false;
  if (lbl.length > 20) return false;
  if (/\.\d{6,}/.test(lbl)) return false;
  if (/^y[₀-₉]+$/.test(lbl)) return false;
  if (lbl === '+∞' || lbl === '−∞' || lbl === '?' || lbl === 'DNE') return false;
  return true;
}

function collectSignificantYThresholdEntries(segments: MonotonicSegment[]): YThresholdEntry[] {
  const entries: YThresholdEntry[] = [];
  for (const seg of segments) {
    if (!seg.inDomain) continue;
    // Collect ALL finite endpoints of active segments (including asymptote levels like y = 2 so open intervals split cleanly!)
    if (typeof seg.yStart === 'number' && Number.isFinite(seg.yStart)) {
      entries.push({
        val: seg.yStart,
        label: isExactThresholdDisplayLabel(seg.yStartLabel) ? seg.yStartLabel : undefined,
      });
    }
    if (typeof seg.yEnd === 'number' && Number.isFinite(seg.yEnd)) {
      entries.push({
        val: seg.yEnd,
        label: isExactThresholdDisplayLabel(seg.yEndLabel) ? seg.yEndLabel : undefined,
      });
    }
  }
  entries.sort((a, b) => a.val - b.val);
  const uniq: YThresholdEntry[] = [];
  for (const item of entries) {
    const cleanVal = Math.abs(item.val) < 1e-12 ? 0 : item.val;
    if (uniq.length === 0 || Math.abs(cleanVal - uniq[uniq.length - 1].val) > 1e-8) {
      uniq.push({ val: cleanVal, label: item.label });
    } else if (!uniq[uniq.length - 1].label && item.label) {
      uniq[uniq.length - 1].label = item.label;
    }
  }
  return uniq;
}

function collectSignificantYThresholds(segments: MonotonicSegment[]): number[] {
  return collectSignificantYThresholdEntries(segments).map((e) => e.val);
}

function describeSummaryEval(ev: IntersectionEvaluation, locale: VTFsLocale): string {
  const isEn = locale === 'en';
  if (ev.rootCount === 'Inf') {
    return isEn ? 'Infinitely many roots' : 'Vô số nghiệm';
  }
  if (ev.rootCount === 0) {
    return isEn ? '0 roots' : 'Vô nghiệm (0)';
  }
  const tangents = ev.hits.filter((h) => h.isTangent);
  if (tangents.length > 0) {
    const tLocations = tangents.map((h) => `x = ${formatNumCompact(h.xApprox, locale)}`).join(', ');
    return isEn
      ? `${ev.rootCount} root${ev.rootCount > 1 ? 's' : ''} (tangent at ${tLocations})`
      : `${ev.rootCount} nghiệm (tiếp xúc tại ${tLocations})`;
  }
  return isEn
    ? `${ev.rootCount} distinct root${ev.rootCount > 1 ? 's' : ''}`
    : `${ev.rootCount} nghiệm phân biệt`;
}

function solvePreimagesOfParamExpr(
  gFn: (m: number) => number,
  thresholds: number[]
): { milestones: number[]; domainExclusions: number[] } {
  const mMin = -40;
  const mMax = 40;
  const steps = 640;
  const step = (mMax - mMin) / steps;
  const rawRoots: number[] = [];
  const rawExcl: number[] = [];

  const bisectRoot = (target: number, a: number, b: number): number | null => {
    let fa = gFn(a) - target;
    let fb = gFn(b) - target;
    if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
    if (Math.abs(fa) < 1e-11) return a;
    if (Math.abs(fb) < 1e-11) return b;
    if (fa * fb > 0) return null;
    let lo = a;
    let hi = b;
    for (let it = 0; it < 54; it++) {
      const mid = (lo + hi) / 2;
      const fm = gFn(mid) - target;
      if (!Number.isFinite(fm)) return null;
      if (Math.abs(fm) < 1e-12 || hi - lo < 1e-12) return mid;
      if (fa * fm <= 0) {
        hi = mid;
        fb = fm;
      } else {
        lo = mid;
        fa = fm;
      }
    }
    return (lo + hi) / 2;
  };

  const bisectDomainEdge = (a: number, b: number, leftValid: boolean): number => {
    let lo = a;
    let hi = b;
    for (let it = 0; it < 48; it++) {
      const mid = (lo + hi) / 2;
      const ok = Number.isFinite(gFn(mid));
      if (ok === leftValid) lo = mid;
      else hi = mid;
    }
    const cand = (lo + hi) / 2;
    return Math.abs(cand - Math.round(cand)) < 1e-6 ? Math.round(cand) : cand;
  };

  let prevM = mMin;
  let prevG = gFn(prevM);
  let prevSlope: number | null = null;

  for (let i = 1; i <= steps; i++) {
    const curM = i === steps ? mMax : mMin + i * step;
    const curG = gFn(curM);
    const prevOk = Number.isFinite(prevG);
    const curOk = Number.isFinite(curG);

    if (prevOk !== curOk) {
      const edge = bisectDomainEdge(prevM, curM, prevOk);
      rawExcl.push(edge);
      rawRoots.push(edge);
    } else if (prevOk && curOk) {
      // Detect local extremum of g(m) to refine roots that merely touch v_i (like m^2 = 0!)
      const slope = curG - prevG;
      let extM: number | null = null;
      if (prevSlope !== null && prevSlope * slope <= 0) {
        // Golden-section / ternary-like refinement of extremum
        let a = prevM - step;
        let b = curM;
        const minimize = prevSlope < 0;
        for (let k = 0; k < 44; k++) {
          const m1 = a + (b - a) / 3;
          const m2 = b - (b - a) / 3;
          const g1 = gFn(m1);
          const g2 = gFn(m2);
          if (!Number.isFinite(g1) || !Number.isFinite(g2)) break;
          if (minimize ? g1 < g2 : g1 > g2) b = m2;
          else a = m1;
        }
        extM = (a + b) / 2;
      }
      prevSlope = slope;

      for (const v of thresholds) {
        const dPrev = prevG - v;
        const dCur = curG - v;
        if (Math.abs(dCur) < 1e-8) {
          rawRoots.push(curM);
        } else if (dPrev * dCur < 0) {
          const r = bisectRoot(v, prevM, curM);
          if (r !== null) rawRoots.push(r);
        } else if (extM !== null) {
          const gExt = gFn(extM);
          if (Number.isFinite(gExt) && Math.abs(gExt - v) < 1e-6) {
            rawRoots.push(extM);
          } else if (Number.isFinite(gExt) && dPrev * (gExt - v) <= 0) {
            const r1 = bisectRoot(v, prevM - step, extM);
            const r2 = bisectRoot(v, extM, curM);
            if (r1 !== null) rawRoots.push(r1);
            if (r2 !== null) rawRoots.push(r2);
          }
        }
      }
    } else {
      prevSlope = null;
    }

    prevM = curM;
    prevG = curG;
  }

  rawRoots.sort((a, b) => a - b);
  const uniq: number[] = [];
  for (const r of rawRoots) {
    const snapped = Math.abs(r - Math.round(r * 1e6) / 1e6) < 1e-8 ? Math.round(r * 1e6) / 1e6 : r;
    const clean = Math.abs(snapped) < 1e-9 ? 0 : snapped;
    if (uniq.length === 0 || Math.abs(clean - uniq[uniq.length - 1]) > 1e-5) {
      uniq.push(clean);
    }
  }
  return { milestones: uniq, domainExclusions: rawExcl };
}

export function buildSummaryCases(
  segments: MonotonicSegment[],
  mode: IntersectionMode = 'direct_m',
  exprFn?: (m: number) => number,
  locale: VTFsLocale = 'vi'
): SummaryIntervalCase[] {
  const isEn = locale === 'en';
  const thresholdEntries = collectSignificantYThresholdEntries(segments);
  const thresholds = thresholdEntries.map((e) => e.val);

  // Special handling for param_expr_gm: partition the PARAMETER m axis cleanly!
  if (mode === 'param_expr_gm' && exprFn) {
    const { milestones } = solvePreimagesOfParamExpr(exprFn, thresholds);
    const cases: SummaryIntervalCase[] = [];

    const evalAtM = (mVal: number) => {
      const cut = exprFn(mVal);
      if (!Number.isFinite(cut)) {
        return {
          cut: NaN,
          ev: evaluateIntersection(NaN, segments, {
            mode,
            mValue: mVal,
            locale,
            gExprInvalidReason: isEn ? 'g(m) undefined' : 'g(m) không xác định',
          }),
          defined: false,
        };
      }
      return {
        cut,
        ev: evaluateIntersection(cut, segments, { mode, mValue: mVal, locale }),
        defined: true,
      };
    };

    if (milestones.length === 0) {
      const sampleM = 0;
      const { cut, ev, defined } = evalAtM(sampleM);
      return [
        {
          id: 'gm_all',
          label: `m ∈ ${formatIntervalPair('-Inf', '+Inf', false, false, locale)}`,
          type: 'interval',
          minBound: '-Inf',
          maxBound: '+Inf',
          sampleM,
          sampleCutLevel: cut,
          rootCount: ev.rootCount,
          summaryText: defined ? describeSummaryEval(ev, locale) : isEn ? 'g(m) undefined' : 'g(m) không xác định',
        },
      ];
    }

    const pushIntervalCase = (lo: NumOrInf, hi: NumOrInf, sampleM: number, id: string) => {
      const { cut, ev, defined } = evalAtM(sampleM);
      cases.push({
        id,
        label: `m ∈ ${formatIntervalPair(lo, hi, false, false, locale)}`,
        type: 'interval',
        minBound: lo,
        maxBound: hi,
        sampleM,
        sampleCutLevel: cut,
        rootCount: ev.rootCount,
        summaryText: defined
          ? describeSummaryEval(ev, locale)
          : isEn
            ? 'g(m) undefined'
            : 'g(m) không xác định',
      });
    };

    const mFirst = milestones[0];
    pushIntervalCase('-Inf', mFirst, mFirst - Math.max(1, Math.abs(mFirst) * 0.25), 'gm_iv_0');

    for (let i = 0; i < milestones.length; i++) {
      const mv = milestones[i];
      const mDisp = formatNumCompact(mv, locale);
      const { cut, ev, defined } = evalAtM(mv);
      cases.push({
        id: `gm_pt_${i}`,
        label: `m = ${mDisp}`,
        type: 'point',
        minBound: mv,
        maxBound: mv,
        sampleM: mv,
        sampleCutLevel: cut,
        rootCount: ev.rootCount,
        summaryText: defined
          ? `${describeSummaryEval(ev, locale)} (g(m) = ${formatNumCompact(cut, locale)})`
          : isEn
            ? 'g(m) undefined'
            : 'g(m) không xác định',
        displayValue: mDisp,
      });

      if (i < milestones.length - 1) {
        const nextM = milestones[i + 1];
        pushIntervalCase(mv, nextM, (mv + nextM) / 2, `gm_iv_${i + 1}`);
      }
    }

    const mLast = milestones[milestones.length - 1];
    pushIntervalCase(mLast, '+Inf', mLast + Math.max(1, Math.abs(mLast) * 0.25), `gm_iv_last`);
    return cases;
  }

  // Standard cut-level m cases (direct_m, abs_outer_f, abs_inner_x, composite_u_x)
  const cases: SummaryIntervalCase[] = [];
  if (thresholdEntries.length === 0) {
    const ev = evaluateIntersection(0, segments, { mode, mValue: 0, locale });
    return [
      {
        id: 'sum_all',
        label: `m ∈ ${formatIntervalPair('-Inf', '+Inf', false, false, locale)}`,
        type: 'interval',
        minBound: '-Inf',
        maxBound: '+Inf',
        sampleM: 0,
        sampleCutLevel: 0,
        rootCount: ev.rootCount,
        summaryText: describeSummaryEval(ev, locale),
      },
    ];
  }

  const fmtEntry = (e: YThresholdEntry) => e.label ?? formatNumCompact(e.val, locale);

  const firstEntry = thresholdEntries[0];
  const vFirst = firstEntry.val;
  const lowSample = vFirst - Math.max(1, Math.abs(vFirst) * 0.25);
  const lowEv = evaluateIntersection(lowSample, segments, { mode, mValue: lowSample, locale });
  cases.push({
    id: 'sum_iv_low',
    label: `m ∈ ${formatIntervalPair('-Inf', vFirst, false, false, locale, undefined, fmtEntry(firstEntry))}`,
    type: 'interval',
    minBound: '-Inf',
    maxBound: vFirst,
    sampleM: lowSample,
    sampleCutLevel: lowSample,
    rootCount: lowEv.rootCount,
    summaryText: describeSummaryEval(lowEv, locale),
  });

  for (let i = 0; i < thresholdEntries.length; i++) {
    const entry = thresholdEntries[i];
    const v = entry.val;
    const vDisp = fmtEntry(entry);
    const ptEv = evaluateIntersection(v, segments, { mode, mValue: v, locale });
    cases.push({
      id: `sum_pt_${i}`,
      label: `m = ${vDisp}`,
      type: 'point',
      minBound: v,
      maxBound: v,
      sampleM: v,
      sampleCutLevel: v,
      rootCount: ptEv.rootCount,
      summaryText: describeSummaryEval(ptEv, locale),
      displayValue: vDisp,
    });

    if (i < thresholdEntries.length - 1) {
      const nextEntry = thresholdEntries[i + 1];
      const nextV = nextEntry.val;
      const mid = (v + nextV) / 2;
      const midEv = evaluateIntersection(mid, segments, { mode, mValue: mid, locale });
      cases.push({
        id: `sum_iv_${i + 1}`,
        label: `m ∈ ${formatIntervalPair(v, nextV, false, false, locale, vDisp, fmtEntry(nextEntry))}`,
        type: 'interval',
        minBound: v,
        maxBound: nextV,
        sampleM: mid,
        sampleCutLevel: mid,
        rootCount: midEv.rootCount,
        summaryText: describeSummaryEval(midEv, locale),
      });
    }
  }

  const lastEntry = thresholdEntries[thresholdEntries.length - 1];
  const vLast = lastEntry.val;
  const highSample = vLast + Math.max(1, Math.abs(vLast) * 0.25);
  const highEv = evaluateIntersection(highSample, segments, { mode, mValue: highSample, locale });
  cases.push({
    id: 'sum_iv_high',
    label: `m ∈ ${formatIntervalPair(vLast, '+Inf', false, false, locale, fmtEntry(lastEntry), undefined)}`,
    type: 'interval',
    minBound: vLast,
    maxBound: '+Inf',
    sampleM: highSample,
    sampleCutLevel: highSample,
    rootCount: highEv.rootCount,
    summaryText: describeSummaryEval(highEv, locale),
  });

  return cases;
}
