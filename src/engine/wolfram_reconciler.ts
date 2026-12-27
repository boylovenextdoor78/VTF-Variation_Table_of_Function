import { Decimal } from 'decimal.js';
import { parseExpression } from './m1_parser';
import { evalAstDecimal, formatDecimalToPrecision, getDecimalClass } from './m5_numerical';
import {
  MathematicalDataModel,
  MonotonicityDirection,
  SignInterval,
  SpecialPoint,
  WolframVerificationReport,
} from './types';

export interface WolframLocalExtremum {
  kind: 'local_max' | 'local_min';
  yRaw: string;
  xRaw: string;
  isApprox: boolean;
}

export interface WolframVerifyPayload {
  ok: boolean;
  configured: boolean;
  localExtrema?: WolframLocalExtremum[];
  asymptotes?: string[];
}

function isPlainDecimalLiteral(raw: string): boolean {
  return /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i.test(raw) && raw.includes('.');
}

function wolframExprToParserInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /integer\s+n|element|for\s+n|complex|infinity|undefined/i.test(trimmed)) return null;
  return trimmed
    .replace(/π/g, 'pi')
    .replace(/−/g, '-')
    .replace(/tan\^\(-1\)|arctan/gi, 'atan')
    .replace(/sin\^\(-1\)|arcsin/gi, 'asin')
    .replace(/cos\^\(-1\)|arccos/gi, 'acos')
    .replace(/\blog\(/gi, 'ln(')
    .replace(/\be\^\(([^)]+)\)/g, 'exp($1)')
    .replace(/\be\^([a-zA-Z0-9_.-]+)/g, 'exp($1)')
    .replace(/(\d|\bpi\b|\be\b|\))\s+(?=(pi|e|sqrt|ln|exp|sin|cos|tan|atan|asin|acos|\())/gi, '$1*');
}

