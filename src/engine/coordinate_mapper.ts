import Decimal from 'decimal.js';
import {
  formatNumCompact,
  IntersectionEvaluation,
  IntersectionMode,
  MonotonicSegment,
  NumOrInf,
} from './intersection_engine';
import { VTFsLocale } from './types';

export interface AnchorPoint {
  value: number;
  visualY: number;
  label: string;
}

/**
 * Layer 2: Non-linear CoordinateMapper mapping numerical y <-> SVG pixel Y
 * across monotonic anchors inside the f(x) plot row [plotTopY, plotBottomY].
 * Screen coordinates run top-down (smaller pixel Y = larger mathematical value).
 */
export class CoordinateMapper {
  private anchors: AnchorPoint[];
  private plotTopY: number;
  private plotBottomY: number;

  constructor(anchors: AnchorPoint[], plotTopY: number, plotBottomY: number) {
    this.plotTopY = plotTopY;
    this.plotBottomY = plotBottomY;
    const sorted = anchors
      .filter((a) => Number.isFinite(a.value) && Number.isFinite(a.visualY))
      .slice()
      .sort((a, b) => a.value - b.value);

    const deduped: AnchorPoint[] = [];
    for (const a of sorted) {
      if (deduped.length === 0 || Math.abs(a.value - deduped[deduped.length - 1].value) > 1e-8) {
        deduped.push(a);
      }
    }
    this.anchors = deduped;
  }

  static fromSegments(
    segments: MonotonicSegment[],
    plotTopY: number,
    plotBottomY: number,
    locale: VTFsLocale = 'vi'
  ): CoordinateMapper {
    const active = segments.filter((s) => s.inDomain);
    let hasPosInf = false;
    let hasNegInf = false;
    const rawVals: Array<{ val: number; label: string }> = [];

    for (const s of active) {
      if (s.yStart === '+Inf' || s.yEnd === '+Inf') hasPosInf = true;
      if (s.yStart === '-Inf' || s.yEnd === '-Inf') hasNegInf = true;
      if (typeof s.yStart === 'number' && Number.isFinite(s.yStart)) {
        rawVals.push({ val: s.yStart, label: s.yStartLabel ?? formatNumCompact(s.yStart, locale) });
      }
      if (typeof s.yEnd === 'number' && Number.isFinite(s.yEnd)) {
        rawVals.push({ val: s.yEnd, label: s.yEndLabel ?? formatNumCompact(s.yEnd, locale) });
      }
    }

    rawVals.sort((a, b) => a.val - b.val);
    const uniq: Array<{ val: number; label: string }> = [];
    for (const item of rawVals) {
      const cleanVal = Math.abs(item.val) < 1e-12 ? 0 : item.val;
      if (uniq.length === 0 || Math.abs(cleanVal - uniq[uniq.length - 1].val) > 1e-8) {
        uniq.push({ val: cleanVal, label: item.label });
      }
    }

    const finTop = hasPosInf ? plotTopY + 34 : plotTopY + 12;
    const finBot = hasNegInf ? plotBottomY - 34 : plotBottomY - 12;

    if (uniq.length === 0) {
      // Purely infinite branch(es) e.g. -Inf -> +Inf: map 0 to midpoint, ±10 to margins
      const mid = (finTop + finBot) / 2;
      return new CoordinateMapper(
        [
          { value: -10, visualY: finBot, label: '−10' },
          { value: 0, visualY: mid, label: '0' },
          { value: 10, visualY: finTop, label: '10' },
        ],
        plotTopY,
        plotBottomY
      );
    }

    if (uniq.length === 1) {
      const v0 = uniq[0];
      const mid = (finTop + finBot) / 2;
      // Add symmetric virtual anchors around v0 so ±1..±10 remain draggable even when only 1 finite value exists!
      const span = Math.max(1, Math.abs(v0.val) * 0.25);
      const stepPx = Math.min(48, Math.max(24, (finBot - finTop) * 0.35));
      return new CoordinateMapper(
        [
          { value: v0.val - span, visualY: Math.min(finBot, mid + stepPx), label: formatNumCompact(v0.val - span, locale) },
          { value: v0.val, visualY: mid, label: v0.label },
          { value: v0.val + span, visualY: Math.max(finTop, mid - stepPx), label: formatNumCompact(v0.val + span, locale) },
        ],
        plotTopY,
        plotBottomY
      );
    }

    // Multiple finite values: blend rank spacing (60%) + linear value spacing (40%)
    // guaranteeing strict top-down ordering with safe visual separation
    const vMin = uniq[0].val;
    const vMax = uniq[uniq.length - 1].val;
    const vSpan = Math.max(1e-9, vMax - vMin);
    const totalPxSpan = Math.max(24, finBot - finTop);
    const anchors: AnchorPoint[] = uniq.map((item, idx) => {
      const rankFrac = idx / (uniq.length - 1);
      const valFrac = (item.val - vMin) / vSpan;
      const frac = 0.6 * rankFrac + 0.4 * valFrac;
      return {
        value: item.val,
        visualY: finBot - frac * totalPxSpan,
        label: item.label,
      };
    });

    return new CoordinateMapper(anchors, plotTopY, plotBottomY);
  }

