import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { MathematicalDataModel, PointClassificationType } from '../engine/types';
import { ResolvedLocale } from '../i18n';
import { MathTex } from './MathTex';

interface SymbolicLegendInspectorProps {
  model: MathematicalDataModel;
  locale: ResolvedLocale;
}

type InspectorTab = 'f_prime' | 'f_zero';

function getPointTypeLabels(locale: ResolvedLocale): Record<PointClassificationType, string> {
  if (locale === 'en') {
    return {
      endpoint_minus_inf: 'Endpoint −∞',
      endpoint_plus_inf: 'Endpoint +∞',
      domain_boundary: 'Domain boundary',
      study_boundary: 'Study range boundary',
      stationary_non_extremum: 'Stationary point (f′ = 0)',
      local_max: 'Local maximum',
      local_min: 'Local minimum',
      non_differentiable: 'Non-differentiable point',
      discontinuity_vertical_asymptote: 'Vertical asymptote (infinite discontinuity)',
      discontinuity_removable: 'Removable discontinuity',
      discontinuity_jump: 'Jump discontinuity',
      discontinuity_essential: 'Essential discontinuity',
      inflection: 'Inflection point',
    };
  }
  return {
    endpoint_minus_inf: 'Đầu mút −∞',
    endpoint_plus_inf: 'Đầu mút +∞',
    domain_boundary: 'Biên miền xác định',
    study_boundary: 'Biên miền xét',
    stationary_non_extremum: 'Điểm dừng (f′ = 0)',
    local_max: 'Cực đại địa phương',
    local_min: 'Cực tiểu địa phương',
    non_differentiable: 'Điểm không khả vi',
    discontinuity_vertical_asymptote: 'Tiệm cận đứng (gián đoạn vô cực)',
    discontinuity_removable: 'Gián đoạn khử được',
    discontinuity_jump: 'Gián đoạn nhảy',
    discontinuity_essential: 'Gián đoạn thiết yếu',
    inflection: 'Điểm uốn (mở rộng)',
  };
}

function getConfidenceBadge(confidence: string, isEn: boolean): { label: string; className: string } {
  if (confidence === 'EXACT') {
    return {
      label: isEn ? 'Exact algebraic' : 'Chính xác đại số',
      className: 'border border-[#5BB98C]/30 bg-[#5BB98C]/[0.10] text-[#5BB98C]',
    };
  }
  if (confidence === 'CERTIFIED') {
    return {
      label: isEn ? 'Certified' : 'Đã chứng nhận',
      className: 'border border-[#5BB98C]/30 bg-[#5BB98C]/[0.10] text-[#5BB98C]',
    };
  }
  return {
    label: isEn ? 'Approximate' : 'Gần đúng',
    className: 'border border-[#E0B46A]/30 bg-[#E0B46A]/[0.10] text-[#E0B46A]',
  };
}

const SUBSCRIPT_MAP: Record<string, string> = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
};

function aliasToLatex(sym: string): string {
  const m = sym.match(/^([a-zA-Z]+)([₀-₉]+)$/);
  if (!m) return sym;
  const digits = m[2].replace(/[₀-₉]/g, (ch) => SUBSCRIPT_MAP[ch] ?? ch);
  return `${m[1]}_{${digits}}`;
}

