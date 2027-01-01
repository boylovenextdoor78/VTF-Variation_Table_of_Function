export const MATH_SERIF_FONT = `'Cambria Math', 'STIX Two Math', 'Latin Modern Math', 'Times New Roman', Times, serif`;

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const SUBSCRIPT_MAP: Record<string, string> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

const KNOWN_FUNCS = new Set([
  'arcsin',
  'arccos',
  'arctan',
  'arccot',
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'sinh',
  'cosh',
  'tanh',
  'ln',
  'log',
  'exp',
]);

const GREEK_MAP: Record<string, string> = {
  pi: 'π',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  theta: 'θ',
  phi: 'φ',
  infty: '∞',
  in: '∈',
  mathbb: '',
  cdot: '·',
  times: '×',
  pm: '±',
  mp: '∓',
  approx: '≈',
  le: '≤',
  ge: '≥',
  ne: '≠',
  nexists: '∄',
};

function charWidthSerif(ch: string, fontSize: number, italic = false): number {
  if (ch === ' ') return fontSize * 0.25;
  if (ch === '·') return fontSize * 0.34;
  if (ch === '1' || ch === 'i' || ch === 'l' || ch === 'j') return fontSize * 0.44;
  if (ch === '(' || ch === ')' || ch === '[' || ch === ']') return fontSize * 0.34;
  if (ch === '′') return fontSize * 0.32;
  if ('.,:;!'.includes(ch)) return fontSize * 0.28;
  if ('+−-±∓=≈'.includes(ch)) return fontSize * 0.62;
  if ('∞πmMwW'.includes(ch)) return fontSize * 0.78;
  if ('∄…∈ℤ'.includes(ch)) return fontSize * 0.74;
  if (/[0-9]/.test(ch)) return fontSize * 0.52;
  if (/[a-z]/.test(ch)) return fontSize * (italic ? 0.5 : 0.48);
  if (/[A-Z]/.test(ch)) return fontSize * 0.64;
  return fontSize * 0.54;
}

function measureTextSerif(text: string, fontSize: number, italic = false): number {
  let w = 0;
  for (const ch of text) w += charWidthSerif(ch, fontSize, italic);
  return w;
}

// ============================================================
// MATH BOX AST (2D VECTOR TYPESETTER)
// ============================================================

export type MathNode =
  | { kind: 'run'; text: string; fontSize: number; italic: boolean; weight: string }
  | { kind: 'space'; width: number }
  | { kind: 'row'; items: MathNode[] }
  | { kind: 'frac'; num: MathNode; den: MathNode; fontSize: number }
  | { kind: 'sqrt'; inner: MathNode; index?: MathNode; fontSize: number }
  | { kind: 'supsub'; base: MathNode; sup?: MathNode; sub?: MathNode; fontSize: number }
  | { kind: 'parens'; inner: MathNode; fontSize: number; left: string; right: string };

export interface LayoutBox {
  width: number;
  ascent: number;
  descent: number;
  render: (originX: number, axisY: number, color: string) => string;
}

const MIN_FONT_SIZE = 9;

function scaledSize(base: number, factor: number): number {
  return Math.max(MIN_FONT_SIZE, Math.round(base * factor * 10) / 10);
}

// ============================================================
// LATEX PARSER (SUBSET FOR VTFs EXACT OUTPUT)
// ============================================================

class LatexParser {
  private s: string;
  private pos = 0;

  constructor(latex: string) {
    this.s = latex.trim();
  }

  private peek(): string {
    return this.pos < this.s.length ? this.s[this.pos] : '';
  }

  private skipSpaces(): void {
    while (this.pos < this.s.length && /\s/.test(this.s[this.pos])) {
      this.pos++;
    }
  }

  private readGroup(fontSize: number): MathNode {
    this.skipSpaces();
    if (this.peek() === '{') {
      this.pos++;
      const inner = this.parseSequence(fontSize, '}');
      if (this.peek() === '}') this.pos++;
      return inner;
    }
    return this.parseAtom(fontSize);
  }