  getAnchors(): AnchorPoint[] {
    return this.anchors.slice();
  }

  getBounds(): { plotTopY: number; plotBottomY: number; minValue: number; maxValue: number } {
    if (this.anchors.length === 0) {
      return { plotTopY: this.plotTopY, plotBottomY: this.plotBottomY, minValue: -10, maxValue: 10 };
    }
    const minAnchor = this.anchors[0];
    const maxAnchor = this.anchors[this.anchors.length - 1];
    const step = Math.max(1, (maxAnchor.value - minAnchor.value) * 0.35 || 3);
    return {
      plotTopY: this.plotTopY,
      plotBottomY: this.plotBottomY,
      minValue: minAnchor.value - step,
      maxValue: maxAnchor.value + step,
    };
  }

  valueToVisualY(val: number): number {
    if (!Number.isFinite(val)) {
      return val > 0 ? this.plotTopY + 4 : this.plotBottomY - 4;
    }
    if (this.anchors.length === 0) return (this.plotTopY + this.plotBottomY) / 2;
    if (this.anchors.length === 1) {
      const a = this.anchors[0];
      return Math.max(this.plotTopY + 4, Math.min(this.plotBottomY - 4, a.visualY - (val - a.value) * 14));
    }

    const first = this.anchors[0];
    const last = this.anchors[this.anchors.length - 1];

    if (val <= first.value) {
      const next = this.anchors[1];
      const slope = (next.visualY - first.visualY) / (next.value - first.value);
      const ext = first.visualY + slope * (val - first.value);
      return Math.max(this.plotTopY + 4, Math.min(this.plotBottomY - 4, ext));
    }

    if (val >= last.value) {
      const prev = this.anchors[this.anchors.length - 2];
      const slope = (last.visualY - prev.visualY) / (last.value - prev.value);
      const ext = last.visualY + slope * (val - last.value);
      return Math.max(this.plotTopY + 4, Math.min(this.plotBottomY - 4, ext));
    }

    for (let i = 0; i < this.anchors.length - 1; i++) {
      const a = this.anchors[i];
      const b = this.anchors[i + 1];
      if (val >= a.value && val <= b.value) {
        const t = (val - a.value) / (b.value - a.value);
        return a.visualY + t * (b.visualY - a.visualY);
      }
    }
    return (this.plotTopY + this.plotBottomY) / 2;
  }

  visualYToValue(pxY: number): number {
    const clampedY = Math.max(this.plotTopY + 4, Math.min(this.plotBottomY - 4, pxY));
    if (this.anchors.length === 0) return 0;
    if (this.anchors.length === 1) {
      const a = this.anchors[0];
      return a.value + (a.visualY - clampedY) / 14;
    }

    const first = this.anchors[0]; // smallest value, highest pixelY (closest to bottom)
    const last = this.anchors[this.anchors.length - 1]; // largest value, lowest pixelY (closest to top)

    if (clampedY >= first.visualY) {
      const next = this.anchors[1];
      const invSlope = (next.value - first.value) / (next.visualY - first.visualY);
      return first.value + invSlope * (clampedY - first.visualY);
    }

    if (clampedY <= last.visualY) {
      const prev = this.anchors[this.anchors.length - 2];
      const invSlope = (last.value - prev.value) / (last.visualY - prev.visualY);
      return last.value + invSlope * (clampedY - last.visualY);
    }

    for (let i = 0; i < this.anchors.length - 1; i++) {
      const a = this.anchors[i];
      const b = this.anchors[i + 1];
      if (clampedY <= a.visualY && clampedY >= b.visualY) {
        const denom = b.visualY - a.visualY;
        if (Math.abs(denom) < 1e-9) return a.value;
        const t = (clampedY - a.visualY) / denom;
        return a.value + t * (b.value - a.value);
      }
    }
    return first.value;
  }

  findSnapAnchor(pxY: number, thresholdPx = 8): AnchorPoint | null {
    let best: AnchorPoint | null = null;
    let bestDist = Infinity;
    for (const a of this.anchors) {
      const d = Math.abs(a.visualY - pxY);
      if (d <= thresholdPx && d < bestDist) {
        best = a;
        bestDist = d;
      }
    }
    return best;
  }
}

// ============================================================
// INTERACTIVE SEGMENT TABLE GEOMETRY & SVG OVERLAY GENERATOR
// ============================================================

