import { ASTNode, UnaryFuncName, VTFsLocale } from './types';

export interface ParseResult {
  ok: boolean;
  ast?: ASTNode;
  normalizedInput: string;
  errorCode?: 'INVALID_EXPRESSION' | 'UNSUPPORTED_FUNCTION' | 'MULTIVARIABLE_NOT_SUPPORTED';
  errorMessage?: string;
  variablesFound: string[];
}

interface Token {
  type: 'number' | 'ident' | 'op' | 'lparen' | 'rparen' | 'pipe' | 'comma';
  value: string;
  pos: number;
}

const FUNCTION_ALIASES: Record<string, UnaryFuncName> = {
  sin: 'sin',
  cos: 'cos',
  tan: 'tan',
  tg: 'tan',
  cot: 'cot',
  cotg: 'cot',
  ctg: 'cot',
  sec: 'sec',
  csc: 'csc',
  cosec: 'csc',
  asin: 'asin',
  arcsin: 'asin',
  acos: 'acos',
  arccos: 'acos',
  atan: 'atan',
  arctan: 'atan',
  arctg: 'atan',
  ln: 'ln',
  log: 'log10',
  log10: 'log10',
  lg: 'log10',
  log2: 'log2',
  exp: 'exp',
  sqrt: 'sqrt',
  can: 'sqrt',
  cbrt: 'cbrt',
  abs: 'abs',
};

const KNOWN_CONSTANTS = new Set(['pi', 'e']);

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
};

export function normalizeRawInput(input: string): string {
  let s = input.trim();
  // Strip leading f(x) = or y =
  s = s.replace(/^\s*(?:[a-zA-Z]\s*\(\s*x\s*\)|y)\s*=\s*/i, '');

  // Replace unicode operators & constants
  s = s
    .replace(/√/g, 'sqrt')
    .replace(/π/g, 'pi')
    .replace(/[−–—]/g, '-')
    .replace(/[·×⋅]/g, '*')
    .replace(/÷/g, '/')
    .replace(/∞/g, 'inf')
    .replace(/,/g, (match, offset, full) => {
      // If comma is decimal separator like 1,5 (Vietnamese decimal) only when between digits and NOT inside nthroot(a, b)
      const before = full.slice(0, offset);
      const after = full.slice(offset + 1);
      if (/\d$/.test(before) && /^\d/.test(after) && !/nthroot\s*\([^)]*$/i.test(before)) {
        return '.';
      }
      return match;
    });

  // Replace superscript digits e.g. x² -> x^2
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (seq) => {
    const digits = seq
      .split('')
      .map((ch) => SUPERSCRIPT_MAP[ch] ?? ch)
      .join('');
    return `^(${digits})`;
  });

  // Replace e^... or standard math notation
  return s.trim();
}

function parseExactRationalLiteral(numStr: string): { num: bigint; den: bigint } | undefined {
  // Support integer, decimal, and simple scientific notation e.g. 1.25e-3
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(numStr);
  if (!m) return undefined;
  const intPart = m[1];
  const fracPart = m[2] ?? '';
  const expPart = m[3] ? parseInt(m[3], 10) : 0;
  if (!Number.isFinite(expPart) || Math.abs(expPart) > 60) return undefined;

  let num = BigInt(intPart + fracPart);
  let denExp = fracPart.length - expPart;
  let den = 1n;
  if (denExp > 0) {
    den = 10n ** BigInt(denExp);
  } else if (denExp < 0) {
    num *= 10n ** BigInt(-denExp);
  }
  const g = gcdBigInt(num, den);
  return { num: num / g, den: den / g };
}

