import { parseExpression } from '../../../engine/m1_parser';
import {
  ASTNode,
  DomainInterval,
  MathematicalDataModel,
  PointClassificationType,
} from '../../../engine/types';
import { compileEngineAstFloat64 } from './expression';
import { BigDValue, evalEngineAstDecimal } from './highPrecision';

export interface FrozenDomainSpan {
  readonly left: number;
  readonly right: number;
  readonly leftInclusive: boolean;
  readonly rightInclusive: boolean;
  readonly isSinglePoint: boolean;
}

export interface FrozenGraphAsymptote {
  readonly type: 'vertical' | 'horizontal' | 'oblique' | 'curvilinear';
  readonly side: 'left' | 'right' | 'both';
  readonly equationUnicode: string;
  readonly xConst?: number;
  readonly evalY?: (x: number) => number;
}

export type GraphMarkerKind =
  | 'local_max'
  | 'local_min'
  | 'x_intercept'
  | 'y_intercept'
  | 'removable_hole'
  | 'inflection_numeric'
  | 'endpoint_closed'
  | 'endpoint_open';

export interface FrozenGraphMarker {
  readonly id: string;
  readonly kind: GraphMarkerKind;
  readonly x: number;
  readonly y: number;
  readonly xDecimal?: string;
  readonly yDecimal?: string;
  readonly label: string;
  readonly detail: string;
}

export interface FrozenGraphModel {
  readonly canPlot: boolean;
  readonly formulaUnicode: string;
  readonly formulaLatex: string;
  readonly studyRangeLabel: string;
  readonly isPeriodic: boolean;
  readonly periodNumeric?: number;
  readonly domainSpans: readonly FrozenDomainSpan[];
  readonly evalY: ((x: number) => number) | null;
  readonly evalYDecimal: ((x: BigDValue) => BigDValue | null) | null;
  readonly asymptotes: readonly FrozenGraphAsymptote[];
  readonly markers: readonly FrozenGraphMarker[];
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        deepFreeze(val);
      }
    }
  }
  return obj;
}

function isInDomainSpans(x: number, spans: readonly FrozenDomainSpan[]): boolean {
  for (const s of spans) {
    if (s.isSinglePoint) {
      if (Math.abs(x - s.left) <= 1e-11) return true;
      continue;
    }
    const okL = s.leftInclusive ? x >= s.left - 1e-12 : x > s.left + 1e-12;
    const okR = s.rightInclusive ? x <= s.right + 1e-12 : x < s.right - 1e-12;
    if (okL && okR) return true;
  }
  return false;
}

function parseAsymptoteEvaluator(equationRaw: string, isVertical: boolean): { xConst?: number; evalY?: (x: number) => number } {
  const rhs = equationRaw.replace(/^\s*[xy]\s*=\s*/i, '').trim();
  const parsed = parseExpression(rhs, 'en');
  if (!parsed.ok || !parsed.ast) return {};
  const fn = compileEngineAstFloat64(parsed.ast);
  if (isVertical) {
    const xConst = fn(0);
    return Number.isFinite(xConst) ? { xConst } : {};
  }
  return { evalY: fn };
}

function detectNumericInflections(
  secondAst: ASTNode | null | undefined,
  evalF: (x: number) => number,
  spans: readonly FrozenDomainSpan[],
  existingXs: number[]
): FrozenGraphMarker[] {
  if (!secondAst) return [];
  const evalF2 = compileEngineAstFloat64(secondAst);
  const out: FrozenGraphMarker[] = [];

  for (const sp of spans) {
    if (sp.isSinglePoint) continue;
    const lo = Number.isFinite(sp.left) ? sp.left + 1e-3 : -24;
    const hi = Number.isFinite(sp.right) ? sp.right - 1e-3 : 24;
    if (!(hi > lo)) continue;
    const steps = Math.min(260, Math.max(40, Math.round((hi - lo) * 8)));
    const dx = (hi - lo) / steps;
    let prevX = lo;
    let prevV = evalF2(prevX);

    for (let i = 1; i <= steps && out.length < 12; i++) {
      const x = lo + i * dx;
      const v = evalF2(x);
      if (Number.isFinite(prevV) && Number.isFinite(v) && prevV * v < 0) {
        let a = prevX;
        let b = x;
        let va = prevV;
        for (let it = 0; it < 32; it++) {
          const mid = 0.5 * (a + b);
          const vm = evalF2(mid);
          if (!Number.isFinite(vm)) break;
          if (va * vm <= 0) b = mid;
          else { a = mid; va = vm; }
        }
        const rx = 0.5 * (a + b);
        const ry = evalF(rx);
        if (
          Number.isFinite(ry) &&
          existingXs.every((ex) => Math.abs(ex - rx) > 1e-3) &&
          out.every((m) => Math.abs(m.x - rx) > 1e-3)
        ) {
          out.push({
            id: `inflect_${out.length}`,
            kind: 'inflection_numeric',
            x: rx,
            y: ry,
            label: `I(${Number(rx.toFixed(2))}, ${Number(ry.toFixed(2))})`,
            detail: `Approx. inflection f''(${rx.toFixed(4)}) ≈ 0`,
          });
        }
      }
      prevX = x;
      prevV = v;
    }
  }
  return out;
}

