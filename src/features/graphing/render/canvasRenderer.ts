import { generateAxisSubdivisions } from '../core/ticks';
import { AxisOptions, GraphTheme, GraphViewport, PointerHoverState } from '../core/types';
import { worldToScreen } from '../core/viewport';

export interface RenderCanvasParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  viewport: GraphViewport;
  axisOptions: AxisOptions;
  theme: GraphTheme;
  hover: PointerHoverState | null;
}

interface ThemePalette {
  bg: string;
  minorGrid: string;
  majorGrid: string;
  axis: string;
  tick: string;
  label: string;
  axisName: string;
  crosshair: string;
  hoverDot: string;
}

const DARK_PALETTE: ThemePalette = {
  bg: '#090d16',
  minorGrid: 'rgba(148, 163, 184, 0.08)',
  majorGrid: 'rgba(148, 163, 184, 0.2)',
  axis: '#94a3b8',
  tick: '#cbd5e1',
  label: '#cbd5e1',
  axisName: '#f1f5f9',
  crosshair: 'rgba(34, 211, 238, 0.45)',
  hoverDot: '#22d3ee',
};

const LIGHT_PALETTE: ThemePalette = {
  bg: '#ffffff',
  minorGrid: 'rgba(15, 23, 42, 0.06)',
  majorGrid: 'rgba(15, 23, 42, 0.16)',
  axis: '#1e293b',
  tick: '#334155',
  label: '#334155',
  axisName: '#0f172a',
  crosshair: 'rgba(2, 132, 199, 0.5)',
  hoverDot: '#0284c7',
};

const clamp = (val: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, val));

