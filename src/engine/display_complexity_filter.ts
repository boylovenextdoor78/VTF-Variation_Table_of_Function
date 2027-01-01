import { ExactNumberFormat } from './types';

export type DisplayComplexityDecision = 'exact' | 'approximate';

/**
 * Counts structural LaTeX characters (commands, braces, coefficients, operators)
 * excluding purely cosmetic sizing/spacing tokens and rounded decimal digit runs.
 */
export function countLatexStructuralChars(latex: string): number {
  return latex
    .replace(/\\left|\\right|\\!|\\,|\\;|\\:|\\quad|\\qquad/g, '')
    .replace(/\\dfrac/g, '\\frac')
    .replace(/\s+/g, '')
    .length;
}

/**
 * Computes the maximum brace nesting depth of `\sqrt{...}` inside a LaTeX string.
 * Returns >= 2 for nested radicals such as `\sqrt{a + b\sqrt{c}}`.
 */
function maxSqrtNestingDepth(latex: string): number {
  let maxDepth = 0;
  let i = 0;

  const findMatchingBrace = (openIdx: number): number => {
    let depth = 0;
    for (let k = openIdx; k < latex.length; k++) {
      if (latex[k] === '{' && (k === 0 || latex[k - 1] !== '\\')) depth++;
      else if (latex[k] === '}' && (k === 0 || latex[k - 1] !== '\\')) {
        depth--;
        if (depth === 0) return k;
      }
    }
    return latex.length - 1;
  };

  const scan = (start: number, end: number, currentDepth: number) => {
    let pos = start;
    while (pos <= end) {
      const idx = latex.indexOf('\\sqrt', pos);
      if (idx === -1 || idx > end) break;
      let cursor = idx + 5;
      // Optional root index [n]
      if (latex[cursor] === '[') {
        const closeBracket = latex.indexOf(']', cursor + 1);
        if (closeBracket === -1 || closeBracket > end) break;
        cursor = closeBracket + 1;
      }
      while (cursor <= end && latex[cursor] === ' ') cursor++;
      if (latex[cursor] === '{') {
        const closeBrace = findMatchingBrace(cursor);
        const nextDepth = currentDepth + 1;
        if (nextDepth > maxDepth) maxDepth = nextDepth;
        scan(cursor + 1, closeBrace - 1, nextDepth);
        pos = closeBrace + 1;
      } else {
        pos = cursor + 1;
      }
    }
  };

  while (i < latex.length) {
    scan(i, latex.length - 1, 0);
    break;
  }
  return maxDepth;
}

/**
 * Checks if LaTeX contains cube/higher roots (Cardano/Ferrari style or complex nth roots).
 */
function hasHigherOrderRoot(latex: string): boolean {
  const re = /\\sqrt\s*\[([^\]]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(latex)) !== null) {
    const order = parseInt(m[1].trim(), 10);
    if (!Number.isFinite(order) || order >= 3) return true;
  }
  return /cbrt|nthroot/i.test(latex);
}

/**
 * Checks whether a LaTeX expression represents a rejected transcendental/non-elementary root
 * (Lambert W, ProductLog, etc.).
 */
