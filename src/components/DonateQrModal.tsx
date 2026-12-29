import { Check, Copy, Download, ExternalLink, Heart, QrCode, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export const DONATE_BANK_NAME = 'VietinBank';
export const DONATE_ACCOUNT_NUMBER = '107888432491';
export const DONATE_ACCOUNT_HOLDER = 'LE HOANG MINH';
export const DONATE_TRANSFER_MEMO = 'SEVQR UNG HO VTF';
export const DONATE_FALLBACK_FORM_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSf5q7rK1A5jeoDiX_Fuk8hfOQqK4b2ScufvYdBLQc5-fva7Wg/viewform';
export const ZALO_CONTACT_URL = 'https://zalo.me/0962560284';
export const ZALO_CONTACT_PHONE = '0962560284';

const QUICK_AMOUNTS = [20000, 50000, 100000] as const;

export function buildSePayQrUrl(amountVnd: number | null): string {
  const params = new URLSearchParams({
    acc: DONATE_ACCOUNT_NUMBER,
    bank: DONATE_BANK_NAME,
    des: DONATE_TRANSFER_MEMO,
  });
  if (amountVnd !== null && Number.isFinite(amountVnd) && amountVnd > 0) {
    params.set('amount', String(Math.floor(amountVnd)));
  }
  return `https://qr.sepay.vn/img?${params.toString()}`;
}

function formatVnd(amount: number): string {
  return `${amount.toLocaleString('vi-VN')} đ`;
}

interface DonateQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  isEn?: boolean;
}