export function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function tokenize(expr: string, locale: VTFsLocale = 'vi'): { ok: boolean; tokens: Token[]; error?: string } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number literal (with optional decimal and scientific notation)
    if (/\d/.test(ch) || (ch === '.' && i + 1 < expr.length && /\d/.test(expr[i + 1]))) {
      const start = i;
      let hasDot = ch === '.';
      i++;
      while (i < expr.length && (/\d/.test(expr[i]) || (!hasDot && expr[i] === '.'))) {
        if (expr[i] === '.') hasDot = true;
        i++;
      }
      // Check scientific notation e.g. 1e-5 or 2E4 (be careful not to eat 2e*x where e is Euler constant!)
      if (
        i < expr.length &&
        (expr[i] === 'e' || expr[i] === 'E') &&
        ((i + 1 < expr.length && /\d/.test(expr[i + 1])) ||
          (i + 2 < expr.length && (expr[i + 1] === '+' || expr[i + 1] === '-') && /\d/.test(expr[i + 2])))
      ) {
        i++; // consume e/E
        if (expr[i] === '+' || expr[i] === '-') i++;
        while (i < expr.length && /\d/.test(expr[i])) i++;
      }
      tokens.push({ type: 'number', value: expr.slice(start, i), pos: start });
      continue;
    }

    // Identifier (function, constant, or variable)
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i++;
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        i++;
      }
      const rawIdent = expr.slice(start, i);
      const lower = rawIdent.toLowerCase();

      // Handle implicit multiplication when user writes e.g. "xsin" -> no, wait: handle "2x" (already separate tokens),
      // what about "xsin(x)" or "pix"? Check if rawIdent is a known word or starts with "x" followed by function?
      // Better: check if lower is known func/const or single char variable, or split "pix" -> "pi", "x" only if unambiguous.
      if (
        lower !== 'x' &&
        !KNOWN_CONSTANTS.has(lower) &&
        !FUNCTION_ALIASES[lower] &&
        lower !== 'nthroot' &&
        lower !== 'root' &&
        lower !== 'inf' &&
        lower !== 'infinity'
      ) {
        // Check common concatenated math tokens like "pix", "ex", "xsin", "xcos", "xln", "xabs"
        if (/^pi[a-z]+$/i.test(lower)) {
          tokens.push({ type: 'ident', value: 'pi', pos: start });
          const rest = rawIdent.slice(2);
          tokens.push({ type: 'ident', value: rest, pos: start + 2 });
          continue;
        }
        if (/^x(sin|cos|tan|tg|cot|cotg|ln|log|exp|sqrt|abs|arcsin|arccos|arctan|asin|acos|atan)$/i.test(lower)) {
          tokens.push({ type: 'ident', value: 'x', pos: start });
          tokens.push({ type: 'ident', value: lower.slice(1), pos: start + 1 });
          continue;
        }
      }

      tokens.push({ type: 'ident', value: rawIdent, pos: start });
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === '(' || ch === '[' || ch === '{') {
      tokens.push({ type: 'lparen', value: '(', pos: i });
      i++;
      continue;
    }

    if (ch === ')' || ch === ']' || ch === '}') {
      tokens.push({ type: 'rparen', value: ')', pos: i });
      i++;
      continue;
    }

    if (ch === '|') {
      tokens.push({ type: 'pipe', value: '|', pos: i });
      i++;
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',', pos: i });
      i++;
      continue;
    }

    return {
      ok: false,
      tokens: [],
      error:
        locale === 'en'
          ? `Invalid character '${ch}' at position ${i + 1}`
          : `Ký tự không hợp lệ '${ch}' tại vị trí ${i + 1}`,
    };
  }

  return { ok: true, tokens };
}

/**
 * Converts pipe tokens `|...|` into `abs(...)` tokens using contextual open/close detection.
 */
function preprocessPipes(tokens: Token[], locale: VTFsLocale = 'vi'): { ok: boolean; tokens: Token[]; error?: string } {
  // Determine whether each '|' opens or closes an abs(...) block
  const out: Token[] = [];
  let pipeDepth = 0;

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    if (tok.type !== 'pipe') {
      out.push(tok);
      continue;
    }

    const prev = out.length > 0 ? out[out.length - 1] : null;
    const prevEndsExpr =
      prev !== null &&
      (prev.type === 'number' || prev.type === 'ident' || prev.type === 'rparen');

    if (pipeDepth > 0 && prevEndsExpr) {
      // Closing pipe
      out.push({ type: 'rparen', value: ')', pos: tok.pos });
      pipeDepth--;
    } else {
      // Opening pipe (might need implicit multiplication if prevEndsExpr is true, handled later)
      out.push({ type: 'ident', value: 'abs', pos: tok.pos });
      out.push({ type: 'lparen', value: '(', pos: tok.pos });
      pipeDepth++;
    }
  }

  if (pipeDepth !== 0) {
    return {
      ok: false,
      tokens: [],
      error:
        locale === 'en'
          ? 'Unbalanced absolute value delimiters |...|'
          : 'Dấu giá trị tuyệt đối |...| không cân xứng',
    };
  }
  return { ok: true, tokens: out };
}

