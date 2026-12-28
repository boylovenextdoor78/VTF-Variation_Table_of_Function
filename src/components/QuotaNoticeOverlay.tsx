import { useEffect, useMemo, useState } from 'react';
import { DonateZaloBlock } from './DonateZaloBlock';

const REVISIT_STORAGE_KEY = 'vtfs_quota_revisit_at';

function formatVietnamPlus24h(targetMs: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  }).formatToParts(new Date(targetMs));

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('hour')}:${get('minute')} ${get('day')}/${get('month')}/${get('year')}`;
}

function getOrPersistRevisitTimestamp(active: boolean): number {
  if (!active) {
    try {
      window.localStorage.removeItem(REVISIT_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    return Date.now() + 24 * 60 * 60 * 1000;
  }

  try {
    const existing = window.localStorage.getItem(REVISIT_STORAGE_KEY);
    if (existing) {
      const parsed = Number(existing);
      if (Number.isFinite(parsed) && parsed > Date.now() - 60 * 1000) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage error
  }

  const nextTarget = Date.now() + 24 * 60 * 60 * 1000;
  try {
    window.localStorage.setItem(REVISIT_STORAGE_KEY, String(nextTarget));
  } catch {
    // Ignore storage error
  }
  return nextTarget;
}

interface QuotaNoticeOverlayProps {
  remainingToday: number | null;
  noticeOpen: boolean;
  uiFrozen: boolean;
  onDismiss: () => void;
  onOpenDonate: () => void;
}

export function QuotaNoticeOverlay({
  remainingToday,
  noticeOpen,
  uiFrozen,
  onDismiss,
  onOpenDonate,
}: QuotaNoticeOverlayProps) {
  const [canDismiss, setCanDismiss] = useState(false);

  const isLowOrEmpty = remainingToday !== null && remainingToday <= 2;

  const revisitFormatted = useMemo(() => {
    const ts = getOrPersistRevisitTimestamp(isLowOrEmpty);
    return formatVietnamPlus24h(ts);
  }, [isLowOrEmpty]);

  useEffect(() => {
    if (!noticeOpen) {
      setCanDismiss(false);
      return;
    }
    setCanDismiss(false);
    const timer = window.setTimeout(() => {
      setCanDismiss(true);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [noticeOpen, remainingToday]);

  return (
    <>
      {uiFrozen && (
        <>
          <div
            className="fixed inset-0 z-40 cursor-wait bg-transparent"
            aria-label="Hết lượt sử dụng trong ngày"
          />
          <div className="fixed bottom-4 right-4 z-50 rounded-lg border border-cyan-400/50 bg-[#0b1120] p-1.5 shadow-2xl">
            <button
              type="button"
              onClick={onOpenDonate}
              className="inline-flex min-h-[44px] items-center gap-2 rounded px-3 text-xs font-semibold text-[#96fada] hover:bg-cyan-500/15 whitespace-nowrap"
            >
              Ủng hộ dự án (QR)
            </button>
          </div>
        </>
      )}

      {noticeOpen && isLowOrEmpty && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-lg border border-[#96fada]/35 bg-[#0b1120] p-6 shadow-2xl space-y-4">
            <p className="text-sm leading-relaxed font-medium text-[#96fada]">
              Kính mời quý khách quay lại app ngày hôm sau , chúng tôi đang trong quá trình kiểm kê và sửa lại web app ạ. (Vui lòng quay lại sau {revisitFormatted})
            </p>

            <div className="border-t border-slate-800 pt-3.5">
              <DonateZaloBlock onOpenDonate={onOpenDonate} />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="font-mono text-xs text-[#96fada]/70 tabular-nums">
                {remainingToday <= 0
                  ? 'Số lượt còn lại hôm nay: 0'
                  : `Số lượt còn lại hôm nay: ${remainingToday}`}
              </span>

              {canDismiss ? (
                <button
                  type="button"
                  onClick={onDismiss}
                  className="rounded-md border border-[#96fada]/50 bg-[#96fada]/15 px-4 py-1.5 text-xs font-semibold text-[#96fada] transition-colors hover:bg-[#96fada]/25"
                >
                  Tắt
                </button>
              ) : (
                <span className="text-xs text-slate-400">Vui lòng đợi 2 giây...</span>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
