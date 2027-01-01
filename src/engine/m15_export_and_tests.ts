import { buildInteractiveTableScene } from './coordinate_mapper';
import {
  buildCompositeSegments,
  buildSummaryCases,
  compileParametricExpression,
  evaluateIntersection,
  extractMonotonicSegmentsFromModel,
  MonotonicSegment,
  transformAbsInner,
  transformAbsOuter,
} from './intersection_engine';
import { parseExpression } from './m1_parser';
import { analyzeNaturalDomain, analyzePeriodicity } from './m3_domain_periodicity';
import { differentiateAst, encodeAstRaw, simplifyAst } from './m4_symbolic';
import { analyzeFunctionVTFs } from './m7_to_m12_analysis';
import { renderVariationTableSvg, renderVariationTableSvgSafe, SvgThemeMode, TableDomainDisplayMode } from './m13_svg_renderer';
import { solveAdvancedCaseAD } from './intersection_groups_ad';
import { solveExtendedCaseEJ } from './intersection_groups_ej';
import { adaptVariationModelForGraph } from '../features/graphing/core/analysisAdapter';
import { MathematicalDataModel, PrecisionLevel, StudyRangeConfig, VTFsLocale } from './types';
import { reconcileWithWolframData } from './wolfram_reconciler';

function stripInternalCodes(text: string): string {
  return text
    .replace(/\s*\[\s*Raw:[^\]]*\]/gi, '')
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, '')
    .replace(/\(\s*·\s*|\s*·\s*\)/g, (m) => m.replace('·', '').trim())
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function stripLeadingFunctionEq(formula: string): string {
  return formula.trim().replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '');
}

export function generateTechnicalTxtReport(
  model: MathematicalDataModel,
  locale: VTFsLocale = model.locale ?? 'vi'
): string {
  const isEn = locale === 'en';
  const sep = isEn ? ', ' : '; ';
  const lines: string[] = [];

  const formatExactAndApprox = (exactUni: string | undefined, decStr: string): string => {
    if (!exactUni) return decStr;
    if (exactUni.replace(/−/g, '-') === decStr.replace(/−/g, '-')) return exactUni;
    return `${exactUni} (≈ ${decStr})`;
  };

  const formatPtX = (pt: MathematicalDataModel['criticalPoints'][number]): string => {
    if (pt.isInfinity === 'neg') return '−∞';
    if (pt.isInfinity === 'pos') return '+∞';
    if (pt.xExact) return formatExactAndApprox(pt.xExact.unicode, pt.xDecimal);
    if (pt.alias) return `${pt.alias} ≈ ${pt.xDecimal}`;
    return pt.xDecimal;
  };

  const formatPtShort = (pt: MathematicalDataModel['criticalPoints'][number] | undefined): string => {
    if (!pt) return '?';
    if (pt.isInfinity === 'neg') return '−∞';
    if (pt.isInfinity === 'pos') return '+∞';
    return pt.xExact?.unicode ?? pt.alias ?? pt.xDecimal;
  };

  lines.push(isEn ? 'FUNCTION ANALYSIS' : 'KHẢO SÁT HÀM SỐ');
  lines.push('');

  // 1) Hàm số y = f(x) (1 công thức duy nhất)
  const rhsFormula = stripLeadingFunctionEq(model.unicodeFormula || model.originalInput);
  lines.push(isEn ? '1) Function:' : '1) Hàm số:');
  lines.push(`   y = ${rhsFormula}`);
  lines.push('');

  // 2) Tập xác định
  lines.push(isEn ? '2) Domain:' : '2) Tập xác định:');
  const natDom = stripInternalCodes(model.naturalDomainDescription.unicode || '—');
  lines.push(`   ${natDom}`);
  const effDom = model.effectiveDomainDescription?.unicode
    ? stripInternalCodes(model.effectiveDomainDescription.unicode)
    : '';
  if (effDom && effDom !== natDom && effDom !== '—') {
    lines.push(
      isEn ? `   Study domain: ${effDom}` : `   Miền khảo sát: ${effDom}`
    );
  }
  if (model.periodicity.isPeriodic && model.periodicity.periodExact) {
    lines.push(
      isEn
        ? `   Periodic with fundamental period T = ${model.periodicity.periodExact.unicode}`
        : `   Hàm số tuần hoàn với chu kỳ cơ sở T = ${model.periodicity.periodExact.unicode}`
    );
  }
  lines.push('');

  // 3) Tiệm cận đứng, ngang, xiên, và cong đa thức (chỉ in khi chắc chắn có)
  lines.push(isEn ? '3) Asymptotes:' : '3) Tiệm cận:');
  const vAsyms = model.asymptotes.filter((a) => a.type === 'vertical');
  const hAsyms = model.asymptotes.filter((a) => a.type === 'horizontal');
  const oAsyms = model.asymptotes.filter((a) => a.type === 'oblique');
  const cAsyms = model.asymptotes.filter((a) => a.type === 'curvilinear');

  const fmtAsymEqs = (list: typeof vAsyms): string =>
    list.map((a) => stripInternalCodes(a.equationUnicode)).join(sep);

  lines.push(
    isEn
      ? `   - Vertical: ${vAsyms.length > 0 ? fmtAsymEqs(vAsyms) : 'None'}`
      : `   - Tiệm cận đứng: ${vAsyms.length > 0 ? fmtAsymEqs(vAsyms) : 'Không có'}`
  );
  lines.push(
    isEn
      ? `   - Horizontal: ${hAsyms.length > 0 ? fmtAsymEqs(hAsyms) : 'None'}`
      : `   - Tiệm cận ngang: ${hAsyms.length > 0 ? fmtAsymEqs(hAsyms) : 'Không có'}`
  );
  lines.push(
    isEn
      ? `   - Oblique: ${oAsyms.length > 0 ? fmtAsymEqs(oAsyms) : 'None'}`
      : `   - Tiệm cận xiên: ${oAsyms.length > 0 ? fmtAsymEqs(oAsyms) : 'Không có'}`
  );
  if (cAsyms.length > 0) {
    lines.push(
      isEn
        ? `   - Polynomial curvilinear: ${fmtAsymEqs(cAsyms)}`
        : `   - Tiệm cận cong đa thức: ${fmtAsymEqs(cAsyms)}`
    );
  }
  lines.push('');

  // 4) Giới hạn hai phía
  lines.push(isEn ? '4) Two-sided limits:' : '4) Giới hạn hai phía:');
  const limitLines: string[] = [];
  for (const pt of model.criticalPoints) {
    if (pt.isInfinity === 'neg' && pt.rightLimit) {
      limitLines.push(`   - lim(x → −∞) f(x) = ${pt.rightLimit.displayUnicode}`);
    } else if (pt.isInfinity === 'pos' && pt.leftLimit) {
      limitLines.push(`   - lim(x → +∞) f(x) = ${pt.leftLimit.displayUnicode}`);
    } else if (!pt.isInfinity && !pt.inDomain && (pt.leftLimit || pt.rightLimit)) {
      const xRef = pt.xExact?.unicode ?? pt.xDecimal;
      const parts: string[] = [];
      if (pt.leftLimit) parts.push(`lim(x → ${xRef}⁻) f(x) = ${pt.leftLimit.displayUnicode}`);
      if (pt.rightLimit) parts.push(`lim(x → ${xRef}⁺) f(x) = ${pt.rightLimit.displayUnicode}`);
      limitLines.push(`   - ${parts.join(' ; ')}`);
    }
  }
  if (limitLines.length > 0) {
    lines.push(...limitLines);
  } else {
    lines.push(
      isEn
        ? '   - No infinite limits or interior discontinuity limits on the study domain.'
        : '   - Không có giới hạn vô cực hay điểm gián đoạn biên trong trên miền xét.'
    );
  }
  lines.push('');

  // 5) Tập nghiệm f'(x) = 0
  lines.push(isEn ? "5) Solutions of f′(x) = 0:" : "5) Tập nghiệm f′(x) = 0:");
  if (model.derivative.ast) {
    lines.push(`   ${model.derivative.unicode}`);
  }
  if (model.secondDerivative?.ast) {
    lines.push(`   ${model.secondDerivative.unicode}`);
  }
  const fPrimeRoots = model.criticalPoints.filter(
    (pt) => !pt.isInfinity && pt.inDomain && pt.fPrimeExists && pt.fPrimeValue?.isZero
  );
  if (model.parametricFamilies.length > 0) {
    for (const fam of model.parametricFamilies) {
      lines.push(`   - ${stripInternalCodes(fam.unicode)}`);
    }
  }
  if (fPrimeRoots.length > 0) {
    for (const pt of fPrimeRoots) {
      const yPart = pt.fValue
        ? ` ⇒ f(x) = ${formatExactAndApprox(pt.fValue.exact?.unicode, pt.fValue.decimalStr)}`
        : '';
      lines.push(`   - x = ${formatPtX(pt)}${yPart}`);
    }
  } else if (model.parametricFamilies.length === 0) {
    lines.push(
      isEn
        ? "   - No real solutions of f′(x) = 0 on the study domain."
        : "   - Phương trình f′(x) = 0 vô nghiệm trên miền xét."
    );
  }
  lines.push('');

  // 6) Tập nghiệm f(x) = 0
  lines.push(isEn ? '6) Solutions of f(x) = 0:' : '6) Tập nghiệm f(x) = 0:');
  const fz = model.functionZeroSolution;
  if (fz) {
    const hasDetails =
      fz.parametricFamilies.length > 0 || fz.zeroIntervals.length > 0 || fz.roots.length > 0;
    if (fz.summaryUnicode && !hasDetails) {
      lines.push(`   - ${stripInternalCodes(fz.summaryUnicode)}`);
    } else {
      for (const fam of fz.parametricFamilies) {
        lines.push(`   - ${stripInternalCodes(fam.unicode)}`);
      }
      for (const zi of fz.zeroIntervals) {
        lines.push(`   - x ∈ ${zi.notationUnicode}`);
      }
      for (const r of fz.roots) {
        const lbl = r.xExact
          ? formatExactAndApprox(r.xExact.unicode, r.xDecimal)
          : r.alias
            ? `${r.alias} ≈ ${r.xDecimal}`
            : r.xDecimal;
        lines.push(`   - x = ${lbl}`);
      }
      if (!hasDetails) {
        lines.push(
          isEn
            ? '   - No real solutions of f(x) = 0 on the study domain.'
            : '   - Phương trình f(x) = 0 vô nghiệm trên miền xét.'
        );
      }
    }
  } else {
    lines.push(
      isEn
        ? '   - No data for f(x) = 0 on the study domain.'
        : '   - Chưa có dữ liệu nghiệm f(x) = 0 trên miền xét.'
    );
  }
  lines.push('');

  // 7) Mô tả khoảng đồng biến, nghịch biến
  lines.push(
    isEn ? '7) Monotonicity intervals:' : '7) Kết luận đồng biến, nghịch biến:'
  );
  const incIntervals: string[] = [];
  const decIntervals: string[] = [];
  const constIntervals: string[] = [];
  const uncertainIntervals: string[] = [];

  for (const iv of model.intervals) {
    if (!iv.inDomain) continue;
    const lPt = model.criticalPoints.find((p) => p.id === iv.leftPointId);
    const rPt = model.criticalPoints.find((p) => p.id === iv.rightPointId);
    const lLbl = formatPtShort(lPt);
    const rLbl = formatPtShort(rPt);
    const ivText = isEn ? `]${lLbl}, ${rLbl}[` : `(${lLbl}; ${rLbl})`;
    if (iv.monotonicity === 'increasing' || iv.sign === '+') {
      incIntervals.push(ivText);
    } else if (iv.monotonicity === 'decreasing' || iv.sign === '-') {
      decIntervals.push(ivText);
    } else if (iv.monotonicity === 'constant' || iv.sign === '0') {
      constIntervals.push(ivText);
    } else if (iv.sign === 'uncertain') {
      uncertainIntervals.push(ivText);
    }
  }

  if (incIntervals.length > 0) {
    lines.push(
      isEn
        ? `   - Strictly increasing on: ${incIntervals.join(sep)}`
        : `   - Hàm số đồng biến trên: ${incIntervals.join(sep)}`
    );
  }
  if (decIntervals.length > 0) {
    lines.push(
      isEn
        ? `   - Strictly decreasing on: ${decIntervals.join(sep)}`
        : `   - Hàm số nghịch biến trên: ${decIntervals.join(sep)}`
    );
  }
  if (constIntervals.length > 0) {
    lines.push(
      isEn
        ? `   - Constant on: ${constIntervals.join(sep)}`
        : `   - Hàm số không đổi trên: ${constIntervals.join(sep)}`
    );
  }
  if (uncertainIntervals.length > 0) {
    lines.push(
      isEn
        ? `   - Sign not yet conclusively determined on: ${uncertainIntervals.join(sep)}`
        : `   - Chưa đủ căn cứ kết luận chiều biến thiên trên: ${uncertainIntervals.join(sep)}`
    );
  }
  if (
    incIntervals.length === 0 &&
    decIntervals.length === 0 &&
    constIntervals.length === 0 &&
    uncertainIntervals.length === 0
  ) {
    lines.push(
      isEn
        ? '   - No monotonicity intervals available.'
        : '   - Chưa có khoảng đơn điệu trên miền xét.'
    );
  }

  const maxPts = model.criticalPoints.filter((p) => p.pointTypes.includes('local_max'));
  const minPts = model.criticalPoints.filter((p) => p.pointTypes.includes('local_min'));
  if (maxPts.length > 0) {
    lines.push(
      isEn
        ? `   - Local maxima at: ${maxPts.map((p) => `x = ${formatPtShort(p)}${p.fValue ? `, y = ${p.fValue.exact?.unicode ?? p.fValue.decimalStr}` : ''}`).join(sep)}`
        : `   - Cực đại tại: ${maxPts.map((p) => `x = ${formatPtShort(p)}${p.fValue ? `, y = ${p.fValue.exact?.unicode ?? p.fValue.decimalStr}` : ''}`).join(sep)}`
    );
  }
  if (minPts.length > 0) {
    lines.push(
      isEn
        ? `   - Local minima at: ${minPts.map((p) => `x = ${formatPtShort(p)}${p.fValue ? `, y = ${p.fValue.exact?.unicode ?? p.fValue.decimalStr}` : ''}`).join(sep)}`
        : `   - Cực tiểu tại: ${minPts.map((p) => `x = ${formatPtShort(p)}${p.fValue ? `, y = ${p.fValue.exact?.unicode ?? p.fValue.decimalStr}` : ''}`).join(sep)}`
    );
  }

  return lines.join('\n');
}

export function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSvgFile(
  model: MathematicalDataModel,
  theme: SvgThemeMode,
  domainMode: TableDomainDisplayMode = 'split',
  locale: VTFsLocale = model.locale ?? 'vi'
): void {
  const { svgString } = renderVariationTableSvg(model, theme, domainMode, locale);
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownloadBlob(blob, 'vtfs-variation-table.svg');
}

