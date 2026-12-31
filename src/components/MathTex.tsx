import katex from 'katex';
import { useMemo } from 'react';

interface MathTexProps {
  tex: string;
  displayMode?: boolean;
  /** Promote top-level (non-exponent) \frac{...}{...} to \dfrac{...}{...} for larger, crisper numerators and denominators */
  displayFractions?: boolean;
  className?: string;
}

/**
 * Promotes \frac{...}{...} to \dfrac{...}{...} when not inside a superscript/subscript group,
 * keeping nested exponents compact while rendering main rational P(x)/Q(x) blocks at display scale.
 */
export function promoteDisplayFractions(input: string): { tex: string; hasDisplayFraction: boolean } {
  let out = '';
  let hasDisplayFraction = false;
  let i = 0;
  // Track stack of whether each '{' group is a script (^{...} or _{...})
  const scriptStack: boolean[] = [];
  let scriptDepth = 0;

  while (i < input.length) {
    const ch = input[i];
    if (ch === '{') {
      let k = i - 1;
      while (k >= 0 && input[k] === ' ') k--;
      const isScript = k >= 0 && (input[k] === '^' || input[k] === '_');
      scriptStack.push(isScript);
      if (isScript) scriptDepth++;
      out += ch;
      i++;
      continue;
    }
    if (ch === '}') {
      const wasScript = scriptStack.pop();
      if (wasScript) scriptDepth = Math.max(0, scriptDepth - 1);
      out += ch;
      i++;
      continue;
    }
    if (
      ch === '\\' &&
      input.startsWith('\\frac', i) &&
      (i === 0 || !/[a-zA-Z]/.test(input[i - 1]))
    ) {
      const after = i + 5;
      let nextIdx = after;
      while (nextIdx < input.length && input[nextIdx] === ' ') nextIdx++;
      if (input[nextIdx] === '{' && scriptDepth === 0) {
        out += '\\dfrac';
        hasDisplayFraction = true;
        i = after;
        continue;
      }
    }
    if (
      ch === '\\' &&
      (input.startsWith('\\dfrac', i) || input.startsWith('\\cfrac', i))
    ) {
      hasDisplayFraction = true;
    }
    out += ch;
    i++;
  }

  return { tex: out, hasDisplayFraction };
}

export function MathTex({
  tex,
  displayMode = false,
  displayFractions = false,
  className = '',
}: MathTexProps) {
  const { html, effectiveTex } = useMemo(() => {
    const processed = displayFractions && !displayMode ? promoteDisplayFractions(tex).tex : tex;
    try {
      return {
        effectiveTex: processed,
        html: katex.renderToString(processed, {
          displayMode,
          throwOnError: false,
          strict: false,
        }),
      };
    } catch {
      return { effectiveTex: processed, html: '' };
    }
  }, [tex, displayMode, displayFractions]);

  if (!html) {
    return <span className={`font-mono ${className}`}>{effectiveTex}</span>;
  }

  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
