import {
  DEFAULT_AXIS_OPTIONS,
  DEFAULT_MODE1_OVERLAYS,
  GraphingPersistedState,
  MAX_STUDIO_CURVES,
  Mode1OverlayOptions,
  STUDIO_COLORS,
  StudioCurveItem,
} from './types';
import { DEFAULT_VIEWPORT, isValidViewport } from './viewport';

export const GRAPHING_STORAGE_KEY = 'vtfs.graphing.v1';
const MAX_STORAGE_BYTES = 32 * 1024;

export const DEFAULT_STUDIO_CURVES: StudioCurveItem[] = [
  { id: 'st_1', expr: 'x^2/9 + y^2/4 = 1', color: STUDIO_COLORS[0], visible: true, lineStyle: 'solid' },
  { id: 'st_2', expr: 'y = x^2/3 - 2', color: STUDIO_COLORS[1], visible: true, lineStyle: 'solid' },
];

export function createInitialGraphingState(): GraphingPersistedState {
  return {
    version: 1,
    mode: 'sync',
    viewport: { ...DEFAULT_VIEWPORT },
    axisOptions: { ...DEFAULT_AXIS_OPTIONS },
    mode1Overlays: { ...DEFAULT_MODE1_OVERLAYS },
    studioCurves: DEFAULT_STUDIO_CURVES.map((c) => ({ ...c })),
  };
}

function sanitizeStudioCurves(raw: unknown): StudioCurveItem[] {
  if (!Array.isArray(raw)) return DEFAULT_STUDIO_CURVES.map((c) => ({ ...c }));
  const out: StudioCurveItem[] = [];
  for (const item of raw.slice(0, MAX_STUDIO_CURVES)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.expr !== 'string') continue;
    out.push({
      id: r.id.slice(0, 40),
      expr: r.expr.slice(0, 180),
      color: typeof r.color === 'string' ? r.color : STUDIO_COLORS[out.length % STUDIO_COLORS.length],
      visible: typeof r.visible === 'boolean' ? r.visible : true,
      lineStyle: r.lineStyle === 'dashed' ? 'dashed' : 'solid',
      showPoints: typeof r.showPoints === 'boolean' ? r.showPoints : true,
    });
  }
  return out;
}

function sanitizeMode1Overlays(raw: unknown): Mode1OverlayOptions {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MODE1_OVERLAYS };
  const r = raw as Record<string, unknown>;
  return {
    showAsymptotes: typeof r.showAsymptotes === 'boolean' ? r.showAsymptotes : true,
    showMarkers: typeof r.showMarkers === 'boolean' ? r.showMarkers : true,
    showInflections: typeof r.showInflections === 'boolean' ? r.showInflections : true,
    showLineM: typeof r.showLineM === 'boolean' ? r.showLineM : false,
    mValue: typeof r.mValue === 'number' && Number.isFinite(r.mValue) ? r.mValue : 0,
  };
}

export function loadGraphingState(): GraphingPersistedState {
  const fallback = createInitialGraphingState();
  if (typeof window === 'undefined') return fallback;

  try {
    const raw = window.localStorage.getItem(GRAPHING_STORAGE_KEY);
    if (!raw || raw.length > MAX_STORAGE_BYTES) return fallback;

    const parsed = JSON.parse(raw) as Partial<GraphingPersistedState> | null;
    if (!parsed || parsed.version !== 1) return fallback;

    const mode = parsed.mode === 'studio' || parsed.mode === 'sync' ? parsed.mode : 'sync';
    const viewport = isValidViewport(parsed.viewport) ? parsed.viewport : fallback.viewport;
    const rawOpts = parsed.axisOptions as Record<string, unknown> | undefined;

    const rawDiv = rawOpts?.gridDivision;
    const gridDivision =
      rawDiv === 1 || rawDiv === 2 || rawDiv === 4 || rawDiv === 8 || rawDiv === 16
        ? rawDiv
        : DEFAULT_AXIS_OPTIONS.gridDivision;

    const axisOptions = {
      showGrid: typeof rawOpts?.showGrid === 'boolean' ? rawOpts.showGrid : DEFAULT_AXIS_OPTIONS.showGrid,
      showMinorGrid:
        typeof rawOpts?.showMinorGrid === 'boolean' ? rawOpts.showMinorGrid : DEFAULT_AXIS_OPTIONS.showMinorGrid,
      showAxes: typeof rawOpts?.showAxes === 'boolean' ? rawOpts.showAxes : DEFAULT_AXIS_OPTIONS.showAxes,
      showLabels: typeof rawOpts?.showLabels === 'boolean' ? rawOpts.showLabels : DEFAULT_AXIS_OPTIONS.showLabels,
      lockAspectRatio:
        typeof rawOpts?.lockAspectRatio === 'boolean'
          ? rawOpts.lockAspectRatio
          : DEFAULT_AXIS_OPTIONS.lockAspectRatio,
      trigTicks: typeof rawOpts?.trigTicks === 'boolean' ? rawOpts.trigTicks : DEFAULT_AXIS_OPTIONS.trigTicks,
      gridDivision,
    };

    return {
      version: 1,
      mode,
      viewport,
      axisOptions,
      mode1Overlays: sanitizeMode1Overlays(parsed.mode1Overlays),
      studioCurves: sanitizeStudioCurves(parsed.studioCurves),
    };
  } catch {
    return fallback;
  }
}

export function saveGraphingState(state: GraphingPersistedState): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(state);
    if (serialized.length > MAX_STORAGE_BYTES) return;
    window.localStorage.setItem(GRAPHING_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage denial
  }
}

export function clearGraphingState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GRAPHING_STORAGE_KEY);
  } catch {
    // Ignore storage denial
  }
}

export function createDebouncedStorageWriter(delayMs = 250) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: GraphingPersistedState | null = null;

  return {
    schedule(state: GraphingPersistedState) {
      pending = state;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (pending) {
          saveGraphingState(pending);
          pending = null;
        }
      }, delayMs);
    },
    flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (pending) {
        saveGraphingState(pending);
        pending = null;
      }
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
    },
  };
}