function drawTextWithHalo(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, palette: ThemePalette) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = palette.bg;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = palette.label;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawArrowHead(ctx: CanvasRenderingContext2D, tipX: number, tipY: number, dirX: number, dirY: number, color: string) {
  const len = 8;
  const halfW = 3.4;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - dirX * len - dirY * halfW, tipY - dirY * len + dirX * halfW);
  ctx.lineTo(tipX - dirX * len + dirY * halfW, tipY - dirY * len - dirX * halfW);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function renderCoordinatePlane(params: RenderCanvasParams): void {
  const { ctx, width, height, dpr, viewport, axisOptions, theme, hover } = params;
  if (width <= 0 || height <= 0) return;

  const palette = theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  const xSub = generateAxisSubdivisions(viewport.xMin, viewport.xMax, width, axisOptions.gridDivision, {
    targetSpacingPx: 82,
    trigPi: axisOptions.trigTicks,
  });
  const ySub = generateAxisSubdivisions(viewport.yMin, viewport.yMax, height, axisOptions.gridDivision, {
    targetSpacingPx: 72,
    trigPi: false,
  });

  // Grid line styles fading per hierarchy level: 0 = unit, 1 = 1/2, 2 = 1/4, 3 = 1/8, 4 = 1/16
  const gridAlphas = theme === 'dark'
    ? [0.22, 0.15, 0.105, 0.07, 0.048]
    : [0.19, 0.13, 0.09, 0.06, 0.04];
  const gridRgb = theme === 'dark' ? '148, 163, 184' : '15, 23, 42';
  const gridWidths = [1, 0.9, 0.85, 0.75, 0.7];

  // 2–3. Hierarchical grid (drawn from finest to coarsest so unit lines stay crisp)
  if (axisOptions.showGrid) {
    for (let lvl = 4; lvl >= 0; lvl--) {
      if (lvl > 0 && !axisOptions.showMinorGrid) continue;
      const xLines = xSub.ticks.filter((t) => t.level === lvl && !(lvl === 0 && t.isZero && axisOptions.showAxes));
      const yLines = ySub.ticks.filter((t) => t.level === lvl && !(lvl === 0 && t.isZero && axisOptions.showAxes));
      if (xLines.length === 0 && yLines.length === 0) continue;

      ctx.strokeStyle = `rgba(${gridRgb}, ${gridAlphas[lvl]})`;
      ctx.lineWidth = gridWidths[lvl];
      ctx.beginPath();
      for (const t of xLines) {
        const sx = Math.round(worldToScreen(t.value, 0, viewport, width, height).x) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, height);
      }
      for (const t of yLines) {
        const sy = Math.round(worldToScreen(0, t.value, viewport, width, height).y) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy);
      }
      ctx.stroke();
    }
  }

  const origin = worldToScreen(0, 0, viewport, width, height);
  const xAxisVisible = origin.y >= 0 && origin.y <= height;
  const yAxisVisible = origin.x >= 0 && origin.x <= width;
  const axisX = Math.round(origin.x) + 0.5;
  const axisY = Math.round(origin.y) + 0.5;

  // 4. Coordinate axes + arrows + hierarchical ticks (shorter & fainter per level)
  if (axisOptions.showAxes) {
    ctx.strokeStyle = palette.axis;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (xAxisVisible) {
      ctx.moveTo(0, axisY);
      ctx.lineTo(width - 2, axisY);
    }
    if (yAxisVisible) {
      ctx.moveTo(axisX, height);
      ctx.lineTo(axisX, 2);
    }
    ctx.stroke();

    if (xAxisVisible) {
      drawArrowHead(ctx, width - 1, axisY, 1, 0, palette.axis);
    }
    if (yAxisVisible) {
      drawArrowHead(ctx, axisX, 1, 0, -1, palette.axis);
    }

    const tickHalfLen = [5.5, 4.2, 3.2, 2.3, 1.6];
    const tickAlphas = theme === 'dark'
      ? [0.95, 0.72, 0.55, 0.42, 0.30]
      : [0.92, 0.70, 0.54, 0.40, 0.28];
    const tickRgb = theme === 'dark' ? '203, 213, 225' : '51, 65, 85';

    for (let lvl = 4; lvl >= 0; lvl--) {
      const half = tickHalfLen[lvl];
      ctx.strokeStyle = `rgba(${tickRgb}, ${tickAlphas[lvl]})`;
      ctx.lineWidth = lvl === 0 ? 1.15 : 0.9;
      ctx.beginPath();
      if (xAxisVisible) {
        for (const t of xSub.ticks) {
          if (t.isZero || t.level !== lvl) continue;
          const sx = Math.round(worldToScreen(t.value, 0, viewport, width, height).x) + 0.5;
          ctx.moveTo(sx, axisY - half);
          ctx.lineTo(sx, axisY + half);
        }
      }
      if (yAxisVisible) {
        for (const t of ySub.ticks) {
          if (t.isZero || t.level !== lvl) continue;
          const sy = Math.round(worldToScreen(0, t.value, viewport, width, height).y) + 0.5;
          ctx.moveTo(axisX - half, sy);
          ctx.lineTo(axisX + half, sy);
        }
      }
      ctx.stroke();
    }
  }

  // 5. Labels (pinned smoothly near edge when axis scrolls off-screen)
  if (axisOptions.showLabels) {
    ctx.font = '500 11px "IBM Plex Mono", ui-monospace, monospace';

    // X labels
    const xLabelBelow = origin.y < height - 24;
    const xLabelY = xAxisVisible
      ? xLabelBelow
        ? origin.y + 8
        : origin.y - 18
      : origin.y < 0
        ? 8
        : height - 18;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of xSub.major) {
      if (t.isZero) continue;
      const sx = worldToScreen(t.value, 0, viewport, width, height).x;
      if (sx < 22 || sx > width - 24) continue;
      if (yAxisVisible && Math.abs(sx - origin.x) < 22) continue;
      drawTextWithHalo(ctx, t.label, sx, xLabelY, palette);
    }

    // Y labels
    const yLabelLeft = origin.x > 46;
    const yLabelX = yAxisVisible
      ? yLabelLeft
        ? origin.x - 8
        : origin.x + 8
      : origin.x < 0
        ? 8
        : width - 8;

    ctx.textAlign = yAxisVisible
      ? yLabelLeft
        ? 'right'
        : 'left'
      : origin.x < 0
        ? 'left'
        : 'right';
    ctx.textBaseline = 'middle';

    for (const t of ySub.major) {
      if (t.isZero) continue;
      const sy = worldToScreen(0, t.value, viewport, width, height).y;
      if (sy < 18 || sy > height - 18) continue;
      if (xAxisVisible && Math.abs(sy - origin.y) < 16) continue;
      drawTextWithHalo(ctx, t.label, yLabelX, sy, palette);
    }

    // Origin label O & axis names x, y
    if (axisOptions.showAxes) {
      ctx.font = 'italic 600 12px "IBM Plex Sans", sans-serif';
      if (xAxisVisible && yAxisVisible) {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        drawTextWithHalo(ctx, 'O', clamp(origin.x - 7, 16, width - 8), clamp(origin.y + 6, 8, height - 18), palette);
      }
      if (xAxisVisible) {
        ctx.textAlign = 'right';
        ctx.textBaseline = origin.y < 24 ? 'top' : 'bottom';
        const labelY = origin.y < 24 ? origin.y + 8 : origin.y - 8;
        ctx.fillStyle = palette.axisName;
        drawTextWithHalo(ctx, 'x', width - 10, labelY, palette);
      }
      if (yAxisVisible) {
        ctx.textAlign = origin.x > width - 26 ? 'right' : 'left';
        ctx.textBaseline = 'top';
        const labelX = origin.x > width - 26 ? origin.x - 10 : origin.x + 10;
        ctx.fillStyle = palette.axisName;
        drawTextWithHalo(ctx, 'y', labelX, 8, palette);
      }
    }
  }

  // 6. Pointer crosshair
  if (hover) {
    const hx = Math.round(hover.screenX) + 0.5;
    const hy = Math.round(hover.screenY) + 0.5;
    ctx.save();
    ctx.strokeStyle = palette.crosshair;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(hx, 0);
    ctx.lineTo(hx, height);
    ctx.moveTo(0, hy);
    ctx.lineTo(width, hy);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = palette.hoverDot;
    ctx.beginPath();
    ctx.arc(hover.screenX, hover.screenY, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}
