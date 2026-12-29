import Decimal from 'decimal.js';
import { MathematicalDataModel, SignInterval, SpecialPoint, VTFsLocale } from './types';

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

const FONT_SIZE_X = 14;
const FONT_SIZE_FX = 14;
const FONT_SIZE_LIMIT = 13.5;
const FONT_SIZE_SHIFT = 11;
const MAX_VALUE_TEXT_PX = 138;
const MAX_SIDE_LIMIT_TEXT_PX = 104;
const CELL_SIDE_PAD_PX = 14;
const BOX_PAD_X = 9;
const MIN_ARROW_CLEAR_PX = 52;
const MIN_INTERVAL_SPAN_PX = 114;

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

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
}

function fitValueTextToPixelBudget(
  rawText: string,
  decimalStr: string | undefined,
  numericVal: number | undefined,
  maxPx: number,
  fontSize: number,
  isAlias: boolean,
  isExactSource: boolean
): FittedCellText {
  const initialW = estimateTextWidth(rawText, fontSize);
  if (initialW <= maxPx || isAlias) {
    return {
      text: rawText,
      fullText: rawText,
      wasTruncated: false,
      isAlias,
      pixelWidth: initialW,
    };
  }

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

  if (dec) {
    const prefix = isExactSource ? '≈' : '';
    const formatCandidate = (s: string): string => `${prefix}${s.replace(/-/g, '−')}`;
    const trimZero = (s: string): string =>
      s.includes('.') && !s.includes('e') && !s.includes('E') ? s.replace(/\.?0+$/, '') : s;

    for (const sig of [12, 10, 9, 8, 7, 6, 5, 4, 3]) {
      const cand = formatCandidate(trimZero(dec.toSignificantDigits(sig).toString()));
      const candW = estimateTextWidth(cand, fontSize);
      if (candW <= maxPx) {
        return {
          text: cand,
          fullText: rawText,
          wasTruncated: true,
          isAlias: false,
          pixelWidth: candW,
        };
      }
    }

    for (const expDigits of [6, 5, 4, 3, 2, 1, 0]) {
      const cand = formatCandidate(dec.toExponential(expDigits));
      const candW = estimateTextWidth(cand, fontSize);
      if (candW <= maxPx) {
        return {
          text: cand,
          fullText: rawText,
          wasTruncated: true,
          isAlias: false,
          pixelWidth: candW,
        };
      }
    }
  }

  let trimmed = rawText;
  while (trimmed.length > 2 && estimateTextWidth(`${trimmed}…`, fontSize) > maxPx) {
    trimmed = trimmed.slice(0, -1);
  }
  const finalStr = `${trimmed}…`;
  return {
    text: finalStr,
    fullText: rawText,
    wasTruncated: true,
    isAlias: false,
    pixelWidth: estimateTextWidth(finalStr, fontSize),
  };
}

function getCompactPointXLabel(pt: SpecialPoint): FittedCellText {
  if (pt.isInfinity === 'neg') {
    return { text: '−∞', fullText: '−∞', wasTruncated: false, isAlias: false, pixelWidth: estimateTextWidth('−∞', FONT_SIZE_X) };
  }
  if (pt.isInfinity === 'pos') {
    return { text: '+∞', fullText: '+∞', wasTruncated: false, isAlias: false, pixelWidth: estimateTextWidth('+∞', FONT_SIZE_X) };
  }
  if (pt.alias) {
    return { text: pt.alias, fullText: pt.xDecimal, wasTruncated: false, isAlias: true, pixelWidth: estimateTextWidth(pt.alias, FONT_SIZE_X) };
  }
  const raw = pt.xExact ? pt.xExact.unicode : pt.xDecimal;
  return fitValueTextToPixelBudget(
    raw,
    pt.xDecFull ?? pt.xDecimal,
    pt.xNumeric,
    MAX_VALUE_TEXT_PX,
    FONT_SIZE_X,
    false,
    Boolean(pt.xExact)
  );
}

