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
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              {isEn
                ? 'VTFs Technical Specification (v2.2 & v2.3 Addenda)'
                : 'Quy trình kỹ thuật VTFs (PDF v2.2 & Bổ sung v2.3)'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {isEn
                ? '3-layer decoupled architecture · 15 modules (M1–M15) · 18-step pipeline'
                : 'Kiến trúc 3 tầng tách biệt · 15 module (M1–M15) · Quy trình xử lý 18 bước'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-800 p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label={isEn ? 'Close' : 'Đóng'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Current 18-step Execution Trace */}
          <section className="space-y-2.5">
            <h3 className="font-display text-sm font-semibold text-cyan-300">
              {isEn
                ? '18-Step Pipeline Execution Trace'
                : 'Nhật ký thực thi quy trình cho biểu thức hiện tại'}
            </h3>
            <div className="divide-y divide-slate-800/80 rounded-md border border-slate-800 bg-slate-900/50">
              {model.steps.map((st) => (
                <div key={st.step} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-slate-200">
                      {isEn
                        ? `Step ${st.step} (${st.phase}) — ${st.name}`
                        : `Bước ${st.step} (${st.phase}) — ${st.name}`}
                    </div>
                    <div className="mt-0.5 font-mono text-slate-400 break-all">{st.detail}</div>
                  </div>
                  <span
                    className={`shrink-0 font-mono font-medium ${
                      st.status === 'ok'
                        ? 'text-emerald-400'
                        : st.status === 'warn'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                    }`}
                  >
                    {st.status === 'ok'
                      ? isEn
                        ? '● PASS'
                        : '● ĐẠT'
                      : st.status === 'warn'
                        ? isEn
                          ? '▲ WARN'
                          : '▲ CẢNH BÁO'
                        : isEn
                          ? '✖ BLOCKED'
                          : '✖ CHẶN'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Supplemented Technical Specification */}
          <section className="space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              {isEn ? 'Technical Standard & Engineering Addenda' : 'Tài liệu chuẩn hóa & Bổ sung kỹ thuật'}
            </h3>
            {sections.map((sec) => (
              <div key={sec.id} className="rounded-md border border-slate-800 bg-slate-900/40 p-4 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="font-display text-sm font-semibold text-slate-100">{sec.title}</h4>
                  <span className="text-xs font-mono text-cyan-400">{sec.badge}</span>
                </div>
                <ul className="space-y-1.5 text-xs leading-relaxed text-slate-300 list-disc pl-4">
                  {sec.items.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          {/* Author & Contributors */}
          <section className="rounded-md border border-slate-800 bg-slate-900/50 p-4 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                VTFs — Variation Table of Functions
              </h3>
              <span className="text-xs font-medium text-cyan-300">
                {isEn ? 'Author: Lê Hoàng Minh (34%)' : 'Author: Lê Hoàng Minh (34%)'}
              </span>
            </div>
            <ul className="space-y-1 text-xs leading-relaxed text-slate-300 list-disc pl-4">
              <li>
                {isEn
                  ? 'Author Lê Hoàng Minh: 34% overall contribution.'
                  : 'Author Lê Hoàng Minh: đóng góp 34%.'}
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