export interface InteractiveHitVisual {
  hitX: number;
  hitY: number;
  xHeaderY: number;
  xLabel: string;
  isTangent: boolean;
  isBoundaryHit: boolean;
  note: string;
}

export interface InteractiveTableScene {
  baseSvgString: string;
  width: number;
  height: number;
  gridLeftX: number;
  gridRightX: number;
  yRowX0: number;
  rowXH: number;
  yRowFp0: number;
  rowFpH: number;
  yRowF0: number;
  rowFH: number;
  plotTopY: number;
  plotBottomY: number;
  mapper: CoordinateMapper;
  lineY: number;
  hitVisuals: InteractiveHitVisual[];
}

const INTER_FONT_X = 13.5;
const INTER_FONT_FX = 13.5;
const INTER_FONT_LIM = 13;
const MAX_INTER_VALUE_PX = 132;
const MAX_INTER_SIDE_PX = 100;
const INTER_PAD_SIDE = 14;
const INTER_BOX_PAD = 8;
const INTER_MIN_ARROW_CLEAR = 50;
const INTER_MIN_SPAN = 114;

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function estW(text: string, fontSize = 13.5): number {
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

function fitInteractiveLabel(
  rawText: string,
  numericVal: NumOrInf | undefined,
  maxPx: number,
  fontSize: number
): { text: string; fullText: string; wasTruncated: boolean; pixelWidth: number } {
  const initialW = estW(rawText, fontSize);
  if (initialW <= maxPx || rawText.includes('∞') || rawText === '∄' || rawText === '?') {
    return { text: rawText, fullText: rawText, wasTruncated: false, pixelWidth: initialW };
  }

  if (typeof numericVal === 'number' && Number.isFinite(numericVal)) {
    const dec = new Decimal(numericVal);
    const isExactSym = /[π√]|arc|ln|log|exp|sin|cos|tan|cot|\//.test(rawText);
    const prefix = isExactSym ? '≈' : '';
    const formatCandidate = (s: string): string => `${prefix}${s.replace(/-/g, '−')}`;
    const trimZero = (s: string): string =>
      s.includes('.') && !s.includes('e') && !s.includes('E') ? s.replace(/\.?0+$/, '') : s;

    for (const sig of [11, 9, 8, 7, 6, 5, 4, 3]) {
      const cand = formatCandidate(trimZero(dec.toSignificantDigits(sig).toString()));
      const candW = estW(cand, fontSize);
      if (candW <= maxPx) {
        return { text: cand, fullText: rawText, wasTruncated: true, pixelWidth: candW };
      }
    }
    for (const expDigits of [5, 4, 3, 2, 1, 0]) {
      const cand = formatCandidate(dec.toExponential(expDigits));
      const candW = estW(cand, fontSize);
      if (candW <= maxPx) {
        return { text: cand, fullText: rawText, wasTruncated: true, pixelWidth: candW };
      }
    }
  }

  let trimmed = rawText;
  while (trimmed.length > 2 && estW(`${trimmed}…`, fontSize) > maxPx) {
    trimmed = trimmed.slice(0, -1);
  }
  const finalStr = `${trimmed}…`;
  return { text: finalStr, fullText: rawText, wasTruncated: true, pixelWidth: estW(finalStr, fontSize) };
}

function rayBoxExit(ux: number, uy: number, hw: number, hh: number): number {
  const tx = Math.abs(ux) > 1e-9 ? hw / Math.abs(ux) : 1e9;
  const ty = Math.abs(uy) > 1e-9 ? hh / Math.abs(uy) : 1e9;
  return Math.min(tx, ty);
}

/**
 * Builds an interactive variation table SVG + CoordinateMapper + exact projected hit dots
 * directly from MonotonicSegment[] so y = m (or g(m), |f(x)|, f(|x|), f(u(x))) cuts
 * every branch arrow cleanly at the exact horizontal coordinate lineY.
 */
export function buildInteractiveTableScene(
  segments: MonotonicSegment[],
  evaluation: IntersectionEvaluation,
  options: {
    mode: IntersectionMode;
    theme: 'dark' | 'light';
    locale: VTFsLocale;
    titleLabel?: string;
    yHeaderLabel?: string;
    xHeaderLabel?: string;
  }
): InteractiveTableScene {
  const { theme, locale, mode } = options;
  const isEn = locale === 'en';
  const palette =
    theme === 'dark'
      ? {
          bg: '#0E1013',
          headerBg: '#1C2027',
          border: 'rgba(255,255,255,0.14)',
          textPrimary: '#F2F4F7',
          textSecondary: '#9BA3B0',
          signPos: '#5BB98C',
          signNeg: '#DC7B84',
          signZero: '#F2F4F7',
          arrow: '#5BB98C',
          arrowDim: 'rgba(155, 163, 176, 0.30)',
          infText: '#62C3CF',
          asymptoteBar: '#788292',
          slashStroke: '#5BB98C',
          slashBg: 'rgba(91, 185, 140, 0.08)',
          cutHighlight: '#E0B46A',
        }
      : {
          bg: '#ffffff',
          headerBg: '#f8fafc',
          border: '#cbd5e1',
          textPrimary: '#0f172a',
          textSecondary: '#475569',
          signPos: '#059669',
          signNeg: '#e11d48',
          signZero: '#0f172a',
          arrow: '#0284c7',
          arrowDim: 'rgba(100, 116, 139, 0.35)',
          infText: '#0369a1',
          asymptoteBar: '#475569',
          slashStroke: '#16a34a',
          slashBg: 'rgba(22, 163, 74, 0.05)',
          cutHighlight: '#ea580c',
        };

  const padX = 16;
  const padTop = 16;
  const padBot = 16;
  const yRowTitle =
    options.yHeaderLabel ??
    (mode === 'abs_outer_f'
      ? '|f(x)|'
      : mode === 'abs_inner_x'
        ? 'f(|x|)'
        : mode === 'composite_u_x'
          ? 'f(u(x))'
          : 'f(x)');
  const fpRowTitle =
    mode === 'abs_outer_f' || mode === 'abs_inner_x' || mode === 'composite_u_x'
      ? isEn
        ? 'Sign'
        : 'Chiều'
      : 'f′(x)';
  const xRowTitle = options.xHeaderLabel ?? 'x';
  const labelColW = Math.max(
    76,
    Math.ceil(Math.max(estW(xRowTitle, 14), estW(fpRowTitle, 13.5), estW(yRowTitle, 13.5)) + 24)
  );
  const rowXH = 46;
  const rowFpH = 44;
  const rowFH = 204;
  const tableH = rowXH + rowFpH + rowFH;
  const titleBarH = options.titleLabel ? 26 : 0;

  const yRowX0 = padTop + titleBarH;
  const yRowFp0 = yRowX0 + rowXH;
  const yRowF0 = yRowFp0 + rowFpH;
  const yRowFEnd = yRowF0 + rowFH;
  const plotTopY = yRowF0 + 18;
  const plotBottomY = yRowFEnd - 18;

  const mapper = CoordinateMapper.fromSegments(segments, plotTopY, plotBottomY, locale);

  const yForNumOrInf = (v: NumOrInf): number => {
    if (v === '+Inf') return plotTopY + 12;
    if (v === '-Inf') return plotBottomY - 12;
    return mapper.valueToVisualY(v);
  };

  // Build ordered node columns from segments
  interface ColNode {
    xVal: NumOrInf;
    xLabel: string;
    isInf: boolean;
    inDomain: boolean;
    leftYVal?: NumOrInf;
    rightYVal?: NumOrInf;
    leftYLabel?: string;
    rightYLabel?: string;
    leftVisualY?: number;
    rightVisualY?: number;
    canHitLeft: boolean;
    canHitRight: boolean;
  }

  const cols: ColNode[] = [];
  if (segments.length > 0) {
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const leftYVis = s.inDomain ? yForNumOrInf(s.yStart) : (plotTopY + plotBottomY) / 2;
      const rightYVis = s.inDomain ? yForNumOrInf(s.yEnd) : (plotTopY + plotBottomY) / 2;
      const xSLbl = s.xStartLabel ?? formatNumCompact(s.xStart, locale);
      const xELbl = s.xEndLabel ?? formatNumCompact(s.xEnd, locale);
      const ySLbl = s.inDomain ? s.yStartLabel ?? formatNumCompact(s.yStart, locale) : undefined;
      const yELbl = s.inDomain ? s.yEndLabel ?? formatNumCompact(s.yEnd, locale) : undefined;

      if (i === 0) {
        cols.push({
          xVal: s.xStart,
          xLabel: xSLbl,
          isInf: s.xStart === '-Inf' || s.xStart === '+Inf',
          inDomain: s.xStartBracket === '[' && s.inDomain,
          rightYVal: s.inDomain ? s.yStart : undefined,
          rightYLabel: ySLbl,
          rightVisualY: rightYVis === undefined ? undefined : leftYVis,
          canHitLeft: false,
          canHitRight: s.canHitStartAsRoot,
        });
      } else {
        const prevCol = cols[cols.length - 1];
        if (s.inDomain) {
          prevCol.rightYVal = s.yStart;
          prevCol.rightYLabel = ySLbl;
          prevCol.rightVisualY = leftYVis;
          prevCol.canHitRight = s.canHitStartAsRoot;
          if (s.xStartBracket === '[') prevCol.inDomain = true;
        }
      }

      cols.push({
        xVal: s.xEnd,
        xLabel: xELbl,
        isInf: s.xEnd === '-Inf' || s.xEnd === '+Inf',
        inDomain: s.xEndBracket === ']' && s.inDomain,
        leftYVal: s.inDomain ? s.yEnd : undefined,
        leftYLabel: yELbl,
        leftVisualY: rightYVis,
        canHitLeft: s.canHitEndAsRoot,
        canHitRight: false,
      });
    }
  }

  interface FittedColInfo {
    xFitted: ReturnType<typeof fitInteractiveLabel>;
    sameAnchor: boolean;
    centerFitted?: ReturnType<typeof fitInteractiveLabel>;
    centerCy?: number;
    leftFitted?: ReturnType<typeof fitInteractiveLabel>;
    rightFitted?: ReturnType<typeof fitInteractiveLabel>;
    colHalfLeft: number;
    colHalfRight: number;
    boxLeftExtent: number;
    boxRightExtent: number;
  }

  const fittedCols: FittedColInfo[] = cols.map((c, i) => {
    const xFitted = fitInteractiveLabel(c.xLabel, c.xVal, MAX_INTER_VALUE_PX, INTER_FONT_X);
    const xHalf = xFitted.pixelWidth / 2 + INTER_PAD_SIDE;

    const sameAnchor = Boolean(
      c.leftYLabel &&
        c.rightYLabel &&
        c.leftVisualY !== undefined &&
        c.rightVisualY !== undefined &&
        Math.abs(c.leftVisualY - c.rightVisualY) < 4 &&
        c.leftYLabel === c.rightYLabel &&
        c.inDomain
    );

    const canCenterSingleSide =
      (i === 0 && Boolean(c.rightYLabel) && (c.inDomain || c.isInf)) ||
      (i === cols.length - 1 && Boolean(c.leftYLabel) && (c.inDomain || c.isInf));

    if (sameAnchor || canCenterSingleSide) {
      const rawLbl = sameAnchor ? c.leftYLabel! : i === 0 ? c.rightYLabel! : c.leftYLabel!;
      const yNum = sameAnchor ? c.leftYVal : i === 0 ? c.rightYVal : c.leftYVal;
      const cy = sameAnchor ? c.leftVisualY! : i === 0 ? c.rightVisualY! : c.leftVisualY!;
      const centerFitted = fitInteractiveLabel(rawLbl, yNum, MAX_INTER_VALUE_PX, INTER_FONT_FX);
      const half = centerFitted.pixelWidth / 2 + INTER_PAD_SIDE;
      const boxHalf = centerFitted.pixelWidth / 2 + INTER_BOX_PAD;
      return {
        xFitted,
        sameAnchor: true,
        centerFitted,
        centerCy: cy,
        colHalfLeft: Math.max(xHalf, half),
        colHalfRight: Math.max(xHalf, half),
        boxLeftExtent: boxHalf,
        boxRightExtent: boxHalf,
      };
    }

    const leftFitted =
      c.leftYLabel && c.leftVisualY !== undefined
        ? fitInteractiveLabel(c.leftYLabel, c.leftYVal, MAX_INTER_SIDE_PX, INTER_FONT_LIM)
        : undefined;
    const rightFitted =
      c.rightYLabel && c.rightVisualY !== undefined
        ? fitInteractiveLabel(c.rightYLabel, c.rightYVal, MAX_INTER_SIDE_PX, INTER_FONT_LIM)
        : undefined;

    const fLeft = leftFitted ? 9 + leftFitted.pixelWidth + INTER_PAD_SIDE : 16;
    const fRight = rightFitted ? 9 + rightFitted.pixelWidth + INTER_PAD_SIDE : 16;
    return {
      xFitted,
      sameAnchor: false,
      leftFitted,
      rightFitted,
      colHalfLeft: Math.max(xHalf, fLeft),
      colHalfRight: Math.max(xHalf, fRight),
      boxLeftExtent: leftFitted ? 9 + leftFitted.pixelWidth + INTER_BOX_PAD : 8,
      boxRightExtent: rightFitted ? 9 + rightFitted.pixelWidth + INTER_BOX_PAD : 8,
    };
  });

  // Measure horizontal columns strictly in pixels
  const gridLeftX = padX + labelColW;
  const colX: number[] = [];
  let curX = gridLeftX + (fittedCols.length > 0 ? Math.max(36, fittedCols[0].colHalfLeft + 12) : 48);
  for (let i = 0; i < fittedCols.length; i++) {
    colX.push(curX);
    if (i < fittedCols.length - 1) {
      const segActive = Boolean(segments[i]?.inDomain);
      const labelSpan = fittedCols[i].colHalfRight + fittedCols[i + 1].colHalfLeft + 24;
      const step = segActive
        ? Math.max(
            INTER_MIN_SPAN,
            labelSpan,
            fittedCols[i].boxRightExtent + fittedCols[i + 1].boxLeftExtent + INTER_MIN_ARROW_CLEAR
          )
        : Math.max(78, labelSpan);
      curX += step;
    }
  }
  const endMargin = fittedCols.length > 0 ? Math.max(36, fittedCols[fittedCols.length - 1].colHalfRight + 12) : 48;
  const naturalTableRightX = (fittedCols.length > 0 ? colX[fittedCols.length - 1] : gridLeftX + 80) + endMargin;
  const titleMinRightX = options.titleLabel ? padX + estW(options.titleLabel, 13) + 12 : 0;
  let tableRightX = naturalTableRightX;
  if (titleMinRightX > tableRightX && colX.length > 1) {
    const extra = titleMinRightX - tableRightX;
    for (let i = 1; i < colX.length; i++) {
      colX[i] += (extra * i) / (colX.length - 1);
    }
    tableRightX = titleMinRightX;
  }
  const gridRightX = tableRightX;
  const totalW = Math.round(Math.max(tableRightX, titleMinRightX) + padX);
  const totalH = Math.round(yRowFEnd + padBot);
  const tableW = tableRightX - padX;

  const elements: string[] = [];
  elements.push(`
  <defs>
    <pattern id="vtfs-inter-slash-${theme}" width="12" height="12" patternUnits="userSpaceOnUse">
      <rect width="12" height="12" fill="${palette.slashBg}" />
      <path d="M-3,15 L15,-3 M-3,3 L3,-3 M9,15 L15,9" stroke="${palette.slashStroke}" stroke-width="1.65" stroke-linecap="square" />
    </pattern>
  </defs>`);
  elements.push(`<rect x="0" y="0" width="${totalW}" height="${totalH}" rx="6" fill="${palette.bg}" />`);

  if (options.titleLabel) {
    elements.push(
      `<text x="${padX}" y="${padTop + 13}" text-anchor="start" dominant-baseline="central" fill="${palette.infText}" font-family="'Plus Jakarta Sans', sans-serif" font-size="13" font-weight="600">${escapeXml(options.titleLabel)}</text>`
    );
  }

  elements.push(`<rect x="${padX}" y="${yRowX0}" width="${labelColW}" height="${tableH}" fill="${palette.headerBg}" />`);

  // Hatched regions for out-of-domain segments
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (!s.inDomain) {
      const x1 = i === 0 && s.xStart === '-Inf' ? gridLeftX : colX[i];
      const x2 = i === segments.length - 1 && s.xEnd === '+Inf' ? tableRightX : colX[i + 1];
      elements.push(
        `<rect x="${x1}" y="${yRowFp0}" width="${x2 - x1}" height="${rowFpH + rowFH}" fill="url(#vtfs-inter-slash-${theme})" />`
      );
      elements.push(
        `<line x1="${colX[i]}" y1="${yRowFp0}" x2="${colX[i]}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.3" />`,
        `<line x1="${colX[i + 1]}" y1="${yRowFp0}" x2="${colX[i + 1]}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.3" />`
      );
    }
  }

  // Table Frame
  elements.push(`<rect x="${padX}" y="${yRowX0}" width="${tableW}" height="${tableH}" fill="none" stroke="${palette.border}" stroke-width="1.5" />`);
  elements.push(`<line x1="${gridLeftX}" y1="${yRowX0}" x2="${gridLeftX}" y2="${yRowFEnd}" stroke="${palette.border}" stroke-width="1.5" />`);
  elements.push(`<line x1="${padX}" y1="${yRowFp0}" x2="${tableRightX}" y2="${yRowFp0}" stroke="${palette.border}" stroke-width="1.25" />`);
  elements.push(`<line x1="${padX}" y1="${yRowF0}" x2="${tableRightX}" y2="${yRowF0}" stroke="${palette.border}" stroke-width="1.25" />`);

  const hCX = padX + labelColW / 2;
  elements.push(
    `<text x="${hCX}" y="${yRowX0 + rowXH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="14" font-style="italic" font-weight="600">${escapeXml(xRowTitle)}</text>`,
    `<text x="${hCX}" y="${yRowFp0 + rowFpH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="13.5" font-style="italic" font-weight="600">${escapeXml(fpRowTitle)}</text>`,
    `<text x="${hCX}" y="${yRowF0 + rowFH / 2}" text-anchor="middle" dominant-baseline="central" fill="${palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="13.5" font-style="italic" font-weight="600">${escapeXml(yRowTitle)}</text>`
  );

  const rightBoxes: Array<{ cx: number; cy: number; hw: number; hh: number } | undefined> = [];
  const leftBoxes: Array<{ cx: number; cy: number; hw: number; hh: number } | undefined> = [];

  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    const fc = fittedCols[i];
    const cx = colX[i];
    const xCol = c.isInf ? palette.infText : palette.textPrimary;
    const xTTag = fc.xFitted.wasTruncated ? `<title>${escapeXml(fc.xFitted.fullText)}</title>` : '';
    elements.push(
      `<text x="${cx}" y="${yRowX0 + rowXH / 2}" text-anchor="middle" dominant-baseline="central" fill="${xCol}" font-family="'IBM Plex Mono', monospace" font-size="${INTER_FONT_X}" font-weight="600">${xTTag}${escapeXml(fc.xFitted.text)}</text>`
    );

    const isInternal = i > 0 && i < cols.length - 1;
    if (!c.isInf) {
      if (!c.inDomain) {
        elements.push(
          `<line x1="${cx - 2.4}" y1="${yRowFp0 + 4}" x2="${cx - 2.4}" y2="${yRowFEnd - 4}" stroke="${palette.asymptoteBar}" stroke-width="1.5" />`,
          `<line x1="${cx + 2.4}" y1="${yRowFp0 + 4}" x2="${cx + 2.4}" y2="${yRowFEnd - 4}" stroke="${palette.asymptoteBar}" stroke-width="1.5" />`
        );
      } else if (isInternal) {
        const fpMidY = yRowFp0 + rowFpH / 2;
        elements.push(
          `<line x1="${cx}" y1="${yRowFp0 + 2}" x2="${cx}" y2="${fpMidY - 10}" stroke="${palette.border}" stroke-width="1.15" stroke-dasharray="3 3" />`,
          `<line x1="${cx}" y1="${fpMidY + 10}" x2="${cx}" y2="${yRowF0 - 2}" stroke="${palette.border}" stroke-width="1.15" stroke-dasharray="3 3" />`,
          `<text x="${cx}" y="${fpMidY}" text-anchor="middle" dominant-baseline="central" fill="${palette.signZero}" font-family="'IBM Plex Mono', monospace" font-size="${INTER_FONT_FX}" font-weight="600">0</text>`
        );
      }
    }

    if (fc.sameAnchor && fc.centerFitted && fc.centerCy !== undefined) {
      const lbl = fc.centerFitted.text;
      const cy = fc.centerCy;
      const w = fc.centerFitted.pixelWidth;
      const isInfY = lbl.includes('∞');
      const tTag = fc.centerFitted.wasTruncated ? `<title>${escapeXml(fc.centerFitted.fullText)}</title>` : '';
      elements.push(
        `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" fill="${isInfY ? palette.infText : palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="${INTER_FONT_FX}" font-weight="600">${tTag}${escapeXml(lbl)}</text>`
      );
      const box = { cx, cy, hw: w / 2 + INTER_BOX_PAD, hh: 15 };
      leftBoxes[i] = box;
      rightBoxes[i] = box;
    } else {
      if (fc.leftFitted && c.leftVisualY !== undefined) {
        const wL = fc.leftFitted.pixelWidth;
        const cy = c.leftVisualY;
        const isInfY = fc.leftFitted.text.includes('∞');
        const tTag = fc.leftFitted.wasTruncated ? `<title>${escapeXml(fc.leftFitted.fullText)}</title>` : '';
        elements.push(
          `<text x="${cx - 9}" y="${cy}" text-anchor="end" dominant-baseline="central" fill="${isInfY ? palette.infText : palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="${INTER_FONT_LIM}" font-weight="600">${tTag}${escapeXml(fc.leftFitted.text)}</text>`
        );
        leftBoxes[i] = { cx: cx - 9 - wL / 2, cy, hw: wL / 2 + INTER_BOX_PAD, hh: 14 };
      }
      if (fc.rightFitted && c.rightVisualY !== undefined) {
        const wR = fc.rightFitted.pixelWidth;
        const cy = c.rightVisualY;
        const isInfY = fc.rightFitted.text.includes('∞');
        const tTag = fc.rightFitted.wasTruncated ? `<title>${escapeXml(fc.rightFitted.fullText)}</title>` : '';
        elements.push(
          `<text x="${cx + 9}" y="${cy}" text-anchor="start" dominant-baseline="central" fill="${isInfY ? palette.infText : palette.textPrimary}" font-family="'IBM Plex Mono', monospace" font-size="${INTER_FONT_LIM}" font-weight="600">${tTag}${escapeXml(fc.rightFitted.text)}</text>`
        );
        rightBoxes[i] = { cx: cx + 9 + wR / 2, cy, hw: wR / 2 + INTER_BOX_PAD, hh: 14 };
      }
    }
  }

  const cutSet = new Set(evaluation.hits.map((h) => h.segmentId));
  const infSet = new Set(evaluation.degenerateInfiniteSegments);

  // Store arrow segment pixel endpoints per segmentId for exact hit projection
  const segArrowGeom = new Map<string, { sx: number; sy: number; ex: number; ey: number }>();

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.inDomain) continue;

    const midX = (colX[i] + colX[i + 1]) / 2;
    const fpMidY = yRowFp0 + rowFpH / 2;
    const dirCmp =
      typeof seg.yStart === 'number' && typeof seg.yEnd === 'number'
        ? Math.abs(seg.yStart - seg.yEnd) < 1e-12
          ? 0
          : seg.yEnd > seg.yStart
            ? 1
            : -1
        : seg.yEnd === '+Inf' || seg.yStart === '-Inf'
          ? 1
          : -1;

    const signChar = dirCmp > 0 ? '+' : dirCmp < 0 ? '−' : '0';
    const signColor = dirCmp > 0 ? palette.signPos : dirCmp < 0 ? palette.signNeg : palette.textSecondary;
    elements.push(
      `<text x="${midX}" y="${fpMidY}" text-anchor="middle" dominant-baseline="central" fill="${signColor}" font-family="'IBM Plex Mono', monospace" font-size="15" font-weight="700">${signChar}</text>`
    );

    const boxA = rightBoxes[i];
    const boxB = leftBoxes[i + 1];
    if (!boxA || !boxB) continue;

    const dx = boxB.cx - boxA.cx;
    const dy = boxB.cy - boxA.cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 10) continue;

    const ux = dx / dist;
    const uy = dy / dist;
    const trimA = rayBoxExit(ux, uy, boxA.hw, boxA.hh) + 5;
    const trimB = rayBoxExit(-ux, -uy, boxB.hw, boxB.hh) + 6;
    if (trimA + trimB >= dist - 8) continue;

    const sx = boxA.cx + ux * trimA;
    const sy = boxA.cy + uy * trimA;
    const ex = boxB.cx - ux * trimB;
    const ey = boxB.cy - uy * trimB;
    segArrowGeom.set(seg.id, { sx, sy, ex, ey });

    const isCut = cutSet.has(seg.id) || infSet.has(seg.id);
    const hasAnyCut = evaluation.hits.length > 0 || evaluation.degenerateInfiniteSegments.length > 0;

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

    const arrowColor = isCut
      ? palette.cutHighlight
      : hasAnyCut
        ? palette.arrowDim
        : dirCmp > 0
          ? palette.signPos
          : dirCmp < 0
            ? palette.signNeg
            : palette.arrow;

    elements.push(
      `<line x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${baseCenterX.toFixed(2)}" y2="${baseCenterY.toFixed(2)}" stroke="${arrowColor}" stroke-width="${isCut ? '2.8' : '2'}" stroke-linecap="round" />`
    );
    elements.push(
      `<polygon points="${ex.toFixed(2)},${ey.toFixed(2)} ${p1x.toFixed(2)},${p1y.toFixed(2)} ${p2x.toFixed(2)},${p2y.toFixed(2)}" fill="${arrowColor}" />`
    );
  }

  const lineY = Number.isFinite(evaluation.cutLevel)
    ? mapper.valueToVisualY(evaluation.cutLevel)
    : plotTopY - 8;

  // Project each valid deduplicated hit precisely onto its rendered arrow (or boundary column)
  const hitVisuals: InteractiveHitVisual[] = [];
  for (const hit of evaluation.hits) {
    const segIdx = segments.findIndex((s) => s.id === hit.segmentId);
    const seg = segments[segIdx];
    const geom = segArrowGeom.get(hit.segmentId);

    let hitX = (colX[0] ?? gridLeftX) + 40;
    const hitY = lineY;

    if (hit.isBoundaryHit && segIdx >= 0 && seg) {
      // Snap horizontally to the exact boundary column
      const nearStart =
        typeof seg.yStart === 'number' && Math.abs(hit.cutY - seg.yStart) < 1e-6 && seg.canHitStartAsRoot;
      hitX = nearStart ? colX[segIdx] : colX[segIdx + 1];
    } else if (geom) {
      const denomY = geom.ey - geom.sy;
      if (Math.abs(denomY) > 2) {
        const t = Math.max(0.02, Math.min(0.98, (lineY - geom.sy) / denomY));
        hitX = geom.sx + t * (geom.ex - geom.sx);
      } else {
        hitX = (geom.sx + geom.ex) / 2;
      }
    } else if (segIdx >= 0) {
      hitX = (colX[segIdx] + colX[segIdx + 1]) / 2;
    }

    hitVisuals.push({
      hitX,
      hitY,
      xHeaderY: yRowX0 + rowXH - 4,
      xLabel: formatNumCompact(hit.xApprox, locale),
      isTangent: hit.isTangent,
      isBoundaryHit: hit.isBoundaryHit,
      note: hit.note,
    });
  }

  const baseSvgString = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}">${elements.join('\n')}</svg>`;

  return {
    baseSvgString,
    width: totalW,
    height: totalH,
    gridLeftX,
    gridRightX,
    yRowX0,
    rowXH,
    yRowFp0,
    rowFpH,
    yRowF0,
    rowFH,
    plotTopY,
    plotBottomY,
    mapper,
    lineY,
    hitVisuals,
  };
}
