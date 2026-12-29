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
      <p className="text-xs leading-relaxed text-[#D5DAE2]">{DONATE_NOTICE_TEXT}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onOpenDonate}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[#1C7D8A] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#23909F] whitespace-nowrap"
        >
          <Heart className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Ủng hộ dự án (QR)</span>
        </button>
        <a
          href={ZALO_CONTACT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center text-xs text-[#9BA3B0] underline-offset-4 hover:text-[#F2F4F7] hover:underline whitespace-nowrap"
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
      className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-1.5 text-xs font-medium text-[#D5DAE2] transition-colors hover:border-[#62C3CF]/60 hover:bg-[#232831] hover:text-[#62C3CF] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#62C3CF]"
    >
      <Heart className="h-3.5 w-3.5 text-[#62C3CF]" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