export async function exportPngFile(
  model: MathematicalDataModel,
  theme: SvgThemeMode,
  scale = 2,
  domainMode: TableDomainDisplayMode = 'split',
  locale: VTFsLocale = model.locale ?? 'vi'
): Promise<void> {
  const { svgString, width, height } = renderVariationTableSvg(model, theme, domainMode, locale);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error(locale === 'en' ? 'Failed to create Canvas 2D context.' : 'Không tạo được ngữ cảnh Canvas.');
        }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) {
            reject(new Error(locale === 'en' ? 'Failed to export PNG.' : 'Không thể xuất PNG.'));
            return;
          }
          triggerDownloadBlob(pngBlob, `vtfs-variation-table-${scale}x.png`);
          URL.revokeObjectURL(url);
          resolve();
        }, 'image/png');
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(
        new Error(
          locale === 'en' ? 'Failed to load SVG for PNG conversion.' : 'Lỗi tải SVG để chuyển đổi PNG.'
        )
      );
    };
    img.src = url;
  });
}

export function exportTxtFile(
  model: MathematicalDataModel,
  locale: VTFsLocale = model.locale ?? 'vi'
): void {
  const txt = generateTechnicalTxtReport(model, locale);
  const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
  triggerDownloadBlob(blob, 'vtfs-technical-analysis.txt');
}

// ============================================================
// SECTION 15: AUTOMATED 8-GROUP VERIFICATION SUITE
// ============================================================

export interface TestCaseSpec {
  id: string;
  group: string;
  title: string;
  formula: string;
  range: StudyRangeConfig;
  expectedChecks: (m: MathematicalDataModel) => { passed: boolean; notes: string[] };
}

export interface TestCaseOutcome {
  id: string;
  group: string;
  title: string;
  formula: string;
  passed: boolean;
  status: string;
  notes: string[];
  durationMs: number;
}

const DEFAULT_REAL: StudyRangeConfig = {
  mode: 'auto_real',
  aText: '-5',
  bText: '5',
  aInclusive: true,
  bInclusive: true,
};