  private readRawBraceContent(): string {
    this.skipSpaces();
    if (this.peek() !== '{') return this.s[this.pos++] ?? '';
    this.pos++;
    let depth = 1;
    const start = this.pos;
    while (this.pos < this.s.length && depth > 0) {
      const ch = this.s[this.pos++];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    return this.s.slice(start, this.pos - 1);
  }

  private readBracketContent(): string {
    this.skipSpaces();
    if (this.peek() !== '[') return '';
    this.pos++;
    const start = this.pos;
    while (this.pos < this.s.length && this.s[this.pos] !== ']') {
      this.pos++;
    }
    const content = this.s.slice(start, this.pos);
    if (this.peek() === ']') this.pos++;
    return content;
  }

  private readCommandName(): string {
    let name = '';
    while (this.pos < this.s.length && /[a-zA-Z]/.test(this.s[this.pos])) {
      name += this.s[this.pos++];
    }
    return name;
  }

  public parseSequence(fontSize: number, stopChar?: string): MathNode {
    const items: MathNode[] = [];
    while (this.pos < this.s.length) {
      this.skipSpaces();
      if (this.pos >= this.s.length) break;
      const ch = this.peek();
      if (stopChar && ch === stopChar) break;
      if (ch === '\\' && this.s.startsWith('\\right', this.pos)) break;

      const atom = this.parseAtomWithScripts(fontSize, items.length === 0);
      items.push(atom);
    }
    if (items.length === 0) return { kind: 'space', width: 0 };
    if (items.length === 1) return items[0];
    return { kind: 'row', items };
  }

  private parseAtomWithScripts(fontSize: number, isStartOfGroup: boolean): MathNode {
    const base = this.parseAtom(fontSize, isStartOfGroup);
    let sup: MathNode | undefined;
    let sub: MathNode | undefined;

    while (this.pos < this.s.length) {
      this.skipSpaces();
      const ch = this.peek();
      if (ch === '^') {
        this.pos++;
        sup = this.readGroup(scaledSize(fontSize, 0.7));
      } else if (ch === '_') {
        this.pos++;
        sub = this.readGroup(scaledSize(fontSize, 0.7));
      } else {
        break;
      }
    }

    if (sup || sub) {
      return { kind: 'supsub', base, sup, sub, fontSize };
    }
    return base;
  }

  private parseAtom(fontSize: number, isStartOfGroup = false): MathNode {
    this.skipSpaces();
    const ch = this.peek();
    if (!ch) return { kind: 'space', width: 0 };

    if (ch === '{') {
      this.pos++;
      const inner = this.parseSequence(fontSize, '}');
      if (this.peek() === '}') this.pos++;
      return inner;
    }

    if (ch === '\\') {
      this.pos++;
      const next = this.peek();
      if (!/[a-zA-Z]/.test(next)) {
        this.pos++;
        // Spacing commands \! \, \; \:
        if (next === '!' || next === ',' || next === ';' || next === ':') {
          return { kind: 'space', width: next === '!' ? 0 : fontSize * 0.14 };
        }
        return { kind: 'run', text: next, fontSize, italic: false, weight: '500' };
      }

      const cmd = this.readCommandName();
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const subFs = scaledSize(fontSize, cmd === 'tfrac' ? 0.72 : 0.84);
        const num = this.readGroup(subFs);
        const den = this.readGroup(subFs);
        return { kind: 'frac', num, den, fontSize };
      }
      if (cmd === 'sqrt') {
        let indexNode: MathNode | undefined;
        this.skipSpaces();
        if (this.peek() === '[') {
          const idxStr = this.readBracketContent();
          if (idxStr) {
            indexNode = new LatexParser(idxStr).parseSequence(scaledSize(fontSize, 0.58));
          }
        }
        const inner = this.readGroup(fontSize);
        return { kind: 'sqrt', inner, index: indexNode, fontSize };
      }
      if (cmd === 'left') {
        this.skipSpaces();
        let leftDelim = this.s[this.pos++] ?? '(';
        if (leftDelim === '\\') {
          const dCmd = this.readCommandName();
          leftDelim = dCmd === '{' ? '{' : dCmd === 'lbrace' ? '{' : '(';
        }
        if (leftDelim === '.') leftDelim = '';
        const inner = this.parseSequence(fontSize);
        let rightDelim = ')';
        if (this.s.startsWith('\\right', this.pos)) {
          this.pos += 6;
          this.skipSpaces();
          rightDelim = this.s[this.pos++] ?? ')';
          if (rightDelim === '\\') {
            const dCmd = this.readCommandName();
            rightDelim = dCmd === '}' ? '}' : dCmd === 'rbrace' ? '}' : ')';
          }
          if (rightDelim === '.') rightDelim = '';
        }
        return { kind: 'parens', inner, fontSize, left: leftDelim, right: rightDelim };
      }
      if (cmd === 'quad' || cmd === 'qquad') {
        return { kind: 'space', width: fontSize * (cmd === 'quad' ? 0.6 : 1.1) };
      }
      if (cmd === 'text' || cmd === 'mathrm' || cmd === 'operatorname') {
        const txt = this.readRawBraceContent();
        return { kind: 'run', text: txt, fontSize, italic: false, weight: '500' };
      }
      if (KNOWN_FUNCS.has(cmd)) {
        return { kind: 'run', text: cmd, fontSize, italic: false, weight: '500' };
      }
      if (cmd in GREEK_MAP) {
        const sym = GREEK_MAP[cmd];
        return {
          kind: 'run',
          text: sym,
          fontSize,
          italic: false,
          weight: cmd === 'infty' ? '400' : '500',
        };
      }
      return { kind: 'run', text: cmd, fontSize, italic: false, weight: '500' };
    }

    if (ch === '(') {
      this.pos++;
      const inner = this.parseSequence(fontSize, ')');
      if (this.peek() === ')') this.pos++;
      return { kind: 'parens', inner, fontSize, left: '(', right: ')' };
    }

    // Digits run (e.g. 603, 93, 125)
    if (/[0-9]/.test(ch)) {
      let digits = '';
      while (this.pos < this.s.length && /[0-9.]/.test(this.s[this.pos])) {
        digits += this.s[this.pos++];
      }
      return { kind: 'run', text: digits, fontSize, italic: false, weight: '500' };
    }

    // Binary/unary operators
    if (ch === '+' || ch === '-' || ch === '−') {
      this.pos++;
      const sym = ch === '-' ? '−' : ch;
      if (isStartOfGroup) {
        return {
          kind: 'row',
          items: [
            { kind: 'run', text: sym, fontSize, italic: false, weight: '500' },
            { kind: 'space', width: fontSize * 0.08 },
          ],
        };
      }
      return {
        kind: 'row',
        items: [
          { kind: 'space', width: fontSize * 0.2 },
          { kind: 'run', text: sym, fontSize, italic: false, weight: '500' },
          { kind: 'space', width: fontSize * 0.2 },
        ],
      };
    }

    if (ch === '/') {
      this.pos++;
      return { kind: 'run', text: '/', fontSize, italic: false, weight: '500' };
    }

    // Letters (italic variables/constants like x, y, e, k)
    if (/[a-zA-Z]/.test(ch)) {
      this.pos++;
      return { kind: 'run', text: ch, fontSize, italic: true, weight: '500' };
    }

    // Fallback single Unicode glyph
    this.pos++;
    return { kind: 'run', text: ch, fontSize, italic: false, weight: '500' };
  }
}