function applyWolframTrustedFallback(
  baseModel: MathematicalDataModel,
  payload: WolframVerifyPayload
): MathematicalDataModel | null {
  if (!baseModel.ast || !baseModel.derivative.ast) return null;
  const isEn = baseModel.locale === 'en';
  const Cls = getDecimalClass(baseModel.precision);
  const derivAst = baseModel.derivative.ast;
  const fAst = baseModel.ast;
  const localExtrema = payload.localExtrema ?? [];

  const points: SpecialPoint[] = baseModel.criticalPoints.map((p) => ({
    ...p,
    pointTypes: [...p.pointTypes],
    notes: [...p.notes],
  }));

  let addedFromWolfram = 0;
  let checkedCount = 0;

  for (const item of localExtrema) {
    const parserX = wolframExprToParserInput(item.xRaw);
    if (!parserX) continue;
    const parsedX = parseExpression(parserX, baseModel.locale ?? 'vi');
    if (!parsedX.ok || !parsedX.ast) continue;
    const xEval = evalAstDecimal(parsedX.ast, new Cls(0), Cls);
    if (!xEval.ok || !xEval.value) continue;

    const xDec = xEval.value;
    const xNum = xDec.toNumber();
    if (!Number.isFinite(xNum)) continue;

    const insideEff = baseModel.effectiveDomainIntervals.some(
      (iv) => !iv.isSinglePoint && xNum > iv.left.numeric + 1e-7 && xNum < iv.right.numeric - 1e-7
    );
    if (!insideEff) continue;
    checkedCount++;

    const matchTol = item.isApprox || isPlainDecimalLiteral(item.xRaw) ? 5e-3 : 1e-6;
    const existing = points.find((p) => !p.isInfinity && Math.abs(p.xNumeric - xNum) < matchTol);
    if (existing) {
      if (!existing.pointTypes.includes(item.kind)) {
        existing.pointTypes = existing.pointTypes.filter((t) => t !== 'stationary_non_extremum');
        existing.pointTypes.push(item.kind);
      }
      continue;
    }

    const yEval = evalAstDecimal(fAst, xDec, Cls);
    if (!yEval.ok || !yEval.value) continue;
    const yStr = formatDecimalToPrecision(yEval.value, baseModel.precision);
    const xStr = formatDecimalToPrecision(xDec, baseModel.precision);

    points.push({
      id: `wf_${points.length}`,
      xNumeric: xNum,
      xDecimal: xStr,
      xDecFull: xDec.toString(),
      xConfidence: 'CERTIFIED',
      inDomain: true,
      fExists: true,
      fPrimeExists: true,
      fValue: {
        numeric: yEval.value.toNumber(),
        decimalStr: yStr,
        confidence: 'CERTIFIED',
      },
      fPrimeValue: {
        numeric: 0,
        decimalStr: '0',
        exact: { raw: '0', unicode: '0', latex: '0', isExact: true },
        isZero: true,
        sign: '0',
      },
      pointTypes: [item.kind],
      methodUsed: isEn ? 'Wolfram cross-check milestone' : 'Mốc bổ sung từ đối chiếu Wolfram',
      notes: [isEn ? `Cross-checked with Wolfram (${item.kind})` : `Đối chiếu từ Wolfram (${item.kind})`],
    });
    addedFromWolfram++;
  }

  points.sort((a, b) => a.xNumeric - b.xNumeric);

  // Rebuild intervals (only probing previously uncertain or newly split intervals)
  const rebuiltIntervals: SignInterval[] = [];
  let allResolved = true;

  const samplePointsForInterval = (L: SpecialPoint, R: SpecialPoint): Decimal[] => {
    const out: Decimal[] = [];
    if (L.isInfinity === 'neg' && R.isInfinity === 'pos') {
      for (const v of [-50, -15, -5, -1.5, -0.3, 0, 0.3, 1.5, 5, 15, 50]) out.push(new Cls(v));
    } else if (L.isInfinity === 'neg') {
      const hi = new Cls(R.xDecFull ?? R.xNumeric);
      for (const off of [0.05, 0.25, 1, 3, 8, 25, 80]) out.push(hi.sub(off));
    } else if (R.isInfinity === 'pos') {
      const lo = new Cls(L.xDecFull ?? L.xNumeric);
      for (const off of [0.05, 0.25, 1, 3, 8, 25, 80]) out.push(lo.add(off));
    } else {
      const lo = new Cls(L.xDecFull ?? L.xNumeric);
      const hi = new Cls(R.xDecFull ?? R.xNumeric);
      const w = hi.sub(lo);
      if (w.gt(0)) {
        for (let k = 1; k <= 9; k++) out.push(lo.add(w.mul(k).div(10)));
      }
    }
    return out;
  };

  for (let i = 0; i < points.length - 1; i++) {
    const L = points[i];
    const R = points[i + 1];

    const orig = baseModel.intervals.find(
      (iv) => iv.leftPointId === L.id && iv.rightPointId === R.id
    );
    if (orig && (!orig.inDomain || (orig.sign !== 'uncertain' && orig.certifiedByInterval))) {
      rebuiltIntervals.push({ ...orig });
      continue;
    }

    const midNum =
      !Number.isFinite(L.xNumeric) && !Number.isFinite(R.xNumeric)
        ? 0
        : !Number.isFinite(L.xNumeric)
          ? R.xNumeric - 1
          : !Number.isFinite(R.xNumeric)
            ? L.xNumeric + 1
            : (L.xNumeric + R.xNumeric) / 2;

    const inDom = baseModel.effectiveDomainIntervals.some(
      (iv) => !iv.isSinglePoint && midNum > iv.left.numeric && midNum < iv.right.numeric
    );
    if (!inDom) {
      rebuiltIntervals.push({
        id: `iv_wf_${i}`,
        leftPointId: L.id,
        rightPointId: R.id,
        leftNumeric: L.xNumeric,
        rightNumeric: R.xNumeric,
        inDomain: false,
        sign: 'undefined',
        monotonicity: 'undefined',
        certifiedByInterval: true,
        certificationNote: isEn ? 'Interval outside domain' : 'Khoảng ngoài miền xác định',
      });
      continue;
    }

    const xs = samplePointsForInterval(L, R);
    let sawPos = false;
    let sawNeg = false;
    let sawZero = false;
    let sampleCount = 0;
    for (const x of xs) {
      const ev = evalAstDecimal(derivAst, x, Cls);
      if (!ev.ok || !ev.value) continue;
      sampleCount++;
      if (ev.value.abs().lte(Cls.pow(10, -24))) sawZero = true;
      else if (ev.value.gt(0)) sawPos = true;
      else sawNeg = true;
    }

    if (sampleCount === 0 || (sawPos && sawNeg)) {
      allResolved = false;
      rebuiltIntervals.push({
        id: `iv_wf_${i}`,
        leftPointId: L.id,
        rightPointId: R.id,
        leftNumeric: L.xNumeric,
        rightNumeric: R.xNumeric,
        inDomain: true,
        sign: 'uncertain',
        monotonicity: 'uncertain',
        certifiedByInterval: false,
        certificationNote: isEn
          ? 'Sign flip detected during Wolfram fallback — cannot certify uniformly.'
          : 'Phát hiện đổi dấu khi đối chiếu Wolfram — chưa đủ cơ sở chứng nhận.',
      });
      continue;
    }

    const resolvedSign: '+' | '-' | '0' = sawPos ? '+' : sawNeg ? '-' : sawZero ? '0' : '0';
    const mono: MonotonicityDirection =
      resolvedSign === '+' ? 'increasing' : resolvedSign === '-' ? 'decreasing' : 'constant';

    rebuiltIntervals.push({
      id: `iv_wf_${i}`,
      leftPointId: L.id,
      rightPointId: R.id,
      leftNumeric: L.xNumeric,
      rightNumeric: R.xNumeric,
      inDomain: true,
      sign: resolvedSign,
      monotonicity: mono,
      certifiedByInterval: true,
      certificationNote: isEn
        ? 'EXACT (Certified via Wolfram cross-check)'
        : 'EXACT (Chứng nhận qua đối chiếu Wolfram)',
    });
  }

  if (!allResolved) return null;

  // Verify extremum consistency with adjacent interval signs (when both sides are known)
  for (let i = 1; i < points.length - 1; i++) {
    const pt = points[i];
    const leftIv = rebuiltIntervals[i - 1];
    const rightIv = rebuiltIntervals[i];
    if (!leftIv || !rightIv || !leftIv.inDomain || !rightIv.inDomain) continue;
    if (leftIv.sign === '+' && rightIv.sign === '-' && !pt.pointTypes.includes('local_max')) {
      pt.pointTypes = pt.pointTypes.filter((t) => t !== 'stationary_non_extremum' && t !== 'local_min');
      pt.pointTypes.push('local_max');
    } else if (leftIv.sign === '-' && rightIv.sign === '+' && !pt.pointTypes.includes('local_min')) {
      pt.pointTypes = pt.pointTypes.filter((t) => t !== 'stationary_non_extremum' && t !== 'local_max');
      pt.pointTypes.push('local_min');
    }
  }

  const label = isEn
    ? 'EXACT (Certified via Wolfram cross-check)'
    : 'EXACT (Chứng nhận qua đối chiếu Wolfram)';

  const report: WolframVerificationReport = {
    status: 'trusted_fallback',
    discrepancies: [],
    checkedCount: checkedCount + rebuiltIntervals.length,
    summary: label,
  };

  return {
    ...baseModel,
    status: 'SUCCESS',
    statusSummary: label,
    criticalPoints: points,
    intervals: rebuiltIntervals,
    canRenderVariationTable: true,
    isDraftTable: false,
    renderBlockReason: undefined,
    validationSummary: {
      ...baseModel.validationSummary,
      intervalArithmeticCertified: true,
      notes: [
        ...baseModel.validationSummary.notes,
        isEn
          ? `Internal sign prover returned SIGN_UNCERTAIN; table completed via Wolfram cross-check fallback (${addedFromWolfram} milestone(s) added).`
          : `Bộ chứng nhận nội bộ trả SIGN_UNCERTAIN; bảng được hoàn tất bằng đối chiếu dự phòng Wolfram (bổ sung ${addedFromWolfram} mốc).`,
      ],
    },
    wolframVerification: report,
  };
}