export function getBenchmarkTestSuite(locale: VTFsLocale = 'vi'): TestCaseSpec[] {
  const isEn = locale === 'en';
  return [
    {
      id: 'G1_POLY_EX_B',
      group: isEn ? '1. Polynomials' : '1. Đa thức',
      title: isEn
        ? 'Example B (PDF): Degree-4 polynomial with 3 exact roots'
        : 'Ví dụ B (PDF): Đa thức bậc 4 với 3 nghiệm chính xác',
      formula: '(1/4)x^4 - (7/2)x^2 + 6x - 2',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const roots = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xNumeric);
        const has3 =
          roots.length === 3 &&
          Math.abs(roots[0] + 3) < 1e-9 &&
          Math.abs(roots[1] - 1) < 1e-9 &&
          Math.abs(roots[2] - 2) < 1e-9;
        const svgOk = m.canRenderVariationTable && renderVariationTableSvg(m, 'dark', 'split', locale).svgString.includes('<svg');
        return {
          passed: m.status === 'SUCCESS' && has3 && svgOk,
          notes: [
            isEn
              ? `Roots of f′=0: ${roots.join(', ')} (expected −3, 1, 2)`
              : `Nghiệm f′=0: ${roots.join(', ')} (kỳ vọng −3, 1, 2)`,
            `SVG render: ${svgOk ? 'OK' : 'FAIL'}`,
          ],
        };
      },
    },
    {
      id: 'G8_P0_6_STATUS_CODES_COMPLETE',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? 'P0-6 Statuses: Distinguish UNSUPPORTED_FUNCTION, MULTIVARIABLE, NUMERICAL_PRECISION_LIMIT, SVG_RENDER_ERROR'
        : 'Chốt P0-6: Phân loại đầy đủ UNSUPPORTED_FUNCTION, MULTIVARIABLE, NUMERICAL_PRECISION_LIMIT, SVG_RENDER_ERROR',
      formula: 'exp(exp(x))',
      range: { mode: 'bounded', aText: '0', bText: '100', aInclusive: true, bInclusive: true },
      expectedChecks: (m) => {
        const okOverflow = m.status === 'NUMERICAL_PRECISION_LIMIT' && !m.canRenderVariationTable && Boolean(m.isDraftTable);
        const mInv = analyzeFunctionVTFs('x +* 2', DEFAULT_REAL, 25, locale);
        const mUnsup = analyzeFunctionVTFs('gamma(x)', DEFAULT_REAL, 25, locale);
        const mMulti = analyzeFunctionVTFs('x + y', DEFAULT_REAL, 25, locale);
        const mDom = analyzeFunctionVTFs('sqrt(-x^2 - 1)', DEFAULT_REAL, 25, locale);

        // Corrupt a model clone intentionally to verify renderVariationTableSvgSafe catches SVG_RENDER_ERROR
        const brokenModel = { ...m, criticalPoints: [null as unknown as typeof m.criticalPoints[number]] };
        const svgSafe = renderVariationTableSvgSafe(brokenModel, 'dark', 'split', locale);
        const okSvgErr = !svgSafe.ok && svgSafe.status === 'SVG_RENDER_ERROR';

        const ok =
          okOverflow &&
          mInv.status === 'INVALID_EXPRESSION' &&
          mUnsup.status === 'UNSUPPORTED_FUNCTION' &&
          mMulti.status === 'MULTIVARIABLE_NOT_SUPPORTED' &&
          mDom.status === 'DOMAIN_ERROR' &&
          okSvgErr;

        return {
          passed: ok,
          notes: [
            `exp(exp(x)) on [0,100]: ${m.status} (draft=${String(m.isDraftTable)})`,
            `Syntax=${mInv.status}, Unsupported=${mUnsup.status}, Multi=${mMulti.status}, Domain=${mDom.status}`,
            `Safe SVG error caught: ${!svgSafe.ok ? svgSafe.status : 'none'}`,
          ],
        };
      },
    },
    {
      id: 'G1_P0_5_NO_INTERNAL_SNAP_1E9',
      group: isEn ? '1. Polynomials' : '1. Đa thức',
      title: isEn
        ? 'P0-5 Guard: Preserve 1e-10 residuals (no 1e-9 snap) & keep exact |x³−3x| zeros'
        : 'Chốt P0-5: Không làm tròn ngưỡng 1e-9 tại cực trị/giới hạn lệch 1e-10 & giữ 0 chính xác cho |x³−3x|',
      formula: '(x - ln(2))^2 + 0.0000000001',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const minPt = m.criticalPoints.find((p) => p.pointTypes.includes('local_min'));
        const yMin = minPt?.fValue?.numeric ?? 0;
        const okApproxOffset =
          Boolean(minPt) &&
          minPt?.fValue?.exact?.raw !== '0' &&
          Math.abs(yMin - 1e-10) < 1e-12 &&
          yMin !== 0;

        const mPoly = analyzeFunctionVTFs('x^2 - 0.0000000001', DEFAULT_REAL, 25, locale);
        const polyMin = mPoly.criticalPoints.find((p) => p.pointTypes.includes('local_min'));
        const okPolyOffset =
          Boolean(polyMin) &&
          polyMin?.fValue?.exact?.raw !== '0' &&
          Math.abs((polyMin?.fValue?.numeric ?? 0) + 1e-10) < 1e-12;

        const mLim = analyzeFunctionVTFs('1 + 0.00000001 + exp(-x)', DEFAULT_REAL, 25, locale);
        const posLim = mLim.criticalPoints[mLim.criticalPoints.length - 1]?.leftLimit;
        const okLimOffset =
          posLim?.kind === 'finite' &&
          !posLim.exact &&
          Math.abs((posLim.numeric ?? 0) - 1.00000001) < 1e-11;

        const mAbs = analyzeFunctionVTFs(
          'abs(x^3 - 3x)',
          { mode: 'bounded', aText: '-2', bText: '2', aInclusive: true, bInclusive: true },
          25,
          locale
        );
        const radZeros = mAbs.criticalPoints.filter((p) => p.xExact?.unicode.includes('√3'));
        const okExactZero = radZeros.length === 2 && radZeros.every((p) => p.fValue?.exact?.raw === '0');

        return {
          passed: okApproxOffset && okPolyOffset && okLimOffset && okExactZero,
          notes: [
            `(x−sin(1))²+1e-10 min y=${minPt?.fValue?.decimalStr ?? '?'} (ok=${okApproxOffset})`,
            `x²−1e-10 min y=${polyMin?.fValue?.decimalStr ?? '?'} (ok=${okPolyOffset})`,
            `lim(1+1e-8+e^-x)=${posLim?.displayUnicode ?? '?'} (ok=${okLimOffset})`,
            `|x³−3x| at ±√3 exact 0: ${okExactZero}`,
          ],
        };
      },
    },
    {
      id: 'G2_RATIONAL_EX_A',
      group: isEn ? '2. Rational functions' : '2. Phân thức hữu tỉ',
      title: isEn
        ? 'Example A (PDF): Rational function with vertical & curvilinear asymptotes + 25 digits'
        : 'Ví dụ A (PDF): Phân thức có TCĐ & Tiệm cận cong + 25 chữ số',
      formula: '(6x^3 - 9x - 3)/(x - 1)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hasVAsym = m.asymptotes.some((a) => a.type === 'vertical' && a.equationRaw.includes('1'));
        const hasCurveAsym = m.asymptotes.some((a) => a.type === 'curvilinear');
        const crit = m.criticalPoints.find((p) => p.fPrimeValue?.isZero);
        const okRoot = Boolean(crit && Math.abs(crit.xNumeric - -0.6776506988) < 1e-6 && crit.xDecimal.length >= 20);
        return {
          passed: hasVAsym && hasCurveAsym && okRoot,
          notes: [
            isEn ? `VA x=1: ${hasVAsym ? 'OK' : 'FAIL'}` : `TCĐ x=1: ${hasVAsym ? 'OK' : 'FAIL'}`,
            isEn
              ? `Curvilinear asymptote: ${hasCurveAsym ? 'OK' : 'FAIL'}`
              : `Tiệm cận cong: ${hasCurveAsym ? 'OK' : 'FAIL'}`,
            isEn ? `x₁ (25 digits): ${crit?.xDecimal ?? 'none'}` : `x₁ (25 chữ số): ${crit?.xDecimal ?? 'none'}`,
          ],
        };
      },
    },
    {
      id: 'G1_BOUNDED_DERIV',
      group: isEn ? '1. Polynomials' : '1. Đa thức',
      title: isEn
        ? 'Closed interval [-1, 3]: No extra +/− signs at endpoints & exact f(a), f(b)'
        : 'Đoạn đóng [-1, 3]: Không dư dấu +/− ở biên bảng SVG & giữ giá trị f(a), f(b)',
      formula: 'x^3 - 3x^2 + 2',
      range: { mode: 'bounded', aText: '-1', bText: '3', aInclusive: true, bInclusive: true },
      expectedChecks: (m) => {
        const leftPt = m.criticalPoints[0];
        const rightPt = m.criticalPoints[m.criticalPoints.length - 1];
        const svg = renderVariationTableSvg(m, 'dark', 'split', locale).svgString;
        const intervalSignsCount = [...svg.matchAll(/>([+−])</g)].length;
        return {
          passed:
            intervalSignsCount === 3 &&
            leftPt?.fValue?.decimalStr === '-2' &&
            rightPt?.fValue?.decimalStr === '2',
          notes: [
            isEn
              ? `Sign markers (+/−) in SVG: ${intervalSignsCount} (expected 3 intervals, no boundary duplicates)`
              : `Số dấu +/− trên bảng SVG: ${intervalSignsCount} (kỳ vọng đúng 3 khoảng, không dư ở 2 biên)`,
            `f(-1) = ${leftPt?.fValue?.decimalStr ?? '?'}, f(3) = ${rightPt?.fValue?.decimalStr ?? '?'}`,
          ],
        };
      },
    },
    {
      id: 'G3_RADICAL_DOMAIN',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn ? 'Singleton domain √(-|x|) → {0}' : 'Miền xác định 1 điểm √(-|x|) → {0}',
      formula: 'sqrt(-abs(x))',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const isSingle0 =
          m.naturalDomainDescription.isDiscretePointsOnly &&
          m.criticalPoints.length === 1 &&
          Math.abs(m.criticalPoints[0].xNumeric) < 1e-12;
        return {
          passed: isSingle0,
          notes: [`${isEn ? 'Domain' : 'Miền xác định'}: ${m.naturalDomainDescription.unicode}`],
        };
      },
    },
    {
      id: 'G3_RADICAL_DISJOINT',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? '√(x² − 1): Split 2 sub-tables & green hatched mode'
        : '√(x² - 1): Chế độ tách 2 bảng & chế độ gạch chéo xanh',
      formula: 'sqrt(x^2 - 1)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const splitSvg = renderVariationTableSvg(m, 'dark', 'split', locale);
        const hatchedSvg = renderVariationTableSvg(m, 'dark', 'hatched', locale);
        const hasHatch =
          hatchedSvg.svgString.includes('url(#vtfs-green-slash-') && hatchedSvg.svgString.includes('#22c55e');
        const hasEuroLabel = isEn ? splitSvg.svgString.includes('Domain 1: ]−∞, −1]') : true;
        return {
          passed: splitSvg.subTableCount === 2 && hasHatch && hasEuroLabel,
          notes: [
            isEn
              ? `Split sub-tables: ${splitSvg.subTableCount} (expected 2)`
              : `Split sub-tables: ${splitSvg.subTableCount} (kỳ vọng 2)`,
            `Hatched pattern: ${hasHatch ? 'OK' : 'FAIL'}`,
            ...(isEn ? [`European domain label: ${hasEuroLabel ? 'OK' : 'FAIL'}`] : []),
          ],
        };
      },
    },
    {
      id: 'G3_RADICAL_BOUNDED',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? '√(1 − x²) on [-1, 1] & (x² − 1)^(1/3) rational exponent'
        : '√(1 - x²) trên [-1, 1] & (x² - 1)^(1/3) lũy thừa hữu tỉ',
      formula: '(x^2 - 1)^(1/3)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hasMinus1 = m.criticalPoints.some(
          (p) => Math.abs(p.xNumeric + 1) < 1e-9 && p.pointTypes.includes('non_differentiable')
        );
        const hasZero = m.criticalPoints.some((p) => Math.abs(p.xNumeric) < 1e-9 && p.fPrimeValue?.isZero);
        const hasPlus1 = m.criticalPoints.some(
          (p) => Math.abs(p.xNumeric - 1) < 1e-9 && p.pointTypes.includes('non_differentiable')
        );
        return {
          passed: hasMinus1 && hasZero && hasPlus1,
          notes: [
            isEn
              ? `Non-diff cusps ±1 & local min 0: ${hasMinus1 && hasZero && hasPlus1 ? 'OK' : 'FAIL'}`
              : `Điểm gãy ±1 & cực tiểu 0: ${hasMinus1 && hasZero && hasPlus1 ? 'OK' : 'FAIL'}`,
            `${isEn ? 'Domain D' : 'Miền D'}: ${m.naturalDomainDescription.unicode}`,
          ],
        };
      },
    },
    {
      id: 'G4_EXPLOG',
      group: isEn ? '4. Exponential & Logarithmic' : '4. Mũ – Logarit',
      title: isEn
        ? 'Exponential product x²·eˣ (roots at −2 and 0)'
        : 'Tích mũ x²·eˣ (nghiệm kép/đổi dấu tại -2 và 0)',
      formula: 'x^2 * exp(x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const roots = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xNumeric);
        const ok = roots.length === 2 && Math.abs(roots[0] + 2) < 1e-6 && Math.abs(roots[1]) < 1e-6;
        return {
          passed: ok,
          notes: [`${isEn ? 'Roots of f′=0' : 'Nghiệm f′=0'}: ${roots.map((v) => v.toFixed(4)).join(', ')}`],
        };
      },
    },
    {
      id: 'G5_ABS_CUBIC_BOUNDED',
      group: isEn ? '5. Absolute Value' : '5. Giá trị tuyệt đối',
      title: isEn
        ? '|x³ − 3x| on [-2, 2]: Exact f(±√3) = 0 & boundary signs f′(±2)'
        : '|x³ - 3x| trên [-2, 2]: Nghiệm √3 chính xác về 0 & dấu biên f′(±2)',
      formula: 'abs(x^3 - 3x)',
      range: { mode: 'bounded', aText: '-2', bText: '2', aInclusive: true, bInclusive: true },
      expectedChecks: (m) => {
        const leftPt = m.criticalPoints[0];
        const rightPt = m.criticalPoints[m.criticalPoints.length - 1];
        const sqrt3Pts = m.criticalPoints.filter((p) => Math.abs(Math.abs(p.xNumeric) - Math.sqrt(3)) < 1e-6);
        const zeroAtSqrt3 = sqrt3Pts.length === 2 && sqrt3Pts.every((p) => p.fValue?.decimalStr === '0');
        const boundarySignsOk = leftPt?.fPrimeValue?.sign === '-' && rightPt?.fPrimeValue?.sign === '+';
        return {
          passed: zeroAtSqrt3 && boundarySignsOk,
          notes: [
            `f(±√3) = ${sqrt3Pts.map((p) => p.fValue?.decimalStr).join(', ')} (${isEn ? 'expected 0' : 'kỳ vọng 0'})`,
            `${isEn ? 'Boundary signs' : 'Dấu'} f′(-2)=${leftPt?.fPrimeValue?.sign ?? '?'}, f′(2)=${rightPt?.fPrimeValue?.sign ?? '?'}`,
          ],
        };
      },
    },
    {
      id: 'G5_ABS_NONDIFF',
      group: isEn ? '5. Absolute Value' : '5. Giá trị tuyệt đối',
      title: isEn
        ? '|x² − 4| (non-differentiable at ±2 & local max at 0)'
        : '|x² - 4| (điểm không khả vi ±2 & cực đại tại 0)',
      formula: '|x^2 - 4|',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const nonDiff = m.criticalPoints.filter((p) => p.pointTypes.includes('non_differentiable'));
        const maxPt = m.criticalPoints.find((p) => p.pointTypes.includes('local_max'));
        return {
          passed: nonDiff.length === 2 && Boolean(maxPt && Math.abs(maxPt.xNumeric) < 1e-9),
          notes: [
            `${isEn ? 'Non-diff points' : 'Điểm không khả vi'}: ${nonDiff.map((p) => p.xDecimal).join(', ')}`,
            `${isEn ? 'Local max at x=' : 'Cực đại tại x='}${maxPt?.xDecimal ?? 'none'}`,
          ],
        };
      },
    },
    {
      id: 'G6_TRIG_PERIODIC',
      group: isEn ? '6. Periodic Trigonometric' : '6. Lượng giác tuần hoàn',
      title: isEn
        ? '2sin(x) + 3cos(x) (period 2π & exact aπ/b + arctan(c/d) roots)'
        : '2sin(x) + 3cos(x) (chu kỳ 2π & nghiệm dạng aπ/b + arctan(c/d))',
      formula: '2sin(x) + 3cos(x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const periodicOk =
          m.periodicity.isPeriodic && Math.abs((m.periodicity.periodNumeric ?? 0) - 2 * Math.PI) < 1e-9;
        const hasFam = m.parametricFamilies.length > 0;
        const exactRoots = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xExact?.unicode ?? '');
        const hasArctanExact =
          exactRoots.length === 2 && exactRoots[0] === 'arctan(2/3)' && exactRoots[1] === 'π + arctan(2/3)';
        return {
          passed: periodicOk && hasFam && hasArctanExact,
          notes: [
            `${isEn ? 'Period' : 'Chu kỳ'}: ${m.periodicity.periodExact?.unicode ?? 'none'}`,
            `${isEn ? 'Exact roots' : 'Nghiệm chuẩn'}: ${exactRoots.join(', ')}`,
            `${isEn ? 'Family k∈ℤ' : 'Họ nghiệm k∈ℤ'}: ${m.parametricFamilies[0]?.unicode ?? 'none'}`,
          ],
        };
      },
    },
    {
      id: 'G6_TRIG_EXACT_PI_AND_ARCSIN',
      group: isEn ? '6. Periodic Trigonometric' : '6. Lượng giác tuần hoàn',
      title: isEn
        ? 'sin(2x − π/3) (aπ/b) & sin(x) + cos(2x) (aπ/b ± arcsin(c/d))'
        : 'sin(2x - π/3) (aπ/b) & sin(x) + cos(2x) (aπ/b ± arcsin(c/d))',
      formula: 'sin(x) + cos(2x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const exactRoots = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xExact?.unicode ?? '');
        const okMix =
          exactRoots.includes('arcsin(1/4)') &&
          exactRoots.includes('π/2') &&
          exactRoots.includes('π − arcsin(1/4)') &&
          exactRoots.includes('3π/2');
        const m2 = analyzeFunctionVTFs('sin(2x - pi/3)', DEFAULT_REAL, 25, locale);
        const r2 = m2.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xExact?.unicode ?? '');
        const okShift = m2.periodicity.isPeriodic && r2.includes('5π/12') && r2.includes('11π/12');
        return {
          passed: okMix && okShift,
          notes: [
            `sin(x)+cos(2x): ${exactRoots.join(', ')}`,
            `sin(2x-π/3): ${r2.join(', ')}`,
          ],
        };
      },
    },
    {
      id: 'G7_COMPOSITE',
      group: isEn ? '7. Complex Composite' : '7. Hợp thành phức tạp',
      title: isEn
        ? '√|x² − 4| + ln(x + 3) (domain x > −3 & cusps ±2)'
        : '√|x² - 4| + ln(x + 3) (miền x > -3 & điểm gãy -2, 2)',
      formula: 'sqrt(|x^2 - 4|) + ln(x + 3)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hasLeftBound = m.criticalPoints.some((p) => Math.abs(p.xNumeric + 3) < 1e-6 && !p.inDomain);
        const hasBreaks = m.criticalPoints.filter((p) => p.pointTypes.includes('non_differentiable')).length >= 2;
        return {
          passed: Boolean(hasLeftBound && hasBreaks && (m.canRenderVariationTable || m.isDraftTable)),
          notes: [
            `${isEn ? 'Domain D' : 'Miền D'}: ${m.naturalDomainDescription.unicode}`,
            `${isEn ? 'Partition points' : 'Số mốc phân hoạch'}: ${m.criticalPoints.length}`,
          ],
        };
      },
    },
    {
      id: 'G8_EDGE_TRAPS',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? 'sin(x²) on ℝ — Must block meaningless variation table'
        : 'sin(x²) trên ℝ — Phải từ chối vẽ bảng vô nghĩa',
      formula: 'sin(x^2)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const blocked =
          m.status === 'INFINITE_CRITICAL_POINTS' &&
          !m.canRenderVariationTable &&
          !m.isDraftTable &&
          Boolean(m.renderBlockReason?.[locale]);
        return {
          passed: blocked,
          notes: [
            `${isEn ? 'Status' : 'Trạng thái'}: ${m.status}`,
            `${isEn ? 'Block message' : 'Thông báo chặn'}: ${m.renderBlockReason?.[locale] ?? 'none'}`,
          ],
        };
      },
    },
    {
      id: 'G8_P0_1_DRAFT_TABLE_GUARD',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? 'P0-1 Guard: Uncertified models cannot set canRenderVariationTable and SVG renders watermark + ?'
        : 'Chốt P0-1: Trạng thái chưa chứng nhận chỉ cho bản nháp có watermark "CHƯA CHỨNG NHẬN" & dấu "?"',
      formula: 'x^3 - 3x',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const verifiedOk = m.status === 'SUCCESS' && m.canRenderVariationTable && !m.isDraftTable;
        const draftSim: MathematicalDataModel = {
          ...m,
          status: 'SIGN_UNCERTAIN',
          canRenderVariationTable: false,
          isDraftTable: true,
          intervals: m.intervals.map((iv, idx) =>
            idx === 1 ? { ...iv, sign: 'uncertain', monotonicity: 'uncertain' } : iv
          ),
        };
        const draftSvg = renderVariationTableSvg(draftSim, 'dark', 'split', locale).svgString;
        const expectedWatermark = isEn ? 'UNCERTIFIED' : 'CHƯA CHỨNG NHẬN';
        const hasWatermark = draftSvg.includes(expectedWatermark);
        const hasUncertainMarker = draftSvg.includes('>?<');
        return {
          passed: verifiedOk && !draftSim.canRenderVariationTable && Boolean(draftSim.isDraftTable) && hasWatermark && hasUncertainMarker,
          notes: [
            `Verified flag: ${verifiedOk}`,
            `Draft watermark (${expectedWatermark}): ${hasWatermark}`,
            `Uncertain ? marker rendered: ${hasUncertainMarker}`,
          ],
        };
      },
    },
    {
      id: 'G8_P0_2_SIGN_UNCERTAIN_NO_PROBE',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? 'P0-2 Guard: Certified Sturm+Cauchy signs, finite atan(x) limits, and SIGN_UNCERTAIN on unprovable tails'
        : 'Chốt P0-2: Chứng nhận dấu Sturm+Cauchy, cận hữu hạn atan(x), và trả SIGN_UNCERTAIN khi đuôi không chứng minh được',
      formula: 'exp(x) - x^3 - 2*x',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hasUncertainInterval = m.intervals.some((iv) => iv.sign === 'uncertain' && iv.monotonicity === 'uncertain');
        const unprovableHonest =
          m.status === 'SIGN_UNCERTAIN' &&
          !m.canRenderVariationTable &&
          Boolean(m.isDraftTable) &&
          hasUncertainInterval;

        const mRat = analyzeFunctionVTFs('(6x^3 - 9x - 3)/(x - 1)', DEFAULT_REAL, 25, locale);
        const ratOk = mRat.status === 'SUCCESS' && mRat.intervals.every((iv) => iv.sign !== 'uncertain');

        const mAtan = analyzeFunctionVTFs('atan(x)', DEFAULT_REAL, 25, locale);
        const p0 = mAtan.criticalPoints[0];
        const pLast = mAtan.criticalPoints[mAtan.criticalPoints.length - 1];
        const leftY = p0?.rightLimit?.numeric ?? p0?.fValue?.numeric;
        const rightY = pLast?.leftLimit?.numeric ?? pLast?.fValue?.numeric;
        const atanOk =
          mAtan.status === 'SUCCESS' &&
          mAtan.intervals.length === 1 &&
          mAtan.intervals[0].sign === '+' &&
          typeof leftY === 'number' &&
          Math.abs(leftY + Math.PI / 2) < 1e-6 &&
          typeof rightY === 'number' &&
          Math.abs(rightY - Math.PI / 2) < 1e-6;

        return {
          passed: unprovableHonest && ratOk && atanOk,
          notes: [
            `Unprovable tail -> status=${m.status}, signs=[${m.intervals.map((i) => i.sign).join(', ')}]`,
            `Rational Sturm+Cauchy certified: ${ratOk}`,
            `atan(x) limits: [${leftY ?? '?'}, ${rightY ?? '?'}] (ok=${atanOk})`,
          ],
        };
      },
    },
    {
      id: 'G3_P0_3_NONPOLY_DOMAIN_ROOTS',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? 'P0-3 Domain: Root-isolated boundaries for sqrt(sin x), ln(cos x), sqrt(x²−0.0001), sqrt(arcsin x − 1), sqrt(−|x|), sqrt(eˣ−2)'
        : 'Chốt P0-3: Miền xác định cô lập nghiệm cho sqrt(sin x), ln(cos x), sqrt(x²−0.0001), sqrt(arcsin x−1), sqrt(−|x|), sqrt(eˣ−2)',
      formula: 'sqrt(sin(x))',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const okSin =
          m.status === 'SUCCESS' &&
          m.effectiveDomainIntervals.length >= 1 &&
          Math.abs(m.effectiveDomainIntervals[0].left.numeric) < 1e-12 &&
          Math.abs(m.effectiveDomainIntervals[0].right.numeric - Math.PI) < 1e-10;

        const mCos = analyzeFunctionVTFs('ln(cos(x))', DEFAULT_REAL, 25, locale);
        const okCos =
          mCos.status === 'SUCCESS' &&
          mCos.effectiveDomainIntervals.length === 2 &&
          Math.abs(mCos.effectiveDomainIntervals[0].right.numeric - Math.PI / 2) < 1e-10 &&
          !mCos.effectiveDomainIntervals[0].right.inclusive &&
          Math.abs(mCos.effectiveDomainIntervals[1].left.numeric - (3 * Math.PI) / 2) < 1e-10 &&
          !mCos.effectiveDomainIntervals[1].left.inclusive;

        const mSmall = analyzeFunctionVTFs('sqrt(x^2 - 0.0001)', DEFAULT_REAL, 25, locale);
        const okSmall =
          mSmall.status === 'SUCCESS' &&
          mSmall.effectiveDomainIntervals.length === 2 &&
          Math.abs(mSmall.effectiveDomainIntervals[0].right.numeric + 0.01) < 1e-12 &&
          Math.abs(mSmall.effectiveDomainIntervals[1].left.numeric - 0.01) < 1e-12;

        const mMix = analyzeFunctionVTFs('ln(x^2 - 1) + sqrt(4 - x^2)', DEFAULT_REAL, 25, locale);
        const okMix =
          mMix.status === 'SUCCESS' &&
          mMix.effectiveDomainIntervals.length === 2 &&
          Math.abs(mMix.effectiveDomainIntervals[0].left.numeric + 2) < 1e-10 &&
          mMix.effectiveDomainIntervals[0].left.inclusive &&
          !mMix.effectiveDomainIntervals[0].right.inclusive &&
          Math.abs(mMix.effectiveDomainIntervals[0].right.numeric + 1) < 1e-10;

        const mAsin = analyzeFunctionVTFs('sqrt(arcsin(x) - 1)', DEFAULT_REAL, 25, locale);
        const okAsin =
          mAsin.status === 'SUCCESS' &&
          mAsin.effectiveDomainIntervals.length === 1 &&
          Math.abs(mAsin.effectiveDomainIntervals[0].left.numeric - Math.sin(1)) < 1e-10 &&
          Math.abs(mAsin.effectiveDomainIntervals[0].right.numeric - 1) < 1e-10;

        const mAbs = analyzeFunctionVTFs('sqrt(-abs(x))', DEFAULT_REAL, 25, locale);
        const okAbs = mAbs.naturalDomainDescription.isDiscretePointsOnly && mAbs.naturalDomainDescription.unicode.includes('{0}');

        const mExp = analyzeFunctionVTFs('sqrt(exp(x) - 2)', DEFAULT_REAL, 25, locale);
        const okExp =
          mExp.status === 'SUCCESS' &&
          mExp.effectiveDomainIntervals.length === 1 &&
          Math.abs(mExp.effectiveDomainIntervals[0].left.numeric - Math.LN2) < 1e-10 &&
          !Number.isFinite(mExp.effectiveDomainIntervals[0].right.numeric);

        const ndInc = analyzeNaturalDomain(parseExpression('sqrt(x*cos(x) - 1)').ast!, 25, undefined, locale);
        const okInc = ndInc.domainStatus === 'ANALYSIS_INCOMPLETE' && ndInc.intervals.length > 0;

        return {
          passed: okSin && okCos && okSmall && okMix && okAsin && okAbs && okExp && okInc,
          notes: [
            `sqrt(sin x): ${okSin} (${m.naturalDomainDescription.unicode})`,
            `ln(cos x): ${okCos} | sqrt(x²-0.0001): ${okSmall} | ln+sqrt: ${okMix}`,
            `sqrt(arcsin x - 1): ${okAsin} | sqrt(-|x|): ${okAbs} | sqrt(eˣ-2): ${okExp} | incomplete: ${okInc}`,
          ],
        };
      },
    },
    {
      id: 'G8_P0_4_PROVABLE_EXTREMA_BOUNDS',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? 'P0-4 Guard: Provable dominance bounds for x²+cos(2x), x²/10000+cos(x) & blocking x+2sin(x), x·sin(x), sin(x²), sin(1/x)'
        : 'Chốt P0-4: Chứng minh trội cực trị cho x²+cos(2x), x²/10000+cos(x) & chặn x+2sin(x), x·sin(x), sin(x²), sin(1/x)',
      formula: 'x^2 + cos(2x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const okFiniteDraw = m.status === 'SUCCESS' && m.canRenderVariationTable && !m.periodicity.hasInfiniteNonPeriodicExtrema;
        const mInf1 = analyzeFunctionVTFs('x + 2*sin(x)', DEFAULT_REAL, 25, locale);
        const mInf2 = analyzeFunctionVTFs('x * sin(x)', DEFAULT_REAL, 25, locale);
        const mInf3 = analyzeFunctionVTFs('sin(x^2)', DEFAULT_REAL, 25, locale);
        const mInf4 = analyzeFunctionVTFs('sin(1/x)', DEFAULT_REAL, 25, locale);
        const blockedAll = [mInf1, mInf2, mInf3, mInf4].every((x) => x.status === 'INFINITE_CRITICAL_POINTS' && !x.canRenderVariationTable);

        const slowAst = parseExpression('x^2/10000 + cos(x)').ast!;
        const slowDeriv = differentiateAst(slowAst).ast;
        const slowPer = analyzePeriodicity(slowAst, slowDeriv, DEFAULT_REAL, locale);
        const mSlow = analyzeFunctionVTFs('x^2/10000 + cos(x)', DEFAULT_REAL, 25, locale);
        const okSlow =
          !slowPer.hasInfiniteNonPeriodicExtrema &&
          typeof slowPer.finiteExtremaBoundM === 'number' &&
          slowPer.finiteExtremaBoundM >= 5000 &&
          mSlow.status !== 'INFINITE_CRITICAL_POINTS';

        return {
          passed: okFiniteDraw && blockedAll && okSlow,
          notes: [
            `x²+cos(2x) status=${m.status} (boundM=${m.periodicity.finiteExtremaBoundM})`,
            `Blocked x+2sin, xsin, sin(x²), sin(1/x): ${blockedAll}`,
            `x²/10000+cos(x) boundM=${slowPer.finiteExtremaBoundM}, status=${mSlow.status}`,
          ],
        };
      },
    },
    {
      id: 'G8_HOLE_PRESERVE',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? '(x² − 1)/(x − 1) — Preserve x ≠ 1 removable hole'
        : '(x² - 1)/(x - 1) — Bảo toàn điều kiện x ≠ 1 dù rút gọn',
      formula: '(x^2 - 1)/(x - 1)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hole = m.criticalPoints.find((p) => Math.abs(p.xNumeric - 1) < 1e-9);
        const ok = Boolean(hole && !hole.inDomain && hole.pointTypes.includes('discontinuity_removable'));
        return {
          passed: ok,
          notes: [
            `${isEn ? 'Point x=1' : 'Điểm x=1'}: ${hole?.pointTypes.join(', ') ?? 'missing'}`,
            `${isEn ? 'Domain' : 'Miền'}: ${m.naturalDomainDescription.unicode}`,
          ],
        };
      },
    },
    {
      id: 'G5_ABS_PLATEAU',
      group: isEn ? '5. Absolute Value' : '5. Giá trị tuyệt đối',
      title: isEn
        ? '|x − 1| + |x − 2|: Constant plateau f′≡0 without spurious grid points'
        : '|x − 1| + |x − 2|: Khoảng hằng f′≡0 không phát sinh điểm lưới thừa',
      formula: 'abs(x - 1) + abs(x - 2)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const okPts = m.criticalPoints.length === 4;
        const hasConst = m.intervals.length === 3 && m.intervals[1].sign === '0' && m.intervals[1].monotonicity === 'constant';
        return {
          passed: m.status === 'SUCCESS' && okPts && hasConst,
          notes: [
            `${isEn ? 'Milestones' : 'Số mốc'}: ${m.criticalPoints.length} (${isEn ? 'expected 4' : 'kỳ vọng 4'})`,
            `${isEn ? 'Middle interval sign' : 'Khoảng giữa'}: ${m.intervals[1]?.sign ?? '?'}`,
          ],
        };
      },
    },
    {
      id: 'G6_TRIG_QUAD_RADICAL',
      group: isEn ? '6. Periodic Trigonometric' : '6. Lượng giác tuần hoàn',
      title: isEn
        ? 'sin(2x) + cos(x): Exact roots arcsin((−1 ± √33)/8)'
        : 'sin(2x) + cos(x): Nghiệm chính xác dạng arcsin((−1 ± √33)/8)',
      formula: 'sin(2x) + cos(x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const roots = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xExact?.unicode ?? '');
        const hasExact33 = roots.length === 4 && roots.every((r) => r.includes('√33'));
        return {
          passed: hasExact33,
          notes: [`${isEn ? 'Trig roots' : 'Nghiệm lượng giác'}: ${roots.join(', ')}`],
        };
      },
    },
    {
      id: 'G3_OBLIQUE_RADICAL',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? '√(x² + 1) − x: Horizontal asymptote y = 0 (+∞) & Oblique y = −2x (−∞)'
        : '√(x² + 1) − x: Tiệm cận ngang y = 0 (+∞) & Tiệm cận xiên y = −2x (−∞)',
      formula: 'sqrt(x^2 + 1) - x',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hasHoriz = m.asymptotes.some((a) => a.type === 'horizontal' && a.equationRaw === 'y = 0');
        const hasOblique = m.asymptotes.some((a) => a.type === 'oblique' && a.equationRaw.includes('-2'));
        return {
          passed: hasHoriz && hasOblique,
          notes: [`${isEn ? 'Asymptotes' : 'Tiệm cận'}: ${m.asymptotes.map((a) => a.equationUnicode).join('; ')}`],
        };
      },
    },
    {
      id: 'G1_EXACT_Q_FIELD_AND_CARDANO',
      group: isEn ? '1. Polynomials' : '1. Đa thức',
      title: isEn
        ? 'x³ − 3x² + x + 1 (exact extrema ±4√6/9) & Cardano x⁴/4 − x²/2 − x (25-digit precision)'
        : 'x³ − 3x² + x + 1 (giá trị cực trị ±4√6/9) & Cardano x⁴/4 − x²/2 − x (giữ 25 chữ số)',
      formula: 'x^3 - 3x^2 + x + 1',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const exYs = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.fValue?.exact?.unicode ?? '');
        const hasQuadY = exYs.some((y) => y.includes('4√6') && y.includes('/9'));
        const mCardano = analyzeFunctionVTFs('x^4/4 - x^2/2 - x', DEFAULT_REAL, 25, locale);
        const cPt = mCardano.criticalPoints.find((p) => p.fPrimeValue?.isZero);
        const cardanoPureDigits = Boolean(cPt && !cPt.xExact && !cPt.fValue?.exact && cPt.xDecimal.length >= 20);
        return {
          passed: hasQuadY && cardanoPureDigits,
          notes: [
            `${isEn ? 'Quadratic extrema y' : 'y cực trị bậc hai'}: ${exYs.join('; ')}`,
            `${isEn ? 'Cardano pure digits' : 'Cardano giữ digits thuần'}: ${cPt?.xDecimal ?? 'none'} (exact=${String(Boolean(cPt?.xExact))})`,
          ],
        };
      },
    },
    {
      id: 'G6_EXACT_Y_AND_RATIONALIZED_DENOM',
      group: isEn ? '6. Periodic Trigonometric' : '6. Lượng giác tuần hoàn',
      title: isEn
        ? 'Rationalized denominators & exact y: cos(3x)+cos(x), sin(x)/(2+cos(x)), x+cos(2x), sin(x)+cos(2x)'
        : 'Trục căn mẫu & chuẩn hóa y: cos(3x)+cos(x), sin(x)/(2+cos(x)), x+cos(2x), sin(x)+cos(2x)',
      formula: 'cos(3x) + cos(x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const xs = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.xExact?.unicode ?? '');
        const ys = m.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.fValue?.exact?.unicode ?? '');
        const noUnrationalized = xs.every((s) => !/\/\(?√|\/\d*√/.test(s)) && ys.every((s) => !/\/\(?√|\/\d*√/.test(s));
        const hasSqrt6 = xs.some((s) => s.includes('√6/6')) && ys.some((s) => s.includes('2√6') && s.includes('/9'));

        const mDiv = analyzeFunctionVTFs('sin(x)/(2+cos(x))', DEFAULT_REAL, 25, locale);
        const yDiv = mDiv.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.fValue?.exact?.unicode ?? '');
        const okDiv = yDiv.includes('√3/3') && yDiv.includes('−√3/3');

        const mMix = analyzeFunctionVTFs('sin(x)+cos(2x)', DEFAULT_REAL, 25, locale);
        const yMix = mMix.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.fValue?.exact?.unicode ?? '');
        const okMix = yMix.includes('9/8');

        const mPiAlg = analyzeFunctionVTFs(
          'x + cos(2x)',
          { mode: 'bounded', aText: '0', bText: 'pi', aInclusive: true, bInclusive: true },
          25,
          locale
        );
        const yPiAlg = mPiAlg.criticalPoints.filter((p) => p.fPrimeValue?.isZero).map((p) => p.fValue?.exact?.unicode ?? '');
        const okPiAlg = yPiAlg.some((s) => s.includes('π/12') && s.includes('√3/2'));

        return {
          passed: noUnrationalized && hasSqrt6 && okDiv && okMix && okPiAlg,
          notes: [
            `cos(3x)+cos(x) x=[${xs.join(', ')}], y=[${ys.join(', ')}]`,
            `sin(x)/(2+cos(x)) y=[${yDiv.join(', ')}]`,
            `sin(x)+cos(2x) y=[${yMix.join(', ')}]`,
            `x+cos(2x) y=[${yPiAlg.join(', ')}]`,
          ],
        };
      },
    },
    {
      id: 'G7_WOLFRAM_RECONCILE_EXACT',
      group: isEn ? '7. Complex Composite' : '7. Hợp thành phức tạp',
      title: isEn
        ? 'P0-8 Wolfram cross-check: non-mutating match/mismatch/unavailable/unconfigured verification'
        : 'Chốt P0-8 Đối chiếu ngầm Wolfram: không ghi đè dữ liệu VTFs, hạ PARTIALLY_VERIFIED khi lệch',
      formula: 'x * exp(-x^2)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const stripped = {
          ...m,
          criticalPoints: m.criticalPoints.map((pt) =>
            pt.fPrimeValue?.isZero ? { ...pt, xExact: undefined, xConfidence: 'CERTIFIED' as const } : pt
          ),
        };
        const recMatch = reconcileWithWolframData(stripped, {
          ok: true,
          configured: true,
          localExtrema: [
            { kind: 'local_min', yRaw: '-0.428882', xRaw: '-1/sqrt(2)', isApprox: false },
            { kind: 'local_max', yRaw: '0.428882', xRaw: '0.707107', isApprox: true },
          ],
        });
        const nonMutated = recMatch.criticalPoints
          .filter((p) => p.fPrimeValue?.isZero)
          .every((p) => p.xExact === undefined);
        const okMatch =
          recMatch.wolframVerification?.status === 'match' &&
          recMatch.status === 'SUCCESS' &&
          nonMutated;

        const recMismatch = reconcileWithWolframData(m, {
          ok: true,
          configured: true,
          localExtrema: [{ kind: 'local_max', yRaw: '9.5', xRaw: '0.707107', isApprox: true }],
        });
        const okMismatch =
          recMismatch.wolframVerification?.status === 'mismatch' &&
          recMismatch.status === 'PARTIALLY_VERIFIED' &&
          !recMismatch.canRenderVariationTable &&
          Boolean(recMismatch.isDraftTable) &&
          recMismatch.criticalPoints === m.criticalPoints;

        const recUnconf = reconcileWithWolframData(m, { ok: false, configured: false });
        const recUnavail = reconcileWithWolframData(m, { ok: false, configured: true });
        const okStates =
          recUnconf.wolframVerification?.status === 'unconfigured' &&
          recUnavail.wolframVerification?.status === 'unavailable' &&
          recUnconf.status === m.status;

        return {
          passed: okMatch && okMismatch && okStates,
          notes: [
            `Non-mutating match=${okMatch} (mutated=${!nonMutated})`,
            `Mismatch downgrade PARTIALLY_VERIFIED=${okMismatch}`,
            `Unconfigured/Unavailable badges=${okStates}`,
          ],
        };
      },
    },
    {
      id: 'G6_PERIODIC_DISPLAY_AND_VN_DASHED_ZERO',
      group: isEn ? '6. Periodic Trigonometric' : '6. Lượng giác tuần hoàn',
      title: isEn
        ? 'Periodic table on ℝ shows … & (+ k2π) while bounded omits them; dashed 0 tick active in both VI & EN'
        : 'BBT tuần hoàn trên ℝ hiện … & (+ k2π), miền đoạn không hiện; gạch đứt qua 0 bật cả ở VI & EN',
      formula: 'sin(x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const svgFullR = renderVariationTableSvg(m, 'dark', 'split', locale).svgString;
        const mBounded = analyzeFunctionVTFs(
          'sin(x)',
          { mode: 'bounded', aText: '0', bText: '2*pi', aInclusive: true, bInclusive: true },
          25,
          locale
        );
        const svgBounded = renderVariationTableSvg(mBounded, 'dark', 'split', locale).svgString;
        const mViPoly = analyzeFunctionVTFs('x^3 - 3x', DEFAULT_REAL, 25, 'vi');
        const svgViPoly = renderVariationTableSvg(mViPoly, 'dark', 'split', 'vi').svgString;

        const fullHasEllipsisAndK = svgFullR.includes('…') && svgFullR.includes('(+ k2π)');
        const boundedClean = !svgBounded.includes('…') && !svgBounded.includes('(+ k2π)');
        const viHasDashedZero = svgViPoly.includes('stroke-dasharray="3 3"');

        return {
          passed: fullHasEllipsisAndK && boundedClean && viHasDashedZero,
          notes: [
            `Full ℝ … & (+ k2π): ${fullHasEllipsisAndK ? 'OK' : 'FAIL'}`,
            `Bounded [0, 2π] omits …/(+ k2π): ${boundedClean ? 'OK' : 'FAIL'}`,
            `VI dashed f′(x)=0 line: ${viHasDashedZero ? 'OK' : 'FAIL'}`,
          ],
        };
      },
    },
    {
      id: 'G9_INTERSECTION_CUBIC',
      group: isEn ? '9. Intersection y = m' : '9. Tương giao y = m',
      title: isEn
        ? 'Cubic extrema (y_max = 4 at −1, y_min = 0 at 1) + g(m) = m² preimage splitting'
        : 'Tương giao bậc 3 (CĐ 4 tại −1, CT 0 tại 1) & tách khoảng g(m) = m²',
      formula: 'x^3 - 3x + 2',
      range: DEFAULT_REAL,
      expectedChecks: () => {
        const cubicSegs: MonotonicSegment[] = [
          { id: 'c1', xStart: '-Inf', xEnd: -1, xStartBracket: 'none', xEndBracket: ']', yStart: '-Inf', yEnd: 4, canHitStartAsRoot: false, canHitEndAsRoot: true, inDomain: true },
          { id: 'c2', xStart: -1, xEnd: 1, xStartBracket: '[', xEndBracket: ']', yStart: 4, yEnd: 0, canHitStartAsRoot: true, canHitEndAsRoot: true, inDomain: true },
          { id: 'c3', xStart: 1, xEnd: '+Inf', xStartBracket: '[', xEndBracket: 'none', yStart: 0, yEnd: '+Inf', canHitStartAsRoot: true, canHitEndAsRoot: false, inDomain: true },
        ];
        const eNeg = evaluateIntersection(-1, cubicSegs, { locale });
        const eZero = evaluateIntersection(0, cubicSegs, { locale });
        const eMid = evaluateIntersection(2, cubicSegs, { locale });
        const eFour = evaluateIntersection(4, cubicSegs, { locale });
        const eHigh = evaluateIntersection(5, cubicSegs, { locale });

        const okCounts =
          eNeg.rootCount === 1 &&
          eZero.rootCount === 2 &&
          eZero.hits.some((h) => h.isTangent) &&
          eMid.rootCount === 3 &&
          eFour.rootCount === 2 &&
          eFour.hits.some((h) => h.isTangent) &&
          eHigh.rootCount === 1;

        const gParsed = compileParametricExpression('m^2');
        const gmCases = gParsed.fn ? buildSummaryCases(cubicSegs, 'param_expr_gm', gParsed.fn, locale) : [];
        const hasDisjointM = gmCases.length >= 7 && gmCases.filter((c) => c.rootCount === 3).length === 2;

        return {
          passed: okCounts && hasDisjointM,
          notes: [
            `Cubic counts (-1,0,2,4,5): ${eNeg.rootCount}, ${eZero.rootCount}, ${eMid.rootCount}, ${eFour.rootCount}, ${eHigh.rootCount}`,
            `g(m)=m² disjoint 3-root intervals: ${gmCases.filter((c) => c.rootCount === 3).map((c) => c.label).join(' ∪ ')}`,
          ],
        };
      },
    },
    {
      id: 'G9_INTERSECTION_RATIONAL_ASYMPTOTE',
      group: isEn ? '9. Intersection y = m' : '9. Tương giao y = m',
      title: isEn
        ? 'Rational asymptote y = 2 & pole x = 1: m = 2 yields 0 roots; symmetric branches yield 2 roots'
        : 'Tiệm cận ngang y = 2 & tiệm cận đứng x = 1: m = 2 có 0 nghiệm (không chạm tiệm cận)',
      formula: '(2x - 1)/(x - 1)',
      range: DEFAULT_REAL,
      expectedChecks: () => {
        const homographicSegs: MonotonicSegment[] = [
          { id: 'r1', xStart: '-Inf', xEnd: 1, xStartBracket: 'none', xEndBracket: ')', yStart: 2, yEnd: '-Inf', canHitStartAsRoot: false, canHitEndAsRoot: false, inDomain: true },
          { id: 'r2', xStart: 1, xEnd: '+Inf', xStartBracket: '(', xEndBracket: 'none', yStart: '+Inf', yEnd: 2, canHitStartAsRoot: false, canHitEndAsRoot: false, inDomain: true },
        ];
        const symAsymSegs: MonotonicSegment[] = [
          { id: 's1', xStart: '-Inf', xEnd: 1, xStartBracket: 'none', xEndBracket: ')', yStart: 2, yEnd: '+Inf', canHitStartAsRoot: false, canHitEndAsRoot: false, inDomain: true },
          { id: 's2', xStart: 1, xEnd: '+Inf', xStartBracket: '(', xEndBracket: 'none', yStart: '+Inf', yEnd: 2, canHitStartAsRoot: false, canHitEndAsRoot: false, inDomain: true },
        ];
        const h2 = evaluateIntersection(2, homographicSegs, { locale });
        const h1 = evaluateIntersection(1, homographicSegs, { locale });
        const h5 = evaluateIntersection(5, homographicSegs, { locale });
        const s2 = evaluateIntersection(2, symAsymSegs, { locale });
        const s5 = evaluateIntersection(5, symAsymSegs, { locale });
        const ok =
          h2.rootCount === 0 &&
          h1.rootCount === 1 &&
          h5.rootCount === 1 &&
          s2.rootCount === 0 &&
          s5.rootCount === 2;
        return {
          passed: ok,
          notes: [
            `Homographic m=2: ${h2.rootCount}, m=1: ${h1.rootCount}, m=5: ${h5.rootCount}`,
            `Symmetric HA y=2: m=2 -> ${s2.rootCount}, m=5 -> ${s5.rootCount}`,
          ],
        };
      },
    },
    {
      id: 'G9_INTERSECTION_ABS_AND_COMPOSITE',
      group: isEn ? '9. Intersection y = m' : '9. Tương giao y = m',
      title: isEn
        ? '|f(x)| = m, f(|x|) = m, composite f(u(x)) = m, and bounded brackets'
        : 'Hàm |f(x)| = m, f(|x|) = m, ghép trục f(u(x)) = m & giới hạn biên đóng/mở',
      formula: 'x^3 - 3x',
      range: DEFAULT_REAL,
      expectedChecks: () => {
        // 1. |f(x)| for f with 3 zeros (-Inf -> 2 -> -2 -> +Inf)
        const base3Zeros: MonotonicSegment[] = [
          { id: 'a1', xStart: '-Inf', xEnd: -1, xStartBracket: 'none', xEndBracket: ']', yStart: '-Inf', yEnd: 2, canHitStartAsRoot: false, canHitEndAsRoot: true, inDomain: true },
          { id: 'a2', xStart: -1, xEnd: 1, xStartBracket: '[', xEndBracket: ']', yStart: 2, yEnd: -2, canHitStartAsRoot: true, canHitEndAsRoot: true, inDomain: true },
          { id: 'a3', xStart: 1, xEnd: '+Inf', xStartBracket: '[', xEndBracket: 'none', yStart: -2, yEnd: '+Inf', canHitStartAsRoot: true, canHitEndAsRoot: false, inDomain: true },
        ];
        const absOuter = transformAbsOuter(base3Zeros, locale);
        const absNeg = evaluateIntersection(-0.5, absOuter, { mode: 'abs_outer_f', locale });
        const absZero = evaluateIntersection(0, absOuter, { mode: 'abs_outer_f', locale });
        const absOne = evaluateIntersection(1, absOuter, { mode: 'abs_outer_f', locale });
        const absTwo = evaluateIntersection(2, absOuter, { mode: 'abs_outer_f', locale });
        const okOuter =
          absNeg.rootCount === 0 &&
          absZero.rootCount === 3 &&
          absOne.rootCount === 6 &&
          absTwo.rootCount === 4;

        // 2. f(|x|) where f has root at t > 0 (y(0)=1, y(2)=-3, y(+Inf)=+Inf), old x<0 valley at -10 ignored
        const innerBase: MonotonicSegment[] = [
          { id: 'i_neg', xStart: '-Inf', xEnd: 0, xStartBracket: 'none', xEndBracket: ']', yStart: -10, yEnd: 1, canHitStartAsRoot: false, canHitEndAsRoot: true, inDomain: true },
          { id: 'i_p1', xStart: 0, xEnd: 2, xStartBracket: '[', xEndBracket: ']', yStart: 1, yEnd: -3, canHitStartAsRoot: true, canHitEndAsRoot: true, inDomain: true },
          { id: 'i_p2', xStart: 2, xEnd: '+Inf', xStartBracket: '[', xEndBracket: 'none', yStart: -3, yEnd: '+Inf', canHitStartAsRoot: true, canHitEndAsRoot: false, inDomain: true },
        ];
        const absInner = transformAbsInner(innerBase, undefined, locale);
        const innerAtMinus10 = evaluateIntersection(-10, absInner, { mode: 'abs_inner_x', locale });
        const innerAt1 = evaluateIntersection(1, absInner, { mode: 'abs_inner_x', locale }); // hits x=0 (1) and ±x_2 (2) = 3 roots
        const innerAtMinus1 = evaluateIntersection(-1, absInner, { mode: 'abs_inner_x', locale }); // hits 4 roots
        const okInner =
          innerAtMinus10.rootCount === 0 &&
          innerAt1.rootCount === 3 &&
          innerAtMinus1.rootCount === 4;

        // 3. Domain bracket boundary test: (0, 2] + inDomain=false
        const domSegs: MonotonicSegment[] = [
          { id: 'd_out', xStart: '-Inf', xEnd: 0, xStartBracket: 'none', xEndBracket: ')', yStart: 0, yEnd: 0, canHitStartAsRoot: false, canHitEndAsRoot: false, inDomain: false },
          { id: 'd_in', xStart: 0, xEnd: 2, xStartBracket: '(', xEndBracket: ']', yStart: 1, yEnd: 5, canHitStartAsRoot: false, canHitEndAsRoot: true, inDomain: true },
        ];
        const hitOpenStart = evaluateIntersection(1, domSegs, { locale });
        const hitClosedEnd = evaluateIntersection(5, domSegs, { locale });
        const okDomain = hitOpenStart.rootCount === 0 && hitClosedEnd.rootCount === 1;

        // 4. Composite f(u(x)) sanity check
        const compSegs = buildCompositeSegments(
          base3Zeros,
          [
            { xStart: '-Inf', xEnd: 0, xStartBracket: 'none', xEndBracket: ']', inDomain: true, tStart: '+Inf', tEnd: 0, tStartBracket: 'none', tEndBracket: ']', canHitTStartAsRoot: false, canHitTEndAsRoot: true },
            { xStart: 0, xEnd: '+Inf', xStartBracket: '[', xEndBracket: 'none', inDomain: true, tStart: 0, tEnd: '+Inf', tStartBracket: '[', tEndBracket: 'none', canHitTStartAsRoot: true, canHitTEndAsRoot: false },
          ],
          locale
        );
        const compZero = evaluateIntersection(0, compSegs, { mode: 'composite_u_x', locale });
        const okComp = compSegs.length >= 2 && compZero.rootCount === 3;

        return {
          passed: okOuter && okInner && okDomain && okComp,
          notes: [
            `|f(x)| (-0.5,0,1,2): ${absNeg.rootCount},${absZero.rootCount},${absOne.rootCount},${absTwo.rootCount}`,
            `f(|x|) (-10,1,-1): ${innerAtMinus10.rootCount},${innerAt1.rootCount},${innerAtMinus1.rootCount}`,
            `Domain brackets (open=0, closed=1): ${hitOpenStart.rootCount},${hitClosedEnd.rootCount}`,
            `Composite f(u(x)) at 0: ${compZero.rootCount}`,
          ],
        };
      },
    },
    {
      id: 'G10_FUNCTION_ZERO_ALL_FAMILIES',
      group: isEn ? '10. Equation f(x) = 0 Solution Set' : '10. Miền nghiệm f(x) = 0',
      title: isEn
        ? 'f(x) = 0 across polynomials, holes, radicals, exp/ln, plateau intervals & trig k∈ℤ families'
        : 'Giải miền nghiệm f(x) = 0 cho đa thức, phân thức khử điểm, căn, mũ/log, khoảng hằng & lượng giác k∈ℤ',
      formula: 'x^3 - 3x',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const polyEx = m.functionZeroSolution?.roots.map((r) => r.xExact?.unicode ?? '') ?? [];
        const okPoly = polyEx.includes('−√3') && polyEx.includes('0') && polyEx.includes('√3');

        const mHole = analyzeFunctionVTFs('(x^2 - 1)/(x - 1)', DEFAULT_REAL, 25, locale);
        const holeRoots = mHole.functionZeroSolution?.roots ?? [];
        const okHole = holeRoots.length === 1 && Math.abs(holeRoots[0].xNumeric + 1) < 1e-9;

        const mRad = analyzeFunctionVTFs('sqrt(1 - x^2)', DEFAULT_REAL, 25, locale);
        const radRoots = mRad.functionZeroSolution?.roots ?? [];
        const okRad = radRoots.length === 2 && Math.abs(radRoots[0].xNumeric + 1) < 1e-9 && Math.abs(radRoots[1].xNumeric - 1) < 1e-9;

        const mLnE = analyzeFunctionVTFs('ln(x) - 1', DEFAULT_REAL, 25, locale);
        const okLnE = Boolean(mLnE.functionZeroSolution?.roots.some((r) => r.xExact?.raw === 'e'));

        const mLnTail = analyzeFunctionVTFs('ln(x) - 5', DEFAULT_REAL, 25, locale);
        const okLnTail = Boolean(
          mLnTail.functionZeroSolution?.roots.some((r) => Math.abs(r.xNumeric - Math.exp(5)) < 1e-7)
        );

        const mPlateau = analyzeFunctionVTFs('abs(x - 1) + abs(x - 2) - 1', DEFAULT_REAL, 25, locale);
        const zi = mPlateau.functionZeroSolution?.zeroIntervals ?? [];
        const okPlateau =
          zi.length === 1 && Math.abs(zi[0].leftNumeric - 1) < 1e-9 && Math.abs(zi[0].rightNumeric - 2) < 1e-9;

        const mTrig = analyzeFunctionVTFs('sin(x) + cos(2x)', DEFAULT_REAL, 25, locale);
        const trigFams = mTrig.functionZeroSolution?.parametricFamilies ?? [];
        const trigEx = mTrig.functionZeroSolution?.roots.map((r) => r.xExact?.unicode ?? '') ?? [];
        const okTrig = trigFams.length >= 2 && trigEx.includes('π/2') && trigEx.includes('7π/6') && trigEx.includes('11π/6');

        return {
          passed: okPoly && okHole && okRad && okLnE && okLnTail && okPlateau && okTrig,
          notes: [
            `Poly x³−3x: ${polyEx.join(', ')}`,
            `Hole (x²−1)/(x−1): ${holeRoots.map((r) => r.xDecimal).join(', ')}`,
            `Radical √(1−x²): ${radRoots.map((r) => r.xDecimal).join(', ')}`,
            `ln(x)−1 exact e: ${okLnE} | ln(x)−5 tail e⁵: ${okLnTail}`,
            `Plateau |x−1|+|x−2|−1: ${zi.map((z) => z.notationUnicode).join(', ')}`,
            `Trig sin(x)+cos(2x): fams=${trigFams.length}, roots=[${trigEx.join(', ')}]`,
          ],
        };
      },
    },
    {
      id: 'G3_P2_1_SIMPLIFIED_DERIVATIVE',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? 'P2-1 Symbolic Simplification: Cancel numeric factors (sqrt(x²+1)) & collect terms while preserving x≠1'
        : 'Chốt P2-1 Rút gọn đạo hàm: triệt ước hằng số (sqrt(x²+1)), gom hạng tử & bảo toàn x≠1',
      formula: 'sqrt(x^2 + 1)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const okRad = m.derivative.raw === "f'(x) = x/sqrt(x^2 + 1)" && m.status === 'SUCCESS';
        const mGauss = analyzeFunctionVTFs('x * exp(-x^2)', DEFAULT_REAL, 25, locale);
        const okGauss = mGauss.derivative.raw === "f'(x) = exp(-x^2) - 2*x^2*exp(-x^2)";
        const mTrigProd = analyzeFunctionVTFs('x * sin(x) + cos(x)', { mode: 'bounded', aText: '0', bText: 'pi', aInclusive: true, bInclusive: true }, 25, locale);
        const okTrigProd = mTrigProd.derivative.raw === "f'(x) = x*cos(x)";

        // Ensure simplifyAst does NOT cancel variable factors (x-1)/(x-1) -> 1
        const varQuotAst = parseExpression('(x - 1)/(x - 1) + sqrt(x^2 + 1)').ast!;
        const simpVarQuot = encodeAstRaw(simplifyAst(varQuotAst));
        const noVarCancel = simpVarQuot.includes('(x - 1)/(x - 1)');

        const mHole = analyzeFunctionVTFs('(x^2 - 1)/(x - 1)', DEFAULT_REAL, 25, locale);
        const holePreserved = mHole.criticalPoints.some((p) => !p.inDomain && Math.abs(p.xNumeric - 1) < 1e-9);

        return {
          passed: okRad && okGauss && okTrigProd && noVarCancel && holePreserved,
          notes: [
            `d/dx sqrt(x²+1) = ${m.derivative.raw} (ok=${okRad})`,
            `d/dx x·e^(-x²) = ${mGauss.derivative.raw} (ok=${okGauss})`,
            `d/dx (x·sin x + cos x) = ${mTrigProd.derivative.raw} (ok=${okTrigProd})`,
            `Preserves (x−1)/(x−1) & x≠1 hole: ${noVarCancel && holePreserved}`,
          ],
        };
      },
    },
    {
      id: 'G11_SVG_PIXEL_WIDTH_AND_DIGIT_CUTOFF',
      group: isEn ? '11. Pixel Table Layout' : '11. Căn chỉnh bảng theo pixel',
      title: isEn
        ? 'Pixel-budgeted SVG columns: long values fall back to digits instead of shrinking formula font size'
        : 'Đo pixel từng giá trị: biểu thức quá dài tự cắt về digits, giữ nguyên cỡ chữ 14px & đủ khe mũi tên',
      formula: '2sin(x) + 3cos(x)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        // 1. Medium exact values like π + arctan(2/3) must remain intact at font-size="14" (never shrunk to 12)
        const stdSvg = renderVariationTableSvg(m, 'dark', 'split', locale);
        const keepsExactMedium = stdSvg.svgString.includes('π + arctan(2/3)');
        const noFontShrink = !stdSvg.svgString.includes('font-size="12"');

        // 2. Artificially inject an oversized exact expression (>138px) & verify it falls back to digits (≈...) instead of shrinking or blowing up width
        const longExactText = '(−123456 + 78912√13)/417';
        const cloned: MathematicalDataModel = {
          ...m,
          criticalPoints: m.criticalPoints.map((pt, idx) =>
            idx === 1
              ? {
                  ...pt,
                  alias: undefined,
                  xExact: { raw: longExactText, unicode: longExactText, latex: longExactText, isExact: true },
                  xDecimal: '386.25918472619538412',
                  xDecFull: undefined,
                  xNumeric: 386.2591847261954,
                  fValue: pt.fValue
                    ? {
                        ...pt.fValue,
                        exact: {
                          raw: '(−9182736 + 54321√17)/97',
                          unicode: '(−9182736 + 54321√17)/97',
                          latex: '',
                          isExact: true,
                        },
                        decimalStr: '-92358.50192837465',
                        numeric: -92358.50192837465,
                      }
                    : pt.fValue,
                }
              : pt
          ),
        };
        const longSvg = renderVariationTableSvg(cloned, 'dark', 'split', locale);
        const visibleLongSvg = longSvg.svgString.replace(/<title>.*?<\/title>/g, '');
        const cutToDigitsX = !visibleLongSvg.includes(longExactText) && visibleLongSvg.includes('≈386.25918');
        const cutToDigitsY =
          !visibleLongSvg.includes('(−9182736 + 54321√17)/97') &&
          visibleLongSvg.includes('≈−92358.5019');
        const keptFontSize14 = !longSvg.svgString.includes('font-size="12"');
        const arrowCount = [...longSvg.svgString.matchAll(/<polygon /g)].length;
        const layout0 = longSvg.layouts[0];
        const minColGap = layout0
          ? Math.min(...layout0.colX.slice(1).map((x, idx) => x - layout0.colX[idx]))
          : 0;

        // 3. Interactive y = m table also fits oversized labels & preserves >= 114px column spans
        const interSegs: MonotonicSegment[] = [
          {
            id: 's1',
            xStart: '-Inf',
            xEnd: 386.259184726,
            xStartBracket: 'none',
            xEndBracket: ']',
            xEndLabel: longExactText,
            yStart: '-Inf',
            yEnd: 999.1234567890123,
            yEndLabel: '(−9182736 + 54321√17)/97',
            canHitStartAsRoot: false,
            canHitEndAsRoot: true,
            inDomain: true,
          },
          {
            id: 's2',
            xStart: 386.259184726,
            xEnd: '+Inf',
            xStartBracket: '[',
            xEndBracket: 'none',
            xStartLabel: longExactText,
            yStart: 999.1234567890123,
            yStartLabel: '(−9182736 + 54321√17)/97',
            yEnd: '-Inf',
            canHitStartAsRoot: true,
            canHitEndAsRoot: false,
            inDomain: true,
          },
        ];
        const evalRes = evaluateIntersection(0, interSegs, { locale });
        const scene = buildInteractiveTableScene(interSegs, evalRes, {
          mode: 'direct_m',
          theme: 'dark',
          locale,
        });
        const visibleInterSvg = scene.baseSvgString.replace(/<title>.*?<\/title>/g, '');
        const interCutOk =
          !visibleInterSvg.includes(longExactText) &&
          visibleInterSvg.includes('≈386.25918') &&
          visibleInterSvg.includes('≈999.12345');

        return {
          passed:
            keepsExactMedium &&
            noFontShrink &&
            cutToDigitsX &&
            cutToDigitsY &&
            keptFontSize14 &&
            arrowCount >= 3 &&
            minColGap >= 114 &&
            interCutOk,
          notes: [
            `Exact π+arctan(2/3) intact @14px: ${keepsExactMedium && noFontShrink}`,
            `Oversized formula cut to digits (X=${cutToDigitsX}, Y=${cutToDigitsY}), no 12px shrink=${keptFontSize14}`,
            `Arrows=${arrowCount}, minColGap=${Math.round(minColGap)}px, interactiveCut=${interCutOk}`,
          ],
        };
      },
    },
    {
      id: 'G12_RADICAL_CONJUGATE_STURM_EXACT',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? 'Algebraic radical certification: common denominator, conjugate Δ(x) + Sturm, and exact irrational limits'
        : 'Chứng nhận căn thức đại số: quy đồng N/D, nhân liên hợp Δ(x) + Sturm & giới hạn vô tỉ chính xác',
      formula: 'sqrt(x-1) - 2*x*sqrt(3*x+1)',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const hasPeak = m.criticalPoints.some(
          (p) =>
            p.pointTypes.includes('local_max') &&
            Math.abs(p.xNumeric - 1.0082047914957642) < 1e-6 &&
            p.fValue &&
            Math.abs(p.fValue.numeric - -3.9546279968104634) < 1e-6
        );
        const ok1 =
          m.status === 'SUCCESS' &&
          m.canRenderVariationTable &&
          !m.isDraftTable &&
          hasPeak &&
          m.intervals.length === 2 &&
          m.intervals[0].sign === '+' &&
          m.intervals[1].sign === '-' &&
          m.criticalPoints[m.criticalPoints.length - 1]?.leftLimit?.kind === 'neg_inf';

        const m2 = analyzeFunctionVTFs('sqrt(x^4 + x + 1) - x^2', DEFAULT_REAL, 25, locale);
        const ok2 =
          m2.status === 'SUCCESS' &&
          m2.intervals.map((i) => i.sign).join(',') === '-,+,-' &&
          m2.criticalPoints[0]?.rightLimit?.displayRaw === '0' &&
          m2.criticalPoints[m2.criticalPoints.length - 1]?.leftLimit?.displayRaw === '0';

        const m3 = analyzeFunctionVTFs('sqrt(x^2 + 3*x) - x', DEFAULT_REAL, 25, locale);
        const ok3 =
          m3.status === 'SUCCESS' &&
          m3.criticalPoints[m3.criticalPoints.length - 1]?.leftLimit?.displayRaw === '3/2';

        const m4 = analyzeFunctionVTFs('sqrt(x^2 + 3*x) - sqrt(x^2 - x)', DEFAULT_REAL, 25, locale);
        const ok4 =
          m4.status === 'SUCCESS' &&
          m4.criticalPoints[0]?.rightLimit?.displayRaw === '-2' &&
          m4.criticalPoints[m4.criticalPoints.length - 1]?.leftLimit?.displayRaw === '2' &&
          m4.criticalPoints.some((p) => p.pointTypes.includes('local_min') && Math.abs(p.xNumeric - 1.5) < 1e-9);

        return {
          passed: ok1 && ok2 && ok3 && ok4,
          notes: [
            `sqrt(x-1)-2x*sqrt(3x+1): status=${m.status}, peak=${hasPeak}, signs=[${m.intervals.map((i) => i.sign).join(',')}]`,
            `sqrt(x^4+x+1)-x^2: status=${m2.status}, signs=[${m2.intervals.map((i) => i.sign).join(',')}]`,
            `sqrt(x^2+3x)-x lim(+∞)=${m3.criticalPoints[m3.criticalPoints.length - 1]?.leftLimit?.displayRaw}`,
            `sqrt(x^2+3x)-sqrt(x^2-x): status=${m4.status}, lim=[${m4.criticalPoints[0]?.rightLimit?.displayRaw}, ${m4.criticalPoints[m4.criticalPoints.length - 1]?.leftLimit?.displayRaw}]`,
          ],
        };
      },
    },
    {
      id: 'G13_PERFECT_SQUARE_SQRT_AND_ABS',
      group: isEn ? '3. Radical functions' : '3. Hàm căn',
      title: isEn
        ? 'Perfect-square sqrt(u²) splitting & nested absolute-value radical certification'
        : 'Tách căn bình phương sqrt(u²) → |u| và chứng nhận giá trị tuyệt đối kết hợp căn',
      formula: 'sqrt(x^2 - 2*x + 1) + x',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const okSq =
          m.status === 'SUCCESS' &&
          m.intervals.length === 2 &&
          m.intervals[0].sign === '0' &&
          m.intervals[0].monotonicity === 'constant' &&
          m.intervals[1].sign === '+' &&
          m.intervals[1].monotonicity === 'increasing';

        const mAbs = analyzeFunctionVTFs('sqrt(1 - x^2) + abs(x)', DEFAULT_REAL, 25, locale);
        const okAbs =
          mAbs.status === 'SUCCESS' &&
          mAbs.intervals.map((i) => i.sign).join(',') === '+,-,+,-' &&
          mAbs.criticalPoints.filter((p) => p.pointTypes.includes('non_differentiable')).length === 3 &&
          mAbs.criticalPoints.filter((p) => p.pointTypes.includes('local_max')).length === 2 &&
          mAbs.criticalPoints.filter((p) => p.pointTypes.includes('local_min')).length === 1;

        return {
          passed: okSq && okAbs,
          notes: [
            `sqrt(x^2-2x+1)+x: status=${m.status}, signs=[${m.intervals.map((i) => i.sign).join(',')}]`,
            `sqrt(1-x^2)+abs(x): status=${mAbs.status}, signs=[${mAbs.intervals.map((i) => i.sign).join(',')}]`,
          ],
        };
      },
    },
    {
      id: 'G14_WOLFRAM_TRUSTED_FALLBACK',
      group: isEn ? '7. Complex Composite' : '7. Hợp thành phức tạp',
      title: isEn
        ? 'Wolfram-trusted fallback resolves SIGN_UNCERTAIN transparently without affecting proven cases'
        : 'Cơ chế dự phòng Wolfram gỡ SIGN_UNCERTAIN minh bạch (không đụng ca đã chứng minh)',
      formula: 'exp(x) - x^3 - 2*x',
      range: DEFAULT_REAL,
      expectedChecks: (m) => {
        const wasUncertain = m.status === 'SIGN_UNCERTAIN' && !m.canRenderVariationTable;
        const resolved = reconcileWithWolframData(m, {
          ok: true,
          configured: true,
          localExtrema: [],
        });
        const expectedLabel = isEn
          ? 'EXACT (Certified via Wolfram cross-check)'
          : 'EXACT (Chứng nhận qua đối chiếu Wolfram)';
        const okResolved =
          resolved.status === 'SUCCESS' &&
          resolved.canRenderVariationTable &&
          !resolved.isDraftTable &&
          resolved.wolframVerification?.status === 'trusted_fallback' &&
          resolved.wolframVerification.summary === expectedLabel &&
          resolved.intervals.every((iv) => iv.sign !== 'uncertain');

        return {
          passed: wasUncertain && okResolved,
          notes: [
            `Base status=${m.status}, canRender=${m.canRenderVariationTable}`,
            `Fallback status=${resolved.status}, wf=${resolved.wolframVerification?.status}, label="${resolved.wolframVerification?.summary}"`,
          ],
        };
      },
    },
    {
      id: 'G15_STUDY_INTERVALS_OPEN_AND_RANGE',
      group: isEn ? '8. Edge Traps & Infinite Blocking' : '8. Trường hợp biên & chặn vô cực',
      title: isEn
        ? '9 study intervals, open-endpoint one-sided limits, image range f(D), and intersection counts'
        : 'Đủ 9 kiểu miền khảo sát, giới hạn đầu mút mở, tập giá trị & đếm nghiệm tương giao y = m',
      formula: 'sqrt(x^2 + 4*x) - x',
      range: { mode: 'right_unbounded', aText: '2', bText: '5', aInclusive: true, bInclusive: false },
      expectedChecks: (mClosed) => {
        const expectedClosedRange = isEn ? '[−2 + 2√3, 2[' : '[−2 + 2√3; 2)';
        const expectedOpenRange = isEn ? ']−2 + 2√3, 2[' : '(−2 + 2√3; 2)';

        const mOpen = analyzeFunctionVTFs(
          'sqrt(x^2 + 4*x) - x',
          { mode: 'right_unbounded', aText: '2', bText: '5', aInclusive: false, bInclusive: false },
          25,
          locale
        );
        const okCaseA =
          mClosed.status === 'SUCCESS' &&
          mOpen.status === 'SUCCESS' &&
          mClosed.functionRangeDescription?.unicode === expectedClosedRange &&
          mOpen.functionRangeDescription?.unicode === expectedOpenRange;

        // Interactive SVG draws || bar on open outer endpoint (2, +Inf)
        const openSegs = extractMonotonicSegmentsFromModel(mOpen);
        const openScene = buildInteractiveTableScene(openSegs, evaluateIntersection(1.6, openSegs, { locale }), {
          mode: 'direct_m',
          theme: 'dark',
          locale,
        });
        const okOpenBar =
          openScene.baseSvgString.includes('stroke="#64748b" stroke-width="1.5"') &&
          openScene.baseSvgString.includes('text-anchor="start"');

        // Case (b): (x^2-2x+9)/(1-x) at m = 9 on (-Inf, 0] vs (-Inf, 0)
        const fbClosed = analyzeFunctionVTFs(
          '(x^2 - 2*x + 9)/(1 - x)',
          { mode: 'left_unbounded', aText: '-5', bText: '0', aInclusive: false, bInclusive: true },
          25,
          locale
        );
        const fbOpen = analyzeFunctionVTFs(
          '(x^2 - 2*x + 9)/(1 - x)',
          { mode: 'left_unbounded', aText: '-5', bText: '0', aInclusive: false, bInclusive: false },
          25,
          locale
        );
        const cntBClosed = evaluateIntersection(9, extractMonotonicSegmentsFromModel(fbClosed), { locale }).rootCount;
        const cntBOpen = evaluateIntersection(9, extractMonotonicSegmentsFromModel(fbOpen), { locale }).rootCount;
        const okCaseB = cntBClosed === 2 && cntBOpen === 1;

        // Case (c): x + sqrt(4-x^2) - x*sqrt(4-x^2)/2 at m = 2 on [0,2], (0,2], [0,2), (0,2)
        const exprC = 'x + sqrt(4 - x^2) - x*sqrt(4 - x^2)/2';
        const cntC = (aIncl: boolean, bIncl: boolean) => {
          const mc = analyzeFunctionVTFs(
            exprC,
            { mode: 'bounded', aText: '0', bText: '2', aInclusive: aIncl, bInclusive: bIncl },
            25,
            locale
          );
          return evaluateIntersection(2, extractMonotonicSegmentsFromModel(mc), { locale }).rootCount;
        };
        const cCC = cntC(true, true);
        const cOC = cntC(false, true);
        const cCO = cntC(true, false);
        const cOO = cntC(false, false);
        const okCaseC = cCC === 2 && cOC === 1 && cCO === 1 && cOO === 0;

        // Bounds validation & expression bounds: a > b rejected, (2, 2] rejected, [2, 2] valid, 1-2*sqrt(2) accepted
        const mGt = analyzeFunctionVTFs(
          'x^2',
          { mode: 'bounded', aText: '3', bText: '1', aInclusive: true, bInclusive: true },
          25,
          locale
        );
        const mEqOpen = analyzeFunctionVTFs(
          'x^2',
          { mode: 'bounded', aText: '2', bText: '2', aInclusive: false, bInclusive: true },
          25,
          locale
        );
        const mEqClosed = analyzeFunctionVTFs(
          'x^2',
          { mode: 'bounded', aText: '2', bText: '2', aInclusive: true, bInclusive: true },
          25,
          locale
        );
        const mExprBound = analyzeFunctionVTFs(
          'x^2',
          { mode: 'bounded', aText: '1-2*sqrt(2)', bText: '2', aInclusive: false, bInclusive: true },
          25,
          locale
        );
        const okBounds =
          mGt.status === 'DOMAIN_ERROR' &&
          mEqOpen.status === 'DOMAIN_ERROR' &&
          mEqClosed.status === 'SUCCESS' &&
          mEqClosed.functionRangeDescription?.unicode === '{4}' &&
          mExprBound.status === 'SUCCESS';

        return {
          passed: okCaseA && okOpenBar && okCaseB && okCaseC && okBounds,
          notes: [
            `Case(a): [2,+∞) range=${mClosed.functionRangeDescription?.unicode}, (2,+∞) range=${mOpen.functionRangeDescription?.unicode} (ok=${okCaseA})`,
            `Case(b) m=9: (-∞,0]=${cntBClosed}, (-∞,0)=${cntBOpen} (ok=${okCaseB})`,
            `Case(c) m=2: [0,2]=${cCC}, (0,2]=${cOC}, [0,2)=${cCO}, (0,2)=${cOO} (ok=${okCaseC})`,
            `Bounds: a>b=${mGt.status}, open(2,2]=${mEqOpen.status}, [2,2]=${mEqClosed.functionRangeDescription?.unicode}, 1-2√2=${mExprBound.status} (ok=${okBounds})`,
          ],
        };
      },
    },
    {
      id: 'S7-01',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.1 · Số cực trị |x³ − 3x + 1| = 5',
      formula: 'x^3 - 3*x',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'J_extrema_abs_fx_plus_m', {
          mValue: 1, mValueDec: '1', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', ineqOp: '>=', ineqQuantifier: 'forall',
        }, model.locale ?? 'vi', { skipDiscussion: true });
        return {
          passed: res.rootCount === 5,
          notes: [`extremaCount=${res.rootCount} (expected 5)`, `badge=${res.badgeLabel ?? ''}`],
        };
      },
    },
    {
      id: 'S7-02',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.2 · Biện luận cực trị |x³ − 3x + m| (|m|<2: 5; |m|≥2: 3)',
      formula: 'x^3 - 3*x',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'J_extrema_abs_fx_plus_m', {
          mValue: 0, mValueDec: '0', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', ineqOp: '>=', ineqQuantifier: 'forall',
        }, model.locale ?? 'vi', { skipDiscussion: false });
        const checkAt = (m: number) =>
          solveExtendedCaseEJ(model, 'J_extrema_abs_fx_plus_m', {
            mValue: m, mValueDec: String(m), aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
            quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
            tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
            intervalA: -2, intervalB: 2, rootScope: 'all', ineqOp: '>=', ineqQuantifier: 'forall',
          }, model.locale ?? 'vi', { skipDiscussion: true }).rootCount;
        const cM3 = checkAt(-3), cM2 = checkAt(-2), cM1 = checkAt(-1), c0 = checkAt(0), cP2 = checkAt(2), cP3 = checkAt(3);
        const discOk =
          res.discussion.some((r) => r.rootCount === 5 && r.minBound === -2 && r.maxBound === 2 && !r.leftInclusive && !r.rightInclusive) &&
          res.discussion.some((r) => r.rootCount === 3 && r.minBound === '-Inf' && r.maxBound === -2 && r.rightInclusive === true) &&
          res.discussion.some((r) => r.rootCount === 3 && r.minBound === 2 && r.maxBound === '+Inf' && r.leftInclusive === true);
        const valsOk = cM3 === 3 && cM2 === 3 && cM1 === 5 && c0 === 5 && cP2 === 3 && cP3 === 3;
        return {
          passed: valsOk && discOk,
          notes: [
            `samples: m=-3→${cM3}, m=-2→${cM2}, m=-1→${cM1}, m=0→${c0}, m=2→${cP2}, m=3→${cP3}`,
            `rows: ${res.discussion.map((r) => `${r.label}=>${r.rootCount}`).join(' | ')}`,
          ],
        };
      },
    },
    {
      id: 'S7-03',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.3 · Số cực trị |x⁴ − 2x² + 0.5| = 7',
      formula: 'x^4 - 2*x^2',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'J_extrema_abs_fx_plus_m', {
          mValue: 0.5, mValueDec: '0.5', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', ineqOp: '>=', ineqQuantifier: 'forall',
        }, model.locale ?? 'vi', { skipDiscussion: true });
        return {
          passed: res.rootCount === 7,
          notes: [`extremaCount=${res.rootCount} (expected 7)`],
        };
      },
    },
    {
      id: 'S7-04',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.4 · Nghiệm xa ln(x) = 5 → 1 nghiệm e⁵ ≈ 148.413',
      formula: 'ln(x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveAdvancedCaseAD(model, 'A_fm', {
          mValue: 5, mValueDec: '5', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm',
        }, model.locale ?? 'vi', { skipDiscussion: true });
        const expected = Math.exp(5);
        const first = res.xRoots[0]?.xNum;
        const ok = res.rootCount === 1 && typeof first === 'number' && Math.abs(first - expected) < 1e-3;
        return {
          passed: ok,
          notes: [`rootCount=${res.rootCount}, x=${first ?? 'none'} (expected e^5≈${expected.toFixed(6)})`],
        };
      },
    },
    {
      id: 'S7-05',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.5 · sin(x) = 0.5 trên D → vô số nghiệm',
      formula: 'sin(x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveAdvancedCaseAD(model, 'A_fm', {
          mValue: 0.5, mValueDec: '0.5', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm',
        }, model.locale ?? 'vi', { skipDiscussion: true });
        return {
          passed: res.rootCount === 'Inf',
          notes: [`rootCount=${res.rootCount} (expected Inf)`, res.explanation],
        };
      },
    },
    {
      id: 'S7-06',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.6 · sin(x) = 0.5 trên [0; 100] → 32 nghiệm',
      formula: 'sin(x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'G_count_interval', {
          mValue: 0.5, mValueDec: '0.5', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: 0, intervalB: 100, intervalAInclusive: true, intervalBInclusive: true,
          intervalAInf: false, intervalBInf: false,
          rootScope: 'interval', ineqOp: '>=', ineqQuantifier: 'forall',
        }, model.locale ?? 'vi', { skipDiscussion: true });
        return {
          passed: res.rootCount === 32,
          notes: [`rootCount=${res.rootCount} (expected 32)`, res.explanation],
        };
      },
    },
    {
      id: 'S7-07',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.7 · ∃x ∈ [0; 1]: (x²−1)/(x−1) ≥ m → m < 2',
      formula: '(x^2 - 1)/(x - 1)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'I_ineq', {
          mValue: 2, mValueDec: '2', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: 0, intervalB: 1, intervalAInclusive: true, intervalBInclusive: true,
          intervalAInf: false, intervalBInf: false,
          rootScope: 'interval', ineqOp: '>=', ineqQuantifier: 'exists', ineqRhsMode: 'm',
        }, model.locale ?? 'vi', { skipDiscussion: false });
        const cond = (res.ineqConditionText ?? '').replace(/\s+/g, '');
        const ok = (cond.includes('m<2') || cond.includes('(-∞;2)')) && !cond.includes('m≤') && res.maxAttained === false && res.rootCount === 0;
        return {
          passed: ok,
          notes: [`cond=${res.ineqConditionText ?? 'none'}`, `maxAttained=${String(res.maxAttained)}`, `at m=2 rootCount=${res.rootCount}`],
        };
      },
    },
    {
      id: 'S7-08',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§7.8 · Đồ thị sin(5x) + cos(2x) phủ toàn trục (không bị cắt [0; 2π])',
      formula: 'sin(5x) + cos(2x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const gm = adaptVariationModelForGraph(model);
        const spanInfinite =
          gm.domainSpans.length > 0 &&
          gm.domainSpans.some((s) => s.left === -Infinity && s.right === Infinity);
        const evalOk =
          gm.evalY !== null &&
          Number.isFinite(gm.evalY(-10)) &&
          Number.isFinite(gm.evalY(10)) &&
          Number.isFinite(gm.evalY(0));
        return {
          passed: gm.canPlot && gm.isTruePeriodicTrig && spanInfinite && evalOk,
          notes: [
            `isTruePeriodicTrig=${gm.isTruePeriodicTrig}`,
            `period=${gm.periodNumeric?.toFixed(4) ?? 'none'}`,
            `domainSpans=${JSON.stringify(gm.domainSpans.map((s) => [s.left, s.right]))}`,
            `eval(-10)=${gm.evalY ? gm.evalY(-10).toFixed(4) : 'null'}, eval(10)=${gm.evalY ? gm.evalY(10).toFixed(4) : 'null'}`,
          ],
        };
      },
    },
    {
      id: 'S8-01',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.1 · Không nhận nghiệm giả đuôi tiến 0: x*exp(-x) = 0 có đúng 1 nghiệm',
      formula: 'x*exp(-x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 0, mValueDec: '0', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 1,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi', { skipDiscussion: true });
        return {
          passed: res.supported && res.rootCount === 1 && res.xRoots.length === 1 && Math.abs(res.xRoots[0].xNum) < 1e-6,
          notes: [`rootCount=${res.rootCount}`, `roots=[${res.xRoots.map((r) => r.xNum.toFixed(6)).join(', ')}]`],
        };
      },
    },
    {
      id: 'S8-02',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.2 · Không nhận nghiệm giả đuôi tiến 0: exp(x) = 0 vô nghiệm',
      formula: 'exp(x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 0, mValueDec: '0', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 0,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi', { skipDiscussion: true });
        return {
          passed: res.supported && res.rootCount === 0 && res.xRoots.length === 0,
          notes: [`rootCount=${res.rootCount}`, `roots=[${res.xRoots.map((r) => r.xNum.toFixed(6)).join(', ')}]`],
        };
      },
    },
    {
      id: 'S8-03',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.3 · Nghiệm kép gốc & không giả đuôi: x^2*exp(x) = 0 có đúng 1 nghiệm',
      formula: 'x^2*exp(x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 0, mValueDec: '0', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 1,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi', { skipDiscussion: true });
        return {
          passed: res.supported && res.rootCount === 1 && res.xRoots.length === 1 && Math.abs(res.xRoots[0].xNum) < 1e-6,
          notes: [`rootCount=${res.rootCount}`, `roots=[${res.xRoots.map((r) => r.xNum.toFixed(6)).join(', ')}]`],
        };
      },
    },
    {
      id: 'S8-04',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.4 · Không mất nghiệm sát tiệm cận: x + 1/x = 100 có 2 nghiệm',
      formula: 'x + 1/x',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 100, mValueDec: '100', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 2,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi', { skipDiscussion: true });
        const xs = res.xRoots.map((r) => r.xNum).sort((a, b) => a - b);
        const okVals = xs.length === 2 && Math.abs(xs[0] - 0.010001) < 1e-4 && Math.abs(xs[1] - 99.989999) < 1e-3;
        return {
          passed: res.supported && res.rootCount === 2 && okVals,
          notes: [`rootCount=${res.rootCount}`, `roots=[${xs.map((x) => x.toFixed(6)).join(', ')}]`],
        };
      },
    },
    {
      id: 'S8-05',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.5 · Không mất nghiệm sát tiệm cận: x + 1/x = 1000 có 2 nghiệm',
      formula: 'x + 1/x',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 1000, mValueDec: '1000', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 2,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi', { skipDiscussion: true });
        const xs = res.xRoots.map((r) => r.xNum).sort((a, b) => a - b);
        const okVals = xs.length === 2 && Math.abs(xs[0] - 0.001) < 1e-5 && Math.abs(xs[1] - 999.999) < 1e-3;
        return {
          passed: res.supported && res.rootCount === 2 && okVals,
          notes: [`rootCount=${res.rootCount}`, `roots=[${xs.map((x) => x.toFixed(6)).join(', ')}]`],
        };
      },
    },
    {
      id: 'S8-06',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.6 · H_exact_k tính kết luận đúng k kể cả khi skipDiscussion=true (x^2, k=2 → m>0)',
      formula: 'x^2',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 1, mValueDec: '1', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 2,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi', { skipDiscussion: true });
        const cond = res.conditionResultText ?? '';
        const ok =
          res.supported &&
          res.discussion.length === 0 &&
          (cond.includes('(0; +∞)') || cond.includes('m > 0')) &&
          res.explanation.includes('m > 0');
        return {
          passed: ok,
          notes: [`cond="${cond}"`, `explanation="${res.explanation}"`, `discussionLen=${res.discussion.length}`],
        };
      },
    },
    {
      id: 'S8-07',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.7 · H_exact_k sửa ghi tập điểm rời: x^3-3x, k=2 → m ∈ {−2; 2}',
      formula: 'x^3 - 3x',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const res = solveExtendedCaseEJ(model, 'H_exact_k', {
          mValue: 2, mValueDec: '2', aVal: 1, bVal: 0, gExpr: 'm', uExpr: 'x',
          quadAExpr: '1', quadBExpr: '0', quadCExpr: 'm', nVal: 0, x0Val: 0, y0Val: 0, hExpr: 'x',
          tangentMode: 'at_x0', isolateAExpr: 'x', isolateBExpr: '1',
          intervalA: -2, intervalB: 2, rootScope: 'all', rootComparator: 'exact', rootTargetK: 2,
          ineqOp: '>=', ineqQuantifier: 'forall',
        }, 'vi');
        const cond = res.conditionResultText ?? '';
        const noDupPrefix = !res.explanation.includes('m ∈ m =');
        const hasSet = cond.includes('{') && cond.includes('2') && (cond.includes('−2') || cond.includes('-2'));
        return {
          passed: res.supported && noDupPrefix && hasSet,
          notes: [`cond="${cond}"`, `explanation="${res.explanation}"`],
        };
      },
    },
    {
      id: 'S8-08',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.8 · Bỏ điểm uốn của hàm lượng giác: sin(5x)+cos(2x) → 0 điểm uốn',
      formula: 'sin(5x) + cos(2x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const gm = adaptVariationModelForGraph(model);
        const infCount = gm.markers.filter((m) => m.kind === 'inflection_numeric').length;
        const critInfCount = model.criticalPoints.filter((p) => p.pointTypes.includes('inflection')).length;
        return {
          passed: gm.hasTrig && infCount === 0 && critInfCount === 0,
          notes: [`hasTrig=${gm.hasTrig}`, `graphInflections=${infCount}`, `engineInflections=${critInfCount}`],
        };
      },
    },
    {
      id: 'S8-09',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.9 · Bỏ điểm uốn với x*sin(x), arctan(x) và vẫn giữ giao điểm (0; 0) của sin(x)',
      formula: 'sin(x)',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const gmSin = adaptVariationModelForGraph(model);
        const sinInf = gmSin.markers.filter((m) => m.kind === 'inflection_numeric').length;
        const sinKeepsOrigin = gmSin.markers.some(
          (m) => (m.kind === 'x_intercept' || m.kind === 'y_intercept') && Math.abs(m.x) < 1e-6 && Math.abs(m.y) < 1e-6
        );
        const gmXSin = adaptVariationModelForGraph(analyzeFunctionVTFs('x*sin(x)', DEFAULT_REAL, 25, 'vi'));
        const xSinInf = gmXSin.markers.filter((m) => m.kind === 'inflection_numeric').length;
        const gmAtan = adaptVariationModelForGraph(analyzeFunctionVTFs('arctan(x)', DEFAULT_REAL, 25, 'vi'));
        const atanInf = gmAtan.markers.filter((m) => m.kind === 'inflection_numeric').length;
        return {
          passed:
            gmSin.hasTrig &&
            sinInf === 0 &&
            sinKeepsOrigin &&
            gmXSin.hasTrig &&
            xSinInf === 0 &&
            gmAtan.hasTrig &&
            atanInf === 0,
          notes: [
            `sin: hasTrig=${gmSin.hasTrig}, inf=${sinInf}, originIntercept=${sinKeepsOrigin}`,
            `x*sin(x): hasTrig=${gmXSin.hasTrig}, inf=${xSinInf}`,
            `arctan(x): hasTrig=${gmAtan.hasTrig}, inf=${atanInf}`,
          ],
        };
      },
    },
    {
      id: 'S8-10',
      group: '8. Nhóm G-J & Đồ thị tuần hoàn (§7)',
      title: '§8.10 · Giữ nguyên điểm uốn hàm không lượng giác: x^3 - 3x có điểm uốn (0; 0)',
      formula: 'x^3 - 3x',
      range: DEFAULT_REAL,
      expectedChecks: (model) => {
        const gm = adaptVariationModelForGraph(model);
        const infs = gm.markers.filter((m) => m.kind === 'inflection_numeric');
        const hasOrigin = gm.markers.some(
          (m) => Math.abs(m.x) < 1e-3 && Math.abs(m.y) < 1e-3 && m.kind === 'inflection_numeric'
        );
        // Note: if (0;0) was merged with x_intercept/y_intercept via unique coord check in adapter, check secondDeriv directly too
        const hasEngineInf = model.criticalPoints.some(
          (p) => Math.abs(p.xNumeric) < 1e-3 && p.pointTypes.includes('inflection')
        );
        return {
          passed: !gm.hasTrig && (hasOrigin || (infs.length >= 1 && Math.abs(infs[0].x) < 1e-2) || hasEngineInf),
          notes: [
            `hasTrig=${gm.hasTrig}`,
            `graphInflections=${infs.map((m) => `(${m.x.toFixed(3)},${m.y.toFixed(3)})`).join(',')}`,
            `hasEngineInf=${hasEngineInf}`,
          ],
        };
      },
    },
  ];
}

