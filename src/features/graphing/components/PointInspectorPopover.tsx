import { Check, Copy, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ResolvedLocale } from '../../../i18n';
import {
  formatCopyPair,
  formatExactSymbolicCopyPair,
  getPlotPointKindLabel,
  PlotPointItem,
} from '../core/pointsAndIntersections';
import { GraphTheme } from '../core/types';

interface PointInspectorPopoverProps {
  points: PlotPointItem[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  anchorPx: { x: number; y: number };
  containerSize: { width: number; height: number };
  onClose: () => void;
  theme: GraphTheme;
  locale: ResolvedLocale;
}

export function PointInspectorPopover({
  points,
  selectedIndex,
  onSelectIndex,
  anchorPx,
  containerSize,
  onClose,
  theme,
  locale,
}: PointInspectorPopoverProps) {
  const isEn = locale === 'en';
  const isDark = theme === 'dark';
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const manualCopyInputRef = useRef<HTMLInputElement | null>(null);
  const [copied, setCopied] = useState<'dec' | 'exact' | null>(null);
  const [manualCopyText, setManualCopyText] = useState<string | null>(null);

  const safeIdx = Math.min(Math.max(0, selectedIndex), Math.max(0, points.length - 1));
  const pt = points[safeIdx];

  useEffect(() => {
    setCopied(null);
    setManualCopyText(null);
  }, [safeIdx, pt?.id]);

  // Close on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Close on click outside
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    // Defer listener slightly so the opening tap doesn't immediately close
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [onClose]);

  if (!pt) return null;

  const boxW = Math.min(336, Math.max(220, containerSize.width - 16));
  const estH = points.length > 1 ? 238 : 196;
  const margin = 10;

  let left = anchorPx.x + 14;
  if (left + boxW > containerSize.width - margin) {
    left = anchorPx.x - boxW - 14;
  }
  left = Math.max(margin, Math.min(left, containerSize.width - boxW - margin));

  let top = anchorPx.y - 24;
  if (top + estH > containerSize.height - margin) {
    top = containerSize.height - estH - margin;
  }
  top = Math.max(margin, top);

  const kindLabel = getPlotPointKindLabel(pt.kind, locale);
  const secondaryLabels = (pt.secondaryKinds ?? []).map((k) => getPlotPointKindLabel(k, locale));
  const fullKindLabel = secondaryLabels.length > 0 ? `${kindLabel} · ${secondaryLabels.join(' · ')}` : kindLabel;

  const copyText = formatCopyPair(pt);
  const exactCopyText = formatExactSymbolicCopyPair(pt);