function insertImplicitMultiplication(tokens: Token[]): Token[] {
  const result: Token[] = [];
  const isFuncName = (t: Token) => {
    if (t.type !== 'ident') return false;
    const l = t.value.toLowerCase();
    return Boolean(FUNCTION_ALIASES[l]) || l === 'nthroot' || l === 'root';
  };

  for (let i = 0; i < tokens.length; i++) {
    const curr = tokens[i];
    if (i > 0) {
      const prev = tokens[i - 1];
      const prevIsValueEnd =
        prev.type === 'number' ||
        prev.type === 'rparen' ||
        (prev.type === 'ident' && !isFuncName(prev));
      const currIsValueStart =
        curr.type === 'number' ||
        curr.type === 'lparen' ||
        curr.type === 'ident';

      const isLikelyUnsupportedCall =
        prev.type === 'ident' &&
        curr.type === 'lparen' &&
        prev.value.length >= 2 &&
        prev.value.toLowerCase() !== 'pi';

      // Don't multiply funcName or multi-letter function call followed by '('
      if (prevIsValueEnd && currIsValueStart && !isLikelyUnsupportedCall) {
        result.push({ type: 'op', value: '*', pos: curr.pos });
      }
    }
    result.push(curr);
  }
  return result;
}

export function parseExpression(rawInput: string, locale: VTFsLocale = 'vi'): ParseResult {
  const isEn = locale === 'en';
  const normalizedInput = normalizeRawInput(rawInput);
  if (!normalizedInput) {
    return {
      ok: false,
      normalizedInput,
      errorCode: 'INVALID_EXPRESSION',
      errorMessage: isEn ? 'Function expression is empty.' : 'Biểu thức hàm số đang trống.',
      variablesFound: [],
    };
  }

  const tokRes = tokenize(normalizedInput, locale);
  if (!tokRes.ok) {
    return {
      ok: false,
      normalizedInput,
      errorCode: 'INVALID_EXPRESSION',
      errorMessage: tokRes.error,
      variablesFound: [],
    };
  }

  const pipeRes = preprocessPipes(tokRes.tokens, locale);
  if (!pipeRes.ok) {
    return {
      ok: false,
      normalizedInput,
      errorCode: 'INVALID_EXPRESSION',
      errorMessage: pipeRes.error,
      variablesFound: [],
    };
  }

  const tokens = insertImplicitMultiplication(pipeRes.tokens);
  let pos = 0;
  const variablesSet = new Set<string>();
  let unsupportedFunc: string | null = null;

  const peek = () => (pos < tokens.length ? tokens[pos] : null);
  const consume = () => tokens[pos++];

  function parseAddSub(): ASTNode {
    let node = parseMulDiv();
    while (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value as '+' | '-';
      const right = parseMulDiv();
      node = { type: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseMulDiv(): ASTNode {
    let node = parseUnary();
    while (peek()?.type === 'op' && (peek()!.value === '*' || peek()!.value === '/')) {
      const op = consume().value as '*' | '/';
      const right = parseUnary();
      node = { type: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseUnary(): ASTNode {
    if (peek()?.type === 'op' && peek()!.value === '-') {
      consume();
      const arg = parseUnary();
      if (arg.type === 'number') {
        return {
          type: 'number',
          value: -arg.value,
          raw: arg.raw.startsWith('-') ? arg.raw.slice(1) : `-${arg.raw}`,
          rational: arg.rational ? { num: -arg.rational.num, den: arg.rational.den } : undefined,
        };
      }
      return { type: 'unary', fn: 'neg', arg };
    }
    if (peek()?.type === 'op' && peek()!.value === '+') {
      consume();
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower(): ASTNode {
    const base = parsePrimary();
    if (peek()?.type === 'op' && peek()!.value === '^') {
      consume();
      // Right associative: x^2^3 = x^(2^3), also allows x^-2
      const exponent = parseUnary();
      return { type: 'binary', op: '^', left: base, right: exponent };
    }
    return base;
  }

  function parsePrimary(): ASTNode {
    const tok = peek();
    if (!tok) {
      throw new Error(
        isEn ? 'Unexpected end of expression (missing operand).' : 'Biểu thức kết thúc đột ngột (thiếu toán hạng).'
      );
    }

    if (tok.type === 'number') {
      consume();
      const val = Number(tok.value);
      if (!Number.isFinite(val)) {
        throw new Error(
          isEn
            ? `Number '${tok.value}' exceeds representable range.`
            : `Số '${tok.value}' vượt quá giới hạn biểu diễn.`
        );
      }
      return {
        type: 'number',
        value: val,
        raw: tok.value,
        rational: parseExactRationalLiteral(tok.value),
      };
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      const close = peek();
      if (!close || close.type !== 'rparen') {
        throw new Error(isEn ? 'Missing closing parenthesis )' : 'Thiếu dấu ngoặc đóng )');
      }
      consume();
      return inner;
    }

    if (tok.type === 'ident') {
      consume();
      const lower = tok.value.toLowerCase();

      if (lower === 'pi') {
        return { type: 'constant', name: 'pi' };
      }
      if (lower === 'e') {
        return { type: 'constant', name: 'e' };
      }
      if (lower === 'inf' || lower === 'infinity') {
        throw new Error(
          isEn
            ? 'Do not use infinity symbol ∞ directly inside a function expression.'
            : 'Không dùng ký hiệu vô cực ∞ trực tiếp bên trong biểu thức hàm số.'
        );
      }

      if (lower === 'nthroot' || lower === 'root') {
        if (peek()?.type !== 'lparen') {
          throw new Error(
            isEn
              ? `Function ${tok.value} requires parentheses, e.g. ${tok.value}(3, x).`
              : `Hàm ${tok.value} yêu cầu ngoặc đơn, ví dụ ${tok.value}(3, x).`
          );
        }
        consume();
        const first = parseAddSub();
        if (peek()?.type !== 'comma') {
          throw new Error(
            isEn
              ? `Function ${tok.value} requires 2 arguments: ${tok.value}(degree, expression).`
              : `Hàm ${tok.value} cần 2 đối số: ${tok.value}(bậc, biểu_thức).`
          );
        }
        consume();
        const second = parseAddSub();
        if (peek()?.type !== 'rparen') {
          throw new Error(
            isEn ? 'Missing closing parenthesis ) after nth-root function.' : 'Thiếu dấu ngoặc đóng ) sau hàm căn bậc n.'
          );
        }
        consume();
        if (lower === 'nthroot') {
          if (first.type !== 'number' || !Number.isInteger(first.value) || first.value < 2) {
            throw new Error(
              isEn
                ? 'Root index in nthroot(n, expr) must be an integer ≥ 2.'
                : 'Bậc căn trong nthroot(n, expr) phải là số nguyên ≥ 2.'
            );
          }
          return { type: 'nthroot', n: first.value, arg: second };
        } else {
          if (second.type !== 'number' || !Number.isInteger(second.value) || second.value < 2) {
            throw new Error(
              isEn
                ? 'Root index in root(expr, n) must be an integer ≥ 2.'
                : 'Bậc căn trong root(expr, n) phải là số nguyên ≥ 2.'
            );
          }
          return { type: 'nthroot', n: second.value, arg: first };
        }
      }

      const fnMapped = FUNCTION_ALIASES[lower];
      if (fnMapped) {
        // Support sin^2(x) notation: wait - if user wrote sin^2(x), '^' follows sin!
        // Handle trig power notation like sin^2(x) or cos^3(x)
        if (peek()?.type === 'op' && peek()!.value === '^') {
          consume();
          const powerNode = parseUnary();
          if (peek()?.type !== 'lparen') {
            throw new Error(
              isEn
                ? `Function ${tok.value}^(...) requires a parenthesized argument.`
                : `Hàm ${tok.value}^(...) cần đối số trong ngoặc đơn.`
            );
          }
          consume();
          const arg = parseAddSub();
          if (peek()?.type !== 'rparen') {
            throw new Error(
              isEn ? `Missing closing parenthesis ) for ${tok.value}.` : `Thiếu dấu ngoặc đóng ) cho ${tok.value}.`
            );
          }
          consume();
          return {
            type: 'binary',
            op: '^',
            left: { type: 'unary', fn: fnMapped, arg },
            right: powerNode,
          };
        }

        if (peek()?.type !== 'lparen') {
          // Allow shorthand like "sin x" if next token is variable/number without parens?
          // Better to allow single primary arg if user writes "sin x" or "ln x"
          const next = peek();
          if (next && (next.type === 'ident' || next.type === 'number')) {
            const arg = parsePrimary();
            return { type: 'unary', fn: fnMapped, arg };
          }
          throw new Error(
            isEn
              ? `Function ${tok.value} requires a parenthesized argument, e.g. ${tok.value}(x).`
              : `Hàm ${tok.value} cần đối số trong ngoặc đơn, ví dụ ${tok.value}(x).`
          );
        }
        consume();
        const arg = parseAddSub();
        if (peek()?.type !== 'rparen') {
          throw new Error(
            isEn ? `Missing closing parenthesis ) after ${tok.value}(...).` : `Thiếu dấu ngoặc đóng ) sau ${tok.value}(...).`
          );
        }
        consume();
        return { type: 'unary', fn: fnMapped, arg };
      }

      // Check if it looks like an unknown function call e.g. foo(x)
      if (peek()?.type === 'lparen') {
        unsupportedFunc = tok.value;
        throw new Error(
          isEn ? `Function '${tok.value}' is not yet supported.` : `Hàm '${tok.value}' chưa được hệ thống hỗ trợ.`
        );
      }

      // Otherwise treat as variable
      variablesSet.add(tok.value);
      return { type: 'variable', name: tok.value };
    }

    throw new Error(
      isEn
        ? `Unexpected token '${tok.value}' at position ${tok.pos + 1}.`
        : `Token không mong đợi '${tok.value}' tại vị trí ${tok.pos + 1}.`
    );
  }

  try {
    const ast = parseAddSub();
    if (pos < tokens.length) {
      return {
        ok: false,
        normalizedInput,
        errorCode: 'INVALID_EXPRESSION',
        errorMessage: isEn
          ? `Unexpected trailing syntax at '${tokens[pos].value}' (position ${tokens[pos].pos + 1}).`
          : `Cú pháp dư thừa tại '${tokens[pos].value}' (vị trí ${tokens[pos].pos + 1}).`,
        variablesFound: Array.from(variablesSet),
      };
    }

    const vars = Array.from(variablesSet);
    const nonX = vars.filter((v) => v !== 'x');
    if (nonX.length > 0) {
      return {
        ok: false,
        normalizedInput,
        errorCode: 'MULTIVARIABLE_NOT_SUPPORTED',
        errorMessage: isEn
          ? `Unsupported variables/parameters detected (${nonX.join(', ')}). Only single-variable functions in x are supported.`
          : `Phát hiện biến/tham số lạ (${nonX.join(', ')}). VTFs chỉ hỗ trợ hàm một biến x.`,
        variablesFound: vars,
      };
    }

    return {
      ok: true,
      ast,
      normalizedInput,
      variablesFound: vars,
    };
  } catch (err) {
    return {
      ok: false,
      normalizedInput,
      errorCode: unsupportedFunc ? 'UNSUPPORTED_FUNCTION' : 'INVALID_EXPRESSION',
      errorMessage:
        err instanceof Error
          ? err.message
          : isEn
            ? 'Expression syntax error.'
            : 'Lỗi phân tích cú pháp biểu thức.',
      variablesFound: Array.from(variablesSet),
    };
  }
}

export function parseBoundExpression(
  text: string,
  locale: VTFsLocale = 'vi'
): { ok: boolean; value?: number; exactAst?: ASTNode; isInf?: 'neg' | 'pos'; error?: string } {
  const isEn = locale === 'en';
  const s = text.trim().toLowerCase().replace(/π/g, 'pi').replace(/∞/g, 'inf').replace(/[−–—]/g, '-');
  if (s === '-inf' || s === '-infinity') return { ok: true, value: -Infinity, isInf: 'neg' };
  if (s === '+inf' || s === 'inf' || s === '+infinity' || s === 'infinity') return { ok: true, value: Infinity, isInf: 'pos' };

  const res = parseExpression(text, locale);
  if (!res.ok || !res.ast) {
    return { ok: false, error: res.errorMessage ?? (isEn ? 'Invalid study interval bound.' : 'Cận miền xét không hợp lệ.') };
  }
  if (res.variablesFound.length > 0) {
    return {
      ok: false,
      error: isEn ? 'Study interval bound must be a constant (no variable x).' : 'Cận miền xét phải là hằng số (không chứa biến x).',
    };
  }
  const val = evalConstantAst(res.ast);
  if (val === null || !Number.isFinite(val)) {
    return {
      ok: false,
      error: isEn ? 'Could not evaluate a finite numerical value for the bound.' : 'Không thể tính giá trị số hữu hạn của cận miền xét.',
    };
  }
  return { ok: true, value: val, exactAst: res.ast };
}

export function evalConstantAst(node: ASTNode): number | null {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'constant':
      return node.name === 'pi' ? Math.PI : Math.E;
    case 'variable':
      return null;
    case 'unary': {
      const a = evalConstantAst(node.arg);
      if (a === null) return null;
      switch (node.fn) {
        case 'neg': return -a;
        case 'sin': return Math.sin(a);
        case 'cos': return Math.cos(a);
        case 'tan': return Math.tan(a);
        case 'cot': return Math.abs(Math.sin(a)) < 1e-15 ? null : Math.cos(a) / Math.sin(a);
        case 'sec': return Math.abs(Math.cos(a)) < 1e-15 ? null : 1 / Math.cos(a);
        case 'csc': return Math.abs(Math.sin(a)) < 1e-15 ? null : 1 / Math.sin(a);
        case 'asin': return a < -1 || a > 1 ? null : Math.asin(a);
        case 'acos': return a < -1 || a > 1 ? null : Math.acos(a);
        case 'atan': return Math.atan(a);
        case 'ln': return a <= 0 ? null : Math.log(a);
        case 'log10': return a <= 0 ? null : Math.log10(a);
        case 'log2': return a <= 0 ? null : Math.log2(a);
        case 'exp': return Math.exp(a);
        case 'sqrt': return a < 0 ? null : Math.sqrt(a);
        case 'cbrt': return Math.cbrt(a);
        case 'abs': return Math.abs(a);
      }
    }
    case 'nthroot': {
      const a = evalConstantAst(node.arg);
      if (a === null) return null;
      const nVal = (node as any).n;
      if (nVal % 2 === 0 && a < 0) return null;
      return a < 0 ? -Math.pow(-a, 1 / nVal) : Math.pow(a, 1 / nVal);
    }
    case 'binary': {
      const l = evalConstantAst(node.left);
      const r = evalConstantAst(node.right);
      if (l === null || r === null) return null;
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r === 0 ? null : l / r;
        case '^': {
          if (l < 0 && !Number.isInteger(r)) return null;
          return Math.pow(l, r);
        }
      }
    }
  }
}

export function astContainsVariable(node: ASTNode): boolean {
  switch (node.type) {
    case 'number':
    case 'constant':
      return false;
    case 'variable':
      return true;
    case 'unary':
    case 'nthroot':
      return astContainsVariable(node.arg);
    case 'binary':
      return astContainsVariable(node.left) || astContainsVariable(node.right);
  }
}

export function astEqual(a: ASTNode, b: ASTNode): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'number':
      return a.value === (b as typeof a).value;
    case 'constant':
      return a.name === (b as typeof a).name;
    case 'variable':
      return a.name === (b as typeof a).name;
    case 'unary':
      return a.fn === (b as typeof a).fn && astEqual(a.arg, (b as typeof a).arg);
    case 'nthroot':
      return a.n === (b as typeof a).n && astEqual(a.arg, (b as typeof a).arg);
    case 'binary':
      return (
        a.op === (b as typeof a).op &&
        astEqual(a.left, (b as typeof a).left) &&
        astEqual(a.right, (b as typeof a).right)
      );
  }
}