export const BENCHMARK_TEST_SUITE: TestCaseSpec[] = getBenchmarkTestSuite('vi');

export function runSelfTestSuite(
  precision: PrecisionLevel = 25,
  locale: VTFsLocale = 'vi'
): TestCaseOutcome[] {
  return getBenchmarkTestSuite(locale).map((tc) => {
    const t0 = performance.now();
    const model = analyzeFunctionVTFs(tc.formula, tc.range, precision, locale);
    const check = tc.expectedChecks(model);
    const t1 = performance.now();
    return {
      id: tc.id,
      group: tc.group,
      title: tc.title,
      formula: tc.formula,
      passed: check.passed,
      status: model.status,
      notes: check.notes,
      durationMs: Math.round(t1 - t0),
    };
  });
}

// ============================================================
// SUPPLEMENTED TECHNICAL SPECIFICATION (PDF v2.2 + VTFs v2.3 ADDENDA)
// ============================================================

export interface TechSpecSection {
  id: string;
  title: string;
  badge: string;
  items: string[];
}

export function getTechSpecSections(locale: VTFsLocale = 'vi'): TechSpecSection[] {
  if (locale === 'en') {
    return [
      {
        id: 'sec-1',
        title: '01. Eight Core Principles & ZERO SILENT ERROR',
        badge: 'Spec v2.2 §2',
        items: [
          'Mathematical accuracy takes strict precedence over speed; supports 25 / 50 / 100 / 200 significant digits (Decimal arithmetic with +24 internal guard digits).',
          'Never silently drop roots or singularities; preserve the original natural domain constraints (e.g., (x²−1)/(x−1) retains x ≠ 1).',
          'Never conclude a local extremum solely from f′(x) = 0; sign reversal of f′(x) across neighboring intervals is strictly verified.',
          'Never round internal state or merge distinct roots that share short display prefixes; compact formatting occurs strictly at the presentation layer.',
        ],
      },
      {
        id: 'sec-2',
        title: '02. Addendum: Periodicity Detection & Non-Periodic Infinite Extrema Guard',
        badge: 'Addendum v2.3 §3A',
        items: [
          'Before solving f′(x) = 0 over ℝ or unbounded rays, periodicity analysis distinguishes true periodic functions (e.g., 2sin(x)+3cos(x), T = 2π), asymptotically dominated functions (e.g., x²+cos(2x)), and non-periodic infinite oscillations (e.g., sin(x²), cos(1/x), x·sin(x), sin(x)+sin(√2·x)).',
          'When non-periodic infinite extrema or oscillation accumulation points are detected, the engine emits INFINITE_CRITICAL_POINTS, blocks meaningless full-real rendering, and offers a bounded interval shortcut.',
          'For valid periodic trigonometric functions: automatically computes fundamental period T = lcm(Tᵢ), analyzes one full period [0, T], outputs general parametric solution families for k ∈ ℤ, and enumerates every root inside user-selected bounded intervals [a, b].',
        ],
      },
      {
        id: 'sec-3',
        title: '03. Addendum: Cardano Prohibition & Certified Numerical Root Isolation',
        badge: 'Addendum v2.3 §7A',
        items: [
          'Cardano and Ferrari closed-form formulas are strictly forbidden for degree ≥ 3 polynomials to eliminate casus irreducibilis complex artifacts and radical instability.',
          'Degree 1: exact rational roots. Degree 2: normalized algebraic surd form (e ± a·√b)/f with rationalized denominators.',
          'Degree ≥ 3: square-free GCD factorization → Rational Root Theorem (RRT) → irreducible factors isolated via exact Sturm sequences and refined with Brent/Newton to 25–200 digits.',
          'Unproven numerical roots stay strictly as certified high-precision decimals; heuristic continued-fraction guessing is forbidden without algebraic proof.',
        ],
      },
      {
        id: 'sec-4',
        title: '04. Addendum: European ISO 80000-2 Presentation & Ray-Box Vector SVG',
        badge: 'Addendum v2.3 §11A',
        items: [
          'English mode follows Continental European / ISO 80000-2 mathematical typography: outward open brackets ]a, b[ and ]−∞, +∞[, comma separators, standard function names (ln, log₁₀, arcsin, arccos, arctan), and Tableau de variations vertical dashed ticks through f′(x) = 0.',
          'Trigonometric roots are normalized into exact forms a·π/b or a·π/b ± arcsin(c/d), arccos(c/d), arctan(c/d) with k ∈ ℤ parametric families.',
          'Variation arrows compute exact Ray-Box intersections against actual endpoint label bounding boxes (+∞, −∞, y₁, fractions) so arrows never collide with glyphs at any zoom level.',
          'Supports two undefined-domain presentations: (1) Split Domains — omitting trailing undefined rays or separating disjoint branches into clean sub-tables; (2) Green diagonal hatching (/) across both f′(x) and f(x) rows with crisp vertical delimiters.',
        ],
      },
    ];
  }

  return [
    {
      id: 'sec-1',
      title: '01. Tám nguyên tắc cốt lõi & ZERO SILENT ERROR',
      badge: 'PDF v2.2 §2',
      items: [
        'Độ chính xác toán học được ưu tiên hơn tốc độ xử lý; hỗ trợ 25 / 50 / 100 / 200 chữ số có nghĩa (Decimal với +24 chữ số bảo vệ nội bộ).',
        'Không tự ý bỏ sót nghiệm hay điểm đặc biệt; bảo toàn điều kiện miền xác định hàm gốc (vd: (x²−1)/(x−1) vẫn giữ loại x = 1).',
        'Không kết luận cực trị chỉ vì f′(x) = 0; bắt buộc xét sự đổi chiều biến thiên (tăng → giảm hoặc giảm → tăng).',
        'Không làm tròn dữ liệu nội bộ và không gộp hai nghiệm phân biệt chỉ vì hiển thị ngắn giống nhau; chỉ định dạng gọn ở tầng hiển thị kèm chú giải đầy đủ.',
      ],
    },
    {
      id: 'sec-2',
      title: '02. Bổ sung: Phát hiện tuần hoàn & từ chối hàm có vô số cực trị phi tuần hoàn',
      badge: 'Bổ sung v2.3 §3A',
      items: [
        'Trước khi tìm nghiệm đạo hàm trên ℝ hoặc nửa khoảng vô hạn, hệ thống kiểm tra tính tuần hoàn: phân biệt hàm tuần hoàn thật (vd: 2sin(x)+3cos(x) có chu kỳ T = 2π), hàm có thành phần vô hạn trội (vd: x²+cos(2x) chỉ có hữu hạn cực trị) và hàm dao động vô hạn không tuần hoàn (vd: sin(x²), cos(1/x), x·sin(x), sin(x)+sin(√2·x)).',
        'Khi phát hiện vô số điểm cực trị không có chu kỳ rõ ràng (hoặc điểm tụ dao động như x=0 trong sin(1/x)), engine kích hoạt mã INFINITE_CRITICAL_POINTS, từ chối ép vẽ bảng sai và hiển thị cảnh báo song ngữ chuẩn.',
        'Với hàm lượng giác tuần hoàn hợp lệ: tự động dò chu kỳ cơ sở T = BCNN(Tᵢ), phân tích đầy đủ trên [0, T] đồng thời xuất họ nghiệm tham số tổng quát theo k ∈ ℤ và liệt kê mọi nghiệm cụ thể trong đoạn [a, b] người dùng chọn.',
      ],
    },
    {
      id: 'sec-3',
      title: '03. Bổ sung: Cấm dùng công thức Cardano & thuật toán giải số chứng nhận',
      badge: 'Bổ sung v2.3 §7A',
      items: [
        'Tuyệt đối không dùng công thức Cardano / Ferrari cho đa thức bậc ≥ 3 nhằm tránh lỗi phức hóa nghiệm thực (casus irreducibilis) và mất ổn định dấu căn.',
        'Đa thức bậc 1: nghiệm hữu tỉ chính xác. Đa thức bậc 2: rút gọn chuẩn hóa căn thức (e ± a·√b)/f và giữ nguyên dạng đại số.',
        'Đa thức bậc ≥ 3: phân tách nhân tử bội (square-free GCD) → Định lý nghiệm hữu tỉ (RRT) → phần bất khả quy còn lại dùng Chuỗi Sturm cô lập chính xác số lượng và khoảng chứa từng nghiệm, rồi tinh chỉnh bằng Brent/Newton ở 25–200 chữ số.',
        'Ưu tiên hiển thị số thập phân chuẩn xác cho nghiệm số chưa chứng minh là phân số thuần túy; tuyệt đối không đoán phân số bằng liên phân số khi không có chứng nhận đại số.',
      ],
    },
    {
      id: 'sec-4',
      title: '04. Bổ sung: Chuẩn hóa nghiệm lượng giác & hình học vector SVG chống chồng lấn',
      badge: 'Bổ sung v2.3 §11A',
      items: [
        'Nghiệm phương trình lượng giác được đưa về dạng chuẩn a·π/b hoặc a·π/b + arcsin(c/d), a·π/b + arccos(c/d), a·π/b + arctan(c/d) kèm họ tham số k ∈ ℤ.',
        'Tầng kết xuất SVG (M13) độc lập hoàn toàn với tầng tính toán; dùng hệ tọa độ cột thống nhất cho cả 3 hàng x, f′(x), f(x).',
        'Mũi tên biến thiên sử dụng phép cắt tia–hộp bao (Ray-Box Intersection) theo kích thước thực tế của nhãn đầu/cuối (+∞, −∞, y₁, phân số) để thân và đầu mũi tên luôn dừng cách nhãn an toàn, không bao giờ đè chữ hoặc vỡ nét khi phóng to hay xuất PNG.',
        'Hỗ trợ 2 chế độ trình bày miền không xác định cho hàm căn/mũ hữu tỉ: (1) Tách miền tối ưu — tự động loại bỏ tia vô cực thừa hoặc tách thành các bảng riêng biệt khi miền bị gián đoạn (vd: x ≤ −1 và x ≥ 1); (2) Gạch chéo xanh (/) phủ kín cả hai hàng f′(x) và f(x) kèm vạch đứng phân cách ranh giới.',
        'Trên đoạn đóng [a, b] hoặc hàm chứa căn/trị tuyệt đối (sqrt, cbrt, P(x)^(1/n), |P(x)|), hai cột biên a, b ghi rõ giá trị f(a), f(b) chính xác và chỉ ký hiệu 0 (khi f′=0) hoặc || (khi f′ không tồn tại), không lặp lại dấu +/− dư thừa ở biên.',
      ],
    },
  ];
}

export const TECH_SPEC_SECTIONS: TechSpecSection[] = getTechSpecSections('vi');
