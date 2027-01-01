import Decimal from 'decimal.js';
import { classifyDisplayComplexity } from './display_complexity_filter';
import {
  buildAliasMathBox,
  buildLatexMathBox,
  buildPlainTextMathBox,
  escapeXml,
  LayoutBox,
  MATH_SERIF_FONT,
  renderAnchoredMathBox,
} from './svg_math_typesetter';
import { ExactNumberFormat, MathematicalDataModel, SignInterval, SpecialPoint, VTFsLocale } from './types';

export type SvgThemeMode = 'dark' | 'light';
export type TableDomainDisplayMode = 'split' | 'hatched';

export interface SubTableSvgLayout {
  subTableIndex: number;
  startGridX: number;
  gridLeftX: number;
  gridRightX: number;
  tableRightX: number;
  yRowX0: number;
  rowXH: number;
  yRowFp0: number;
  rowFpH: number;
  yRowF0: number;
  rowFH: number;
  yRowFEnd: number;
  yFTop: number;
  yFMid: number;
  yFBot: number;
  colX: number[];
  pointIds: string[];
  leftLevelY: number[];
  rightLevelY: number[];
}

export interface SvgRenderOutput {
  svgString: string;
  width: number;
  height: number;
  subTableCount: number;
  layouts: SubTableSvgLayout[];
}

interface SubTableData {
  title?: string;
  points: SpecialPoint[];
  intervals: SignInterval[];
}

const FONT_SIZE_X = 16;
const FONT_SIZE_FX = 16;
const FONT_SIZE_LIMIT = 15.5;
const FONT_SIZE_SHIFT = 11.5;
const MAX_APPROX_TEXT_PX = 128;
const MAX_SIDE_LIMIT_TEXT_PX = 108;
const CELL_SIDE_PAD_PX = 14;
const BOX_PAD_X = 8;
const MIN_ARROW_CLEAR_PX = 52;
const MIN_INTERVAL_SPAN_PX = 122;

/**
 * Formats alias symbols like x₁, y₁, y₂ with true italic base + lowered serif subscript
 * matching textbook LaTeX math typesetting.
 */

/**
 * Accurate pixel width estimator calibrated for 'IBM Plex Mono' (weight 600)
 * plus fallback Unicode mathematical glyphs.
 */
export function estimateTextWidth(text: string, fontSize = 14): number {
  let w = 0;
  for (const ch of text) {
    if (ch === ' ') w += fontSize * 0.56;
    else if ('₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹'.includes(ch)) w += fontSize * 0.56;
    else if ('∞π√∄…∈ℤmMwW'.includes(ch)) w += fontSize * 0.88;
    else if ('−·≈±'.includes(ch)) w += fontSize * 0.62;
    else w += fontSize * 0.605;
  }
  return Math.max(16, w);
}

interface FittedCellText {
  text: string;
  fullText: string;
  wasTruncated: boolean;
  isAlias: boolean;
  pixelWidth: number;
  box: LayoutBox;
}

function fitApproxDecimalToBudget(
  decimalStr: string | undefined,
  numericVal: number | undefined,
  fallbackRaw: string,
  maxPx: number,
  fontSize: number,
  prefixApprox: boolean
): FittedCellText {
  let dec: Decimal | null = null;
  if (decimalStr && /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(decimalStr.trim())) {
    try {
      const parsed = new Decimal(decimalStr.trim());
      if (parsed.isFinite()) dec = parsed;
    } catch {
      dec = null;
    }
  }
  if (!dec && typeof numericVal === 'number' && Number.isFinite(numericVal)) {
    dec = new Decimal(numericVal);
  }

  const prefix = prefixApprox ? '≈ ' : '';
  const fmt = (s: string): string => `${prefix}${s.replace(/-/g, '−')}`;
  const trimZero = (s: string): string =>
    s.includes('.') && !s.includes('e') && !s.includes('E') ? s.replace(/\.?0+$/, '') : s;

  if (dec) {
    for (const sig of [6, 5, 4, 3]) {
      const cand = fmt(trimZero(dec.toSignificantDigits(sig).toString()));
      const box = buildPlainTextMathBox(cand, fontSize, '500');
      if (box.width <= maxPx) {
        return {
          text: cand,
          fullText: fallbackRaw,
          wasTruncated: true,
          isAlias: false,
          pixelWidth: box.width,
          box,
        };
      }
    }
    for (const expDigits of [4, 3, 2, 1]) {
      const cand = fmt(dec.toExponential(expDigits));
      const box = buildPlainTextMathBox(cand, fontSize, '500');
      if (box.width <= maxPx) {
        return {
          text: cand,
          fullText: fallbackRaw,
          wasTruncated: true,
          isAlias: false,
          pixelWidth: box.width,
          box,
        };
      }
    }
  }

  let trimmed = fallbackRaw;
  while (trimmed.length > 2 && estimateTextWidth(`${prefix}${trimmed}…`, fontSize) > maxPx) {
    trimmed = trimmed.slice(0, -1);
  }
  const finalStr = `${prefix}${trimmed}…`;
  const box = buildPlainTextMathBox(finalStr, fontSize, '500');
  return {
    text: finalStr,
    fullText: fallbackRaw,
    wasTruncated: true,
    isAlias: false,
    pixelWidth: box.width,
    box,
  };
}

function buildCellFromExactOrDecimal(
  exact: ExactNumberFormat | undefined,
  decimalStr: string | undefined,
  numericVal: number | undefined,
  isCardanoNumerical: boolean,
  fontSize: number,
  maxApproxPx: number
): FittedCellText {
  const decision = classifyDisplayComplexity(exact, isCardanoNumerical);
  if (decision === 'exact' && exact) {
    const box = buildLatexMathBox(exact.latex, fontSize);
    return {
      text: exact.unicode,
      fullText: exact.unicode,
      wasTruncated: false,
      isAlias: false,
      pixelWidth: box.width,
      box,
    };
  }

  // Group 2 fallback: concise `≈ <value>` with full high-precision decimal/exact in tooltip
  const rawFull = exact?.unicode ?? decimalStr ?? '?';
  const rawExactClean = rawFull.replace(/-/g, '−');
  if (rawExactClean !== '?' && !exact) {
    const plainBox = buildPlainTextMathBox(rawExactClean, fontSize, '500');
    if (plainBox.width <= maxApproxPx) {
      return {
        text: rawExactClean,
        fullText: rawExactClean,
        wasTruncated: false,
        isAlias: false,
        pixelWidth: plainBox.width,
        box: plainBox,
      };
    }
  }

  return fitApproxDecimalToBudget(decimalStr, numericVal, rawFull, maxApproxPx, fontSize, true);
}

