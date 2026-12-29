import { X } from 'lucide-react';
import { getTechSpecSections } from '../engine/m15_export_and_tests';
import { MathematicalDataModel } from '../engine/types';
import { ResolvedLocale } from '../i18n';

interface TechSpecDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  model: MathematicalDataModel;
  locale: ResolvedLocale;
}

export function TechSpecDrawer({ isOpen, onClose, model, locale }: TechSpecDrawerProps) {
  if (!isOpen) return null;
  const isEn = locale === 'en';
  const sections = getTechSpecSections(locale);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'Technical specification and 18-step execution log' : 'Quy trình kỹ thuật và nhật ký 18 bước'}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-white/[0.08] bg-[#0E1013]">
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#15181D] px-5 py-3.5">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
              {isEn
                ? 'VTFs Technical Specification (v2.2 & v2.3 Addenda)'
                : 'Quy trình kỹ thuật VTFs (PDF v2.2 & Bổ sung v2.3)'}
            </h2>
            <p className="mt-0.5 text-xs text-[#9BA3B0]">
              {isEn
                ? '3-layer decoupled architecture · 15 modules (M1–M15) · 18-step pipeline'
                : 'Kiến trúc 3 tầng tách biệt · 15 module (M1–M15) · Quy trình xử lý 18 bước'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] p-1.5 text-[#9BA3B0] transition-colors hover:border-white/[0.15] hover:bg-[#232831] hover:text-[#F2F4F7]"
            aria-label={isEn ? 'Close' : 'Đóng'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.08]">
          {/* Current 18-step Execution Trace */}
          <section className="p-5 space-y-2.5">
            <h3 className="font-display text-sm font-semibold text-[#62C3CF]">
              {isEn
                ? '18-Step Pipeline Execution Trace'
                : 'Nhật ký thực thi quy trình cho biểu thức hiện tại'}
            </h3>
            <div className="divide-y divide-white/[0.08] rounded-[14px] border border-white/[0.08] bg-[#15181D] overflow-hidden">
              {model.steps.map((st) => (
                <div key={st.step} className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#F2F4F7]">
                      {isEn
                        ? `Step ${st.step} (${st.phase}) — ${st.name}`
                        : `Bước ${st.step} (${st.phase}) — ${st.name}`}
                    </div>
                    <div className="mt-0.5 font-mono text-[#9BA3B0] break-all">{st.detail}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-[6px] px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap ${
                      st.status === 'ok'
                        ? 'border border-[#5BB98C]/30 bg-[#5BB98C]/10 text-[#5BB98C]'
                        : st.status === 'warn'
                          ? 'border border-[#E0B46A]/30 bg-[#E0B46A]/10 text-[#E0B46A]'
                          : 'border border-[#DC7B84]/30 bg-[#DC7B84]/10 text-[#DC7B84]'
                    }`}
                  >
                    {st.status === 'ok'
                      ? isEn
                        ? 'PASS'
                        : 'ĐẠT'
                      : st.status === 'warn'
                        ? isEn
                          ? 'WARN'
                          : 'CẢNH BÁO'
                        : isEn
                          ? 'BLOCKED'
                          : 'CHẶN'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Supplemented Technical Specification */}
          <section className="p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F7]">
              {isEn ? 'Technical Standard & Engineering Addenda' : 'Tài liệu chuẩn hóa & Bổ sung kỹ thuật'}
            </h3>
            <div className="divide-y divide-white/[0.08] border border-white/[0.08] rounded-[14px] bg-[#15181D] overflow-hidden">
              {sections.map((sec) => (
                <div key={sec.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="font-display text-sm font-semibold text-[#F2F4F7]">{sec.title}</h4>
                    <span className="text-xs font-mono text-[#62C3CF]">{sec.badge}</span>
                  </div>
                  <ul className="space-y-1 text-xs leading-relaxed text-[#D5DAE2] list-disc pl-4">
                    {sec.items.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {/* Author & Contributors */}
          <section className="p-5 space-y-2.5 bg-[#15181D]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#F2F4F7]">
                VTFs — Variation Table of Functions
              </h3>
              <span className="text-xs font-medium text-[#62C3CF]">
                {isEn
                  ? 'Authors: Lê Hoàng Minh & Trần Văn Khoa (34%)'
                  : 'Tác giả: Lê Hoàng Minh & Trần Văn Khoa (34%)'}
              </span>
            </div>
            <ul className="space-y-1 text-xs leading-relaxed text-[#D5DAE2] list-disc pl-4">
              <li>
                {isEn
                  ? 'Authors Lê Hoàng Minh & Trần Văn Khoa: joint 34% overall contribution to building the app.'
                  : 'Tác giả Lê Hoàng Minh & Trần Văn Khoa: cùng đóng góp 34% để xây dựng app.'}
              </li>
              <li>
                {isEn
                  ? 'UI layout template proposed by co-author Trần Văn Khoa.'
                  : 'Bố cục và mẫu giao diện chính do đồng tác giả Trần Văn Khoa đề xuất.'}
              </li>
              <li>
                {isEn
                  ? 'Gemini AI Studio (Gemini 4 Hydrogen): 48% code contribution (full codebase implementation).'
                  : 'Gemini A.I Studio (Gemini 4 Hydrogen): đóng góp code 48% (toàn phần viết code).'}
              </li>
              <li>
                {isEn
                  ? 'Web mathematical documentation: 8% (including 2.75% new variation table standard contribution by Lê Hoàng Minh).'
                  : 'Tài liệu toán học dùng cho web: 8% (trong đó Lê Hoàng Minh đóng góp mới về tiêu chuẩn BBT là 2.75%).'}
              </li>
              <li>
                {isEn
                  ? 'High school teachers across Ho Chi Minh City and their materials: 15.75% contribution.'
                  : 'Các giáo viên các trường THPT khắp TP.HCM cùng các tài liệu của họ: đóng góp 15.75%.'}
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
