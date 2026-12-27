import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SvgThemeMode } from '../../engine/m13_svg_renderer';
import { MathematicalDataModel } from '../../engine/types';
import { ResolvedLocale } from '../../i18n';
import { GraphToolbar } from './components/GraphToolbar';
import { Mode1OverlayBar } from './components/Mode1OverlayBar';
import { StudioSidebar } from './components/StudioSidebar';
import { adaptVariationModelForGraph } from './core/analysisAdapter';
import { evalStudioAst, ParsedStudioExpr, parseStudioEntry } from './core/expression';
import { Polyline2D, sampleExplicitFunction, sampleExplicitInY, samplePolarCurve } from './core/sampler';
import { createDebouncedStorageWriter, DEFAULT_STUDIO_CURVES, loadGraphingState } from './core/storage';
import {
  AxisOptions,
  DEFAULT_MODE1_OVERLAYS,
  GraphMode,
  GraphViewport,
  ImplicitRenderResult,
  Mode1OverlayOptions,
  PointerHoverState,
  StudioCurveItem,
} from './core/types';
import { createDefaultViewport, enforceAspectRatio, panViewport, screenToWorld, zoomViewportAt } from './core/viewport';
import { renderCoordinatePlane } from './render/canvasRenderer';
import { downloadGraphPng, downloadGraphSvg } from './render/exportGraph';
import { renderPlotLayers, StudioPlotDrawable } from './render/plotLayers';
import type { ImplicitWorkerResponse } from './workers/implicit.worker';

export interface GraphingTabProps {
  model: MathematicalDataModel;
  svgTheme: SvgThemeMode;
  locale: ResolvedLocale;
}

const formatCoord = (n: number): string => {
  if (!Number.isFinite(n)) return '—';
  const clean = Math.abs(n) < 1e-10 ? 0 : n;
  const s = Math.abs(clean) >= 1000 || (Math.abs(clean) > 0 && Math.abs(clean) < 1e-3)
    ? clean.toExponential(2)
    : Number(clean.toFixed(3)).toString();
  return s.replace(/-/g, '−');
};