function getCompactPointXLabel(pt: SpecialPoint): FittedCellText {
  if (pt.isInfinity === 'neg') {
    const box = buildPlainTextMathBox('−∞', FONT_SIZE_X, '400');
    return { text: '−∞', fullText: '−∞', wasTruncated: false, isAlias: false, pixelWidth: box.width, box };
  }
  if (pt.isInfinity === 'pos') {
    const box = buildPlainTextMathBox('+∞', FONT_SIZE_X, '400');
    return { text: '+∞', fullText: '+∞', wasTruncated: false, isAlias: false, pixelWidth: box.width, box };
  }
  if (pt.alias) {
    const box = buildAliasMathBox(pt.alias, FONT_SIZE_X);
    return { text: pt.alias, fullText: pt.xDecimal, wasTruncated: false, isAlias: true, pixelWidth: box.width, box };
  }
  return buildCellFromExactOrDecimal(
    pt.xExact,
    pt.xDecFull ?? pt.xDecimal,
    pt.xNumeric,
    Boolean(pt.isCardanoNumerical),
    FONT_SIZE_X,
    MAX_APPROX_TEXT_PX
  );
}

function getCompactValueLabel(pt: SpecialPoint): FittedCellText {
  if (pt.yAlias) {
    const full = pt.fValue?.exact?.unicode ?? pt.fValue?.decimalStr ?? pt.yAlias;
    const box = buildAliasMathBox(pt.yAlias, FONT_SIZE_FX);
    return { text: pt.yAlias, fullText: full, wasTruncated: false, isAlias: true, pixelWidth: box.width, box };
  }
  if (pt.fValue) {
    return buildCellFromExactOrDecimal(
      pt.fValue.exact,
      pt.fValue.decimalStr,
      pt.fValue.numeric,
      Boolean(pt.isCardanoNumerical),
      FONT_SIZE_FX,
      MAX_APPROX_TEXT_PX
    );
  }
  const qBox = buildPlainTextMathBox('?', FONT_SIZE_FX, '500');
  return { text: '?', fullText: '?', wasTruncated: false, isAlias: false, pixelWidth: qBox.width, box: qBox };
}

function getLimitLabel(
  pt: SpecialPoint,
  side: 'left' | 'right',
  maxPx = MAX_SIDE_LIMIT_TEXT_PX,
  fontSize = FONT_SIZE_LIMIT
): FittedCellText & { isInf: boolean } {
  const lim = side === 'left' ? pt.leftLimit : pt.rightLimit;
  if (!lim) {
    const emptyBox = buildPlainTextMathBox('', fontSize, '500');
    return { text: '', fullText: '', wasTruncated: false, isAlias: false, isInf: false, pixelWidth: 0, box: emptyBox };
  }
  if (side === 'left' && pt.yLeftAlias) {
    const box = buildAliasMathBox(pt.yLeftAlias, fontSize);
    return {
      text: pt.yLeftAlias,
      fullText: lim.displayUnicode,
      wasTruncated: false,
      isAlias: true,
      isInf: false,
      pixelWidth: box.width,
      box,
    };
  }
  if (side === 'right' && pt.yRightAlias) {
    const box = buildAliasMathBox(pt.yRightAlias, fontSize);
    return {
      text: pt.yRightAlias,
      fullText: lim.displayUnicode,
      wasTruncated: false,
      isAlias: true,
      isInf: false,
      pixelWidth: box.width,
      box,
    };
  }
  const isInf = lim.kind === 'pos_inf' || lim.kind === 'neg_inf';
  if (isInf || lim.kind === 'dne' || lim.kind === 'uncertain') {
    const box = buildPlainTextMathBox(lim.displayUnicode, fontSize, isInf ? '500' : '500');
    return {
      text: lim.displayUnicode,
      fullText: lim.displayUnicode,
      wasTruncated: false,
      isAlias: false,
      isInf,
      pixelWidth: box.width,
      box,
    };
  }
  const fitted = buildCellFromExactOrDecimal(
    lim.exact,
    lim.decimalStr,
    lim.numeric,
    false,
    fontSize,
    maxPx
  );
  return { ...fitted, isInf: false };
}

function formatPeriodShiftLabel(model: MathematicalDataModel): string {
  let label = '(+ k2π)';
  const per = model.periodicity.periodExact?.unicode;
  if (per) {
    label = per === 'π' || per === '2π' || /^\d+π$/.test(per) || per.startsWith('π/')
      ? `(+ k${per})`
      : `(+ k·${per})`;
  } else if (model.periodicity.periodNumeric && Number.isFinite(model.periodicity.periodNumeric)) {
    label = `(+ k·${Number(model.periodicity.periodNumeric.toFixed(3))})`;
  }
  if (estimateTextWidth(label, FONT_SIZE_SHIFT) > MAX_APPROX_TEXT_PX && model.periodicity.periodNumeric) {
    label = `(+ k·${Number(model.periodicity.periodNumeric.toPrecision(5))})`;
  }
  return label;
}

/**
 * Ray-Box exit distance from center (cx, cy) along unit vector (ux, uy)
 */
function rayBoxExitDist(ux: number, uy: number, hw: number, hh: number): number {
  const tx = Math.abs(ux) > 1e-9 ? hw / Math.abs(ux) : 1e9;
  const ty = Math.abs(uy) > 1e-9 ? hh / Math.abs(uy) : 1e9;
  return Math.min(tx, ty);
}

/**
 * Splits a MathematicalDataModel into connected domain components (Style 2: Split Tables)
 * or enriches with outer ±∞ undefined rays (Style 1: Unified Hatched Table).
 */