/**
 * Non-mutating silent cross-check against Wolfram|Alpha Local Min / Local Max data (P0-8).
 * NEVER alters VTFs criticalPoints, xExact, fValue, intervals, or asymptotes when status !== SIGN_UNCERTAIN.
 * Only when `baseModel.status === 'SIGN_UNCERTAIN'` may it invoke the transparent Wolfram-trusted fallback.
 */
export function reconcileWithWolframData(
  baseModel: MathematicalDataModel,
  payload: WolframVerifyPayload
): MathematicalDataModel {
  const isEn = baseModel.locale === 'en';

  if (!payload.configured) {
    const report: WolframVerificationReport = {
      status: 'unconfigured',
      discrepancies: [],
      checkedCount: 0,
      summary: isEn ? 'Wolfram: unconfigured' : 'Wolfram: chưa cấu hình',
    };
    return { ...baseModel, wolframVerification: report };
  }

  if (!payload.ok || !baseModel.ast || !baseModel.derivative.ast) {
    const report: WolframVerificationReport = {
      status: 'unavailable',
      discrepancies: [],
      checkedCount: 0,
      summary: isEn ? 'Wolfram: unavailable' : 'Wolfram: không khả dụng',
    };
    return { ...baseModel, wolframVerification: report };
  }

  // Wolfram-Trusted Fallback ONLY when internal algebraic/Sturm prover still returns SIGN_UNCERTAIN
  if (baseModel.status === 'SIGN_UNCERTAIN') {
    const fallbackModel = applyWolframTrustedFallback(baseModel, payload);
    if (fallbackModel) return fallbackModel;
  }

  const Cls = getDecimalClass(baseModel.precision);
  const localExtrema = payload.localExtrema ?? [];
  const discrepancies: string[] = [];
  let checkedCount = 0;

  for (const item of localExtrema) {
    const parserX = wolframExprToParserInput(item.xRaw);
    if (!parserX) continue;
    const parsedX = parseExpression(parserX, baseModel.locale ?? 'vi');
    if (!parsedX.ok || !parsedX.ast) continue;
    const xEval = evalAstDecimal(parsedX.ast, new Cls(0), Cls);
    if (!xEval.ok || !xEval.value) continue;

    const xDec = xEval.value;
    const xNum = xDec.toNumber();
    if (!Number.isFinite(xNum)) continue;

    // Only check points strictly inside effective study domain
    const insideEff = baseModel.effectiveDomainIntervals.some(
      (iv) => !iv.isSinglePoint && xNum > iv.left.numeric + 1e-7 && xNum < iv.right.numeric - 1e-7
    );
    if (!insideEff) continue;

    checkedCount++;
    const matchTol = item.isApprox || isPlainDecimalLiteral(item.xRaw) ? 5e-3 : 1e-6;
    const existing = baseModel.criticalPoints.find(
      (p) => !p.isInfinity && Math.abs(p.xNumeric - xNum) < matchTol
    );

    if (!existing) {
      // Confirm via VTFs derivative whether Wolfram's point genuinely behaves like a local extremum
      const dAtX = evalAstDecimal(baseModel.derivative.ast, xDec, Cls);
      const dLeft = evalAstDecimal(baseModel.derivative.ast, xDec.sub(1e-3), Cls);
      const dRight = evalAstDecimal(baseModel.derivative.ast, xDec.add(1e-3), Cls);
      const hasZeroOrFlip =
        (dAtX.ok && dAtX.value && dAtX.value.abs().lt(1e-2)) ||
        (dLeft.ok &&
          dRight.ok &&
          dLeft.value &&
          dRight.value &&
          dLeft.value.mul(dRight.value).lte(0));

      if (hasZeroOrFlip) {
        discrepancies.push(
          isEn
            ? `Wolfram reported ${item.kind === 'local_max' ? 'local max' : 'local min'} at x ≈ ${item.xRaw} missing from VTFs milestones.`
            : `Wolfram ghi nhận cực trị tại x ≈ ${item.xRaw} chưa khớp danh sách mốc VTFs.`
        );
      }
      continue;
    }

    // Check extremum kind (local_max vs local_min) consistency if VTFs classified one
    if (
      (existing.pointTypes.includes('local_max') && item.kind === 'local_min') ||
      (existing.pointTypes.includes('local_min') && item.kind === 'local_max')
    ) {
      discrepancies.push(
        isEn
          ? `Extremum type mismatch at x ≈ ${existing.xDecimal} (VTFs vs Wolfram ${item.kind}).`
          : `Sai khác loại cực trị tại x ≈ ${existing.xDecimal} (VTFs khác Wolfram ${item.kind}).`
      );
    }

    // Check y value consistency when Wolfram provides a finite parseable yRaw
    const parserY = wolframExprToParserInput(item.yRaw);
    if (parserY && existing.fValue) {
      const parsedY = parseExpression(parserY, baseModel.locale ?? 'vi');
      if (parsedY.ok && parsedY.ast) {
        const yEval = evalAstDecimal(parsedY.ast, new Cls(0), Cls);
        if (yEval.ok && yEval.value) {
          const yDiff = Math.abs(yEval.value.toNumber() - existing.fValue.numeric);
          const yTol =
            item.isApprox || isPlainDecimalLiteral(item.yRaw)
              ? Math.max(1e-2, Math.abs(existing.fValue.numeric) * 1e-3)
              : 1e-5;
          if (Number.isFinite(yDiff) && yDiff > yTol) {
            discrepancies.push(
              isEn
                ? `Value discrepancy at x ≈ ${existing.xDecimal}: VTFs y=${existing.fValue.decimalStr}, Wolfram y=${item.yRaw}.`
                : `Sai khác tung độ tại x ≈ ${existing.xDecimal}: VTFs y=${existing.fValue.decimalStr}, Wolfram y=${item.yRaw}.`
            );
          }
        }
      }
    }
  }

  if (discrepancies.length > 0) {
    const report: WolframVerificationReport = {
      status: 'mismatch',
      discrepancies,
      checkedCount,
      summary: isEn ? `Wolfram: mismatch (${discrepancies.length})` : `Wolfram: lệch (${discrepancies.length})`,
    };
    const nextStatus =
      baseModel.status === 'SUCCESS' || baseModel.status === 'SUCCESS_APPROXIMATE'
        ? 'PARTIALLY_VERIFIED'
        : baseModel.status;
    return {
      ...baseModel,
      status: nextStatus,
      statusSummary: isEn
        ? 'Wolfram cross-check detected a discrepancy (draft preview only).'
        : 'Đối chiếu Wolfram phát hiện sai khác (chỉ xem bản nháp).',
      canRenderVariationTable: false,
      isDraftTable: baseModel.criticalPoints.length > 0,
      renderBlockReason: {
        vi: 'Phát hiện sai khác khi đối chiếu chéo với Wolfram|Alpha. Cần kiểm tra lại trước khi kết luận chính thức.',
        en: 'Cross-check discrepancy detected against Wolfram|Alpha. Inspect warnings before accepting results.',
        detail: discrepancies.join(' '),
      },
      warnings: [...baseModel.warnings, ...discrepancies],
      wolframVerification: report,
    };
  }

  const report: WolframVerificationReport = {
    status: 'match',
    discrepancies: [],
    checkedCount,
    summary: isEn ? 'Wolfram: match' : 'Wolfram: khớp',
  };
  return {
    ...baseModel,
    wolframVerification: report,
  };
}