export function GraphingTab({ model, svgTheme, locale }: GraphingTabProps) {
  const isEn = locale === 'en';
  const initialRef = useRef(loadGraphingState());

  const [mode, setMode] = useState<GraphMode>(initialRef.current.mode);
  const [viewport, setViewport] = useState<GraphViewport>(initialRef.current.viewport);
  const [axisOptions, setAxisOptions] = useState<AxisOptions>(initialRef.current.axisOptions);
  const [mode1Overlays, setMode1Overlays] = useState<Mode1OverlayOptions>(
    initialRef.current.mode1Overlays ?? DEFAULT_MODE1_OVERLAYS
  );
  const [studioCurves, setStudioCurves] = useState<StudioCurveItem[]>(
    initialRef.current.studioCurves ?? DEFAULT_STUDIO_CURVES
  );
  const [implicitMap, setImplicitMap] = useState<Record<string, ImplicitRenderResult>>({});
  const [pngScale, setPngScale] = useState<2 | 4>(2);
  const [hover, setHover] = useState<PointerHoverState | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 480 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; pointerId: number; lastX: number; lastY: number } | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerJobRef = useRef(0);

  const frozenModel = useMemo(() => adaptVariationModelForGraph(model), [model]);
  const storageWriter = useMemo(() => createDebouncedStorageWriter(250), []);

  useEffect(() => {
    storageWriter.schedule({ version: 1, mode, viewport, axisOptions, mode1Overlays, studioCurves });
  }, [mode, viewport, axisOptions, mode1Overlays, studioCurves, storageWriter]);

  useEffect(() => () => storageWriter.flush(), [storageWriter]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!axisOptions.lockAspectRatio) return;
    setViewport((vp) => enforceAspectRatio(vp, canvasSize.width, canvasSize.height));
  }, [axisOptions.lockAspectRatio, canvasSize.width, canvasSize.height]);

  // Mode 1 explicit curve sampling
  const mode1Polylines: Polyline2D[] = useMemo(() => {
    if (mode !== 'sync' || !frozenModel.canPlot || !frozenModel.evalY) return [];
    return sampleExplicitFunction(frozenModel.evalY, viewport, canvasSize.width, frozenModel.domainSpans);
  }, [mode, frozenModel, viewport, canvasSize.width]);

  const mRange = useMemo(() => {
    const ys = frozenModel.markers.map((m) => m.y).filter(Number.isFinite);
    const lo = ys.length > 0 ? Math.min(...ys, viewport.yMin * 0.5) - 2 : -10;
    const hi = ys.length > 0 ? Math.max(...ys, viewport.yMax * 0.5) + 2 : 10;
    return { min: Number(lo.toFixed(1)), max: Number(hi.toFixed(1)), step: Number(Math.max(0.02, (hi - lo) / 200).toFixed(2)) };
  }, [frozenModel.markers, viewport.yMin, viewport.yMax]);

  // Studio parsing + 1D sampling
  const studioParsedMap = useMemo(() => {
    const map: Record<string, ParsedStudioExpr> = {};
    for (const c of studioCurves) map[c.id] = parseStudioEntry(c.expr);
    return map;
  }, [studioCurves]);

  // Implicit worker dispatch for Mode 2
  useEffect(() => {
    if (mode !== 'studio') return;
    const heavyItems = studioCurves
      .filter((c) => c.visible)
      .map((c) => ({ c, p: studioParsedMap[c.id] }))
      .filter((x) => x.p?.ok && (x.p.kind === 'implicit' || x.p.kind === 'inequality') && x.p.ast);

    if (heavyItems.length === 0) {
      setImplicitMap({});
      return;
    }

    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('./workers/implicit.worker.ts', import.meta.url), { type: 'module' });
    }
    const worker = workerRef.current;
    const jobId = ++workerJobRef.current;
    worker.onmessage = (ev: MessageEvent<ImplicitWorkerResponse>) => {
      if (ev.data?.jobId === workerJobRef.current) {
        setImplicitMap(ev.data.results);
      }
    };
    worker.postMessage({
      jobId,
      viewport,
      cols: 190,
      rows: 135,
      items: heavyItems.map((x) => ({
        id: x.c.id,
        kind: x.p.kind as 'implicit' | 'inequality',
        ast: x.p.ast!,
        ineqOp: x.p.ineqOp,
      })),
    });
  }, [mode, studioCurves, studioParsedMap, viewport]);

  useEffect(() => () => { workerRef.current?.terminate(); workerRef.current = null; }, []);

  const studioDrawables: StudioPlotDrawable[] = useMemo(() => {
    if (mode !== 'studio') return [];
    return studioCurves
      .filter((c) => c.visible && studioParsedMap[c.id]?.ok && studioParsedMap[c.id].ast)
      .map((c) => {
        const p = studioParsedMap[c.id];
        let polylines: Polyline2D[] = [];
        if (p.kind === 'explicit_y' && p.ast) {
          const ast = p.ast;
          polylines = sampleExplicitFunction((x) => evalStudioAst(ast, x, 0, 0), viewport, canvasSize.width);
        } else if (p.kind === 'explicit_x' && p.ast) {
          const ast = p.ast;
          polylines = sampleExplicitInY((y) => evalStudioAst(ast, 0, y, 0), viewport, canvasSize.height);
        } else if (p.kind === 'polar' && p.ast) {
          const ast = p.ast;
          polylines = samplePolarCurve((th) => evalStudioAst(ast, 0, 0, th));
        }
        return {
          id: c.id,
          color: c.color,
          lineStyle: c.lineStyle,
          polylines,
          implicit: p.kind === 'implicit' || p.kind === 'inequality' ? implicitMap[c.id] : undefined,
        };
      });
  }, [mode, studioCurves, studioParsedMap, viewport, canvasSize.width, canvasSize.height, implicitMap]);

  // Render Canvas2D
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const targetW = Math.round(canvasSize.width * dpr);
    const targetH = Math.round(canvasSize.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rafId = window.requestAnimationFrame(() => {
      renderCoordinatePlane({ ctx, width: canvasSize.width, height: canvasSize.height, dpr, viewport, axisOptions, theme: svgTheme, hover });
      renderPlotLayers({ ctx, width: canvasSize.width, height: canvasSize.height, dpr, viewport, theme: svgTheme, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [canvasSize, viewport, axisOptions, svgTheme, hover, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables]);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const sizeRef = useRef(canvasSize);
  sizeRef.current = canvasSize;
  const lockRef = useRef(axisOptions.lockAspectRatio);
  lockRef.current = axisOptions.lockAspectRatio;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.0014)));
      setViewport((prev) => zoomViewportAt(prev, factor, e.clientX - rect.left, e.clientY - rect.top, sizeRef.current.width, sizeRef.current.height, lockRef.current));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const handleResetView = useCallback(() => setViewport(createDefaultViewport(canvasSize.width, canvasSize.height)), [canvasSize.width, canvasSize.height]);
  const handleZoomBy = useCallback((factor: number) => {
    setViewport((prev) => zoomViewportAt(prev, factor, canvasSize.width * 0.5, canvasSize.height * 0.5, canvasSize.width, canvasSize.height, axisOptions.lockAspectRatio));
  }, [canvasSize.width, canvasSize.height, axisOptions.lockAspectRatio]);

  const exportArgs = useMemo(() => ({
    width: canvasSize.width, height: canvasSize.height, viewport, axisOptions, theme: svgTheme, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables,
  }), [canvasSize.width, canvasSize.height, viewport, axisOptions, svgTheme, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { active: true, pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (dragRef.current?.active && dragRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      setViewport((prev) => {
        const next = panViewport(prev, dx, dy, canvasSize.width, canvasSize.height);
        const w = screenToWorld(sx, sy, next, canvasSize.width, canvasSize.height);
        setHover({ screenX: sx, screenY: sy, worldX: w.x, worldY: w.y });
        return next;
      });
      return;
    }
    const w = screenToWorld(sx, sy, viewportRef.current, canvasSize.width, canvasSize.height);
    setHover({ screenX: sx, screenY: sy, worldX: w.x, worldY: w.y });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div className="p-4 space-y-3">
      <GraphToolbar
        mode={mode}
        onChangeMode={setMode}
        axisOptions={axisOptions}
        onToggleOption={(key) => setAxisOptions((p) => ({ ...p, [key]: !p[key] }))}
        onZoomIn={() => handleZoomBy(0.8)}
        onZoomOut={() => handleZoomBy(1.25)}
        onResetView={handleResetView}
        pngScale={pngScale}
        onTogglePngScale={() => setPngScale((s) => (s === 2 ? 4 : 2))}
        onExportSvg={() => downloadGraphSvg(exportArgs)}
        onExportPng={() => void downloadGraphPng(exportArgs, pngScale)}
        locale={locale}
      />

      {mode === 'sync' && (
        <Mode1OverlayBar frozenModel={frozenModel} overlays={mode1Overlays} onChange={setMode1Overlays} mRange={mRange} locale={locale} />
      )}

      <div className="flex flex-col lg:flex-row gap-3">
        {mode === 'studio' && (
          <StudioSidebar curves={studioCurves} parsedMap={studioParsedMap} onChangeCurves={setStudioCurves} locale={locale} />
        )}

        <div
          ref={containerRef}
          className={`relative h-[480px] flex-1 min-w-0 overflow-hidden rounded-md border select-none ${
            svgTheme === 'dark' ? 'border-slate-800 bg-[#090d16]' : 'border-slate-300 bg-white'
          }`}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={handleResetView}
            className="block h-full w-full cursor-grab active:cursor-grabbing touch-none"
          />

          <div
            className={`pointer-events-none absolute bottom-2.5 left-2.5 rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums ${
              svgTheme === 'dark' ? 'border-slate-700/80 bg-slate-950/90 text-slate-200' : 'border-slate-300 bg-white/90 text-slate-800'
            }`}
          >
            {hover ? `x = ${formatCoord(hover.worldX)}, y = ${formatCoord(hover.worldY)}` : isEn ? 'Drag to pan · Scroll to zoom · Double-click to reset' : 'Kéo để di chuyển · Cuộn để thu phóng · Nháy đúp để đặt lại'}
          </div>
        </div>
      </div>
    </div>
  );
}

export default GraphingTab;