function buildSubTables(
  model: MathematicalDataModel,
  domainMode: TableDomainDisplayMode,
  locale: VTFsLocale = model.locale ?? 'vi'
): SubTableData[] {
  const pts = model.criticalPoints;
  const ivs = model.intervals;

  if (pts.length === 0) return [];

  if (domainMode === 'hatched') {
    let hPts = pts.slice();
    let hIvs = ivs.slice();

    // When studying full real line ℝ and natural domain stops at finite boundary,
    // extend with hatched (-∞, a) or (b, +∞) so undefined areas are visibly slashed!
    if (model.studyRange.mode === 'auto_real' && !model.periodicity.isPeriodic) {
      const first = hPts[0];
      if (first && !first.isInfinity) {
        const negInfPt: SpecialPoint = {
          id: 'hatch_neg_inf',
          xNumeric: -Infinity,
          xDecimal: '-∞',
          xConfidence: 'EXACT',
          isInfinity: 'neg',
          inDomain: false,
          fExists: false,
          fPrimeExists: false,
          pointTypes: ['endpoint_minus_inf'],
          methodUsed: locale === 'en' ? 'Undefined domain extension' : 'Mở rộng miền không xác định',
          notes: [],
        };
        hPts = [negInfPt, ...hPts];
        hIvs = [
          {
            id: 'hatch_left_iv',
            leftPointId: negInfPt.id,
            rightPointId: first.id,
            leftNumeric: -Infinity,
            rightNumeric: first.xNumeric,
            inDomain: false,
            sign: 'undefined',
            monotonicity: 'undefined',
            certifiedByInterval: true,
            certificationNote: locale === 'en' ? 'Outside domain' : 'Ngoài miền xác định',
          },
          ...hIvs,
        ];
      }

      const last = hPts[hPts.length - 1];
      if (last && !last.isInfinity) {
        const posInfPt: SpecialPoint = {
          id: 'hatch_pos_inf',
          xNumeric: Infinity,
          xDecimal: '+∞',
          xConfidence: 'EXACT',
          isInfinity: 'pos',
          inDomain: false,
          fExists: false,
          fPrimeExists: false,
          pointTypes: ['endpoint_plus_inf'],
          methodUsed: locale === 'en' ? 'Undefined domain extension' : 'Mở rộng miền không xác định',
          notes: [],
        };
        hPts = [...hPts, posInfPt];
        hIvs = [
          ...hIvs,
          {
            id: 'hatch_right_iv',
            leftPointId: last.id,
            rightPointId: posInfPt.id,
            leftNumeric: last.xNumeric,
            rightNumeric: Infinity,
            inDomain: false,
            sign: 'undefined',
            monotonicity: 'undefined',
            certifiedByInterval: true,
            certificationNote: locale === 'en' ? 'Outside domain' : 'Ngoài miền xác định',
          },
        ];
      }
    }

    return [{ points: hPts, intervals: hIvs }];
  }

  // Style 2: Split connected domain components (omit undefined regions completely!)
  if (ivs.length === 0) {
    return [{ points: pts, intervals: [] }];
  }

  const components: SubTableData[] = [];
  let curPts: SpecialPoint[] = [pts[0]];
  let curIvs: SignInterval[] = [];

  for (let i = 0; i < ivs.length; i++) {
    const iv = ivs[i];
    if (iv.inDomain) {
      curIvs.push(iv);
      curPts.push(pts[i + 1]);
    } else {
      if (curIvs.length > 0 || (curPts.length === 1 && curPts[0].inDomain)) {
        components.push({ points: curPts, intervals: curIvs });
      }
      curPts = [pts[i + 1]];
      curIvs = [];
    }
  }
  if (curIvs.length > 0 || (curPts.length === 1 && curPts[0].inDomain)) {
    components.push({ points: curPts, intervals: curIvs });
  }

  // Label components if split into 2+ tables
  if (components.length > 1) {
    components.forEach((comp, idx) => {
      const first = comp.points[0];
      const last = comp.points[comp.points.length - 1];
      const lStr = getCompactPointXLabel(first).text;
      const rStr = getCompactPointXLabel(last).text;
      const lB = first.inDomain ? '[' : locale === 'en' ? ']' : '(';
      const rB = last.inDomain ? ']' : locale === 'en' ? '[' : ')';
      const sep = locale === 'en' ? ', ' : '; ';
      comp.title =
        locale === 'en'
          ? `Domain ${idx + 1}: ${lB}${lStr}${sep}${rStr}${rB}`
          : `Miền ${idx + 1}: ${lB}${lStr}${sep}${rStr}${rB}`;
    });
  }

  return components.length > 0 ? components : [{ points: pts, intervals: ivs }];
}

/**
 * M13 Pure SVG Vector Renderer.
 * Zero mathematical evaluation — consumes strictly MathematicalDataModel.
 */
