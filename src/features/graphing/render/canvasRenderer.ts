import { generateAxisSubdivisions, pickPeriodicPiStep, piText } from '../core/ticks';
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
  periodicMode?: boolean;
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

// Graph board is ALWAYS 100% white with high-contrast black ink (matches vtfs-mau-do-thi.html standard).
const GRAPH_WHITE_PALETTE: ThemePalette = {
  bg: '#ffffff',
  minorGrid: 'rgba(15, 23, 42, 0.05)',
  majorGrid: '#e8e8ee',
  axis: '#111111',
  tick: '#111111',
  label: '#111111',
  axisName: '#111111',
  crosshair: 'rgba(142, 68, 201, 0.5)',
  hoverDot: '#8e44c9',
};

const clamp = (val: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, val));

function drawTextWithHalo(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, palette: ThemePalette) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = palette.bg;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = palette.label;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawArrowHead(ctx: CanvasRenderingContext2D, tipX: number, tipY: number, dirX: number, dirY: number, color: string) {
  const len = 10;
  const halfW = 4;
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
  const { ctx, width, height, dpr, viewport, axisOptions, hover, periodicMode } = params;
  if (width <= 0 || height <= 0) return;

  const palette = GRAPH_WHITE_PALETTE;
  const usePiGrid = Boolean(periodicMode || axisOptions.trigTicks);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.setLineDash([]);
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  const origin = worldToScreen(0, 0, viewport, width, height);
  const xAxisVisible = origin.y >= 0 && origin.y <= height;
  const yAxisVisible = origin.x >= 0 && origin.x <= width;

  if (usePiGrid) {
    const { den, step: st } = pickPeriodicPiStep(viewport.xMin, viewport.xMax, width);
    const ySpan = viewport.yMax - viewport.yMin;
    const ys = ySpan < 3.2
      ? Math.max(0.1, Number((ySpan / 6).toPrecision(1)))
      : Math.max(0.5, Math.round(ySpan / 8));

    if (axisOptions.showGrid) {
      ctx.strokeStyle = palette.majorGrid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = Math.ceil(viewport.xMin / st); i * st <= viewport.xMax + 1e-9; i++) {
        const sx = worldToScreen(i * st, 0, viewport, width, height).x;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, height);
      }
      for (let y = Math.ceil(viewport.yMin / ys) * ys; y <= viewport.yMax + 1e-9; y += ys) {
        const sy = worldToScreen(0, y, viewport, width, height).y;
        ctx.moveTo(0, sy);
        ctx.lineTo(width, sy);
      }
      ctx.stroke();
    }

    if (axisOptions.showAxes) {
      ctx.strokeStyle = palette.axis;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      if (xAxisVisible) {
        ctx.moveTo(0, origin.y);
        ctx.lineTo(width, origin.y);
      }
      if (yAxisVisible) {
        ctx.moveTo(origin.x, height);
        ctx.lineTo(origin.x, 0);
      }
      ctx.stroke();

      if (xAxisVisible) {
        drawArrowHead(ctx, width, origin.y, 1, 0, palette.axis);
      }
      if (yAxisVisible) {
        drawArrowHead(ctx, origin.x, 0, 0, -1, palette.axis);
      }
    }

    if (axisOptions.showLabels) {
      const ax = clamp(origin.y, 14, height - 22);
      const ay = clamp(origin.x, 28, width - 10);
      ctx.font = '15px "Times New Roman", Times, serif';
      ctx.fillStyle = palette.label;
      ctx.textBaseline = 'alphabetic';

      ctx.textAlign = 'center';
      for (let i = Math.ceil(viewport.xMin / st); i * st <= viewport.xMax + 1e-9; i++) {
        if (i === 0) continue;
        const sx = worldToScreen(i * st, 0, viewport, width, height).x;
        if (sx < 18 || sx > width - 22) continue;
        const lbl = den >= 1 ? piText(i, den) : piText(Math.round(i / den), 1);
        if (lbl) drawTextWithHalo(ctx, lbl, sx, ax + 17, palette);
      }

      ctx.textAlign = 'right';
      for (let y = Math.ceil(viewport.yMin / ys) * ys; y <= viewport.yMax + 1e-9; y += ys) {
        if (Math.abs(y) < ys * 1e-5) continue;
        const sy = worldToScreen(0, y, viewport, width, height).y;
        if (sy < 14 || sy > height - 18) continue;
        const txt = String(+y.toFixed(2)).replace('-', '−');
        drawTextWithHalo(ctx, txt, ay - 6, sy + 5, palette);
      }

      if (axisOptions.showAxes) {
        ctx.font = 'italic 18px "Times New Roman", Times, serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        if (xAxisVisible) drawTextWithHalo(ctx, 'x', width - 14, clamp(origin.y - 8, 16, height - 6), palette);
        if (yAxisVisible) drawTextWithHalo(ctx, 'y', clamp(origin.x + 8, 6, width - 16), 14, palette);
        if (xAxisVisible && yAxisVisible) {
          drawTextWithHalo(ctx, 'O', clamp(origin.x - 16, 4, width - 18), clamp(origin.y + 17, 16, height - 4), palette);
        }
      }
    }

    if (hover) {
      drawCrosshairLines(ctx, width, height, palette, hover);
    }
    ctx.restore();
    return;
  }

  // Standard (non-periodic) white-background Times New Roman plane
  const xSub = generateAxisSubdivisions(viewport.xMin, viewport.xMax, width, axisOptions.gridDivision, {
    targetSpacingPx: 82,
    trigPi: false,
  });
  const ySub = generateAxisSubdivisions(viewport.yMin, viewport.yMax, height, axisOptions.gridDivision, {
    targetSpacingPx: 72,
    trigPi: false,
  });

  const gridAlphas = [0.16, 0.10, 0.07, 0.05, 0.035];
  const gridWidths = [1, 0.9, 0.85, 0.75, 0.7];

  if (axisOptions.showGrid) {
    for (let lvl = 4; lvl >= 0; lvl--) {
      if (lvl > 0 && !axisOptions.showMinorGrid) continue;
      const xLines = xSub.ticks.filter((t) => t.level === lvl && !(lvl === 0 && t.isZero && axisOptions.showAxes));
      const yLines = ySub.ticks.filter((t) => t.level === lvl && !(lvl === 0 && t.isZero && axisOptions.showAxes));
      if (xLines.length === 0 && yLines.length === 0) continue;

      ctx.strokeStyle = lvl === 0 ? '#e8e8ee' : `rgba(15, 23, 42, ${gridAlphas[lvl]})`;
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

  const axisX = Math.round(origin.x) + 0.5;
  const axisY = Math.round(origin.y) + 0.5;

  if (axisOptions.showAxes) {
    ctx.strokeStyle = palette.axis;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    if (xAxisVisible) {
      ctx.moveTo(0, axisY);
      ctx.lineTo(width, axisY);
    }
    if (yAxisVisible) {
      ctx.moveTo(axisX, height);
      ctx.lineTo(axisX, 0);
    }
    ctx.stroke();

    if (xAxisVisible) {
      drawArrowHead(ctx, width, axisY, 1, 0, palette.axis);
    }
    if (yAxisVisible) {
      drawArrowHead(ctx, axisX, 0, 0, -1, palette.axis);
    }

    const tickHalfLen = [5, 4, 3, 2.2, 1.5];
    const tickAlphas = [0.9, 0.65, 0.5, 0.35, 0.25];
    for (let lvl = 4; lvl >= 0; lvl--) {
      const half = tickHalfLen[lvl];
      ctx.strokeStyle = `rgba(17, 17, 17, ${tickAlphas[lvl]})`;
      ctx.lineWidth = lvl === 0 ? 1.1 : 0.85;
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

  if (axisOptions.showLabels) {
    ctx.font = '15px "Times New Roman", Times, serif';
    const xLabelBelow = origin.y < height - 24;
    const xLabelY = xAxisVisible
      ? xLabelBelow
        ? origin.y + 8
        : origin.y - 20
      : origin.y < 0
        ? 8
        : height - 20;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of xSub.major) {
      if (t.isZero) continue;
      const sx = worldToScreen(t.value, 0, viewport, width, height).x;
      if (sx < 22 || sx > width - 24) continue;
      if (yAxisVisible && Math.abs(sx - origin.x) < 22) continue;
      drawTextWithHalo(ctx, t.label, sx, xLabelY, palette);
    }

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

    if (axisOptions.showAxes) {
      ctx.font = 'italic 18px "Times New Roman", Times, serif';
      ctx.textBaseline = 'alphabetic';
      if (xAxisVisible && yAxisVisible) {
        ctx.textAlign = 'left';
        drawTextWithHalo(ctx, 'O', clamp(origin.x - 16, 4, width - 18), clamp(origin.y + 17, 16, height - 4), palette);
      }
      if (xAxisVisible) {
        ctx.textAlign = 'left';
        drawTextWithHalo(ctx, 'x', width - 14, clamp(origin.y - 8, 16, height - 6), palette);
      }
      if (yAxisVisible) {
        ctx.textAlign = 'left';
        drawTextWithHalo(ctx, 'y', clamp(origin.x + 8, 6, width - 16), 14, palette);
      }
    }
  }

  if (hover) {
    drawCrosshairLines(ctx, width, height, palette, hover);
  }

  ctx.restore();
}

function drawCrosshairLines(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ThemePalette,
  hover: PointerHoverState
): void {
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

export function renderCrosshairOverlay(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  theme: GraphTheme;
  hover: PointerHoverState | null;
}): void {
  const { ctx, width, height, dpr, hover } = params;
  if (width <= 0 || height <= 0) return;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (hover) {
    drawCrosshairLines(ctx, width, height, GRAPH_WHITE_PALETTE, hover);
  }
  ctx.restore();
}
