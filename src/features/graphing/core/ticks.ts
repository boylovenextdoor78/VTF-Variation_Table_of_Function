export interface AxisTick {
  value: number;
  label: string;
  isZero: boolean;
}

export interface AxisTicksResult {
  majorStep: number;
  minorStep: number;
  major: AxisTick[];
  minor: number[];
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

export function formatTickNumber(val: number, step: number): string {
  if (Math.abs(val) < step * 1e-6) return '0';
  const abs = Math.abs(val);
  const sign = val < 0 ? '−' : '';

  if (abs >= 1e6 || abs < 1e-4) {
    const expStr = abs.toExponential(2).replace(/\.?0+e/, 'e').replace('-', '−');
    return `${sign}${expStr}`;
  }

  const stepOrder = step > 0 ? Math.floor(Math.log10(step)) : 0;
  const decimals = Math.min(8, Math.max(0, -stepOrder + 1));
  const rounded = Number(abs.toFixed(decimals));
  if (rounded === 0) return '0';
  const raw = rounded.toString();
  return `${sign}${raw}`;
}

function pickDecimalMajorStep(span: number, sizePx: number, targetSpacingPx: number): number {
  const maxTicks = Math.max(2, sizePx / Math.max(36, targetSpacingPx));
  const rawStep = span / maxTicks;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / pow10;

  let mult = 1;
  if (norm <= 1) mult = 1;
  else if (norm <= 2) mult = 2;
  else if (norm <= 5) mult = 5;
  else mult = 10;

  return mult * pow10;
}

const PI_FRACTIONS: Array<{ num: number; den: number }> = [
  { num: 1, den: 12 },
  { num: 1, den: 6 },
  { num: 1, den: 4 },
  { num: 1, den: 3 },
  { num: 1, den: 2 },
  { num: 1, den: 1 },
  { num: 2, den: 1 },
  { num: 4, den: 1 },
  { num: 5, den: 1 },
  { num: 10, den: 1 },
  { num: 20, den: 1 },
];

function formatPiTick(k: number, num: number, den: number): string {
  const totalNum = k * num;
  if (totalNum === 0) return '0';
  const g = gcdInt(totalNum, den);
  const n = totalNum / g;
  const d = den / g;
  const sign = n < 0 ? '−' : '';
  const absN = Math.abs(n);
  const coeff = absN === 1 ? '' : String(absN);
  return d === 1 ? `${sign}${coeff}π` : `${sign}${coeff}π/${d}`;
}

/** Formats n·π/d with reduced gcd, matching the periodic graph reference */
export function piText(n: number, d: number): string {
  const g = gcdInt(Math.round(n), Math.round(d));
  const rn = Math.round(n) / g;
  const rd = Math.round(d) / g;
  if (rn === 0) return '';
  const absN = Math.abs(rn);
  const t = (absN === 1 ? '' : String(absN)) + 'π' + (rd > 1 ? '/' + rd : '');
  return (rn < 0 ? '−' : '') + t;
}

/** Selects π-fraction tick denominator from [12, 6, 4, 3, 2, 1, 0.5, 0.25] ensuring >= 55px spacing */
export function pickPeriodicPiStep(xMin: number, xMax: number, widthPx: number): { den: number; step: number } {
  const span = Math.max(1e-9, xMax - xMin);
  const candidates = [12, 6, 4, 3, 2, 1, 0.5, 0.25];
  const den = candidates.find((d) => ((Math.PI / d) / span) * widthPx >= 55) ?? 0.125;
  return { den, step: Math.PI / den };
}

export function generateAxisTicks(
  min: number,
  max: number,
  sizePx: number,
  options?: { targetSpacingPx?: number; trigPi?: boolean }
): AxisTicksResult {
  const span = max - min;
  if (!(span > 0) || sizePx <= 0) {
    return { majorStep: 1, minorStep: 0.25, major: [], minor: [] };
  }

  const targetSpacing = options?.targetSpacingPx ?? 78;

  if (options?.trigPi) {
    const minVisibleStep = (span * Math.max(48, targetSpacing)) / sizePx;
    const chosen = PI_FRACTIONS.find((f) => (f.num * Math.PI) / f.den >= minVisibleStep);
    if (chosen && (chosen.num * Math.PI) / chosen.den <= span * 0.75) {
      const majorStep = (chosen.num * Math.PI) / chosen.den;
      const minorDiv = chosen.num === 1 && chosen.den <= 2 ? 2 : 2;
      const minorStep = majorStep / minorDiv;

      const kStart = Math.ceil(min / majorStep - 1e-9);
      const kEnd = Math.floor(max / majorStep + 1e-9);
      const major: AxisTick[] = [];
      for (let k = kStart; k <= kEnd && major.length < 60; k++) {
        major.push({
          value: k * majorStep,
          label: formatPiTick(k, chosen.num, chosen.den),
          isZero: k === 0,
        });
      }

      const mStart = Math.ceil(min / minorStep - 1e-9);
      const mEnd = Math.floor(max / minorStep + 1e-9);
      const minor: number[] = [];
      for (let m = mStart; m <= mEnd && minor.length < 240; m++) {
        if (m % minorDiv !== 0) minor.push(m * minorStep);
      }

      return { majorStep, minorStep, major, minor };
    }
  }

  const majorStep = pickDecimalMajorStep(span, sizePx, targetSpacing);
  const ratioToPow10 = majorStep / Math.pow(10, Math.floor(Math.log10(majorStep)));
  const minorDiv = Math.abs(ratioToPow10 - 2) < 1e-6 ? 4 : 5;
  const minorStep = majorStep / minorDiv;

  const kStart = Math.ceil(min / majorStep - 1e-9);
  const kEnd = Math.floor(max / majorStep + 1e-9);
  const major: AxisTick[] = [];
  for (let k = kStart; k <= kEnd && major.length < 80; k++) {
    const val = k * majorStep;
    const isZero = Math.abs(val) < majorStep * 1e-6;
    major.push({
      value: isZero ? 0 : val,
      label: formatTickNumber(val, majorStep),
      isZero,
    });
  }

  const mStart = Math.ceil(min / minorStep - 1e-9);
  const mEnd = Math.floor(max / minorStep + 1e-9);
  const minor: number[] = [];
  for (let m = mStart; m <= mEnd && minor.length < 320; m++) {
    if (m % minorDiv !== 0) minor.push(m * minorStep);
  }

  return { majorStep, minorStep, major, minor };
}

export interface SubTick {
  value: number;
  /** 0 = integer unit, 1 = 1/2, 2 = 1/4, 3 = 1/8, 4 = 1/16 */
  level: 0 | 1 | 2 | 3 | 4;
  isZero: boolean;
}

export interface AxisSubdivisionResult {
  division: 1 | 2 | 4 | 8 | 16;
  majorStep: number;
  ticks: SubTick[];
  major: AxisTick[];
  /** True when the finest subdivision (1 / division) is tighter than 5 px and was hidden */
  hiddenFinest: boolean;
  /** Finest visible subdivision level (0..4) */
  maxVisibleLevel: 0 | 1 | 2 | 3 | 4;
  /** True when even 1-unit ticks are < 5 px apart and we fell back to decimal major ticks */
  fallbackDecimal: boolean;
  /** Spacing in px of the finest requested subdivision (1 / division) */
  requestedStepPx: number;
}

export function formatReducedFraction(num: number, den: number): string {
  if (num === 0) return '0';
  const g = gcdInt(num, den);
  const n = num / g;
  const d = den / g;
  const sign = n < 0 ? '−' : '';
  const absN = Math.abs(n);
  return d === 1 ? `${sign}${absN}` : `${sign}${absN}/${d}`;
}

function dyadicLevel(k: number, div: number): 0 | 1 | 2 | 3 | 4 {
  const absK = Math.abs(k);
  if (absK % div === 0) return 0;
  let step = div / 2;
  let lvl = 1;
  while (step >= 1 && lvl <= 4) {
    if (absK % step === 0) return lvl as 1 | 2 | 3 | 4;
    step /= 2;
    lvl++;
  }
  return 4;
}

/**
 * Generates hierarchical axis ticks and gridlines for 1:1, 1:2, 1:4, 1:8, 1:16
 * subdivisions per mathematical unit. Automatically hides any level whose
 * spacing drops below 5 px (flagging hiddenFinest = true so the UI prompts
 * to zoom in) and emits reduced fraction labels when zoomed close enough.
 */
export function generateAxisSubdivisions(
  min: number,
  max: number,
  sizePx: number,
  division: 1 | 2 | 4 | 8 | 16,
  options?: { targetSpacingPx?: number; trigPi?: boolean }
): AxisSubdivisionResult {
  const span = max - min;
  if (!(span > 0) || sizePx <= 0) {
    return {
      division,
      majorStep: 1,
      ticks: [],
      major: [],
      hiddenFinest: false,
      maxVisibleLevel: 0,
      fallbackDecimal: false,
      requestedStepPx: 0,
    };
  }

  // Respect π fraction mode when explicitly toggled on Ox
  if (options?.trigPi) {
    const base = generateAxisTicks(min, max, sizePx, options);
    const ticks: SubTick[] = [
      ...base.major.map((t) => ({ value: t.value, level: 0 as const, isZero: t.isZero })),
      ...base.minor.map((v) => ({ value: v, level: 1 as const, isZero: false })),
    ];
    return {
      division,
      majorStep: base.majorStep,
      ticks,
      major: base.major,
      hiddenFinest: false,
      maxVisibleLevel: 1,
      fallbackDecimal: false,
      requestedStepPx: (sizePx / span) / division,
    };
  }

  const pxPerUnit = sizePx / span;
  const requestedStepPx = pxPerUnit / division;
  const maxRequestedLevel = Math.round(Math.log2(division)) as 0 | 1 | 2 | 3 | 4;

  // Determine the finest level whose spacing >= 5 px
  const MIN_SPACING_PX = 5;
  let maxVisibleLevel: 0 | 1 | 2 | 3 | 4 = 0;
  let foundVisible = false;
  for (let lvl = maxRequestedLevel; lvl >= 0; lvl--) {
    const spacingPx = pxPerUnit / Math.pow(2, lvl);
    if (spacingPx >= MIN_SPACING_PX) {
      maxVisibleLevel = lvl as 0 | 1 | 2 | 3 | 4;
      foundVisible = true;
      break;
    }
  }

  const hiddenFinest = requestedStepPx < MIN_SPACING_PX;

  // If even 1-unit ticks are denser than 5 px, fall back cleanly to decimal major ticks
  if (!foundVisible) {
    const base = generateAxisTicks(min, max, sizePx, {
      targetSpacingPx: options?.targetSpacingPx ?? 78,
      trigPi: false,
    });
    const ticks: SubTick[] = [
      ...base.major.map((t) => ({ value: t.value, level: 0 as const, isZero: t.isZero })),
      ...base.minor.map((v) => ({ value: v, level: 1 as const, isZero: false })),
    ];
    return {
      division,
      majorStep: base.majorStep,
      ticks,
      major: base.major,
      hiddenFinest: true,
      maxVisibleLevel: 0,
      fallbackDecimal: true,
      requestedStepPx,
    };
  }

  // Generate exact dyadic grid ticks up to maxVisibleLevel
  const effectiveDiv = Math.pow(2, maxVisibleLevel);
  const effectiveStep = 1 / effectiveDiv;
  const kStart = Math.ceil(min * effectiveDiv - 1e-9);
  const kEnd = Math.floor(max * effectiveDiv + 1e-9);
  const ticks: SubTick[] = [];
  const maxTickCap = Math.max(400, Math.ceil(sizePx / MIN_SPACING_PX) + 16);

  for (let k = kStart; k <= kEnd && ticks.length < maxTickCap; k++) {
    const lvl = dyadicLevel(k, effectiveDiv);
    ticks.push({
      value: k === 0 ? 0 : k * effectiveStep,
      level: lvl,
      isZero: k === 0,
    });
  }

  // Decide label level: prefer reduced fractions when zoomed in enough (>= 46 px apart)
  const MIN_LABEL_PX = 46;
  let labelLevel: 0 | 1 | 2 | 3 | 4 | -1 = -1;
  for (let lvl = maxVisibleLevel; lvl >= 0; lvl--) {
    const spacingPx = pxPerUnit / Math.pow(2, lvl);
    if (spacingPx >= MIN_LABEL_PX) {
      labelLevel = lvl as 0 | 1 | 2 | 3 | 4;
      break;
    }
  }

  const major: AxisTick[] = [];
  if (labelLevel >= 0) {
    const labelDiv = Math.pow(2, labelLevel);
    const labelStep = 1 / labelDiv;
    const lkStart = Math.ceil(min * labelDiv - 1e-9);
    const lkEnd = Math.floor(max * labelDiv + 1e-9);
    for (let k = lkStart; k <= lkEnd && major.length < 120; k++) {
      major.push({
        value: k === 0 ? 0 : k * labelStep,
        label: formatReducedFraction(k, labelDiv),
        isZero: k === 0,
      });
    }
    return {
      division,
      majorStep: labelStep,
      ticks,
      major,
      hiddenFinest,
      maxVisibleLevel,
      fallbackDecimal: false,
      requestedStepPx,
    };
  }

  // Unit spacing is between 5 px and 46 px: keep integer gridlines, pick sparser readable labels
  const decimalLabels = generateAxisTicks(min, max, sizePx, {
    targetSpacingPx: options?.targetSpacingPx ?? 78,
    trigPi: false,
  });
  return {
    division,
    majorStep: decimalLabels.majorStep,
    ticks,
    major: decimalLabels.major,
    hiddenFinest,
    maxVisibleLevel,
    fallbackDecimal: false,
    requestedStepPx,
  };
}
