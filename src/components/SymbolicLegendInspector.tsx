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
    <div className="space-y-4">
      {/* Side-by-side Tabs: f'(x) = 0 vs f(x) = 0 */}
      <div
        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 p-1.5"
        role="tablist"
        aria-label={isEn ? 'Derivative and function zero tabs' : 'Chuyển tab nghiệm đạo hàm f′(x)=0 và nghiệm hàm f(x)=0'}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'f_prime'}
          onClick={() => setActiveTab('f_prime')}
          className={`flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
            activeTab === 'f_prime'
              ? 'bg-cyan-600/25 text-cyan-200 border border-cyan-500/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
          }`}
        >
          <span>{isEn ? 'Roots f′(x) = 0 & Special Points' : 'Nghiệm f′(x) = 0 & Điểm đặc biệt'}</span>
          <span className="font-mono text-[11px] opacity-80">({finitePoints.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'f_zero'}
          onClick={() => setActiveTab('f_zero')}
          className={`flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
            activeTab === 'f_zero'
              ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-500/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
          }`}
        >
          <span>{isEn ? 'Roots & Solution Set f(x) = 0' : 'Nghiệm & Miền nghiệm f(x) = 0'}</span>
          <span className="font-mono text-[11px] opacity-80">({zeroBadgeText})</span>
        </button>
      </div>

      {/* TAB 1: f'(x) = 0, Trig Derivative Parametric Families, Asymptotes & Special Points */}
      {activeTab === 'f_prime' && (
        <div className="space-y-6" role="tabpanel">
          {model.parametricFamilies.length > 0 && (
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
              <div className="space-y-1">
                <h3 className="font-display text-sm font-semibold text-slate-100">
                  {isEn
                    ? 'Parametric Solution Families of Derivative f′(x) = 0 (Trigonometric, k ∈ ℤ)'
                    : 'Tập họ nghiệm tham số của đạo hàm f′(x) = 0 (Hàm lượng giác, k ∈ ℤ)'}
                </h3>
                <p className="text-xs text-slate-400">
                  {isEn
                    ? 'General integer-parameter solution sets of the trigonometric derivative equation f′(x) = 0.'
                    : 'Đây là tập hợp các hệ nghiệm tổng quát của phương trình đạo hàm f′(x) = 0 theo tham số k ∈ ℤ.'}
                </p>
              </div>
              <div className="mt-3 space-y-2.5">
                {model.parametricFamilies.map((fam, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
                  >
                    <div className="space-y-1">
                      <div className="text-sm text-cyan-200">
                        <MathTex tex={fam.latex} />
                      </div>
                      <div className="text-xs font-mono text-slate-400">
                        {fam.unicode} · {fam.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(`fam_fp_${idx}`, fam.raw)}
                      className="inline-flex items-center gap-1.5 rounded border border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-300 hover:border-cyan-500/50 hover:text-white whitespace-nowrap"
                    >
                      {copiedId === `fam_fp_${idx}` ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === `fam_fp_${idx}` ? (isEn ? 'Copied' : 'Đã chép') : 'Raw'}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {model.asymptotes.length > 0 && (
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                {isEn ? 'Graph Asymptotes' : 'Các đường tiệm cận đồ thị'}
              </h3>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                {model.asymptotes.map((asym, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 rounded border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs text-slate-400">{asym.description}</div>
                      <div className="text-sm text-slate-100">
                        <MathTex tex={asym.equationLatex} />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(`asym_${idx}`, asym.equationRaw)}
                      className="rounded border border-slate-700 p-1.5 text-slate-400 hover:text-white"
                      aria-label={isEn ? 'Copy asymptote equation' : 'Sao chép phương trình tiệm cận'}
                    >
                      {copiedId === `asym_${idx}` ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {finitePoints.length > 0 && (
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-100">
                  {isEn
                    ? `Special Points & Analytical Legend (${model.precision} significant digits)`
                    : `Chú giải điểm đặc biệt & giá trị phân tích (${model.precision} chữ số có nghĩa)`}
                </h3>
                <span className="text-xs text-slate-400">
                  {isEn
                    ? 'Click to copy full numeric precision or exact expression'
                    : 'Nhấp để sao chép giá trị số đầy đủ hoặc dạng chính xác'}
                </span>
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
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

                  const displayHeaderX = pt.alias
                    ? `${pt.alias} ≈ ${pt.xDecimal.slice(0, 14)}…`
                    : pt.xExact
                      ? pt.xExact.unicode
                      : pt.xDecimal.slice(0, 18);

                  return (
                    <div
                      key={pt.id}
                      className="min-w-0 rounded border border-slate-800 bg-slate-950/80 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {pt.alias && (
                            <span className="font-mono text-sm font-semibold text-amber-400">
                              {pt.alias}
                            </span>
                          )}
                          <span className="font-mono text-sm font-semibold text-slate-100">
                            x = {displayHeaderX}
                          </span>
                        </div>
                        <span className="text-xs text-slate-400">
                          {pt.xConfidence === 'EXACT'
                            ? isEn
                              ? '● Exact algebraic'
                              : '● Chính xác đại số'
                            : pt.xConfidence === 'CERTIFIED'
                              ? isEn
                                ? '● Certified numerical'
                                : '● Đã chứng nhận'
                              : isEn
                                ? '▲ Approximate'
                                : '▲ Gần đúng'}
                        </span>
                      </div>

                      <div className="text-xs text-slate-400">
                        {typeLabels.length > 0
                          ? typeLabels.join(' · ')
                          : isEn
                            ? 'Partition point'
                            : 'Điểm phân chia'}
                        <span aria-hidden="true"> · </span>
                        <span>{pt.methodUsed}</span>
                      </div>

                      {pt.xExact && (
                        <div className="flex items-center justify-between gap-2 rounded bg-slate-900/90 px-2.5 py-1.5">
                          <div className="min-w-0 text-sm text-cyan-200 overflow-x-auto overflow-y-hidden py-1 math-scroll">
                            <MathTex tex={`x = ${pt.xExact.latex}`} />
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(`${pt.id}_xex`, pt.xExact!.raw)}
                            className="inline-flex items-center gap-1 text-xs font-mono text-slate-400 hover:text-white shrink-0"
                          >
                            {copiedId === `${pt.id}_xex` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                            {pt.xExact.raw}
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => copyText(`${pt.id}_xdec`, pt.xDecimal)}
                        className="w-full text-left rounded border border-slate-800/90 bg-slate-900/60 px-2.5 py-1.5 transition-colors hover:border-cyan-500/40"
                        title={isEn ? 'Click to copy full x-coordinate' : 'Nhấp để sao chép tọa độ x đầy đủ'}
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>
                            {isEn
                              ? `x-coordinate (${model.precision} digits)`
                              : `Tọa độ x (${model.precision} chữ số)`}
                          </span>
                          <span className="inline-flex items-center gap-1 text-cyan-300">
                            {copiedId === `${pt.id}_xdec` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                            {copiedId === `${pt.id}_xdec`
                              ? isEn
                                ? 'Copied'
                                : 'Đã chép'
                              : isEn
                                ? 'Copy'
                                : 'Sao chép'}
                          </span>
                        </div>
                        <div className="mt-0.5 break-all font-mono text-xs text-slate-200 tabular-nums">
                          {pt.xDecimal}
                        </div>
                      </button>

                      {pt.inDomain && pt.fValue ? (
                        <div className="space-y-1.5">
                          {pt.fValue.exact && (
                            <div className="flex items-center justify-between gap-2 rounded bg-slate-900/90 px-2.5 py-1.5">
                              <div className="text-sm text-emerald-200 overflow-x-auto">
                                <MathTex tex={`f(x) = ${pt.fValue.exact.latex}`} />
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(`${pt.id}_yex`, pt.fValue!.exact!.raw)}
                                className="inline-flex items-center gap-1 text-xs font-mono text-slate-400 hover:text-white shrink-0"
                              >
                                {copiedId === `${pt.id}_yex` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                                {pt.fValue.exact.raw}
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => copyText(`${pt.id}_ydec`, pt.fValue!.decimalStr)}
                            className="w-full text-left rounded border border-slate-800/90 bg-slate-900/60 px-2.5 py-1.5 transition-colors hover:border-emerald-500/40"
                            title={isEn ? 'Click to copy full f(x) value' : 'Nhấp để sao chép giá trị f(x) đầy đủ'}
                          >
                            <div className="flex items-center justify-between text-[11px] text-slate-400">
                              <span>
                                {pt.yAlias
                                  ? `${pt.yAlias} = f(x)`
                                  : isEn
                                    ? 'Value f(x)'
                                    : 'Giá trị f(x)'}{' '}
                                ({model.precision} {isEn ? 'digits' : 'chữ số'})
                              </span>
                              <span className="inline-flex items-center gap-1 text-emerald-300">
                                {copiedId === `${pt.id}_ydec` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                                {copiedId === `${pt.id}_ydec`
                                  ? isEn
                                    ? 'Copied'
                                    : 'Đã chép'
                                  : isEn
                                    ? 'Copy'
                                    : 'Sao chép'}
                              </span>
                            </div>
                            <div className="mt-0.5 break-all font-mono text-xs text-slate-200 tabular-nums">
                              {pt.fValue.decimalStr}
                            </div>
                          </button>
                        </div>
                      ) : (
                        <div className="rounded border border-slate-800/80 bg-slate-900/50 px-2.5 py-2 text-xs text-slate-300 font-mono">
                          <span>{isEn ? 'Undefined at x' : 'Không xác định tại x'}</span>
                          {pt.leftLimit && (
                            <span>
                              {' '}
                              · {isEn ? 'left lim' : 'lim trái'}: {pt.leftLimit.displayUnicode}
                            </span>
                          )}
                          {pt.rightLimit && (
                            <span>
                              {' '}
                              · {isEn ? 'right lim' : 'lim phải'}: {pt.rightLimit.displayUnicode}
                            </span>
                          )}
                        </div>
                      )}

                      {(pt.xErrorBound || pt.xIsolation) && (
                        <div className="text-[11px] font-mono text-slate-500">
                          {pt.xErrorBound && (
                            <span>
                              {isEn ? 'Error bound' : 'Sai số'}: {pt.xErrorBound}
                            </span>
                          )}
                          {pt.xIsolation && (
                            <span>
                              {' '}
                              · {isEn ? 'Isolation interval' : 'Khoảng cô lập'}: [{pt.xIsolation[0]}
                              {isEn ? ', ' : '; '}
                              {pt.xIsolation[1]}]
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: Roots & Solution Set of f(x) = 0 across ALL function types */}
      {activeTab === 'f_zero' && (
        <div className="space-y-6" role="tabpanel">
          {!zeroSol ? (
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300">
              {model.renderBlockReason?.[locale] ?? model.statusSummary}
            </section>
          ) : (
            <>
              {/* Solution Set Summary */}
              <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      {isEn
                        ? `Solution Set of Equation f(x) = 0 on ${model.effectiveRangeLabel}`
                        : `Miền nghiệm phương trình f(x) = 0 trên ${model.effectiveRangeLabel}`}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {isEn
                        ? 'Filtered strictly against the natural domain, excluded poles/holes, and study range brackets.'
                        : 'Đã lọc chặt chẽ theo miền xác định, loại bỏ các điểm cực/gián đoạn và đối chiếu dấu ngoặc hai đầu miền xét.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('fzero_summary', zeroSol.summaryUnicode)}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-300 hover:border-emerald-500/50 hover:text-white whitespace-nowrap"
                  >
                    {copiedId === 'fzero_summary' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedId === 'fzero_summary' ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy S' : 'Chép tập S'}
                  </button>
                </div>

                <div className="rounded border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 space-y-1">
                  <div className="text-sm text-emerald-200 overflow-x-auto">
                    <MathTex tex={zeroSol.summaryLatex} />
                  </div>
                  <div className="text-xs font-mono text-slate-400 break-all">
                    {zeroSol.summaryUnicode}
                  </div>
                </div>
              </section>

              {/* Parametric Families for f(x) = 0 (Trigonometric) */}
              {zeroSol.parametricFamilies.length > 0 && (
                <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
                  <div className="space-y-1">
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      {isEn
                        ? 'Parametric Solution Families of Equation f(x) = 0 (Trigonometric, k ∈ ℤ)'
                        : 'Tập họ nghiệm tham số của phương trình f(x) = 0 (Hàm lượng giác, k ∈ ℤ)'}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {isEn
                        ? 'General integer-parameter solution families of the equation f(x) = 0 over ℝ.'
                        : 'Tập hợp các họ nghiệm tổng quát của phương trình f(x) = 0 trên ℝ theo tham số nguyên k.'}
                    </p>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {zeroSol.parametricFamilies.map((fam, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
                      >
                        <div className="space-y-1">
                          <div className="text-sm text-emerald-200">
                            <MathTex tex={fam.latex} />
                          </div>
                          <div className="text-xs font-mono text-slate-400">
                            {fam.unicode} · {fam.description}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(`fam_fz_${idx}`, fam.raw)}
                          className="inline-flex items-center gap-1.5 rounded border border-slate-700 px-2.5 py-1 text-xs font-mono text-slate-300 hover:border-emerald-500/50 hover:text-white whitespace-nowrap"
                        >
                          {copiedId === `fam_fz_${idx}` ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedId === `fam_fz_${idx}` ? (isEn ? 'Copied' : 'Đã chép') : 'Raw'}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Continuous Zero Intervals */}
              {zeroSol.zeroIntervals.length > 0 && (
                <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 space-y-2.5">
                  <h3 className="font-display text-sm font-semibold text-slate-100">
                    {isEn ? 'Identically Zero Intervals (f(x) ≡ 0)' : 'Khoảng nghiệm liên tục (f(x) ≡ 0)'}
                  </h3>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {zeroSol.zeroIntervals.map((zi, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/80 px-3.5 py-2"
                      >
                        <div className="text-sm text-emerald-200">
                          <MathTex tex={`x \\in ${zi.notationLatex}`} />
                        </div>
                        <span className="font-mono text-xs text-slate-400">{zi.notationUnicode}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Discrete Roots List */}
              {zeroSol.roots.length > 0 ? (
                <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      {isEn
                        ? `Concrete Roots of f(x) = 0 (${model.precision} significant digits)`
                        : `Chi tiết nghiệm f(x) = 0 trong miền xét (${model.precision} chữ số có nghĩa)`}
                    </h3>
                    <span className="text-xs text-slate-400">
                      {zeroSol.roots.length} {isEn ? 'root(s)' : 'nghiệm'}
                    </span>
                  </div>

                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    {zeroSol.roots.map((r) => {
                      const displayHeaderX = r.alias
                        ? `${r.alias} ≈ ${r.xDecimal.slice(0, 14)}…`
                        : r.xExact
                          ? r.xExact.unicode
                          : r.xDecimal.slice(0, 18);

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

                      return (
                        <div
                          key={r.id}
                          className="rounded border border-slate-800 bg-slate-950/80 p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {r.alias && (
                                <span className="font-mono text-sm font-semibold text-amber-400">
                                  {r.alias}
                                </span>
                              )}
                              <span className="font-mono text-sm font-semibold text-slate-100">
                                x = {displayHeaderX}
                              </span>
                            </div>
                            <span className="text-xs text-slate-400">
                              {r.confidence === 'EXACT'
                                ? isEn
                                  ? '● Exact algebraic'
                                  : '● Chính xác đại số'
                                : r.confidence === 'CERTIFIED'
                                  ? isEn
                                    ? '● Certified numerical'
                                    : '● Đã chứng nhận'
                                  : isEn
                                    ? '▲ Approximate'
                                    : '▲ Gần đúng'}
                            </span>
                          </div>

                          <div className="text-xs text-slate-400">
                            {rootRole} · {r.method}
                          </div>

                          {r.xExact && (
                            <div className="flex items-center justify-between gap-2 rounded bg-slate-900/90 px-2.5 py-1.5">
                              <div className="text-sm text-emerald-200 overflow-x-auto">
                                <MathTex tex={`x = ${r.xExact.latex}`} />
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(`${r.id}_ex`, r.xExact!.raw)}
                                className="inline-flex items-center gap-1 text-xs font-mono text-slate-400 hover:text-white shrink-0"
                              >
                                {copiedId === `${r.id}_ex` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                                {r.xExact.raw}
                              </button>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => copyText(`${r.id}_dec`, r.xDecimal)}
                            className="w-full text-left rounded border border-slate-800/90 bg-slate-900/60 px-2.5 py-1.5 transition-colors hover:border-emerald-500/40"
                            title={isEn ? 'Click to copy full root value' : 'Nhấp để sao chép nghiệm đầy đủ'}
                          >
                            <div className="flex items-center justify-between text-[11px] text-slate-400">
                              <span>
                                {isEn
                                  ? `Root x (${model.precision} digits)`
                                  : `Nghiệm x (${model.precision} chữ số)`}
                              </span>
                              <span className="inline-flex items-center gap-1 text-emerald-300">
                                {copiedId === `${r.id}_dec` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                                {copiedId === `${r.id}_dec`
                                  ? isEn
                                    ? 'Copied'
                                    : 'Đã chép'
                                  : isEn
                                    ? 'Copy'
                                    : 'Sao chép'}
                              </span>
                            </div>
                            <div className="mt-0.5 break-all font-mono text-xs text-slate-200 tabular-nums">
                              {r.xDecimal}
                            </div>
                          </button>

                          {(r.xErrorBound || r.xIsolation) && (
                            <div className="text-[11px] font-mono text-slate-500">
                              {r.xErrorBound && (
                                <span>
                                  {isEn ? 'Error bound' : 'Sai số'}: {r.xErrorBound}
                                </span>
                              )}
                              {r.xIsolation && (
                                <span>
                                  {' '}
                                  · {isEn ? 'Isolation interval' : 'Khoảng cô lập'}: [{r.xIsolation[0]}
                                  {isEn ? ', ' : '; '}
                                  {r.xIsolation[1]}]
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : zeroSol.zeroIntervals.length === 0 && zeroSol.parametricFamilies.length === 0 ? (
                <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-400">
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