export function SymbolicLegendInspector({ model, locale }: SymbolicLegendInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('f_prime');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const isEn = locale === 'en';
  const pointTypeLabels = getPointTypeLabels(locale);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard denied in restricted context
    }
  };

  const finitePoints = model.criticalPoints.filter((p) => !p.isInfinity);
  const zeroSol = model.functionZeroSolution;
  const zeroBadgeText = !zeroSol
    ? '—'
    : zeroSol.zeroIntervals.length > 0
      ? isEn
        ? `${zeroSol.zeroIntervals.length} interval(s)`
        : `${zeroSol.zeroIntervals.length} khoảng`
      : zeroSol.roots.length > 0
        ? String(zeroSol.roots.length)
        : zeroSol.parametricFamilies.length > 0
          ? 'k∈ℤ'
          : '∅';

  return (
    <div className="space-y-5">
      {/* section-switch */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 gap-1 rounded-[10px] border border-white/[0.08] bg-[#15181D] p-1"
        role="tablist"
        aria-label={isEn ? 'Derivative and function zero tabs' : 'Chuyển tab nghiệm đạo hàm f′(x)=0 và nghiệm hàm f(x)=0'}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'f_prime'}
          onClick={() => setActiveTab('f_prime')}
          className={`flex min-h-[38px] items-center justify-center gap-2 rounded-[6px] px-3.5 py-1.5 text-[13.5px] font-medium transition-colors whitespace-nowrap ${
            activeTab === 'f_prime'
              ? 'bg-[#232831] text-[#F2F4F7]'
              : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
          }`}
        >
          <span>{isEn ? 'Roots f′(x) = 0 & Special Points' : 'Cực trị, Tiệm cận & f′(x) = 0'}</span>
          <span
            className={`font-mono text-[12px] tabular-nums ${
              activeTab === 'f_prime' ? 'text-[#62C3CF]' : 'text-[#788292]'
            }`}
          >
            {finitePoints.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'f_zero'}
          onClick={() => setActiveTab('f_zero')}
          className={`flex min-h-[38px] items-center justify-center gap-2 rounded-[6px] px-3.5 py-1.5 text-[13.5px] font-medium transition-colors whitespace-nowrap ${
            activeTab === 'f_zero'
              ? 'bg-[#232831] text-[#F2F4F7]'
              : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
          }`}
        >
          <span>{isEn ? 'Roots & Solution Set f(x) = 0' : 'Nghiệm f(x) = 0'}</span>
          <span
            className={`font-mono text-[12px] tabular-nums ${
              activeTab === 'f_zero' ? 'text-[#62C3CF]' : 'text-[#788292]'
            }`}
          >
            {zeroBadgeText}
          </span>
        </button>
      </div>

      {/* TAB 1: f'(x) = 0, Trig Derivative Parametric Families, Asymptotes & Special Points */}
      {activeTab === 'f_prime' && (
        <div className="space-y-5" role="tabpanel">
          {model.parametricFamilies.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                <h2 className="text-[13.5px] font-semibold text-[#9BA3B0]">
                  {isEn
                    ? 'Parametric Solution Families of Derivative f′(x) = 0 (k ∈ ℤ)'
                    : 'Tập họ nghiệm tham số của đạo hàm f′(x) = 0 (k ∈ ℤ)'}
                </h2>
                <span className="text-[12px] text-[#788292]">
                  {isEn ? 'General solution sets (k ∈ ℤ)' : 'Hệ nghiệm tổng quát theo k ∈ ℤ'}
                </span>
              </div>
              <div className="rounded-[14px] border border-white/[0.08] bg-[#15181D] divide-y divide-white/[0.08] overflow-hidden">
                {model.parametricFamilies.map((fam, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-3.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-[15px] text-[#62C3CF] overflow-x-auto math-scroll">
                        <MathTex tex={fam.latex} />
                      </div>
                      <div className="text-[11.5px] font-mono text-[#788292]">
                        {fam.unicode} · {fam.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(`fam_fp_${idx}`, fam.raw)}
                      className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                    >
                      {copiedId === `fam_fp_${idx}` ? (
                        <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                      ) : null}
                      {copiedId === `fam_fp_${idx}` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {model.asymptotes.length > 0 && (
            <section className="space-y-2">
              <h2 className="px-0.5 text-[13.5px] font-semibold text-[#9BA3B0]">
                {isEn ? 'Asymptotes' : 'Tiệm cận'}
              </h2>
              <div className="rounded-[14px] border border-white/[0.08] bg-[#15181D] grid grid-cols-1 md:grid-cols-2 overflow-hidden">
                {model.asymptotes.map((asym, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center justify-between gap-4 px-[18px] py-4 ${
                      idx > 0 ? 'border-t border-white/[0.08]' : ''
                    } ${idx % 2 === 1 ? 'md:border-l md:border-white/[0.08]' : ''} ${
                      idx === 1 ? 'md:border-t-0' : ''
                    }`}
                  >
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="text-[12px] text-[#788292]">{asym.description}</span>
                      <div className="text-[17px] text-[#F2F4F7] overflow-x-auto math-scroll">
                        <MathTex tex={asym.equationLatex} />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(`asym_${idx}`, asym.equationRaw)}
                      className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                      aria-label={isEn ? 'Copy asymptote equation' : 'Sao chép phương trình tiệm cận'}
                    >
                      {copiedId === `asym_${idx}` ? (
                        <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                      ) : null}
                      {copiedId === `asym_${idx}` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {finitePoints.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                <h2 className="text-[13.5px] font-semibold text-[#9BA3B0]">
                  {isEn
                    ? `Special Points (${model.precision} significant digits)`
                    : `Điểm đặc biệt (${model.precision} chữ số có nghĩa)`}
                </h2>
                <span className="text-[12px] text-[#788292]">
                  {isEn
                    ? 'Full precision or exact form'
                    : 'Bấm Sao chép để lấy đầy đủ chữ số hoặc dạng chính xác'}
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {finitePoints.map((pt) => {
                  const typeLabels = pt.pointTypes
                    .filter(
                      (t) =>
                        !(
                          t === 'stationary_non_extremum' &&
                          (pt.pointTypes.includes('local_max') || pt.pointTypes.includes('local_min'))
                        )
                    )
                    .map((t) => pointTypeLabels[t]);

                  const xSymbol = pt.alias ?? 'x';
                  const isXExactSameAsDec =
                    !!pt.xExact &&
                    (pt.xExact.unicode.trim() === pt.xDecimal.trim() ||
                      pt.xExact.raw.trim() === pt.xDecimal.trim());
                  const xRelOp = pt.xConfidence === 'EXACT' && !pt.xExact ? '=' : pt.xConfidence === 'EXACT' && isXExactSameAsDec ? '=' : '≈';

                  const headOp = pt.alias
                    ? pt.xConfidence === 'EXACT' && isXExactSameAsDec
                      ? '='
                      : '≈'
                    : pt.xExact
                      ? '='
                      : pt.xConfidence === 'EXACT'
                        ? '='
                        : '≈';
                  const headValue = pt.alias
                    ? isXExactSameAsDec
                      ? pt.xExact!.unicode
                      : `${pt.xDecimal.slice(0, 12)}${pt.xDecimal.length > 12 ? '…' : ''}`
                    : pt.xExact
                      ? pt.xExact.unicode
                      : `${pt.xDecimal.slice(0, 14)}${pt.xDecimal.length > 14 ? '…' : ''}`;

                  const xRefUnicode = pt.xExact
                    ? pt.xExact.unicode
                    : pt.xDecimal.length > 10
                      ? `${pt.xDecimal.slice(0, 10)}…`
                      : pt.xDecimal;
                  const xRefLatex = pt.xExact ? pt.xExact.latex : pt.xDecimal.slice(0, 10);

                  const yLabel = pt.yAlias ?? 'f(x)';
                  const isYExactSameAsDec =
                    !!pt.fValue?.exact &&
                    (pt.fValue.exact.unicode.trim() === pt.fValue.decimalStr.trim() ||
                      pt.fValue.exact.raw.trim() === pt.fValue.decimalStr.trim());
                  const yRelOp =
                    pt.fValue?.confidence === 'EXACT' && (!pt.fValue.exact || isYExactSameAsDec)
                      ? '='
                      : '≈';

                  const badge = getConfidenceBadge(pt.xConfidence, isEn);
                  const roleText =
                    typeLabels.length > 0
                      ? typeLabels.join(' · ')
                      : isEn
                        ? 'Partition point'
                        : 'Điểm phân chia';

                  return (
                    <article
                      key={pt.id}
                      className="min-w-0 rounded-[14px] border border-white/[0.08] bg-[#15181D] flex flex-col overflow-hidden"
                    >
                      {/* point-head */}
                      <div className="px-[18px] py-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="font-mono text-[14.5px] font-semibold text-[#F2F4F7] tabular-nums min-w-0">
                          <span className={pt.alias ? 'text-[#E0B46A]' : 'text-[#F2F4F7]'}>
                            {xSymbol}
                          </span>{' '}
                          {headOp} {headValue}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span className="text-[12.5px] text-[#9BA3B0]">{roleText}</span>
                          <span
                            className={`rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                      </div>

                      {/* Exact x row if available */}
                      {pt.xExact && (
                        <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span className="text-[12px] text-[#788292]">
                              {isEn ? `Exact x-coordinate ${xSymbol}` : `Hoành độ chính xác ${xSymbol}`}
                            </span>
                            <div className="overflow-x-auto overflow-y-hidden math-scroll text-[14px] text-[#62C3CF]">
                              <MathTex tex={`${aliasToLatex(xSymbol)} = ${pt.xExact.latex}`} />
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(`${pt.id}_xex`, pt.xExact!.raw)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                            aria-label={isEn ? 'Copy exact x' : 'Sao chép x chính xác'}
                            title={pt.xExact.raw}
                          >
                            {copiedId === `${pt.id}_xex` ? (
                              <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                            ) : null}
                            {copiedId === `${pt.id}_xex` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                          </button>
                        </div>
                      )}

                      {/* Numeric x value row (omitted only when identical to exact x row above) */}
                      {!isXExactSameAsDec && (
                        <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span className="text-[12px] text-[#788292]">
                              {isEn ? `x-coordinate (${xSymbol} ${xRelOp})` : `Hoành độ ${xSymbol}`}
                            </span>
                            <span className="break-all font-mono text-[13.5px] text-[#F2F4F7] tabular-nums">
                              {xSymbol} {xRelOp} {pt.xDecimal}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(`${pt.id}_xdec`, pt.xDecimal)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                            aria-label={isEn ? 'Copy x-coordinate' : 'Sao chép tọa độ x'}
                            title={isEn ? 'Copy x' : 'Sao chép x'}
                          >
                            {copiedId === `${pt.id}_xdec` ? (
                              <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                            ) : null}
                            {copiedId === `${pt.id}_xdec` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                          </button>
                        </div>
                      )}

                      {/* Numeric / exact y = f(x) value row OR one-sided limits */}
                      {pt.inDomain && pt.fValue ? (
                        <>
                          {pt.fValue.exact && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[12px] text-[#788292]">
                                  {isEn
                                    ? `Exact value ${yLabel} = f(${xSymbol})`
                                    : `Tung độ chính xác ${yLabel} = f(${xSymbol})`}
                                </span>
                                <div className="overflow-x-auto overflow-y-hidden math-scroll text-[14px] text-[#F2F4F7]">
                                  <MathTex tex={`${aliasToLatex(yLabel)} = ${pt.fValue.exact.latex}`} />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(`${pt.id}_yex`, pt.fValue!.exact!.raw)}
                                className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                                aria-label={isEn ? 'Copy exact f(x)' : 'Sao chép f(x) chính xác'}
                                title={pt.fValue.exact.raw}
                              >
                                {copiedId === `${pt.id}_yex` ? (
                                  <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                                ) : null}
                                {copiedId === `${pt.id}_yex` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                              </button>
                            </div>
                          )}
                          {!isYExactSameAsDec && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[12px] text-[#788292]">
                                  {isEn ? `y-coordinate ${yLabel} = f(${xSymbol})` : `Tung độ ${yLabel} = f(${xSymbol})`}
                                </span>
                                <span className="break-all font-mono text-[13.5px] text-[#F2F4F7] tabular-nums">
                                  {yLabel} {yRelOp} {pt.fValue.decimalStr}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(`${pt.id}_ydec`, pt.fValue!.decimalStr)}
                                className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                                aria-label={isEn ? 'Copy f(x) value' : 'Sao chép giá trị f(x)'}
                                title={isEn ? 'Copy f(x)' : 'Sao chép f(x)'}
                              >
                                {copiedId === `${pt.id}_ydec` ? (
                                  <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                                ) : null}
                                {copiedId === `${pt.id}_ydec` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          {!pt.leftLimit && !pt.rightLimit && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 text-[12.5px] font-mono text-[#9BA3B0]">
                              {isEn
                                ? `f(${xRefUnicode}) undefined`
                                : `f(${xRefUnicode}) không xác định`}
                            </div>
                          )}
                          {pt.leftLimit && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[12px] text-[#788292]">
                                  {isEn ? 'Left-hand limit' : 'Giới hạn trái'}
                                </span>
                                <div className="overflow-x-auto math-scroll text-[13.5px] text-[#F2F4F7]">
                                  <MathTex tex={`\\lim_{x \\to ${xRefLatex}^{-}} f(x) = ${pt.leftLimit.displayLatex}`} />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(`${pt.id}_limL`, `lim(x -> ${xRefUnicode}-) f(x) = ${pt.leftLimit!.displayUnicode}`)
                                }
                                className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                              >
                                {copiedId === `${pt.id}_limL` ? (
                                  <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                                ) : null}
                                {copiedId === `${pt.id}_limL` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                              </button>
                            </div>
                          )}
                          {pt.rightLimit && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[12px] text-[#788292]">
                                  {isEn ? 'Right-hand limit' : 'Giới hạn phải'}
                                </span>
                                <div className="overflow-x-auto math-scroll text-[13.5px] text-[#F2F4F7]">
                                  <MathTex tex={`\\lim_{x \\to ${xRefLatex}^{+}} f(x) = ${pt.rightLimit.displayLatex}`} />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(`${pt.id}_limR`, `lim(x -> ${xRefUnicode}+) f(x) = ${pt.rightLimit!.displayUnicode}`)
                                }
                                className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                              >
                                {copiedId === `${pt.id}_limR` ? (
                                  <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                                ) : null}
                                {copiedId === `${pt.id}_limR` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                              </button>
                            </div>
                          )}
                        </>
                      )}

                      {/* Subtle metadata footer row (no orphan dots) */}
                      <div className="border-t border-white/[0.08] px-[18px] py-2.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-[#788292] tabular-nums bg-[#0E1013]/35 mt-auto">
                        <span>{pt.methodUsed}</span>
                        {pt.xErrorBound && (
                          <span>
                            {isEn ? 'Error' : 'Sai số'}: {pt.xErrorBound}
                          </span>
                        )}
                        {pt.xIsolation && (
                          <span>
                            {isEn ? 'Isolation' : 'Khoảng cô lập'}: [{pt.xIsolation[0]}
                            {isEn ? ', ' : '; '}
                            {pt.xIsolation[1]}]
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: Roots & Solution Set of f(x) = 0 across ALL function types */}
      {activeTab === 'f_zero' && (
        <div className="space-y-5" role="tabpanel">
          {!zeroSol ? (
            <section className="rounded-[14px] border border-white/[0.08] bg-[#15181D] p-5 text-[13px] text-[#9BA3B0]">
              {model.renderBlockReason?.[locale] ?? model.statusSummary}
            </section>
          ) : (
            <>
              {/* Solution Set Summary */}
              <section className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                  <h2 className="text-[13.5px] font-semibold text-[#9BA3B0]">
                    {isEn
                      ? `Solution Set of Equation f(x) = 0 on ${model.effectiveRangeLabel}`
                      : `Miền nghiệm phương trình f(x) = 0 trên ${model.effectiveRangeLabel}`}
                  </h2>
                  <span className="text-[12px] text-[#788292]">
                    {isEn
                      ? 'Filtered by natural domain & study range brackets'
                      : 'Đã lọc theo miền xác định & dấu ngoặc miền xét'}
                  </span>
                </div>
                <div className="rounded-[14px] border border-white/[0.08] bg-[#15181D] px-[18px] py-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="text-[16px] text-[#62C3CF] overflow-x-auto math-scroll">
                      <MathTex tex={zeroSol.summaryLatex} />
                    </div>
                    <div className="text-[12px] font-mono text-[#9BA3B0] break-all">
                      {zeroSol.summaryUnicode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('fzero_summary', zeroSol.summaryUnicode)}
                    className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1.5 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                  >
                    {copiedId === 'fzero_summary' ? (
                      <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                    ) : null}
                    {copiedId === 'fzero_summary' ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy S' : 'Sao chép S'}
                  </button>
                </div>
              </section>

              {/* Parametric Families for f(x) = 0 */}
              {zeroSol.parametricFamilies.length > 0 && (
                <section className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                    <h2 className="text-[13.5px] font-semibold text-[#9BA3B0]">
                      {isEn
                        ? 'Parametric Solution Families of f(x) = 0 (k ∈ ℤ)'
                        : 'Tập họ nghiệm tham số của f(x) = 0 (k ∈ ℤ)'}
                    </h2>
                    <span className="text-[12px] text-[#788292]">
                      {isEn ? 'General families over ℝ' : 'Hệ nghiệm tổng quát trên ℝ'}
                    </span>
                  </div>
                  <div className="rounded-[14px] border border-white/[0.08] bg-[#15181D] divide-y divide-white/[0.08] overflow-hidden">
                    {zeroSol.parametricFamilies.map((fam, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-3.5"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="text-[15px] text-[#62C3CF] overflow-x-auto math-scroll">
                            <MathTex tex={fam.latex} />
                          </div>
                          <div className="text-[11.5px] font-mono text-[#788292]">
                            {fam.unicode} · {fam.description}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(`fam_fz_${idx}`, fam.raw)}
                          className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                        >
                          {copiedId === `fam_fz_${idx}` ? (
                            <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                          ) : null}
                          {copiedId === `fam_fz_${idx}` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Continuous Zero Intervals */}
              {zeroSol.zeroIntervals.length > 0 && (
                <section className="space-y-2">
                  <h2 className="px-0.5 text-[13.5px] font-semibold text-[#9BA3B0]">
                    {isEn ? 'Identically Zero Intervals (f(x) ≡ 0)' : 'Khoảng nghiệm liên tục (f(x) ≡ 0)'}
                  </h2>
                  <div className="rounded-[14px] border border-white/[0.08] bg-[#15181D] grid grid-cols-1 sm:grid-cols-2 overflow-hidden">
                    {zeroSol.zeroIntervals.map((zi, idx) => (
                      <div
                        key={idx}
                        className={`flex items-center justify-between gap-2 px-[18px] py-3.5 ${
                          idx > 0 ? 'border-t border-white/[0.08]' : ''
                        } ${idx % 2 === 1 ? 'sm:border-l sm:border-white/[0.08]' : ''} ${
                          idx === 1 ? 'sm:border-t-0' : ''
                        }`}
                      >
                        <div className="text-[15px] text-[#62C3CF]">
                          <MathTex tex={`x \\in ${zi.notationLatex}`} />
                        </div>
                        <span className="font-mono text-[11.5px] text-[#9BA3B0]">{zi.notationUnicode}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Discrete Roots List — 2-col point-card grid */}
              {zeroSol.roots.length > 0 ? (
                <section className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                    <h2 className="text-[13.5px] font-semibold text-[#9BA3B0]">
                      {isEn
                        ? `Concrete Roots of f(x) = 0 (${model.precision} significant digits)`
                        : `Chi tiết nghiệm f(x) = 0 (${model.precision} chữ số có nghĩa)`}
                    </h2>
                    <span className="text-[12px] font-mono text-[#788292] tabular-nums">
                      {zeroSol.roots.length} {isEn ? 'root(s)' : 'nghiệm'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {zeroSol.roots.map((r) => {
                      const xSymbol = r.alias ?? 'x';
                      const isXExactSameAsDec =
                        !!r.xExact &&
                        (r.xExact.unicode.trim() === r.xDecimal.trim() ||
                          r.xExact.raw.trim() === r.xDecimal.trim());
                      const xRelOp =
                        r.confidence === 'EXACT' && (!r.xExact || isXExactSameAsDec)
                          ? '='
                          : '≈';

                      const headOp = r.alias
                        ? r.confidence === 'EXACT' && isXExactSameAsDec
                          ? '='
                          : '≈'
                        : r.xExact
                          ? '='
                          : r.confidence === 'EXACT'
                            ? '='
                            : '≈';
                      const headValue = r.alias
                        ? isXExactSameAsDec
                          ? r.xExact!.unicode
                          : `${r.xDecimal.slice(0, 12)}${r.xDecimal.length > 12 ? '…' : ''}`
                        : r.xExact
                          ? r.xExact.unicode
                          : `${r.xDecimal.slice(0, 14)}${r.xDecimal.length > 14 ? '…' : ''}`;

                      const rootRole = r.isBoundary
                        ? isEn
                          ? 'Domain / study boundary root'
                          : 'Nghiệm tại biên miền'
                        : r.isTangent || r.multiplicity > 1
                          ? isEn
                            ? `Multiple / tangent root (mult. ${r.multiplicity})`
                            : `Nghiệm bội / tiếp xúc (bội ${r.multiplicity})`
                          : isEn
                            ? 'Simple zero crossing'
                            : 'Nghiệm đơn';

                      const badge = getConfidenceBadge(r.confidence, isEn);

                      return (
                        <article
                          key={r.id}
                          className="min-w-0 rounded-[14px] border border-white/[0.08] bg-[#15181D] flex flex-col overflow-hidden"
                        >
                          <div className="px-[18px] py-4 flex flex-wrap items-center justify-between gap-3">
                            <div className="font-mono text-[14.5px] font-semibold text-[#F2F4F7] tabular-nums min-w-0">
                              <span className={r.alias ? 'text-[#E0B46A]' : 'text-[#F2F4F7]'}>
                                {xSymbol}
                              </span>{' '}
                              {headOp} {headValue}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <span className="text-[12.5px] text-[#9BA3B0]">{rootRole}</span>
                              <span
                                className={`rounded-[6px] px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                          </div>

                          {r.xExact && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[12px] text-[#788292]">
                                  {isEn ? `Exact root ${xSymbol}` : `Nghiệm chính xác ${xSymbol}`}
                                </span>
                                <div className="overflow-x-auto overflow-y-hidden math-scroll text-[14px] text-[#62C3CF]">
                                  <MathTex tex={`${aliasToLatex(xSymbol)} = ${r.xExact.latex}`} />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(`${r.id}_ex`, r.xExact!.raw)}
                                className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                                aria-label={isEn ? 'Copy exact root' : 'Sao chép nghiệm chính xác'}
                                title={r.xExact.raw}
                              >
                                {copiedId === `${r.id}_ex` ? (
                                  <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                                ) : null}
                                {copiedId === `${r.id}_ex` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                              </button>
                            </div>
                          )}

                          {!isXExactSameAsDec && (
                            <div className="border-t border-white/[0.08] px-[18px] py-3 flex items-center justify-between gap-3">
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[12px] text-[#788292]">
                                  {isEn ? `Root value ${xSymbol}` : `Giá trị nghiệm ${xSymbol}`}
                                </span>
                                <span className="break-all font-mono text-[13.5px] text-[#F2F4F7] tabular-nums">
                                  {xSymbol} {xRelOp} {r.xDecimal}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(`${r.id}_dec`, r.xDecimal)}
                                className="shrink-0 inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12px] font-medium text-[#788292] transition-colors hover:bg-[#1C2027] hover:text-[#F2F4F7] whitespace-nowrap"
                                aria-label={isEn ? 'Copy full root value' : 'Sao chép nghiệm đầy đủ'}
                                title={isEn ? 'Copy' : 'Sao chép'}
                              >
                                {copiedId === `${r.id}_dec` ? (
                                  <Check className="h-3.5 w-3.5 text-[#5BB98C]" />
                                ) : null}
                                {copiedId === `${r.id}_dec` ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}
                              </button>
                            </div>
                          )}

                          <div className="border-t border-white/[0.08] px-[18px] py-2.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-[#788292] tabular-nums bg-[#0E1013]/35 mt-auto">
                            <span>{r.method}</span>
                            {r.xErrorBound && (
                              <span>
                                {isEn ? 'Error' : 'Sai số'}: {r.xErrorBound}
                              </span>
                            )}
                            {r.xIsolation && (
                              <span>
                                {isEn ? 'Isolation' : 'Khoảng cô lập'}: [{r.xIsolation[0]}
                                {isEn ? ', ' : '; '}
                                {r.xIsolation[1]}]
                              </span>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ) : zeroSol.zeroIntervals.length === 0 && zeroSol.parametricFamilies.length === 0 ? (
                <section className="rounded-[14px] border border-white/[0.08] bg-[#15181D] p-5 text-[13px] text-[#9BA3B0]">
                  {isEn
                    ? `The equation f(x) = 0 has no solutions on ${model.effectiveRangeLabel} (S = ∅).`
                    : `Phương trình f(x) = 0 vô nghiệm trên ${model.effectiveRangeLabel} (S = ∅).`}
                </section>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  );
}
