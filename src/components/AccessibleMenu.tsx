import { ChevronDown } from 'lucide-react';
import { ReactNode, useEffect, useId, useRef, useState } from 'react';

interface AccessibleMenuProps {
  label: ReactNode;
  triggerClassName?: string;
  panelClassName?: string;
  align?: 'left' | 'right';
  ariaLabel?: string;
  children: (close: () => void) => ReactNode;
}

export function AccessibleMenu({
  label,
  triggerClassName = '',
  panelClassName = '',
  align = 'left',
  ariaLabel,
  children,
}: AccessibleMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const panel = panelRef.current;
        if (!panel) return;
        const items = Array.from(
          panel.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])'
          )
        );
        if (items.length === 0) return;
        const currentIndex = items.indexOf(document.activeElement as HTMLElement);
        if (currentIndex === -1 && e.key === 'ArrowDown') {
          e.preventDefault();
          items[0].focus();
        } else if (currentIndex !== -1) {
          if ((document.activeElement as HTMLElement)?.tagName === 'INPUT') return;
          e.preventDefault();
          const delta = e.key === 'ArrowDown' ? 1 : -1;
          const next = (currentIndex + delta + items.length) % items.length;
          items[next].focus();
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const alignClass = align === 'right' ? 'right-0' : 'left-0';

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-400 whitespace-nowrap ${triggerClassName}`}
      >
        {label}
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="menu"
          className={`absolute top-full z-40 mt-1.5 min-w-[210px] max-w-[calc(100vw-24px)] rounded-md border border-slate-700 bg-[#0b1120] p-1.5 shadow-2xl ${alignClass} ${panelClassName}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