// ============================================================
// LAYOUT ENGINE
// ============================================================

export function layoutMathNode(node: MathNode): LayoutBox {
  switch (node.kind) {
    case 'space':
      return {
        width: node.width,
        ascent: 0,
        descent: 0,
        render: () => '',
      };

    case 'run': {
      const w = measureTextSerif(node.text, node.fontSize, node.italic);
      const halfH = node.fontSize * 0.56;
      return {
        width: w,
        ascent: halfH,
        descent: halfH,
        render: (ox, ay, color) => {
          const styleAttr = node.italic ? ' font-style="italic"' : '';
          return `<text x="${(ox + w / 2).toFixed(2)}" y="${ay.toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="${color}" font-family="${MATH_SERIF_FONT}" font-size="${node.fontSize}"${styleAttr} font-weight="${node.weight}">${escapeXml(node.text)}</text>`;
        },
      };
    }

    case 'row': {
      const children = node.items.map(layoutMathNode);
      const totalW = children.reduce((acc, c) => acc + c.width, 0);
      const ascent = children.reduce((acc, c) => Math.max(acc, c.ascent), 0);
      const descent = children.reduce((acc, c) => Math.max(acc, c.descent), 0);
      return {
        width: totalW,
        ascent,
        descent,
        render: (ox, ay, color) => {
          let x = ox;
          const parts: string[] = [];
          for (const c of children) {
            const s = c.render(x, ay, color);
            if (s) parts.push(s);
            x += c.width;
          }
          return parts.join('');
        },
      };
    }

    case 'frac': {
      const numBox = layoutMathNode(node.num);
      const denBox = layoutMathNode(node.den);
      const sidePad = Math.max(2.5, node.fontSize * 0.16);
      const barW = Math.max(numBox.width, denBox.width) + sidePad * 2;
      const gapAbove = Math.max(2.5, node.fontSize * 0.16);
      const gapBelow = Math.max(2.8, node.fontSize * 0.18);
      const ascent = gapAbove + numBox.descent + numBox.ascent;
      const descent = gapBelow + denBox.ascent + denBox.descent;
      const strokeW = node.fontSize >= 14 ? 1.05 : 0.9;

      return {
        width: barW,
        ascent,
        descent,
        render: (ox, ay, color) => {
          const numX = ox + (barW - numBox.width) / 2;
          const denX = ox + (barW - denBox.width) / 2;
          const numAxisY = ay - gapAbove - numBox.descent;
          const denAxisY = ay + gapBelow + denBox.ascent;
          const barSvg = `<line x1="${ox.toFixed(2)}" y1="${ay.toFixed(2)}" x2="${(ox + barW).toFixed(2)}" y2="${ay.toFixed(2)}" stroke="${color}" stroke-width="${strokeW}" shape-rendering="crispEdges" />`;
          return numBox.render(numX, numAxisY, color) + barSvg + denBox.render(denX, denAxisY, color);
        },
      };
    }

    case 'sqrt': {
      const innerBox = layoutMathNode(node.inner);
      const idxBox = node.index ? layoutMathNode(node.index) : null;
      const radLead = Math.max(7.5, node.fontSize * 0.5);
      const idxExtra = idxBox ? Math.max(0, idxBox.width - radLead * 0.35) : 0;
      const topPad = Math.max(2.4, node.fontSize * 0.16);
      const rightPad = 2;
      const ascent = innerBox.ascent + topPad;
      const descent = innerBox.descent + 1;
      const totalW = idxExtra + radLead + innerBox.width + rightPad;
      const barStroke = node.fontSize >= 14 ? 1.0 : 0.88;

      return {
        width: totalW,
        ascent,
        descent,
        render: (ox, ay, color) => {
          const x0 = ox + idxExtra;
          const yTop = ay - innerBox.ascent - topPad + 0.6;
          const yBot = ay + innerBox.descent;
          const xTick = x0 + 0.5;
          const yTick = ay + innerBox.descent * 0.12;
          const xElbow = x0 + radLead * 0.36;
          const xPeak = x0 + radLead * 0.86;
          const xEnd = ox + totalW;

          const pathD =
            `M ${xTick.toFixed(2)},${(yTick + 0.4).toFixed(2)} ` +
            `L ${(xTick + 1.4).toFixed(2)},${(yTick - 0.5).toFixed(2)} ` +
            `L ${xElbow.toFixed(2)},${yBot.toFixed(2)} ` +
            `L ${xPeak.toFixed(2)},${yTop.toFixed(2)}`;

          const hookSvg = `<path d="${pathD}" fill="none" stroke="${color}" stroke-width="${(barStroke + 0.1).toFixed(2)}" stroke-linejoin="miter" stroke-linecap="butt" shape-rendering="geometricPrecision" />`;
          const barSvg = `<line x1="${(xPeak - 0.3).toFixed(2)}" y1="${yTop.toFixed(2)}" x2="${xEnd.toFixed(2)}" y2="${yTop.toFixed(2)}" stroke="${color}" stroke-width="${barStroke}" shape-rendering="crispEdges" />`;
          const idxSvg = idxBox ? idxBox.render(ox, ay - innerBox.ascent * 0.35, color) : '';
          return idxSvg + hookSvg + barSvg + innerBox.render(x0 + radLead, ay, color);
        },
      };
    }

    case 'supsub': {
      const baseBox = layoutMathNode(node.base);
      const supBox = node.sup ? layoutMathNode(node.sup) : null;
      const subBox = node.sub ? layoutMathNode(node.sub) : null;
      const scriptGap = 1.1;
      const scriptW = Math.max(supBox?.width ?? 0, subBox?.width ?? 0);
      const supShift = supBox ? baseBox.ascent * 0.72 + supBox.descent * 0.35 : 0;
      const subShift = subBox ? baseBox.descent * 0.6 + subBox.ascent * 0.2 : 0;
      const ascent = Math.max(baseBox.ascent, supBox ? supShift + supBox.ascent : 0);
      const descent = Math.max(baseBox.descent, subBox ? subShift + subBox.descent : 0);
      return {
        width: baseBox.width + scriptGap + scriptW,
        ascent,
        descent,
        render: (ox, ay, color) => {
          let out = baseBox.render(ox, ay, color);
          const sx = ox + baseBox.width + scriptGap;
          if (supBox) out += supBox.render(sx, ay - supShift, color);
          if (subBox) out += subBox.render(sx, ay + subShift, color);
          return out;
        },
      };
    }

    case 'parens': {
      const innerBox = layoutMathNode(node.inner);
      const innerH = innerBox.ascent + innerBox.descent;
      const useCurved = innerH > node.fontSize * 1.4;
      const pPad = useCurved ? Math.max(5.5, innerH * 0.17) : charWidthSerif('(', node.fontSize);
      const leftW = node.left ? pPad : 0;
      const rightW = node.right ? pPad : 0;
      const gap = useCurved ? 1.5 : 0.4;
      const ascent = innerBox.ascent + (useCurved ? 2 : 0);
      const descent = innerBox.descent + (useCurved ? 2 : 0);
      const totalW = leftW + gap + innerBox.width + gap + rightW;

      return {
        width: totalW,
        ascent,
        descent,
        render: (ox, ay, color) => {
          const yTop = ay - ascent + 1;
          const yBot = ay + descent - 1;
          let leftSvg = '';
          let rightSvg = '';

          if (node.left) {
            if (useCurved && node.left === '(') {
              const xOuter = ox + 1.2;
              const xInner = ox + leftW - 0.5;
              const d = `M ${xInner.toFixed(2)},${yTop.toFixed(2)} Q ${(xOuter - 1.2).toFixed(2)},${ay.toFixed(2)} ${xInner.toFixed(2)},${yBot.toFixed(2)}`;
              leftSvg = `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.15" shape-rendering="geometricPrecision" />`;
            } else {
              leftSvg = `<text x="${(ox + leftW / 2).toFixed(2)}" y="${ay.toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="${color}" font-family="${MATH_SERIF_FONT}" font-size="${node.fontSize}" font-weight="400">${escapeXml(node.left)}</text>`;
            }
          }

          if (node.right) {
            const rx = ox + leftW + gap + innerBox.width + gap;
            if (useCurved && node.right === ')') {
              const xInner = rx + 0.5;
              const xOuter = rx + rightW - 1.2;
              const d = `M ${xInner.toFixed(2)},${yTop.toFixed(2)} Q ${(xOuter + 1.2).toFixed(2)},${ay.toFixed(2)} ${xInner.toFixed(2)},${yBot.toFixed(2)}`;
              rightSvg = `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.15" shape-rendering="geometricPrecision" />`;
            } else {
              rightSvg = `<text x="${(rx + rightW / 2).toFixed(2)}" y="${ay.toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="${color}" font-family="${MATH_SERIF_FONT}" font-size="${node.fontSize}" font-weight="400">${escapeXml(node.right)}</text>`;
            }
          }

          return leftSvg + innerBox.render(ox + leftW + gap, ay, color) + rightSvg;
        },
      };
    }
  }
}