function hasUnsupportedClosedForm(latex: string): boolean {
  return /\\operatorname\{?W|ProductLog|\bW_\{?-?\d|Lambert|Hypergeometric/i.test(latex);
}

/**
 * Checks whether a LaTeX expression is a clean basic inverse-trig expression
 * such as `\arcsin(\frac{\sqrt{a}}{b}) + k\pi` or `\pi - \arcsin(\frac{1}{4})`.
 */
function isCleanInverseTrigLatex(latex: string): boolean {
  const stripped = latex
    .replace(/\\left|\\right|\\!|\\,|\\;|\\:|\\quad/g, '')
    .replace(/\s+/g, '');
  if (!/\\(arcsin|arccos|arctan|arccot)\(/.test(stripped)) return false;
  if (hasHigherOrderRoot(stripped) || maxSqrtNestingDepth(stripped) >= 2) return false;
  // Disallow nested inverse trig or exponential/log mixing inside inverse trig
  const countArc = (stripped.match(/\\(arcsin|arccos|arctan|arccot)/g) || []).length;
  if (countArc > 1) return false;
  if (/\\ln|\\log|e\^|\\exp/.test(stripped)) return false;
  return countLatexStructuralChars(latex) <= 48;
}

/**
 * Checks whether a LaTeX expression is a compact analytic constant involving e, pi, or ln:
 * e^{-1/e}, e^{-e}, e^a, \ln(a/b), \frac{a}{e^b}, \frac{a e^b}{c}, etc.
 */
function isCompactTranscendentalLatex(latex: string): boolean {
  const stripped = latex
    .replace(/\\left|\\right|\\!|\\,|\\;|\\:|\\quad/g, '')
    .replace(/\s+/g, '');
  if (hasHigherOrderRoot(stripped) || maxSqrtNestingDepth(stripped) >= 2) return false;
  if (countLatexStructuralChars(latex) > 36) return false;
  return (
    /^[+-]?(\d+)?e(\^\{?[+-]?(\d+|1\/e|e|\d+\/\d+|-1\/e|-e)\}?)?$/.test(stripped) ||
    /^[+-]?\\frac\{-?\d*(e(\^\{?[+-]?(\d+|\d+\/\d+)\}?)?)?\}\{-?\d*(e(\^\{?[+-]?(\d+|\d+\/\d+)\}?)?)?\}$/.test(stripped) ||
    /^[+-]?\\ln\(\\frac\{\d+\}\{\d+\}\)$/.test(stripped) ||
    /^[+-]?\\ln\(\d+\)$/.test(stripped) ||
    /^[+-]?\\frac\{-?\d*\\ln\(\d+\)\}\{\d+\}$/.test(stripped)
  );
}

/**
 * Display Complexity Filter for variation table cells:
 * - Returns 'exact' for clean rationals, single/two quadratic radicals, basic inverse-trig,
 *   special pi multiples, and compact e/ln constants (always rendered as stacked 2D math).
 * - Returns 'approximate' for Cardano/Ferrari roots, nested radicals (>= 2 layers),
 *   complex higher-degree roots, Lambert W / non-elementary forms, or LaTeX > 40 structural chars.
 */
export function classifyDisplayComplexity(
  exact?: ExactNumberFormat | null,
  isCardanoNumerical = false
): DisplayComplexityDecision {
  if (isCardanoNumerical) return 'approximate';
  if (!exact || !exact.isExact) return 'approximate';

  const latex = (exact.latex || '').trim();
  if (!latex) return 'approximate';

  // Always keep infinities exact
  if (latex === '+\\infty' || latex === '-\\infty' || latex === '\\infty') {
    return 'exact';
  }

  // Group 2 hard rejections
  if (hasUnsupportedClosedForm(latex)) return 'approximate';
  if (hasHigherOrderRoot(latex)) return 'approximate';
  if (maxSqrtNestingDepth(latex) >= 2) return 'approximate';

  // Check clean inverse-trig allowance (slightly larger structural budget due to command name)
  if (isCleanInverseTrigLatex(latex)) {
    return 'exact';
  }

  // Check compact analytic constants with e, ln
  if (isCompactTranscendentalLatex(latex)) {
    return 'exact';
  }

  // Structural LaTeX length cap (does NOT apply to rounded decimal strings)
  const structuralLen = countLatexStructuralChars(latex);
  if (structuralLen > 40) {
    return 'approximate';
  }

  // Allow pure integers, simplified rationals, single/two quadratic radicals, and pi multiples/combos
  if (/^[+-]?\d+$/.test(latex.replace(/\s+/g, ''))) {
    return 'exact';
  }

  return 'exact';
}
