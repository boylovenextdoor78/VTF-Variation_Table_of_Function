export type GraphMode = 'sync' | 'studio';

export type GraphTheme = 'dark' | 'light';

export interface GraphViewport {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export type GridDivision = 1 | 2 | 4 | 8 | 16;

export const GRID_DIVISIONS: readonly GridDivision[] = [1, 2, 4, 8, 16];

export interface AxisOptions {
  showGrid: boolean;
  showMinorGrid: boolean;
  showAxes: boolean;
  showLabels: boolean;
  lockAspectRatio: boolean;
  trigTicks: boolean;
  gridDivision: GridDivision;
}

export interface Mode1OverlayOptions {
  showAsymptotes: boolean;
  showMarkers: boolean;
  showInflections: boolean;
  showLineM: boolean;
  mValue: number;
}

export interface StudioCurveItem {
  id: string;
  expr: string;
  color: string;
  visible: boolean;
  lineStyle: 'solid' | 'dashed';
  showPoints?: boolean;
}

export interface PointerHoverState {
  screenX: number;
  screenY: number;
  worldX: number;
  worldY: number;
}

export interface ImplicitRenderResult {
  segments: Float32Array; // [x1, y1, x2, y2, ...]
  ineqRects?: Float32Array; // [x, y, w, h, ...] in world coords
}

export interface GraphingPersistedState {
  version: 1;
  mode: GraphMode;
  viewport: GraphViewport;
  axisOptions: AxisOptions;
  mode1Overlays?: Mode1OverlayOptions;
  studioCurves?: StudioCurveItem[];
}

export const DEFAULT_AXIS_OPTIONS: AxisOptions = {
  showGrid: true,
  showMinorGrid: true,
  showAxes: true,
  showLabels: true,
  lockAspectRatio: true,
  trigTicks: false,
  gridDivision: 1,
};

export const DEFAULT_MODE1_OVERLAYS: Mode1OverlayOptions = {
  showAsymptotes: true,
  showMarkers: true,
  showInflections: true,
  showLineM: false,
  mValue: 0,
};

export const MAX_STUDIO_CURVES = 3;

export const STUDIO_COLORS = [
  '#22d3ee',
  '#f97316',
  '#34d399',
  '#a78bfa',
  '#f43f5e',
  '#facc15',
];
