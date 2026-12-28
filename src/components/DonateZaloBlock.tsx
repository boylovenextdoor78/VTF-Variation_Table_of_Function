import { Heart } from 'lucide-react';
import {
  DONATE_ACCOUNT_HOLDER,
  DONATE_ACCOUNT_NUMBER,
  DONATE_BANK_NAME,
  ZALO_CONTACT_PHONE,
  ZALO_CONTACT_URL,
} from './DonateQrModal';

export const ZALO_DONATE_URL = ZALO_CONTACT_URL;
export const DONATE_NOTICE_TEXT = `Ủng hộ dự án qua VietQR ${DONATE_BANK_NAME} (${DONATE_ACCOUNT_NUMBER} — ${DONATE_ACCOUNT_HOLDER}).`;

interface DonateZaloBlockProps {
  onOpenDonate: () => void;
  className?: string;
}

export function DonateZaloBlock({ onOpenDonate, className = '' }: DonateZaloBlockProps) {
  return (
    <div className={`space-y-2.5 ${className}`}>
      <p className="text-xs leading-relaxed text-[#96fada]/90">{DONATE_NOTICE_TEXT}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onOpenDonate}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-cyan-400/60 bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 whitespace-nowrap"
        >
          <Heart className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Ủng hộ dự án (QR)</span>
        </button>
        <a
          href={ZALO_CONTACT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center text-xs text-slate-400 underline-offset-4 hover:text-slate-200 hover:underline whitespace-nowrap"
        >
          Liên hệ phụ (Zalo): {ZALO_CONTACT_PHONE}
        </a>
      </div>
    </div>
  );
}

interface FooterDonateButtonProps {
  onOpenDonate: () => void;
  label?: string;
}

export function FooterDonateButton({ onOpenDonate, label = 'Ủng hộ dự án' }: FooterDonateButtonProps) {
  return (
    <button
      type="button"
      onClick={onOpenDonate}
      title={DONATE_NOTICE_TEXT}
      className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
    >
      <Heart className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