function getCompactValueLabel(pt: SpecialPoint): FittedCellText {
  if (pt.yAlias) {
    const full = pt.fValue?.exact?.unicode ?? pt.fValue?.decimalStr ?? pt.yAlias;
    return { text: pt.yAlias, fullText: full, wasTruncated: false, isAlias: true, pixelWidth: estimateTextWidth(pt.yAlias, FONT_SIZE_FX) };
  }
  if (pt.fValue?.exact) {
    return fitValueTextToPixelBudget(
      pt.fValue.exact.unicode,
      pt.fValue.decimalStr,
      pt.fValue.numeric,
      MAX_VALUE_TEXT_PX,
      FONT_SIZE_FX,
      false,
      true
    );
  }
  if (pt.fValue?.decimalStr) {
    return fitValueTextToPixelBudget(
      pt.fValue.decimalStr,
      pt.fValue.decimalStr,
      pt.fValue.numeric,
      MAX_VALUE_TEXT_PX,
      FONT_SIZE_FX,
      false,
      false
    );
  }
  return { text: '?', fullText: '?', wasTruncated: false, isAlias: false, pixelWidth: estimateTextWidth('?', FONT_SIZE_FX) };
}

function getLimitLabel(
  pt: SpecialPoint,
  side: 'left' | 'right',
  maxPx = MAX_SIDE_LIMIT_TEXT_PX,
  fontSize = FONT_SIZE_LIMIT
): FittedCellText & { isInf: boolean } {
  const lim = side === 'left' ? pt.leftLimit : pt.rightLimit;
  if (!lim) return { text: '', fullText: '', wasTruncated: false, isAlias: false, isInf: false, pixelWidth: 0 };
  if (side === 'left' && pt.yLeftAlias) {
    return {
      text: pt.yLeftAlias,
      fullText: lim.displayUnicode,
      wasTruncated: false,
      isAlias: true,
      isInf: false,
      pixelWidth: estimateTextWidth(pt.yLeftAlias, fontSize),
    };
  }
  if (side === 'right' && pt.yRightAlias) {
    return {
      text: pt.yRightAlias,
      fullText: lim.displayUnicode,
      wasTruncated: false,
      isAlias: true,
      isInf: false,
      pixelWidth: estimateTextWidth(pt.yRightAlias, fontSize),
    };
  }
  const isInf = lim.kind === 'pos_inf' || lim.kind === 'neg_inf';
  if (isInf || lim.kind === 'dne' || lim.kind === 'uncertain') {
    return {
      text: lim.displayUnicode,
      fullText: lim.displayUnicode,
      wasTruncated: false,
      isAlias: false,
      isInf,
      pixelWidth: estimateTextWidth(lim.displayUnicode, fontSize),
    };
  }
  const fitted = fitValueTextToPixelBudget(
    lim.displayUnicode,
    lim.decimalStr,
    lim.numeric,
    maxPx,
    fontSize,
    false,
    Boolean(lim.exact)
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
  if (estimateTextWidth(label, FONT_SIZE_SHIFT) > MAX_VALUE_TEXT_PX && model.periodicity.periodNumeric) {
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
          headerBg: '#1C2027',
          border: 'rgba(255,255,255,0.14)',
          subBorder: 'rgba(255,255,255,0.08)',
          textPrimary: '#F2F4F7',
          textSecondary: '#9BA3B0',
          signPos: '#5BB98C',
          signNeg: '#DC7B84',
          signZero: '#F2F4F7',
          arrow: '#5BB98C',
          aliasText: '#E0B46A',
          infText: '#62C3CF',
          asymptoteBar: '#788292',
          slashStroke: '#5BB98C',
          slashBg: 'rgba(91, 185, 140, 0.08)',
          nonDiffBar: '#E0B46A',
        }
      : {
          bg: '#ffffff',
          headerBg: '#f8fafc',
          border: '#cbd5e1',
          subBorder: '#e2e8f0',
          textPrimary: '#0f172a',
          textSecondary: '#475569',
          signPos: '#059669',
          signNeg: '#e11d48',
          signZero: '#0f172a',
          arrow: '#0284c7',
          aliasText: '#b45309',
          infText: '#0369a1',
          asymptoteBar: '#475569',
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

  const padX = 16;
  const padTop = 16;
  const padBot = 16;
  const labelColW = 68;
  const ellipsisColW = isPeriodicFullReal ? 44 : 0;
  const rowXH = isPeriodicFullReal ? 56 : 46;
  const rowFpH = 46;
  const rowFH = 186;
  const tableH = rowXH + rowFpH + rowFH;
  const titleBarH = 26;
  const gapBetweenTables = 24;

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
    yRowFp0: number;
    yRowF0: number;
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
    const yRowX0 = runningY + headerOffset;
    const yRowFp0 = yRowX0 + rowXH;
    const yRowF0 = yRowFp0 + rowFpH;
    const yRowFEnd = yRowF0 + rowFH;

    const yFTop = yRowF0 + 34;
    const yFMid = yRowF0 + rowFH / 2;
    const yFBot = yRowFEnd - 30;

    const leftLevelY: number[] = new Array(pts.length).fill(yFMid);
    const rightLevelY: number[] = new Array(pts.length).fill(yFMid);

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const leftIv = i > 0 ? ivs[i - 1] : undefined;
      const rightIv = i < ivs.length ? ivs[i] : undefined;

      if (pt.isInfinity === 'neg') {
        const lim = pt.rightLimit;
        if (lim?.kind === 'pos_inf') rightLevelY[i] = yFTop;
        else if (lim?.kind === 'neg_inf') rightLevelY[i] = yFBot;
        else if (rightIv?.inDomain && rightIv.monotonicity === 'increasing') rightLevelY[i] = yFBot;
        else if (rightIv?.inDomain && rightIv.monotonicity === 'decreasing') rightLevelY[i] = yFTop;
        else rightLevelY[i] = yFMid;
        leftLevelY[i] = rightLevelY[i];
        continue;
      }

      if (pt.isInfinity === 'pos') {
        const lim = pt.leftLimit;
        if (lim?.kind === 'pos_inf') leftLevelY[i] = yFTop;
        else if (lim?.kind === 'neg_inf') leftLevelY[i] = yFBot;
        else if (leftIv?.inDomain && leftIv.monotonicity === 'increasing') leftLevelY[i] = yFTop;
        else if (leftIv?.inDomain && leftIv.monotonicity === 'decreasing') leftLevelY[i] = yFBot;
        else leftLevelY[i] = yFMid;
        rightLevelY[i] = leftLevelY[i];
        continue;
      }

      if (pt.inDomain && pt.fExists) {
        const lMono = leftIv?.inDomain ? leftIv.monotonicity : undefined;
        const rMono = rightIv?.inDomain ? rightIv.monotonicity : undefined;

        let yLvl = yFMid;
        if (lMono === 'increasing' && rMono === 'decreasing') yLvl = yFTop;
        else if (lMono === 'decreasing' && rMono === 'increasing') yLvl = yFBot;
        else if (!lMono && rMono === 'increasing') yLvl = yFBot;
        else if (!lMono && rMono === 'decreasing') yLvl = yFTop;
        else if (lMono === 'increasing' && !rMono) yLvl = yFTop;
        else if (lMono === 'decreasing' && !rMono) yLvl = yFBot;

        leftLevelY[i] = yLvl;
        rightLevelY[i] = yLvl;
      } else {
        const lLim = pt.leftLimit;
        const rLim = pt.rightLimit;

        if (lLim?.kind === 'pos_inf') leftLevelY[i] = yFTop;
        else if (lLim?.kind === 'neg_inf') leftLevelY[i] = yFBot;
        else if (leftIv?.inDomain && leftIv.monotonicity === 'increasing') leftLevelY[i] = yFTop;
        else if (leftIv?.inDomain && leftIv.monotonicity === 'decreasing') leftLevelY[i] = yFBot;
        else leftLevelY[i] = yFMid;

        if (rLim?.kind === 'pos_inf') rightLevelY[i] = yFTop;
        else if (rLim?.kind === 'neg_inf') rightLevelY[i] = yFBot;
        else if (rightIv?.inDomain && rightIv.monotonicity === 'increasing') rightLevelY[i] = yFBot;
        else if (rightIv?.inDomain && rightIv.monotonicity === 'decreasing') rightLevelY[i] = yFTop;
        else rightLevelY[i] = yFMid;
      }
    }

    const cols: MeasuredCol[] = [];
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const leftIv = i > 0 ? ivs[i - 1] : undefined;
      const rightIv = i < ivs.length ? ivs[i] : undefined;
      const xLbl = getCompactPointXLabel(pt);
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
        const lim = getLimitLabel(pt, 'right', MAX_VALUE_TEXT_PX, FONT_SIZE_FX);
        centerVal = lim;
        const w = lim.text ? lim.pixelWidth : 18;
        fRightW = w / 2 + CELL_SIDE_PAD_PX;
        fLeftW = fRightW;
        boxLeftExtent = w / 2 + BOX_PAD_X;
        boxRightExtent = w / 2 + BOX_PAD_X;
      } else if (pt.isInfinity === 'pos') {
        const lim = getLimitLabel(pt, 'left', MAX_VALUE_TEXT_PX, FONT_SIZE_FX);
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
      yRowFp0,
      yRowF0,
      yRowFEnd,
      yFTop,
      yFMid,
      yFBot,
      endMargin,
    });

    runningY += headerOffset + tableH + gapBetweenTables;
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
  const totalH = Math.round(Math.max(tableH + padTop + padBot, runningY - gapBetweenTables + padBot));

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

  elements.push(`<rect x="0" y="0" width="${totalW}" height="${totalH}" rx="6" fill="${palette.bg}" />`);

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
      yRowFp0,
      yRowF0,
      yRowFEnd,
      yFTop,
      yFMid,
      yFBot,
    } = m;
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

    // Outer Table Frame & Horizontal Rules
    elements.push(`<rect x="${padX}" y="${yRowX0}" width="${tableW}" height="${tableH}" fill="none" stroke="${palette.border}" stroke-width="1.5" />`);
    elements.push(`<line x1="${startGridX}" y1="${yRowX0}" x2="${startGridX}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.5" />`);
    elements.push(`<line x1="${padX}" y1="${yRowFp0}" x2="${tableRightX}" y2="${yRowFp0}" stroke="${palette.border}" stroke-width="1.25" />`);
    elements.push(`<line x1="${padX}" y1="${yRowF0}" x2="${tableRightX}" y2="${yRowF0}" stroke="${palette.border}" stroke-width="1.25" />`);

    // Row Headers
    const headerCenterX = padX + labelColW / 2;
    elements.push(
      `<text x="${headerCenterX}" y="${yRowX0 + rowXH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="15" font-style="italic" font-weight="600">x</text>`
    );
    elements.push(
      `<text x="${headerCenterX}" y="${yRowFp0 + rowFpH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="15" font-style="italic" font-weight="600">f′(x)</text>`
    );
    elements.push(
      `<text x="${headerCenterX}" y="${yRowF0 + rowFH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="15" font-style="italic" font-weight="600">f(x)</text>`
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
      const xPrimaryY = isPeriodicFullReal ? yRowX0 + 20 : yRowX0 + rowXH / 2;
      const xTitleTag = xLbl.wasTruncated ? `<title>${escapeXml(xLbl.fullText)}</title>` : '';
      elements.push(
        `<text x="${cx}" y="${xPrimaryY}" text-anchor="middle" dominant-baseline="central" fill="${xColor}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_X}" font-weight="600">${xTitleTag}${escapeXml(xLbl.text)}</text>`
      );
      if (isPeriodicFullReal && !pt.isInfinity) {
        elements.push(
          `<text x="${cx}" y="${yRowX0 + 41}" text-anchor="middle" dominant-baseline="central" fill="${palette.aliasText}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_SHIFT}" font-weight="500">${escapeXml(periodShiftSuffix)}</text>`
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
          // Double vertical bar || across f'(x) and f(x) rows
          elements.push(
            `<line x1="${cx - 2.5}" y1="${yRowFp0 + 4}" x2="${cx - 2.5}" y2="${yRowFEnd - 4}" stroke="${palette.asymptoteBar}" stroke-width="1.5" />` +
            `<line x1="${cx + 2.5}" y1="${yRowFp0 + 4}" x2="${cx + 2.5}" y2="${yRowFEnd - 4}" stroke="${palette.asymptoteBar}" stroke-width="1.5" />`
          );
        } else if (!pt.fPrimeExists) {
          // Non-differentiable point where f(x) exists -> || in f'(x) row!
          elements.push(
            `<line x1="${fpX - 2.2}" y1="${yRowFp0 + 6}" x2="${fpX - 2.2}" y2="${yRowF0 - 6}" stroke="${palette.nonDiffBar}" stroke-width="1.5" />` +
            `<line x1="${fpX + 2.2}" y1="${yRowFp0 + 6}" x2="${fpX + 2.2}" y2="${yRowF0 - 6}" stroke="${palette.nonDiffBar}" stroke-width="1.5" />`
          );
        } else if (pt.fPrimeValue?.isZero) {
          // Vertical dashed tick above & below 0 in BOTH Vietnamese & European modes!
          if ((isPeriodicFullReal || (i > 0 && i < pts.length - 1)) && !leftHatched && !rightHatched) {
            elements.push(
              `<line x1="${fpX}" y1="${yRowFp0 + 2}" x2="${fpX}" y2="${fpMidY - 11}" stroke="${palette.border}" stroke-width="1.15" stroke-dasharray="3 3" />` +
              `<line x1="${fpX}" y1="${fpMidY + 11}" x2="${fpX}" y2="${yRowF0 - 2}" stroke="${palette.border}" stroke-width="1.15" stroke-dasharray="3 3" />`
            );
          }
          elements.push(
            `<text x="${fpX}" y="${fpMidY}" text-anchor="middle" dominant-baseline="central" fill="${palette.signZero}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_FX}" font-weight="600">0</text>`
          );
        }
      }

      // 3. f(x) row labels & bounding boxes
      if (pt.isInfinity === 'neg') {
        const lim = mc.centerVal;
        if (lim && lim.text && rightIv?.inDomain) {
          const cy = rightLevelY[i];
          const w = lim.pixelWidth;
          const color = lim.isInf ? palette.infText : lim.isAlias ? palette.aliasText : palette.textPrimary;
          const tTag = lim.wasTruncated ? `<title>${escapeXml(lim.fullText)}</title>` : '';
          elements.push(
            `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" fill="${color}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_FX}" font-weight="600">${tTag}${escapeXml(lim.text)}</text>`
          );
          rightSideStartBoxes[i] = { cx, cy, hw: w / 2 + BOX_PAD_X, hh: 16 };
          leftSideEndBoxes[i] = rightSideStartBoxes[i];
        }
      } else if (pt.isInfinity === 'pos') {
        const lim = mc.centerVal;
        if (lim && lim.text && leftIv?.inDomain) {
          const cy = leftLevelY[i];
          const w = lim.pixelWidth;
          const color = lim.isInf ? palette.infText : lim.isAlias ? palette.aliasText : palette.textPrimary;
          const tTag = lim.wasTruncated ? `<title>${escapeXml(lim.fullText)}</title>` : '';
          elements.push(
            `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" fill="${color}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_FX}" font-weight="600">${tTag}${escapeXml(lim.text)}</text>`
          );
          leftSideEndBoxes[i] = { cx, cy, hw: w / 2 + BOX_PAD_X, hh: 16 };
          rightSideStartBoxes[i] = leftSideEndBoxes[i];
        }
      } else if (pt.inDomain && pt.fExists && mc.centerVal) {
        const val = mc.centerVal;
        const cy = leftLevelY[i];
        const w = val.pixelWidth;
        const color = val.isAlias ? palette.aliasText : palette.textPrimary;
        const tTag = val.wasTruncated ? `<title>${escapeXml(val.fullText)}</title>` : '';

        const labelX = cx + mc.centerOffsetX;
        const boxCx =
          mc.centerAnchor === 'start'
            ? labelX + w / 2
            : mc.centerAnchor === 'end'
              ? labelX - w / 2
              : cx;

        elements.push(
          `<text x="${labelX}" y="${cy}" text-anchor="${mc.centerAnchor}" dominant-baseline="central" fill="${color}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_FX}" font-weight="600">${tTag}${escapeXml(val.text)}</text>`
        );
        const box = { cx: boxCx, cy, hw: w / 2 + BOX_PAD_X, hh: 16 };
        leftSideEndBoxes[i] = box;
        rightSideStartBoxes[i] = box;
      } else {
        // Discontinuity not in domain
        const lLim = mc.leftLim;
        const rLim = mc.rightLim;

        if (lLim && lLim.text && leftIv?.inDomain) {
          const wL = lLim.pixelWidth;
          const anchorX = cx - 10 - wL / 2;
          const cy = leftLevelY[i];
          const color = lLim.isInf ? palette.infText : lLim.isAlias ? palette.aliasText : palette.textPrimary;
          const tTag = lLim.wasTruncated ? `<title>${escapeXml(lLim.fullText)}</title>` : '';
          elements.push(
            `<text x="${cx - 10}" y="${cy}" text-anchor="end" dominant-baseline="central" fill="${color}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_LIMIT}" font-weight="600">${tTag}${escapeXml(lLim.text)}</text>`
          );
          leftSideEndBoxes[i] = { cx: anchorX, cy, hw: wL / 2 + 8, hh: 14 };
        }

        if (rLim && rLim.text && rightIv?.inDomain) {
          const wR = rLim.pixelWidth;
          const anchorX = cx + 10 + wR / 2;
          const cy = rightLevelY[i];
          const color = rLim.isInf ? palette.infText : rLim.isAlias ? palette.aliasText : palette.textPrimary;
          const tTag = rLim.wasTruncated ? `<title>${escapeXml(rLim.fullText)}</title>` : '';
          elements.push(
            `<text x="${cx + 10}" y="${cy}" text-anchor="start" dominant-baseline="central" fill="${color}" font-family="'IBM Plex Mono', monospace" font-size="${FONT_SIZE_LIMIT}" font-weight="600">${tTag}${escapeXml(rLim.text)}</text>`
          );
          rightSideStartBoxes[i] = { cx: anchorX, cy, hw: wR / 2 + 8, hh: 14 };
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
        `<text x="${midX}" y="${fpMidY}" text-anchor="middle" dominant-baseline="central" fill="${signColor}" font-family="'IBM Plex Mono', monospace" font-size="16" font-weight="700">${escapeXml(signText)}</text>`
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

      const trimA = rayBoxExitDist(ux, uy, boxA.hw, boxA.hh) + 5;
      const trimB = rayBoxExitDist(-ux, -uy, boxB.hw, boxB.hh) + 6;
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
          `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${ex.toFixed(2)}" y2="${ey.toFixed(2)}" stroke="${palette.aliasText}" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.7" />` +
            `<circle cx="${fMidX.toFixed(2)}" cy="${fMidY.toFixed(2)}" r="11" fill="${palette.bg}" stroke="${palette.aliasText}" stroke-width="1.2" />` +
            `<text x="${fMidX.toFixed(2)}" y="${fMidY.toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="${palette.aliasText}" font-family="'IBM Plex Mono', monospace" font-size="13" font-weight="700">?</text>`
        );
        continue;
      }

      const arrowLen = 9;
      const arrowHalfW = 4.2;
      const baseCenterX = ex - ux * arrowLen;
      const baseCenterY = ey - uy * arrowLen;
      const perpX = -uy;
      const perpY = ux;
      const p1x = baseCenterX + perpX * arrowHalfW;
      const p1y = baseCenterY + perpY * arrowHalfW;
      const p2x = baseCenterX - perpX * arrowHalfW;
      const p2y = baseCenterY - perpY * arrowHalfW;

      const arrowColor =
        iv.monotonicity === 'increasing'
          ? palette.signPos
          : iv.monotonicity === 'decreasing'
            ? palette.signNeg
            : palette.arrow;

      elements.push(
        `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${baseCenterX.toFixed(2)}" y2="${baseCenterY.toFixed(2)}" stroke="${arrowColor}" stroke-width="2" stroke-linecap="round" />`
      );
      elements.push(
        `<polygon points="${ex.toFixed(2)},${ey.toFixed(2)} ${p1x.toFixed(2)},${p1y.toFixed(2)} ${p2x.toFixed(2)},${p2y.toFixed(2)}" fill="${arrowColor}" />`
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
