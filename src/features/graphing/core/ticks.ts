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