  const handleCopy = async (textToCopy: string, kind: 'dec' | 'exact') => {
    setCopied(null);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(textToCopy);
        setCopied(kind);
        setManualCopyText(null);
        window.setTimeout(() => setCopied(null), 1800);
        return;
      }
      throw new Error('Clipboard API unavailable');
    } catch {
      // Fallback: expose read-only input pre-selected for manual copy
      setManualCopyText(textToCopy);
      window.requestAnimationFrame(() => {
        const el = manualCopyInputRef.current;
        if (el) {
          el.focus();
          el.select();
        }
      });
    }
  };

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={isEn ? 'Selected point details' : 'Chi tiết điểm đã chọn'}
      style={{ left: `${left}px`, top: `${top}px`, width: `${boxW}px` }}
      className={`absolute z-20 rounded-[10px] border p-3 text-xs space-y-2 ${
        isDark
          ? 'border-white/[0.12] bg-[#15181D] text-[#F2F4F7]'
          : 'border-zinc-300 bg-white text-zinc-900'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0 border border-white/60"
            style={{ backgroundColor: pt.color }}
            aria-hidden="true"
          />
          <span className="font-semibold leading-snug">{fullKindLabel}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`rounded p-0.5 shrink-0 ${
            isDark ? 'text-zinc-400 hover:bg-zinc-800 hover:text-white' : 'text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900'
          }`}
          aria-label={isEn ? 'Close' : 'Đóng'}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {points.length > 1 && (
        <div className="space-y-1">
          <div className={`text-[10.5px] ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
            {isEn ? `Nearby points (${points.length}):` : `Điểm sát nhau (${points.length}):`}
          </div>
          <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
            {points.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectIndex(idx)}
                className={`inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 text-[10.5px] transition-colors ${
                  idx === safeIdx
                    ? 'border-[#62C3CF]/50 bg-[#1C7D8A]/20 text-[#62C3CF]'
                    : isDark
                      ? 'border-white/[0.08] bg-[#0E1013] text-[#9BA3B0] hover:border-white/[0.18]'
                      : 'border-zinc-300 bg-zinc-100 text-zinc-700 hover:border-zinc-400'
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.color }} />
                {getPlotPointKindLabel(item.kind, locale)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={`space-y-0.5 text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
        <div className={`text-[10.5px] ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
          {isEn ? 'Curve(s):' : 'Đường liên quan:'}
        </div>
        {pt.curveLabels.map((lbl, idx) => (
          <div key={idx} className="font-mono truncate" title={lbl}>
            {lbl}
          </div>
        ))}
      </div>

      <div
        className={`rounded-[6px] border px-2.5 py-2 font-mono text-[11px] space-y-1 tabular-nums ${
          isDark ? 'border-white/[0.08] bg-[#0E1013]' : 'border-zinc-200 bg-zinc-50'
        }`}
      >
        <div className="break-all leading-snug">
          <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>x {pt.isApprox && !pt.xExactText ? '≈ ' : '= '}</span>
          <span className="font-medium">
            {pt.xExactText ? pt.xExactText : pt.xApproxText}
          </span>
          {pt.xExactText && pt.xApproxText !== pt.xExactText && (
            <span className={`block text-[10px] ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
              ≈ {pt.xApproxText}
            </span>
          )}
        </div>
        <div className="break-all leading-snug">
          <span className={isDark ? 'text-zinc-400' : 'text-zinc-500'}>y {pt.isApprox && !pt.yExactText ? '≈ ' : '= '}</span>
          <span className="font-medium">
            {pt.yExactText ? pt.yExactText : pt.yApproxText}
          </span>
          {pt.yExactText && pt.yApproxText !== pt.yExactText && (
            <span className={`block text-[10px] ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
              ≈ {pt.yApproxText}
            </span>
          )}
        </div>
        <div className={`pt-0.5 text-[9.5px] font-sans ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
          {isEn
            ? '25 sig. digits (rounded from 26th)'
            : '25 chữ số có nghĩa (làm tròn từ chữ số 26)'}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCopy(copyText, 'dec')}
          className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
            copied === 'dec'
              ? 'border-[#5BB98C]/35 bg-[#5BB98C]/[0.12] text-[#5BB98C]'
              : isDark
                ? 'border-white/[0.08] bg-[#1C2027] text-[#F2F4F7] hover:border-white/[0.15] hover:bg-[#232831]'
                : 'border-zinc-300 bg-zinc-100 text-zinc-800 hover:border-cyan-600'
          }`}
        >
          {copied === 'dec' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied === 'dec'
            ? (isEn ? 'Copied' : 'Đã chép')
            : (isEn ? 'Copy (x; y)' : 'Sao chép (x; y)')}
        </button>

        {exactCopyText && (
          <button
            type="button"
            onClick={() => void handleCopy(exactCopyText, 'exact')}
            className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[10.5px] font-medium transition-colors ${
              copied === 'exact'
                ? 'border-[#5BB98C]/35 bg-[#5BB98C]/[0.12] text-[#5BB98C]'
                : isDark
                  ? 'border-white/[0.08] bg-[#0E1013] text-[#9BA3B0] hover:border-white/[0.18] hover:text-[#F2F4F7]'
                  : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-900'
            }`}
          >
            {copied === 'exact' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied === 'exact'
              ? (isEn ? 'Copied' : 'Đã chép')
              : (isEn ? 'Copy exact' : 'Chép dạng đúng')}
          </button>
        )}
      </div>

      {manualCopyText !== null && (
        <div className="space-y-1 pt-0.5">
          <div className={`text-[10px] ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
            {isEn ? 'Clipboard blocked — press Ctrl+C to copy:' : 'Clipboard bị chặn — nhấn Ctrl+C để chép tay:'}
          </div>
          <input
            ref={manualCopyInputRef}
            type="text"
            readOnly
            value={manualCopyText}
            onFocus={(e) => e.currentTarget.select()}
            className={`w-full rounded-[6px] border px-2 py-1 font-mono text-[11px] focus:outline-none ${
              isDark
                ? 'border-[#E0B46A]/40 bg-[#0E1013] text-[#E0B46A]'
                : 'border-amber-500 bg-amber-50 text-amber-900'
            }`}
          />
        </div>
      )}
    </div>
  );
}