export function renderVariationTableSvg(
  model: MathematicalDataModel,
  theme: SvgThemeMode = 'dark',
  domainMode: TableDomainDisplayMode = 'split',
  locale: VTFsLocale = model.locale ?? 'vi'
): SvgRenderOutput {
  const palette =
    theme === 'dark'
      ? {
          bg: '#0E1013',
          headerBg: '#16191F',
          border: '#525965',
          subBorder: 'rgba(255,255,255,0.14)',
          textPrimary: '#F2F4F7',
          textSecondary: '#9BA3B0',
          signPos: '#57C48B',
          signNeg: '#E27D84',
          signZero: '#F2F4F7',
          arrow: '#57C48B',
          aliasText: '#E2AE61',
          infText: '#DFE4EC',
          asymptoteBar: '#B8C0CC',
          slashStroke: '#57C48B',
          slashBg: 'rgba(87, 196, 139, 0.08)',
          nonDiffBar: '#E2AE61',
        }
      : {
          bg: '#ffffff',
          headerBg: '#f8fafc',
          border: '#334155',
          subBorder: '#cbd5e1',
          textPrimary: '#0f172a',
          textSecondary: '#475569',
          signPos: '#059669',
          signNeg: '#dc2626',
          signZero: '#0f172a',
          arrow: '#0284c7',
          aliasText: '#b45309',
          infText: '#0f172a',
          asymptoteBar: '#334155',
          slashStroke: '#16a34a',
          slashBg: 'rgba(22, 163, 74, 0.05)',
          nonDiffBar: '#d97706',
        };

  // Periodic-on-R display mode: ONLY when user explicitly chose full R (`auto_real`)
  // and function is periodic. When bounded [a*pi/b, c*pi/d], omit `...` & `(+ kT)` from table!
  const isPeriodicFullReal =
    model.studyRange.mode === 'auto_real' &&
    model.periodicity.isPeriodic &&
    Boolean(model.periodicity.periodNumeric);
  const periodShiftSuffix = isPeriodicFullReal ? formatPeriodShiftLabel(model) : '';

  const subTables = buildSubTables(model, domainMode, locale);
  if (isPeriodicFullReal && subTables.length === 1 && !subTables[0].title) {
    const perUni =
      model.periodicity.periodExact?.unicode ??
      (model.periodicity.periodNumeric ? Number(model.periodicity.periodNumeric.toFixed(4)).toString() : '2π');
    subTables[0].title =
      locale === 'en'
        ? `Periodic over ℝ · T = ${perUni}  ${periodShiftSuffix}, k ∈ ℤ`
        : `Tuần hoàn trên ℝ · Chu kỳ T = ${perUni}  ${periodShiftSuffix}, k ∈ ℤ`;
  }

  const isDraft = !model.canRenderVariationTable && Boolean(model.isDraftTable);
  const draftBannerH = isDraft ? 28 : 0;

  const hasAnyTitle = subTables.some((s) => Boolean(s.title));
  const padX = 1;
  const padTop = isDraft || hasAnyTitle ? 8 : 1;
  const padBot = 1;
  const labelColW = 74;
  const ellipsisColW = isPeriodicFullReal ? 44 : 0;
  const baseRowXH = isPeriodicFullReal ? 58 : 48;
  const rowFpH = 48;
  const baseRowFH = 198;
  const titleBarH = 26;
  const gapBetweenTables = 20;

  // Measure each subtable first to determine overall SVG canvas width & height
  interface MeasuredCol {
    xLbl: FittedCellText;
    shiftW: number;
    leftHatched: boolean;
    rightHatched: boolean;
    centerVal?: FittedCellText & { isInf?: boolean };
    centerAnchor: 'middle' | 'start' | 'end';
    centerOffsetX: number;
    leftLim?: FittedCellText & { isInf: boolean };
    rightLim?: FittedCellText & { isInf: boolean };
    colHalfLeft: number;
    colHalfRight: number;
    boxLeftExtent: number;
    boxRightExtent: number;
  }

  interface MeasuredSubTable {
    sub: SubTableData;
    cols: MeasuredCol[];
    colX: number[];
    gridLeftX: number;
    gridRightX: number;
    tableRightX: number;
    leftLevelY: number[];
    rightLevelY: number[];
    offsetY: number;
    yRowX0: number;
    rowXH: number;
    yRowFp0: number;
    yRowF0: number;
    rowFH: number;
    yRowFEnd: number;
    yFTop: number;
    yFMid: number;
    yFBot: number;
    endMargin: number;
  }

  const measured: MeasuredSubTable[] = [];
  let maxTableRightX = 0;
  let runningY = padTop + draftBannerH;

  for (const sub of subTables) {
    const pts = sub.points;
    const ivs = sub.intervals;
    const headerOffset = sub.title ? titleBarH : 0;

    // First measure all column labels & values to determine exact dynamic row heights!
    const cols: MeasuredCol[] = [];
    let maxXAscent = 9;
    let maxXDescent = 9;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const leftIv = i > 0 ? ivs[i - 1] : undefined;
      const rightIv = i < ivs.length ? ivs[i] : undefined;
      const xLbl = getCompactPointXLabel(pt);
      maxXAscent = Math.max(maxXAscent, xLbl.box.ascent);
      maxXDescent = Math.max(maxXDescent, xLbl.box.descent);
      const shiftW = isPeriodicFullReal && !pt.isInfinity ? estimateTextWidth(periodShiftSuffix, FONT_SIZE_SHIFT) : 0;
      const xHalf = Math.max(xLbl.pixelWidth, shiftW) / 2 + CELL_SIDE_PAD_PX;

      let fLeftW = CELL_SIDE_PAD_PX;
      let fRightW = CELL_SIDE_PAD_PX;
      let boxLeftExtent = 0;
      let boxRightExtent = 0;
      const leftHatched = Boolean(leftIv && !leftIv.inDomain);
      const rightHatched = Boolean(rightIv && !rightIv.inDomain);

      let centerVal: (FittedCellText & { isInf?: boolean }) | undefined;
      let centerAnchor: 'middle' | 'start' | 'end' = 'middle';
      let centerOffsetX = 0;
      let leftLim: (FittedCellText & { isInf: boolean }) | undefined;
      let rightLim: (FittedCellText & { isInf: boolean }) | undefined;

      if (pt.inDomain && pt.fExists) {
        const val = getCompactValueLabel(pt);
        centerVal = val;
        const w = val.pixelWidth;
        if (leftHatched && !rightHatched) {
          centerAnchor = 'start';
          centerOffsetX = 10;
          fLeftW = CELL_SIDE_PAD_PX;
          fRightW = 10 + w + CELL_SIDE_PAD_PX + 4;
          boxLeftExtent = 0;
          boxRightExtent = 10 + w + BOX_PAD_X;
        } else if (rightHatched && !leftHatched) {
          centerAnchor = 'end';
          centerOffsetX = -10;
          fLeftW = 10 + w + CELL_SIDE_PAD_PX + 4;
          fRightW = CELL_SIDE_PAD_PX;
          boxLeftExtent = 10 + w + BOX_PAD_X;
          boxRightExtent = 0;
        } else {
          centerAnchor = 'middle';
          centerOffsetX = 0;
          const half = w / 2 + CELL_SIDE_PAD_PX;
          fLeftW = half;
          fRightW = half;
          boxLeftExtent = w / 2 + BOX_PAD_X;
          boxRightExtent = w / 2 + BOX_PAD_X;
        }
      } else if (pt.isInfinity === 'neg') {
        const lim = getLimitLabel(pt, 'right', MAX_APPROX_TEXT_PX, FONT_SIZE_FX);
        centerVal = lim;
        const w = lim.text ? lim.pixelWidth : 18;
        fRightW = w / 2 + CELL_SIDE_PAD_PX;
        fLeftW = fRightW;
        boxLeftExtent = w / 2 + BOX_PAD_X;
        boxRightExtent = w / 2 + BOX_PAD_X;
      } else if (pt.isInfinity === 'pos') {
        const lim = getLimitLabel(pt, 'left', MAX_APPROX_TEXT_PX, FONT_SIZE_FX);
        centerVal = lim;
        const w = lim.text ? lim.pixelWidth : 18;
        fLeftW = w / 2 + CELL_SIDE_PAD_PX;
        fRightW = fLeftW;
        boxLeftExtent = w / 2 + BOX_PAD_X;
        boxRightExtent = w / 2 + BOX_PAD_X;
      } else {
        const lLim = getLimitLabel(pt, 'left', MAX_SIDE_LIMIT_TEXT_PX, FONT_SIZE_LIMIT);
        const rLim = getLimitLabel(pt, 'right', MAX_SIDE_LIMIT_TEXT_PX, FONT_SIZE_LIMIT);
        leftLim = lLim;
        rightLim = rLim;
        const hasL = Boolean(lLim.text && leftIv?.inDomain);
        const hasR = Boolean(rLim.text && rightIv?.inDomain);
        fLeftW = hasL ? 10 + lLim.pixelWidth + CELL_SIDE_PAD_PX : 16;
        fRightW = hasR ? 10 + rLim.pixelWidth + CELL_SIDE_PAD_PX : 16;
        boxLeftExtent = hasL ? 10 + lLim.pixelWidth + 8 : 8;
        boxRightExtent = hasR ? 10 + rLim.pixelWidth + 8 : 8;
      }

      cols.push({
        xLbl,
        shiftW,
        leftHatched,
        rightHatched,
        centerVal,
        centerAnchor,
        centerOffsetX,
        leftLim,
        rightLim,
        colHalfLeft: Math.max(xHalf, fLeftW),
        colHalfRight: Math.max(xHalf, fRightW),
        boxLeftExtent,
        boxRightExtent,
      });
    }

    // Dynamic x-row height so stacked fractions like (9 - sqrt(93))/3 breathe comfortably
    const xRowNeeded = isPeriodicFullReal
      ? Math.ceil(maxXAscent + maxXDescent + 38)
      : Math.ceil(maxXAscent + maxXDescent + 18);
    const subRowXH = Math.max(baseRowXH, xRowNeeded);

    // Determine provisional vertical levels (top / mid / bottom) to compute dynamic f(x) row height
    const tmpLevels: Array<'top' | 'mid' | 'bot'> = [];
    const tmpRightLevels: Array<'top' | 'mid' | 'bot'> = [];
    let maxTopExtent = 20;
    let maxBotExtent = 20;

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const leftIv = i > 0 ? ivs[i - 1] : undefined;
      const rightIv = i < ivs.length ? ivs[i] : undefined;
      let lTag: 'top' | 'mid' | 'bot' = 'mid';
      let rTag: 'top' | 'mid' | 'bot' = 'mid';

      if (pt.isInfinity === 'neg') {
        const lim = pt.rightLimit;
        if (lim?.kind === 'pos_inf') rTag = 'top';
        else if (lim?.kind === 'neg_inf') rTag = 'bot';
        else if (rightIv?.inDomain && rightIv.monotonicity === 'increasing') rTag = 'bot';
        else if (rightIv?.inDomain && rightIv.monotonicity === 'decreasing') rTag = 'top';
        lTag = rTag;
      } else if (pt.isInfinity === 'pos') {
        const lim = pt.leftLimit;
        if (lim?.kind === 'pos_inf') lTag = 'top';
        else if (lim?.kind === 'neg_inf') lTag = 'bot';
        else if (leftIv?.inDomain && leftIv.monotonicity === 'increasing') lTag = 'top';
        else if (leftIv?.inDomain && leftIv.monotonicity === 'decreasing') lTag = 'bot';
        rTag = lTag;
      } else if (pt.inDomain && pt.fExists) {
        const lMono = leftIv?.inDomain ? leftIv.monotonicity : undefined;
        const rMono = rightIv?.inDomain ? rightIv.monotonicity : undefined;
        if (lMono === 'increasing' && rMono === 'decreasing') lTag = 'top';
        else if (lMono === 'decreasing' && rMono === 'increasing') lTag = 'bot';
        else if (!lMono && rMono === 'increasing') lTag = 'bot';
        else if (!lMono && rMono === 'decreasing') lTag = 'top';
        else if (lMono === 'increasing' && !rMono) lTag = 'top';
        else if (lMono === 'decreasing' && !rMono) lTag = 'bot';
        rTag = lTag;
      } else {
        const lLim = pt.leftLimit;
        const rLim = pt.rightLimit;
        if (lLim?.kind === 'pos_inf') lTag = 'top';
        else if (lLim?.kind === 'neg_inf') lTag = 'bot';
        else if (leftIv?.inDomain && leftIv.monotonicity === 'increasing') lTag = 'top';
        else if (leftIv?.inDomain && leftIv.monotonicity === 'decreasing') lTag = 'bot';

        if (rLim?.kind === 'pos_inf') rTag = 'top';
        else if (rLim?.kind === 'neg_inf') rTag = 'bot';
        else if (rightIv?.inDomain && rightIv.monotonicity === 'increasing') rTag = 'bot';
        else if (rightIv?.inDomain && rightIv.monotonicity === 'decreasing') rTag = 'top';
      }

      tmpLevels.push(lTag);
      tmpRightLevels.push(rTag);

      const mc = cols[i];
      const checkBox = (box: LayoutBox | undefined, tag: 'top' | 'mid' | 'bot') => {
        if (!box) return;
        const total = box.ascent + box.descent;
        if (tag === 'top') maxTopExtent = Math.max(maxTopExtent, total);
        if (tag === 'bot') maxBotExtent = Math.max(maxBotExtent, total);
      };
      if (mc.centerVal) checkBox(mc.centerVal.box, lTag);
      if (mc.leftLim && mc.leftLim.text && leftIv?.inDomain) checkBox(mc.leftLim.box, lTag);
      if (mc.rightLim && mc.rightLim.text && rightIv?.inDomain) checkBox(mc.rightLim.box, rTag);
    }

    const extraTop = Math.max(0, maxTopExtent - 20);
    const extraBot = Math.max(0, maxBotExtent - 20);
    const subRowFH = Math.max(baseRowFH, Math.ceil(baseRowFH + extraTop * 0.85 + extraBot * 0.85));

    const yRowX0 = runningY + headerOffset;
    const yRowFp0 = yRowX0 + subRowXH;
    const yRowF0 = yRowFp0 + rowFpH;
    const yRowFEnd = yRowF0 + subRowFH;

    const topPadClear = Math.max(30, Math.ceil(maxTopExtent * 0.52 + 16));
    const botPadClear = Math.max(28, Math.ceil(maxBotExtent * 0.52 + 14));
    const yFTop = yRowF0 + topPadClear;
    const yFMid = yRowF0 + subRowFH / 2;
    const yFBot = yRowFEnd - botPadClear;

    const mapLevel = (tag: 'top' | 'mid' | 'bot') =>
      tag === 'top' ? yFTop : tag === 'bot' ? yFBot : yFMid;
    const leftLevelY = tmpLevels.map(mapLevel);
    const rightLevelY = tmpRightLevels.map(mapLevel);

    const colX: number[] = [];
    const startGridX = padX + labelColW;
    const gridLeftX = startGridX + ellipsisColW;

    let curX = gridLeftX + (cols.length > 0 ? Math.max(32, cols[0].colHalfLeft + 12) : 48);
    for (let i = 0; i < cols.length; i++) {
      colX.push(curX);
      if (i < cols.length - 1) {
        const activeIv = Boolean(ivs[i]?.inDomain);
        const labelSpan = cols[i].colHalfRight + cols[i + 1].colHalfLeft + 24;
        const step = activeIv
          ? Math.max(
              MIN_INTERVAL_SPAN_PX,
              labelSpan,
              cols[i].boxRightExtent + cols[i + 1].boxLeftExtent + MIN_ARROW_CLEAR_PX
            )
          : Math.max(78, labelSpan);
        curX += step;
      }
    }

    const endMargin = cols.length > 0 ? Math.max(32, cols[cols.length - 1].colHalfRight + 12) : 48;
    const gridRightX = (cols.length > 0 ? colX[cols.length - 1] : gridLeftX + 80) + endMargin;
    const tableRightX = gridRightX + ellipsisColW;
    const titleRightX = sub.title ? padX + estimateTextWidth(sub.title, 13) + 12 : 0;
    if (Math.max(tableRightX, titleRightX) > maxTableRightX) {
      maxTableRightX = Math.max(tableRightX, titleRightX);
    }

    const subTableH = subRowXH + rowFpH + subRowFH;
    measured.push({
      sub,
      cols,
      colX,
      gridLeftX,
      gridRightX,
      tableRightX,
      leftLevelY,
      rightLevelY,
      offsetY: runningY,
      yRowX0,
      rowXH: subRowXH,
      yRowFp0,
      yRowF0,
      rowFH: subRowFH,
      yRowFEnd,
      yFTop,
      yFMid,
      yFBot,
      endMargin,
    });

    runningY += headerOffset + subTableH + gapBetweenTables;
  }

  // Gently align right edges when multiple subtables exist or when title needs slightly more width
  for (const m of measured) {
    if (m.tableRightX < maxTableRightX && m.colX.length > 1) {
      const extra = maxTableRightX - m.tableRightX;
      const intervalsCount = m.colX.length - 1;
      for (let i = 1; i < m.colX.length; i++) {
        m.colX[i] += (extra * i) / intervalsCount;
      }
      m.gridRightX += extra;
      m.tableRightX = maxTableRightX;
    }
  }

  const totalW = Math.round(maxTableRightX + padX);
  const totalH = Math.round(Math.max(baseRowXH + rowFpH + baseRowFH + padTop + padBot, runningY - gapBetweenTables + padBot));

  const elements: string[] = [];
  const layouts: SubTableSvgLayout[] = [];

  // Green diagonal '/' parallel hatching pattern for undefined intervals
  elements.push(`
  <defs>
    <pattern id="vtfs-green-slash-${theme}" width="12" height="12" patternUnits="userSpaceOnUse">
      <rect width="12" height="12" fill="${palette.slashBg}" />
      <path d="M-3,15 L15,-3 M-3,3 L3,-3 M9,15 L15,9" stroke="${palette.slashStroke}" stroke-width="1.65" stroke-linecap="square" />
    </pattern>
  </defs>`);

  elements.push(`<rect x="0" y="0" width="${totalW}" height="${totalH}" fill="${palette.bg}" />`);

  if (isDraft) {
    const draftBannerLabel =
      locale === 'en'
        ? 'DRAFT PREVIEW — UNCERTIFIED (Contains unverified signs or roots)'
        : 'BẢN NHÁP — CHƯA CHỨNG NHẬN ĐẦY ĐỦ (Có khoảng chưa chứng minh dấu/nghiệm)';
    elements.push(
      `<rect x="${padX}" y="8" width="${Math.max(120, totalW - 2 * padX)}" height="22" rx="4" fill="rgba(245, 158, 11, 0.16)" stroke="#f59e0b" stroke-width="1" />` +
        `<text x="${totalW / 2}" y="19" text-anchor="middle" dominant-baseline="central" fill="#fbbf24" font-family="'Plus Jakarta Sans', sans-serif" font-size="11" font-weight="700">${escapeXml(draftBannerLabel)}</text>`
    );
  }

  for (let mIdx = 0; mIdx < measured.length; mIdx++) {
    const m = measured[mIdx];
    const {
      sub,
      cols: measuredCols,
      colX,
      gridLeftX,
      gridRightX,
      tableRightX,
      leftLevelY,
      rightLevelY,
      offsetY,
      yRowX0,
      rowXH,
      yRowFp0,
      yRowF0,
      rowFH,
      yRowFEnd,
      yFTop,
      yFMid,
      yFBot,
    } = m;
    const tableH = rowXH + rowFpH + rowFH;
    const pts = sub.points;
    const ivs = sub.intervals;
    const startGridX = padX + labelColW;
    const tableW = tableRightX - padX;

    layouts.push({
      subTableIndex: mIdx,
      startGridX,
      gridLeftX,
      gridRightX,
      tableRightX,
      yRowX0,
      rowXH,
      yRowFp0,
      rowFpH,
      yRowF0,
      rowFH,
      yRowFEnd,
      yFTop,
      yFMid,
      yFBot,
      colX: colX.slice(),
      pointIds: pts.map((p) => p.id),
      leftLevelY: leftLevelY.slice(),
      rightLevelY: rightLevelY.slice(),
    });

    if (sub.title) {
      elements.push(
        `<text x="${padX}" y="${offsetY + 14}" text-anchor="start" dominant-baseline="central" fill="${palette.infText}" font-family="'Plus Jakarta Sans', sans-serif" font-size="13" font-weight="600">${escapeXml(sub.title)}</text>`
      );
    }

    // Header Column Background
    elements.push(`<rect x="${padX}" y="${yRowX0}" width="${labelColW}" height="${tableH}" fill="${palette.headerBg}" />`);

    // Green diagonal '/' hatching covering BOTH f'(x) and f(x) rows for undefined intervals
    for (let i = 0; i < ivs.length; i++) {
      const iv = ivs[i];
      if (!iv.inDomain) {
        const x1 = i === 0 && pts[0].isInfinity === 'neg' ? gridLeftX : colX[i];
        const x2 = i === ivs.length - 1 && pts[i + 1].isInfinity === 'pos' ? gridRightX : colX[i + 1];
        elements.push(
          `<rect x="${x1}" y="${yRowFp0}" width="${x2 - x1}" height="${rowFpH + rowFH}" fill="url(#vtfs-green-slash-${theme})" />`
        );
      }
    }

    // Crisp vertical separator lines along hatched undefined boundaries
    for (let i = 0; i < ivs.length; i++) {
      const iv = ivs[i];
      if (!iv.inDomain) {
        if (!(i === 0 && pts[0].isInfinity === 'neg')) {
          const lx = colX[i];
          elements.push(
            `<line x1="${lx}" y1="${yRowFp0}" x2="${lx}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.4" />`
          );
        }
        if (!(i === ivs.length - 1 && pts[i + 1].isInfinity === 'pos')) {
          const rx = colX[i + 1];
          elements.push(
            `<line x1="${rx}" y1="${yRowFp0}" x2="${rx}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.4" />`
          );
        }
      }
    }

    // Periodic ellipsis '...' continuation columns on BOTH ends when drawing periodic function on full ℝ
    if (isPeriodicFullReal && ellipsisColW > 0) {
      const leftEllipsisCX = startGridX + ellipsisColW / 2;
      const rightEllipsisCX = gridRightX + ellipsisColW / 2;
      elements.push(
        `<line x1="${gridLeftX}" y1="${yRowX0}" x2="${gridLeftX}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.15" stroke-dasharray="4 3" />`,
        `<line x1="${gridRightX}" y1="${yRowX0}" x2="${gridRightX}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.15" stroke-dasharray="4 3" />`
      );
      for (const ex of [leftEllipsisCX, rightEllipsisCX]) {
        elements.push(
          `<text x="${ex}" y="${yRowX0 + rowXH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.infText}" font-family="'IBM Plex Mono', monospace" font-size="16" font-weight="600">…</text>`,
          `<text x="${ex}" y="${yRowFp0 + rowFpH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textSecondary}" font-family="'IBM Plex Mono', monospace" font-size="15" font-weight="600">…</text>`,
          `<text x="${ex}" y="${yRowF0 + rowFH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textSecondary}" font-family="'IBM Plex Mono', monospace" font-size="16" font-weight="600">…</text>`
        );
      }
    }

    // Outer Table Frame & Horizontal Rules (crisp 1px textbook grid)
    elements.push(`<rect x="${padX}" y="${yRowX0}" width="${tableW}" height="${tableH}" fill="none" stroke="${palette.border}" stroke-width="1.15" shape-rendering="crispEdges" />`);
    elements.push(`<line x1="${startGridX}" y1="${yRowX0}" x2="${startGridX}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.15" shape-rendering="crispEdges" />`);
    elements.push(`<line x1="${padX}" y1="${yRowFp0}" x2="${tableRightX}" y2="${yRowFp0}" stroke="${palette.border}" stroke-width="1.15" shape-rendering="crispEdges" />`);
    elements.push(`<line x1="${padX}" y1="${yRowF0}" x2="${tableRightX}" y2="${yRowF0}" stroke="${palette.border}" stroke-width="1.15" shape-rendering="crispEdges" />`);

    // Row Headers (refined bold italic math serif)
    const headerCenterX = padX + labelColW / 2;
    elements.push(
      `<text x="${headerCenterX}" y="${yRowX0 + rowXH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="${MATH_SERIF_FONT}" font-size="18" font-style="italic" font-weight="700">x</text>`
    );
    elements.push(
      `<text x="${headerCenterX}" y="${yRowFp0 + rowFpH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="${MATH_SERIF_FONT}" font-size="18" font-style="italic" font-weight="700">f′(x)</text>`
    );
    elements.push(
      `<text x="${headerCenterX}" y="${yRowF0 + rowFH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="${MATH_SERIF_FONT}" font-size="18" font-style="italic" font-weight="700">f(x)</text>`
    );

    const rightSideStartBoxes: Array<{ cx: number; cy: number; hw: number; hh: number }> = [];
    const leftSideEndBoxes: Array<{ cx: number; cy: number; hw: number; hh: number }> = [];

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const mc = measuredCols[i];
      const cx = colX[i];
      const leftIv = i > 0 ? ivs[i - 1] : undefined;
      const rightIv = i < ivs.length ? ivs[i] : undefined;

      // 1. x row label (+ periodic kT sub-annotation when periodic on full R)
      const xLbl = mc.xLbl;
      const xColor = pt.isInfinity ? palette.infText : xLbl.isAlias ? palette.aliasText : palette.textPrimary;
      const xPrimaryY = isPeriodicFullReal ? yRowX0 + Math.round((rowXH - 18) / 2) : yRowX0 + rowXH / 2;
      const xTooltip = xLbl.wasTruncated ? xLbl.fullText : undefined;
      elements.push(renderAnchoredMathBox(xLbl.box, cx, xPrimaryY, 'middle', xColor, xTooltip));
      if (isPeriodicFullReal && !pt.isInfinity) {
        elements.push(
          `<text x="${cx}" y="${yRowX0 + rowXH - 12}" text-anchor="middle" dominant-baseline="central" fill="${palette.aliasText}" font-family="${MATH_SERIF_FONT}" font-size="${FONT_SIZE_SHIFT}" font-style="italic" font-weight="500">${escapeXml(periodShiftSuffix)}</text>`
        );
      }

      // 2. f'(x) row marker
      const fpMidY = yRowFp0 + rowFpH / 2;
      const leftHatched = mc.leftHatched;
      const rightHatched = mc.rightHatched;
      const fpX =
        leftHatched && !rightHatched ? cx + 10 : rightHatched && !leftHatched ? cx - 10 : cx;
      if (!pt.isInfinity) {
        if (!pt.inDomain) {
          // Crisp full-height double vertical bar || across f'(x) and f(x) rows
          elements.push(
            `<line x1="${(cx - 2.5).toFixed(1)}" y1="${yRowFp0}" x2="${(cx - 2.5).toFixed(1)}" y2="${yRowFEnd}" stroke="${palette.asymptoteBar}" stroke-width="1.35" shape-rendering="crispEdges" />` +
            `<line x1="${(cx + 2.5).toFixed(1)}" y1="${yRowFp0}" x2="${(cx + 2.5).toFixed(1)}" y2="${yRowFEnd}" stroke="${palette.asymptoteBar}" stroke-width="1.35" shape-rendering="crispEdges" />`
          );
        } else if (!pt.fPrimeExists) {
          // Non-differentiable point where f(x) exists -> || in f'(x) row!
          elements.push(
            `<line x1="${(fpX - 2.2).toFixed(1)}" y1="${yRowFp0 + 2}" x2="${(fpX - 2.2).toFixed(1)}" y2="${yRowF0 - 2}" stroke="${palette.nonDiffBar}" stroke-width="1.35" shape-rendering="crispEdges" />` +
            `<line x1="${(fpX + 2.2).toFixed(1)}" y1="${yRowFp0 + 2}" x2="${(fpX + 2.2).toFixed(1)}" y2="${yRowF0 - 2}" stroke="${palette.nonDiffBar}" stroke-width="1.35" shape-rendering="crispEdges" />`
          );
        } else if (pt.fPrimeValue?.isZero) {
          // Vertical dashed tick above & below 0 in BOTH Vietnamese & European modes!
          if ((isPeriodicFullReal || (i > 0 && i < pts.length - 1)) && !leftHatched && !rightHatched) {
            elements.push(
              `<line x1="${fpX}" y1="${yRowFp0 + 1}" x2="${fpX}" y2="${fpMidY - 11}" stroke="${palette.border}" stroke-width="1" stroke-dasharray="3 3" shape-rendering="crispEdges" />` +
              `<line x1="${fpX}" y1="${fpMidY + 11}" x2="${fpX}" y2="${yRowF0 - 1}" stroke="${palette.border}" stroke-width="1" stroke-dasharray="3 3" shape-rendering="crispEdges" />`
            );
          }
          elements.push(
            `<text x="${fpX}" y="${fpMidY}" text-anchor="middle" dominant-baseline="central" fill="${palette.signZero}" font-family="${MATH_SERIF_FONT}" font-size="${FONT_SIZE_FX}" font-weight="500">0</text>`
          );
        }
      }

      // 3. f(x) row labels & exact bounding boxes for collision-free diagonal arrows
      const makeTightBox = (boxCx: number, boxAxisY: number, lBox: LayoutBox, padX = BOX_PAD_X, padY = 5) => {
        const hh = Math.max(lBox.ascent, lBox.descent) + padY;
        return { cx: boxCx, cy: boxAxisY + (lBox.descent - lBox.ascent) / 2, hw: lBox.width / 2 + padX, hh };
      };

      if (pt.isInfinity === 'neg') {
        const lim = mc.centerVal;
        if (lim && lim.text && rightIv?.inDomain) {
          const cy = rightLevelY[i];
          const color = lim.isInf ? palette.infText : lim.isAlias ? palette.aliasText : palette.textPrimary;
          const tooltip = lim.wasTruncated ? lim.fullText : undefined;
          elements.push(renderAnchoredMathBox(lim.box, cx, cy, 'middle', color, tooltip));
          rightSideStartBoxes[i] = makeTightBox(cx, cy, lim.box);
          leftSideEndBoxes[i] = rightSideStartBoxes[i];
        }
      } else if (pt.isInfinity === 'pos') {
        const lim = mc.centerVal;
        if (lim && lim.text && leftIv?.inDomain) {
          const cy = leftLevelY[i];
          const color = lim.isInf ? palette.infText : lim.isAlias ? palette.aliasText : palette.textPrimary;
          const tooltip = lim.wasTruncated ? lim.fullText : undefined;
          elements.push(renderAnchoredMathBox(lim.box, cx, cy, 'middle', color, tooltip));
          leftSideEndBoxes[i] = makeTightBox(cx, cy, lim.box);
          rightSideStartBoxes[i] = leftSideEndBoxes[i];
        }
      } else if (pt.inDomain && pt.fExists && mc.centerVal) {
        const val = mc.centerVal;
        const cy = leftLevelY[i];
        const w = val.box.width;
        const color = val.isAlias ? palette.aliasText : palette.textPrimary;
        const tooltip = val.wasTruncated ? val.fullText : undefined;

        const labelX = cx + mc.centerOffsetX;
        const boxCx =
          mc.centerAnchor === 'start'
            ? labelX + w / 2
            : mc.centerAnchor === 'end'
              ? labelX - w / 2
              : cx;

        elements.push(renderAnchoredMathBox(val.box, labelX, cy, mc.centerAnchor, color, tooltip));
        const box = makeTightBox(boxCx, cy, val.box);
        leftSideEndBoxes[i] = box;
        rightSideStartBoxes[i] = box;
      } else {
        // Discontinuity not in domain
        const lLim = mc.leftLim;
        const rLim = mc.rightLim;

        if (lLim && lLim.text && leftIv?.inDomain) {
          const wL = lLim.box.width;
          const anchorX = cx - 10 - wL / 2;
          const cy = leftLevelY[i];
          const color = lLim.isInf ? palette.infText : lLim.isAlias ? palette.aliasText : palette.textPrimary;
          const tooltip = lLim.wasTruncated ? lLim.fullText : undefined;
          elements.push(renderAnchoredMathBox(lLim.box, cx - 10, cy, 'end', color, tooltip));
          leftSideEndBoxes[i] = makeTightBox(anchorX, cy, lLim.box, 7, 4);
        }

        if (rLim && rLim.text && rightIv?.inDomain) {
          const wR = rLim.box.width;
          const anchorX = cx + 10 + wR / 2;
          const cy = rightLevelY[i];
          const color = rLim.isInf ? palette.infText : rLim.isAlias ? palette.aliasText : palette.textPrimary;
          const tooltip = rLim.wasTruncated ? rLim.fullText : undefined;
          elements.push(renderAnchoredMathBox(rLim.box, cx + 10, cy, 'start', color, tooltip));
          rightSideStartBoxes[i] = makeTightBox(anchorX, cy, rLim.box, 7, 4);
        }
      }
    }

    // Signs and collision-free arrows for active intervals
    for (let i = 0; i < ivs.length; i++) {
      const iv = ivs[i];
      if (!iv.inDomain) continue;

      const midX = (colX[i] + colX[i + 1]) / 2;
      const fpMidY = yRowFp0 + rowFpH / 2;

      const signText = iv.sign === '+' ? '+' : iv.sign === '-' ? '−' : iv.sign === '0' ? '0' : '?';
      const signColor =
        iv.sign === '+'
          ? palette.signPos
          : iv.sign === '-'
            ? palette.signNeg
            : iv.sign === 'uncertain'
              ? palette.aliasText
              : palette.textSecondary;
      elements.push(
        `<text x="${midX}" y="${fpMidY}" text-anchor="middle" dominant-baseline="central" fill="${signColor}" font-family="${MATH_SERIF_FONT}" font-size="18" font-weight="500">${escapeXml(signText)}</text>`
      );

      const boxA = rightSideStartBoxes[i];
      const boxB = leftSideEndBoxes[i + 1];
      if (!boxA || !boxB) continue;

      const dx = boxB.cx - boxA.cx;
      const dy = boxB.cy - boxA.cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) continue;

      const ux = dx / dist;
      const uy = dy / dist;

      const trimA = rayBoxExitDist(ux, uy, boxA.hw, boxA.hh) + 6;
      const trimB = rayBoxExitDist(-ux, -uy, boxB.hw, boxB.hh) + 7;
      if (trimA + trimB >= dist - 8) continue;

      const sx = boxA.cx + ux * trimA;
      const sy = boxA.cy + uy * trimA;
      const ex = boxB.cx - ux * trimB;
      const ey = boxB.cy - uy * trimB;

      // Never draw fake monotonicity arrows when sign/monotonicity is uncertified!
      if (iv.sign === 'uncertain' || iv.monotonicity === 'uncertain') {
        const fMidX = (sx + ex) / 2;
        const fMidY = (sy + ey) / 2;
        elements.push(
          `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${ex.toFixed(2)}" y2="${ey.toFixed(2)}" stroke="${palette.aliasText}" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.7" shape-rendering="geometricPrecision" />` +
            `<circle cx="${fMidX.toFixed(2)}" cy="${fMidY.toFixed(2)}" r="11" fill="${palette.bg}" stroke="${palette.aliasText}" stroke-width="1.15" />` +
            `<text x="${fMidX.toFixed(2)}" y="${fMidY.toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="${palette.aliasText}" font-family="${MATH_SERIF_FONT}" font-size="14" font-weight="600">?</text>`
        );
        continue;
      }

      const arrowLen = 8.5;
      const arrowHalfW = 3.4;
      const baseCenterX = ex - ux * (arrowLen - 0.6);
      const baseCenterY = ey - uy * (arrowLen - 0.6);
      const perpX = -uy;
      const perpY = ux;
      const p1x = ex - ux * arrowLen + perpX * arrowHalfW;
      const p1y = ey - uy * arrowLen + perpY * arrowHalfW;
      const p2x = ex - ux * arrowLen - perpX * arrowHalfW;
      const p2y = ey - uy * arrowLen - perpY * arrowHalfW;

      const arrowColor =
        iv.monotonicity === 'increasing'
          ? palette.signPos
          : iv.monotonicity === 'decreasing'
            ? palette.signNeg
            : palette.arrow;

      elements.push(
        `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${baseCenterX.toFixed(2)}" y2="${baseCenterY.toFixed(2)}" stroke="${arrowColor}" stroke-width="1.65" stroke-linecap="butt" shape-rendering="geometricPrecision" />`
      );
      elements.push(
        `<polygon points="${ex.toFixed(2)},${ey.toFixed(2)} ${p1x.toFixed(2)},${p1y.toFixed(2)} ${p2x.toFixed(2)},${p2y.toFixed(2)}" fill="${arrowColor}" shape-rendering="geometricPrecision" />`
      );
    }
  }

  if (isDraft) {
    const wmText = locale === 'en' ? 'UNCERTIFIED' : 'CHƯA CHỨNG NHẬN';
    elements.push(
      `<text x="${(totalW / 2).toFixed(1)}" y="${(totalH / 2 + 12).toFixed(1)}" text-anchor="middle" dominant-baseline="central" fill="#f59e0b" fill-opacity="0.16" font-family="'Plus Jakarta Sans', sans-serif" font-size="38" font-weight="800" letter-spacing="4" transform="rotate(-14 ${(totalW / 2).toFixed(1)} ${(totalH / 2 + 12).toFixed(1)})" pointer-events="none">${escapeXml(wmText)}</text>`
    );
  }

  const ariaLabel =
    locale === 'en'
      ? `Variation table of ${escapeXml(model.unicodeFormula)}`
      : `Bảng biến thiên ${escapeXml(model.unicodeFormula)}`;

  if (!Number.isFinite(totalW) || !Number.isFinite(totalH) || totalW <= 0 || totalH <= 0) {
    throw new Error('SVG_RENDER_ERROR: invalid non-finite or zero SVG viewport dimensions');
  }

  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" role="img" aria-label="${ariaLabel}">${elements.join('\n')}</svg>`;

  return { svgString, width: totalW, height: totalH, subTableCount: subTables.length, layouts };
}

export type SafeSvgRenderResult =
  | { ok: true; output: SvgRenderOutput }
  | { ok: false; status: 'SVG_RENDER_ERROR'; message: string };

export function renderVariationTableSvgSafe(
  model: MathematicalDataModel,
  theme: SvgThemeMode = 'dark',
  domainMode: TableDomainDisplayMode = 'split',
  locale: VTFsLocale = 'vi'
): SafeSvgRenderResult {
  try {
    const output = renderVariationTableSvg(model, theme, domainMode, locale);
    if (!output.svgString || !output.svgString.startsWith('<svg') || output.width <= 0 || output.height <= 0) {
      return {
        ok: false,
        status: 'SVG_RENDER_ERROR',
        message:
          locale === 'en'
            ? 'SVG render failed: generated diagram geometry is invalid.'
            : 'Lỗi kết xuất SVG: hình học bảng biến thiên không hợp lệ.',
      };
    }
    return { ok: true, output };
  } catch (err) {
    return {
      ok: false,
      status: 'SVG_RENDER_ERROR',
      message:
        err instanceof Error
          ? err.message
          : locale === 'en'
            ? 'Unexpected SVG rendering error.'
            : 'Lỗi không mong đợi khi kết xuất SVG.',
    };
  }
}