// ============================================================
// PUBLIC HELPERS FOR SVG RENDERER
// ============================================================

export function buildLatexMathBox(latex: string, fontSize = 15.5): LayoutBox {
  const parser = new LatexParser(latex);
  const node = parser.parseSequence(fontSize);
  return layoutMathNode(node);
}

/**
 * Formats alias symbols like x₁, y₁, y₂ into a crisp italic base + lowered serif subscript LayoutBox.
 */
export function buildAliasMathBox(alias: string, fontSize = 16): LayoutBox {
  const m = alias.match(/^([a-zA-Z])([₀₁₂₃₄₅₆₇₈₉]+)$/);
  if (m) {
    const digits = [...m[2]].map((c) => SUBSCRIPT_MAP[c] ?? c).join('');
    const node: MathNode = {
      kind: 'supsub',
      base: { kind: 'run', text: m[1], fontSize, italic: true, weight: '500' },
      sub: { kind: 'run', text: digits, fontSize: scaledSize(fontSize, 0.7), italic: false, weight: '500' },
      fontSize,
    };
    return layoutMathNode(node);
  }
  return layoutMathNode({ kind: 'run', text: alias, fontSize, italic: false, weight: '500' });
}

export function buildPlainTextMathBox(text: string, fontSize = 15.5, weight = '500'): LayoutBox {
  return layoutMathNode({ kind: 'run', text, fontSize, italic: false, weight });
}

/**
 * Renders a LayoutBox horizontally aligned with anchor 'middle' | 'start' | 'end' at (anchorX, axisY).
 */
export function renderAnchoredMathBox(
  box: LayoutBox,
  anchorX: number,
  axisY: number,
  anchor: 'middle' | 'start' | 'end',
  color: string,
  titleText?: string
): string {
  const originX =
    anchor === 'middle'
      ? anchorX - box.width / 2
      : anchor === 'end'
        ? anchorX - box.width
        : anchorX;
  const inner = box.render(originX, axisY, color);
  if (titleText) {
    return `<g><title>${escapeXml(titleText)}</title>${inner}</g>`;
  }
  return `<g>${inner}</g>`;
}
