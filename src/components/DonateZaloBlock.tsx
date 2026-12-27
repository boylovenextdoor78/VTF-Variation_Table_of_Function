import { ExternalLink, Heart } from 'lucide-react';

export const ZALO_DONATE_URL = 'https://zalo.me/0962560284';
export const DONATE_NOTICE_TEXT =
  'Muốn donate để mở rộng dự án và xài mượt, quý khách liên hệ Zalo 0962560284 để chủ dự án cung cấp QR code tài khoản ngân hàng cá nhân';

interface DonateZaloBlockProps {
  className?: string;
}

export function DonateZaloBlock({ className = '' }: DonateZaloBlockProps) {
  return (
    <div className={`space-y-2.5 ${className}`}>
      <p className="text-xs leading-relaxed text-[#96fada]/90">
        {DONATE_NOTICE_TEXT}
      </p>
      <a
        href={ZALO_DONATE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-md border border-cyan-400/50 bg-cyan-500/20 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/30 whitespace-nowrap"
      >
        <span>Mở Zalo</span>
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}

export function FooterDonateButton() {
  return (
    <a
      href={ZALO_DONATE_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={DONATE_NOTICE_TEXT}
      className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 whitespace-nowrap"
    >
      <Heart className="h-3 w-3 text-cyan-300" aria-hidden="true" />
      <span>Mở Zalo · Donate</span>
    </a>
  );
}