export function DonateQrModal({ isOpen, onClose, isEn = false }: DonateQrModalProps) {
  const [selectedPreset, setSelectedPreset] = useState<number | null>(50000);
  const [customAmountRaw, setCustomAmountRaw] = useState<string>('');
  const [qrFailed, setQrFailed] = useState(false);
  const [qrLoading, setQrLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const activeAmount = useMemo<number | null>(() => {
    const cleaned = customAmountRaw.replace(/[^\d]/g, '');
    if (cleaned) {
      const parsed = Number(cleaned);
      if (Number.isFinite(parsed) && parsed >= 1000 && parsed <= 500000000) {
        return Math.floor(parsed);
      }
      return null;
    }
    return selectedPreset;
  }, [customAmountRaw, selectedPreset]);

  const customAmountInvalid = useMemo(() => {
    const cleaned = customAmountRaw.replace(/[^\d]/g, '');
    if (!cleaned) return false;
    const parsed = Number(cleaned);
    return !Number.isFinite(parsed) || parsed < 1000 || parsed > 500000000;
  }, [customAmountRaw]);

  const qrUrl = useMemo(() => buildSePayQrUrl(activeAmount), [activeAmount]);

  useEffect(() => {
    if (!isOpen) return;
    setQrFailed(false);
    setQrLoading(true);
  }, [isOpen, qrUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => closeBtnRef.current?.focus());
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyField = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      setCopiedField(null);
    }
  };

  const handleDownloadQr = async () => {
    setDownloadNote(null);
    const fileName = `vtfs-vietinbank-qr${activeAmount ? `-${activeAmount}` : ''}.png`;
    try {
      const res = await fetch(qrUrl, { mode: 'cors' });
      if (!res.ok) throw new Error('QR fetch failed');
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
      setDownloadNote(isEn ? 'QR image saved.' : 'Đã tải ảnh QR về máy.');
    } catch {
      setDownloadNote(
        isEn
          ? 'Browser blocked direct download — press and hold the QR image to save it.'
          : 'Trình duyệt chặn tải trực tiếp — hãy nhấn giữ ảnh QR để lưu về máy.'
      );
    }
  };

  const infoRows = [
    { key: 'bank', label: isEn ? 'Bank' : 'Ngân hàng', value: DONATE_BANK_NAME },
    { key: 'acc', label: isEn ? 'Account Number' : 'Số tài khoản', value: DONATE_ACCOUNT_NUMBER, mono: true },
    { key: 'holder', label: isEn ? 'Account Holder' : 'Chủ tài khoản', value: DONATE_ACCOUNT_HOLDER },
    { key: 'memo', label: isEn ? 'Transfer Memo' : 'Nội dung CK', value: DONATE_TRANSFER_MEMO, mono: true },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vtfs-donate-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto w-full max-w-2xl overflow-hidden rounded-[14px] border border-white/[0.12] bg-[#15181D]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div className="space-y-1">
            <h2
              id="vtfs-donate-title"
              className="flex items-center gap-2 font-display text-base font-semibold text-[#F2F4F7]"
            >
              <Heart className="h-4 w-4 text-[#62C3CF]" aria-hidden="true" />
              {isEn ? 'Support VTFs Project' : 'Ủng hộ dự án VTFs'}
            </h2>
            <p className="text-xs leading-relaxed text-[#9BA3B0]">
              {isEn
                ? 'Scan the VietQR code with any Vietnamese banking app — no Zalo login required.'
                : 'Quét mã VietQR bằng ứng dụng ngân hàng bất kỳ — không cần đăng nhập Zalo.'}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={isEn ? 'Close dialog' : 'Đóng hộp thoại'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[#9BA3B0] transition-colors hover:bg-[#232831] hover:text-[#F2F4F7] focus-visible:outline-2 focus-visible:outline-[#62C3CF]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="grid gap-6 bg-[#0E1013] p-5 md:grid-cols-[240px_1fr] md:items-start">
          {/* QR Column */}
          <div className="flex flex-col items-center gap-3">
            <div className="flex w-full max-w-[240px] flex-col items-center justify-center rounded-[10px] border border-white/[0.08] bg-white p-3 min-h-[240px]">
              {!qrFailed ? (
                <>
                  {qrLoading && (
                    <div className="flex h-[216px] w-[216px] flex-col items-center justify-center gap-2 text-xs text-slate-600">
                      <QrCode className="h-8 w-8 text-slate-400" aria-hidden="true" />
                      <span>{isEn ? 'Generating QR…' : 'Đang tạo mã QR…'}</span>
                    </div>
                  )}
                  <img
                    key={qrUrl}
                    src={qrUrl}
                    alt={`VietQR ${DONATE_BANK_NAME} ${DONATE_ACCOUNT_NUMBER}`}
                    onLoad={() => setQrLoading(false)}
                    onError={() => {
                      setQrLoading(false);
                      setQrFailed(true);
                    }}
                    className={`h-auto w-full rounded-[6px] object-contain ${qrLoading ? 'hidden' : 'block'}`}
                  />
                </>
              ) : (
                <div className="flex h-[216px] flex-col items-center justify-center gap-2 px-3 text-center text-xs text-slate-700">
                  <QrCode className="h-8 w-8 text-slate-400" aria-hidden="true" />
                  <p className="font-medium">
                    {isEn ? 'Could not load QR image right now.' : 'Chưa tải được ảnh QR lúc này.'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {isEn
                      ? 'Please transfer using the account details beside this box.'
                      : 'Vui lòng chuyển khoản theo thông tin tài khoản bên cạnh.'}
                  </p>
                </div>
              )}
            </div>

            {!qrFailed && (
              <button
                type="button"
                onClick={() => void handleDownloadQr()}
                className="inline-flex min-h-[44px] w-full max-w-[240px] items-center justify-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-2 text-xs font-medium text-[#D5DAE2] transition-colors hover:border-[#62C3CF]/60 hover:bg-[#232831] hover:text-[#F2F4F7] focus-visible:outline-2 focus-visible:outline-[#62C3CF]"
              >
                <Download className="h-4 w-4 text-[#62C3CF]" aria-hidden="true" />
                {isEn ? 'Download QR Image' : 'Tải ảnh QR'}
              </button>
            )}

            {downloadNote && (
              <p className="max-w-[240px] text-center text-[11px] leading-snug text-[#62C3CF]">
                {downloadNote}
              </p>
            )}
          </div>

          {/* Controls & Bank Info Column */}
          <div className="space-y-4 min-w-0">
            {/* Quick Amount Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#F2F4F7]">
                  {isEn ? 'Amount (VND)' : 'Chọn nhanh số tiền (VND)'}
                </span>
                {activeAmount !== null && (
                  <span className="font-mono text-xs text-[#62C3CF] tabular-nums">
                    {formatVnd(activeAmount)}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {QUICK_AMOUNTS.map((amt) => {
                  const active = !customAmountRaw.trim() && selectedPreset === amt;
                  return (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => {
                        setCustomAmountRaw('');
                        setSelectedPreset(amt);
                      }}
                      className={`min-h-[44px] rounded-[6px] border px-2 py-2 font-mono text-xs font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[#62C3CF] ${
                        active
                          ? 'border-[#62C3CF]/50 bg-[#1C7D8A]/20 text-[#62C3CF]'
                          : 'border-white/[0.08] bg-[#1C2027] text-[#D5DAE2] hover:border-white/[0.15] hover:bg-[#232831] hover:text-[#F2F4F7]'
                      }`}
                    >
                      {amt / 1000}k
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setCustomAmountRaw('');
                    setSelectedPreset(null);
                  }}
                  className={`min-h-[44px] rounded-[6px] border px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[#62C3CF] ${
                    !customAmountRaw.trim() && selectedPreset === null
                      ? 'border-[#62C3CF]/50 bg-[#1C7D8A]/20 text-[#62C3CF]'
                      : 'border-white/[0.08] bg-[#1C2027] text-[#D5DAE2] hover:border-white/[0.15] hover:bg-[#232831] hover:text-[#F2F4F7]'
                  }`}
                >
                  {isEn ? 'Any' : 'Tự chọn'}
                </button>
              </div>

              <div>
                <label htmlFor="vtfs-donate-custom-amount" className="sr-only">
                  {isEn ? 'Custom amount in VND' : 'Số tiền tự nhập (VND)'}
                </label>
                <input
                  id="vtfs-donate-custom-amount"
                  type="text"
                  inputMode="numeric"
                  value={customAmountRaw}
                  onChange={(e) => setCustomAmountRaw(e.target.value)}
                  placeholder={isEn ? 'Or enter custom amount (e.g. 30000)' : 'Hoặc tự nhập số tiền (ví dụ: 30000)'}
                  className="min-h-[44px] w-full rounded-[10px] border border-white/[0.08] bg-[#15181D] px-3 py-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#788292] focus:border-[#62C3CF] focus:outline-none"
                />
                {customAmountInvalid && (
                  <p className="mt-1 text-[11px] text-[#E0B46A]">
                    {isEn
                      ? 'Enter an amount between 1,000 and 500,000,000 VND.'
                      : 'Vui lòng nhập từ 1.000 đến 500.000.000 đ.'}
                  </p>
                )}
              </div>
            </div>

            {/* Bank Details */}
            <div className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
              {infoRows.map((row) => (
                <div key={row.key} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#788292]">{row.label}</div>
                    <div
                      className={`text-sm font-medium text-[#F2F4F7] break-all ${
                        row.mono ? 'font-mono tracking-wide tabular-nums' : ''
                      }`}
                    >
                      {row.value}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyField(row.key, row.value)}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-1.5 text-xs font-medium text-[#D5DAE2] transition-colors hover:border-[#62C3CF]/60 hover:bg-[#232831] hover:text-[#F2F4F7] focus-visible:outline-2 focus-visible:outline-[#62C3CF] whitespace-nowrap"
                  >
                    {copiedField === row.key ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#5BB98C]" aria-hidden="true" />
                        <span>{isEn ? 'Copied' : 'Đã chép'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
                        <span>{isEn ? 'Copy' : 'Sao chép'}</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>

            {/* Notes, Fallback Link & Secondary Zalo */}
            <div className="space-y-2 text-xs leading-relaxed text-[#9BA3B0]">
              <p>
                {isEn
                  ? 'Please keep the memo "SEVQR UNG HO VTF" unchanged (required by SePay for VietinBank). Payments are verified manually — this page does not show automatic confirmation.'
                  : 'Vui lòng giữ nguyên nội dung "SEVQR UNG HO VTF" (bắt buộc theo chuẩn SePay cho VietinBank). Trang này không tự động báo đã nhận tiền do chưa tích hợp webhook.'}
              </p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs">
                <a
                  href={DONATE_FALLBACK_FORM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 text-[#62C3CF] underline-offset-4 hover:underline"
                >
                  <span>{isEn ? 'Fallback support form' : 'Biểu mẫu ủng hộ dự phòng'}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <a
                  href={ZALO_CONTACT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1 text-[#9BA3B0] transition-colors hover:text-[#F2F4F7]"
                >
                  <span>{isEn ? `Contact (Zalo): ${ZALO_CONTACT_PHONE}` : `Liên hệ phụ (Zalo): ${ZALO_CONTACT_PHONE}`}</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
