import katex from 'katex';
import { useMemo } from 'react';

interface MathTexProps {
  tex: string;
  displayMode?: boolean;
  className?: string;
}

export function MathTex({ tex, displayMode = false, className = '' }: MathTexProps) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, {
        displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      return '';
    }
  }, [tex, displayMode]);

  if (!html) {
    return <span className={`font-mono ${className}`}>{tex}</span>;
  }

  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