function classifyPointMarker(types: PointClassificationType[]): GraphMarkerKind | null {
  if (types.includes('local_max')) return 'local_max';
  if (types.includes('local_min')) return 'local_min';
  if (types.includes('discontinuity_removable')) return 'removable_hole';
  if (types.includes('inflection')) return 'inflection_numeric';
  return null;
}

/**
 * Unidirectional read-only adapter: the ONLY module in src/features/graphing
 * allowed to inspect MathematicalDataModel. Returns a deeply frozen snapshot.
 */
export function adaptVariationModelForGraph(model: MathematicalDataModel): FrozenGraphModel {
  const spans: FrozenDomainSpan[] = model.effectiveDomainIntervals.map((iv: DomainInterval) => ({
    left: iv.left.numeric,
    right: iv.right.numeric,
    leftInclusive: iv.left.inclusive,
    rightInclusive: iv.right.inclusive,
    isSinglePoint: Boolean(iv.isSinglePoint),
  }));

  const rawEval = model.ast ? compileEngineAstFloat64(model.ast) : null;
  const evalY =
    rawEval && spans.length > 0
      ? (x: number) => (isInDomainSpans(x, spans) ? rawEval(x) : NaN)
      : rawEval;
  const astForDec = model.ast ?? null;
  const evalYDecimal =
    astForDec && spans.length > 0
      ? (x: BigDValue) => (isInDomainSpans(x.toNumber(), spans) ? evalEngineAstDecimal(astForDec, x) : null)
      : astForDec
        ? (x: BigDValue) => evalEngineAstDecimal(astForDec, x)
        : null;

  const asymptotes: FrozenGraphAsymptote[] = model.asymptotes.map((a) => {
    const parsed = parseAsymptoteEvaluator(a.equationRaw, a.type === 'vertical');
    return {
      type: a.type,
      side: a.side ?? 'both',
      equationUnicode: a.equationUnicode,
      ...parsed,
    };
  });

  const markers: FrozenGraphMarker[] = [];
  const usedCoords: Array<{ x: number; y: number }> = [];
  const pushUniqueMarker = (m: FrozenGraphMarker) => {
    if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) return;
    if (usedCoords.some((c) => Math.abs(c.x - m.x) < 1e-5 && Math.abs(c.y - m.y) < 1e-5)) return;
    usedCoords.push({ x: m.x, y: m.y });
    markers.push(m);
  };

  for (const pt of model.criticalPoints) {
    if (pt.isInfinity || !Number.isFinite(pt.xNumeric)) continue;
    const kind = classifyPointMarker(pt.pointTypes);
    if (kind === 'removable_hole') {
      const yHole =
        pt.leftLimit?.kind === 'finite' && typeof pt.leftLimit.numeric === 'number'
          ? pt.leftLimit.numeric
          : pt.rightLimit?.kind === 'finite' && typeof pt.rightLimit.numeric === 'number'
            ? pt.rightLimit.numeric
            : NaN;
      if (Number.isFinite(yHole)) {
        pushUniqueMarker({
          id: `hole_${pt.id}`,
          kind: 'removable_hole',
          x: pt.xNumeric,
          y: yHole,
          xDecimal: pt.xDecimal,
          yDecimal: pt.leftLimit?.kind === 'finite' ? pt.leftLimit.decimalStr : pt.rightLimit?.kind === 'finite' ? pt.rightLimit.decimalStr : undefined,
          label: `(${pt.alias ?? pt.xDecimal})`,
          detail: `${pt.xExact?.unicode ?? pt.xDecimal}`,
        });
      }
      continue;
    }

    if (kind && pt.fExists && pt.fValue && Number.isFinite(pt.fValue.numeric)) {
      const xTxt = pt.alias ?? pt.xExact?.unicode ?? pt.xDecimal;
      const yTxt = pt.yAlias ?? pt.fValue.exact?.unicode ?? pt.fValue.decimalStr;
      pushUniqueMarker({
        id: `crit_${pt.id}`,
        kind,
        x: pt.xNumeric,
        y: pt.fValue.numeric,
        xDecimal: pt.xDecimal,
        yDecimal: pt.fValue.decimalStr,
        label: `(${xTxt}; ${yTxt})`,
        detail: `x = ${pt.xExact?.unicode ?? pt.xDecimal}, y = ${pt.fValue.exact?.unicode ?? pt.fValue.decimalStr}`,
      });
    } else if (pt.pointTypes.includes('study_boundary') && !pt.pointTypes.includes('discontinuity_vertical_asymptote')) {
      const yVal = pt.fExists && pt.fValue
        ? pt.fValue.numeric
        : pt.leftLimit?.kind === 'finite' && typeof pt.leftLimit.numeric === 'number'
          ? pt.leftLimit.numeric
          : pt.rightLimit?.kind === 'finite' && typeof pt.rightLimit.numeric === 'number'
            ? pt.rightLimit.numeric
            : NaN;
      const yDecStr = pt.fExists && pt.fValue
        ? pt.fValue.decimalStr
        : pt.leftLimit?.kind === 'finite'
          ? pt.leftLimit.decimalStr
          : pt.rightLimit?.kind === 'finite'
            ? pt.rightLimit.decimalStr
            : undefined;
      if (Number.isFinite(yVal)) {
        pushUniqueMarker({
          id: `bnd_${pt.id}`,
          kind: pt.fExists ? 'endpoint_closed' : 'endpoint_open',
          x: pt.xNumeric,
          y: yVal,
          xDecimal: pt.xDecimal,
          yDecimal: yDecStr,
          label: `(${pt.xExact?.unicode ?? pt.xDecimal})`,
          detail: `Boundary x = ${pt.xExact?.unicode ?? pt.xDecimal}`,
        });
      }
    }
  }

  // x-intercepts from functionZeroSolution
  if (evalY && model.functionZeroSolution?.roots) {
    for (const r of model.functionZeroSolution.roots) {
      if (!Number.isFinite(r.xNumeric)) continue;
      pushUniqueMarker({
        id: `root_${r.id}`,
        kind: 'x_intercept',
        x: r.xNumeric,
        y: 0,
        xDecimal: r.xDecimal,
        yDecimal: '0',
        label: r.xExact?.unicode ?? r.xDecimal,
        detail: `f(x) = 0 at x = ${r.xExact?.unicode ?? r.xDecimal}`,
      });
    }
  }

  // y-intercept (0, f(0))
  if (evalY && isInDomainSpans(0, spans)) {
    const y0 = evalY(0);
    if (Number.isFinite(y0)) {
      pushUniqueMarker({
        id: 'y_intercept_0',
        kind: 'y_intercept',
        x: 0,
        y: y0,
        xDecimal: '0',
        label: `(0; ${Number(y0.toFixed(3))})`,
        detail: `f(0) = ${Number(y0.toFixed(6))}`,
      });
    }
  }

  // Numerical inflection points (clearly tagged as numeric)
  if (evalY && model.secondDerivative?.ast) {
    const inflects = detectNumericInflections(
      model.secondDerivative.ast,
      evalY,
      spans,
      markers.map((m) => m.x)
    );
    for (const inf of inflects) pushUniqueMarker(inf);
  }

  return deepFreeze<FrozenGraphModel>({
    canPlot: Boolean(model.supported && model.ast && evalY),
    formulaUnicode: model.unicodeFormula || model.originalInput,
    formulaLatex: model.latexFormula || model.originalInput,
    studyRangeLabel: model.effectiveRangeLabel,
    isPeriodic: model.periodicity.isPeriodic,
    periodNumeric: model.periodicity.periodNumeric,
    domainSpans: spans,
    evalY,
    evalYDecimal,
    asymptotes,
    markers,
  });
}
