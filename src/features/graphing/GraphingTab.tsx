import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SvgThemeMode } from '../../engine/m13_svg_renderer';
import { MathematicalDataModel } from '../../engine/types';
import { ResolvedLocale } from '../../i18n';
import { GraphToolbar } from './components/GraphToolbar';
import { Mode1OverlayBar } from './components/Mode1OverlayBar';
import { PointInspectorPopover } from './components/PointInspectorPopover';
import { StudioSidebar } from './components/StudioSidebar';
import { adaptVariationModelForGraph } from './core/analysisAdapter';
import { parseExpression } from '../../engine/m1_parser';
import { detectPeriodicTrigMeta, PeriodicTrigMeta } from './core/periodicTrig';
import { evalStudioAst, ParsedStudioExpr, parseStudioEntry } from './core/expression';
import { buildMode1OverlayPoints, GraphAnalysisOverlay, PlotPointItem } from './core/pointsAndIntersections';
import { Polyline2D, sampleExplicitFunction, sampleExplicitInY, samplePolarCurve } from './core/sampler';
import { createDebouncedStorageWriter, DEFAULT_STUDIO_CURVES, loadGraphingState } from './core/storage';
import { generateAxisSubdivisions } from './core/ticks';
import {
  AxisOptions,
  DEFAULT_MODE1_OVERLAYS,
  GraphMode,
  GraphViewport,
  GridDivision,
  ImplicitRenderResult,
  Mode1OverlayOptions,
  PointerHoverState,
  StudioCurveItem,
} from './core/types';
import { computeFitViewport, createDefaultViewport, enforceAspectRatio, FitPoint, panViewport, screenToWorld, worldToScreen, zoomViewportAt } from './core/viewport';
import { renderCoordinatePlane, renderCrosshairOverlay } from './render/canvasRenderer';
import { downloadGraphPng, downloadGraphSvg } from './render/exportGraph';
import { renderPlotLayers, StudioPlotDrawable } from './render/plotLayers';
import type { ImplicitWorkerResponse } from './workers/implicit.worker';
import type { OverlayWorkerResponse } from './workers/overlay.worker';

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
  const [studioOverlay, setStudioOverlay] = useState<GraphAnalysisOverlay>({
    specialPoints: [],
    intersectionPoints: [],
    notices: [],
    outsideViewportCount: 0,
  });
  const [isInteracting, setIsInteracting] = useState(false);
  const [pngScale, setPngScale] = useState<2 | 4>(2);
  const [hoverOnPoint, setHoverOnPoint] = useState(false);
  const [selectedPick, setSelectedPick] = useState<{
    points: PlotPointItem[];
    index: number;
    anchorPx: { x: number; y: number };
  } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 480 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const crosshairCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const coordLabelRef = useRef<HTMLDivElement | null>(null);
  const hoverRef = useRef<PointerHoverState | null>(null);
  const hoverOnPointRef = useRef(false);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    downX: number;
    downY: number;
    lastX: number;
    lastY: number;
    movedDist: number;
    pointerType: string;
  } | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerJobRef = useRef(0);
  const overlayWorkerRef = useRef<Worker | null>(null);
  const overlayJobRef = useRef(0);
  const overlayInFlightRef = useRef(false);
  const parsedCacheRef = useRef<Map<string, ParsedStudioExpr>>(new Map());
  const periodicMetaCacheRef = useRef<Map<string, PeriodicTrigMeta>>(new Map());
  const lastValidParsedRef = useRef<Map<string, ParsedStudioExpr>>(new Map());
  const sampleCacheRef = useRef<Map<string, Polyline2D[]>>(new Map());
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastPinchDistRef = useRef<number | null>(null);
  const hoveredPointIdRef = useRef<string | null>(null);
  const [hoveredPointId, setHoveredPointId] = useState<string | null>(null);
  const vpRafRef = useRef<number | null>(null);
  const pendingViewportRef = useRef<GraphViewport | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInteractingRef = useRef(false);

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

  // Mode 1 explicit curve sampling (coarse during active pan/zoom, full quality when settled)
  const mode1Polylines: Polyline2D[] = useMemo(() => {
    if (mode !== 'sync' || !frozenModel.canPlot || !frozenModel.evalY) return [];
    return sampleExplicitFunction(
      frozenModel.evalY,
      viewport,
      canvasSize.width,
      frozenModel.domainSpans,
      { coarse: isInteracting }
    );
  }, [mode, frozenModel, viewport, canvasSize.width, isInteracting]);

  const mRange = useMemo(() => {
    const ys = frozenModel.markers.map((m) => m.y).filter(Number.isFinite);
    const lo = ys.length > 0 ? Math.min(...ys, viewport.yMin * 0.5) - 2 : -10;
    const hi = ys.length > 0 ? Math.max(...ys, viewport.yMax * 0.5) + 2 : 10;
    return { min: Number(lo.toFixed(1)), max: Number(hi.toFixed(1)), step: Number(Math.max(0.02, (hi - lo) / 200).toFixed(2)) };
  }, [frozenModel.markers, viewport.yMin, viewport.yMax]);

  // Per-curve cached Studio parsing (re-parses only curves whose expr changed)
  const studioParsedMap = useMemo(() => {
    const cache = parsedCacheRef.current;
    const map: Record<string, ParsedStudioExpr> = {};
    for (const c of studioCurves) {
      let parsed = cache.get(c.expr);
      if (!parsed) {
        parsed = parseStudioEntry(c.expr);
        if (cache.size > 64) cache.clear();
        cache.set(c.expr, parsed);
      }
      map[c.id] = parsed;
      if (parsed.ok && parsed.ast) {
        lastValidParsedRef.current.set(c.id, parsed);
      }
    }
    return map;
  }, [studioCurves]);

  // Effective AST map for plotting: keeps last valid curve if user has an invalid edit committed
  const studioEffectiveParsedMap = useMemo(() => {
    const map: Record<string, ParsedStudioExpr> = {};
    for (const c of studioCurves) {
      const p = studioParsedMap[c.id];
      if (p?.ok && p.ast) {
        map[c.id] = p;
      } else {
        const prev = lastValidParsedRef.current.get(c.id);
        map[c.id] = prev ?? p;
      }
    }
    return map;
  }, [studioCurves, studioParsedMap]);

  // Implicit worker dispatch for Mode 2 (waits until pan/zoom settles)
  useEffect(() => {
    if (mode !== 'studio' || isInteracting) return;
    const heavyItems = studioCurves
      .filter((c) => c.visible)
      .map((c) => ({ c, p: studioEffectiveParsedMap[c.id] }))
      .filter((x) => x.p?.ok && (x.p.kind === 'implicit' || x.p.kind === 'inequality') && x.p.ast);

    if (heavyItems.length === 0) {
      setImplicitMap((prev) => (Object.keys(prev).length === 0 ? prev : {}));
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
  }, [mode, isInteracting, studioCurves, studioEffectiveParsedMap, viewport]);

  // Overlay worker dispatch for Studio special points & pairwise intersections (cancels stale busy jobs!)
  useEffect(() => {
    if (mode !== 'studio' || isInteracting) return;
    const activeCurves = studioCurves.filter(
      (c) => c.visible && studioEffectiveParsedMap[c.id]?.ok && studioEffectiveParsedMap[c.id]?.ast
    );
    if (activeCurves.length === 0) {
      setStudioOverlay((prev) =>
        prev.specialPoints.length === 0 && prev.intersectionPoints.length === 0 && prev.notices.length === 0
          ? prev
          : { specialPoints: [], intersectionPoints: [], notices: [], outsideViewportCount: 0 }
      );
      return;
    }

    if (overlayInFlightRef.current && overlayWorkerRef.current) {
      overlayWorkerRef.current.terminate();
      overlayWorkerRef.current = null;
      overlayInFlightRef.current = false;
    }
    if (!overlayWorkerRef.current) {
      overlayWorkerRef.current = new Worker(new URL('./workers/overlay.worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const worker = overlayWorkerRef.current;
    const jobId = ++overlayJobRef.current;
    overlayInFlightRef.current = true;
    worker.onmessage = (ev: MessageEvent<OverlayWorkerResponse>) => {
      if (ev.data?.jobId === overlayJobRef.current) {
        overlayInFlightRef.current = false;
        setStudioOverlay(ev.data.overlay);
      }
    };
    worker.postMessage({
      jobId,
      curves: studioCurves,
      parsedMap: studioEffectiveParsedMap,
      viewport,
      locale,
    });
  }, [mode, isInteracting, studioCurves, studioEffectiveParsedMap, viewport, locale]);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      overlayWorkerRef.current?.terminate();
      overlayWorkerRef.current = null;
      overlayInFlightRef.current = false;
      if (vpRafRef.current !== null) {
        window.cancelAnimationFrame(vpRafRef.current);
        vpRafRef.current = null;
      }
      if (settleTimerRef.current !== null) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    },
    []
  );

  // Per-curve cached sampling (only re-samples a curve when its AST, viewport, size, or coarse flag changes)
  const studioDrawables: StudioPlotDrawable[] = useMemo(() => {
    if (mode !== 'studio') return [];
    const cache = sampleCacheRef.current;
    const vpKey = `${viewport.xMin.toFixed(6)}_${viewport.xMax.toFixed(6)}_${viewport.yMin.toFixed(6)}_${viewport.yMax.toFixed(6)}`;
    const coarseFlag = isInteracting ? 1 : 0;

    return studioCurves
      .filter((c) => c.visible && studioEffectiveParsedMap[c.id]?.ok && studioEffectiveParsedMap[c.id].ast)
      .map((c) => {
        const p = studioEffectiveParsedMap[c.id];
        let polylines: Polyline2D[] = [];
        let evalY: ((x: number) => number) | undefined;
        let periodicMeta: PeriodicTrigMeta | undefined;
        if (p.ast && (p.kind === 'explicit_y' || p.kind === 'explicit_x' || p.kind === 'polar')) {
          if (p.kind === 'explicit_y') {
            const ast = p.ast;
            evalY = (x) => evalStudioAst(ast, x, 0, 0);
            let pMeta = periodicMetaCacheRef.current.get(c.expr);
            if (!pMeta) {
              const rhs = c.expr.replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '').trim();
              const parsedEng = parseExpression(rhs, 'en');
              pMeta = parsedEng.ok && parsedEng.ast
                ? detectPeriodicTrigMeta(parsedEng.ast)
                : { isTruePeriodicTrig: false, asymptotes: [] };
              if (periodicMetaCacheRef.current.size > 64) periodicMetaCacheRef.current.clear();
              periodicMetaCacheRef.current.set(c.expr, pMeta);
            }
            periodicMeta = pMeta;
          }
          const sKey = `${c.id}|${c.expr}|${p.kind}|${p.kind === 'polar' ? 'p' : vpKey}|${canvasSize.width}x${canvasSize.height}|${coarseFlag}`;
          const cached = cache.get(sKey);
          if (cached) {
            polylines = cached;
          } else {
            const ast = p.ast;
            if (p.kind === 'explicit_y') {
              polylines = sampleExplicitFunction(
                evalY!,
                viewport,
                canvasSize.width,
                undefined,
                { coarse: isInteracting }
              );
            } else if (p.kind === 'explicit_x') {
              polylines = sampleExplicitInY(
                (y) => evalStudioAst(ast, 0, y, 0),
                viewport,
                canvasSize.height,
                { coarse: isInteracting }
              );
            } else {
              polylines = samplePolarCurve((th) => evalStudioAst(ast, 0, 0, th));
            }
            if (cache.size > 48) cache.clear();
            cache.set(sKey, polylines);
          }
        }
        let asymptoteXs: number[] | undefined;
        if (p.kind === 'explicit_y' && evalY && !periodicMeta?.isTruePeriodicTrig && !isInteracting) {
          const xSpan = Math.max(1e-9, viewport.xMax - viewport.xMin);
          const ySpan = Math.max(1e-9, viewport.yMax - viewport.yMin);
          const nScan = Math.min(600, Math.max(180, Math.round(canvasSize.width * 0.6)));
          const dx = xSpan / nScan;
          const jumpThresh = ySpan * 4;
          const blowupThresh = ySpan * 8;
          const found: number[] = [];
          const pushAsym = (xVal: number) => {
            if (!Number.isFinite(xVal)) return;
            const snapped = Math.abs(xVal - Math.round(xVal)) < dx * 0.25 && !Number.isFinite(evalY!(Math.round(xVal)))
              ? Math.round(xVal)
              : xVal;
            if (found.some((fx) => Math.abs(fx - snapped) < dx * 2)) return;
            if (found.length < 24) found.push(snapped);
          };
          let px = viewport.xMin;
          let py = evalY(px);
          for (let i = 1; i <= nScan; i++) {
            const cx = viewport.xMin + i * dx;
            const cy = evalY(cx);
            const finP = Number.isFinite(py);
            const finC = Number.isFinite(cy);
            if (finP && finC && py * cy < 0 && Math.abs(cy - py) > jumpThresh) {
              // Bisect pole where |f| keeps growing
              let a = px;
              let b = cx;
              let ya = py;
              for (let it = 0; it < 30; it++) {
                const m = 0.5 * (a + b);
                const ym = evalY(m);
                if (!Number.isFinite(ym)) { a = m; b = m; break; }
                if (ym * ya > 0) { a = m; ya = ym; } else { b = m; }
              }
              const xm = 0.5 * (a + b);
              const eps = Math.max(1e-7, xSpan * 1e-6);
              const yl = Math.abs(evalY(xm - eps));
              const yr = Math.abs(evalY(xm + eps));
              if (!Number.isFinite(evalY(xm)) || (yl > blowupThresh && yr > blowupThresh)) {
                pushAsym(xm);
              }
            } else if (finP !== finC) {
              // One-sided blowup (e.g. ln(x) at x=0, 1/x^2 hit exact grid pole)
              const xValid = finP ? px : cx;
              const xBad = finP ? cx : px;
              let a = xValid;
              let b = xBad;
              let lastY = finP ? py : cy;
              for (let it = 0; it < 28; it++) {
                const m = 0.5 * (a + b);
                const ym = evalY(m);
                if (Number.isFinite(ym)) { a = m; lastY = ym; } else { b = m; }
              }
              if (Math.abs(lastY) > blowupThresh * 0.5) {
                pushAsym(0.5 * (a + b));
              }
            }
            px = cx;
            py = cy;
          }
          if (found.length > 0) asymptoteXs = found;
        }
        return {
          id: c.id,
          color: c.color,
          lineStyle: c.lineStyle,
          polylines,
          implicit: p.kind === 'implicit' || p.kind === 'inequality' ? implicitMap[c.id] : undefined,
          evalY,
          periodicMeta,
          asymptoteXs,
        };
      });
  }, [mode, studioCurves, studioEffectiveParsedMap, viewport, canvasSize.width, canvasSize.height, implicitMap, isInteracting]);

  // Mode 1 overlay (sync) stays instant; Mode 2 overlay comes from overlay.worker.ts
  const mode1Overlay = useMemo(() => {
    if (mode !== 'sync') return null;
    return buildMode1OverlayPoints(frozenModel, mode1Overlays.showLineM, mode1Overlays.mValue, viewport, locale);
  }, [mode, frozenModel, mode1Overlays.showLineM, mode1Overlays.mValue, viewport, locale]);

  const overlayMath = mode === 'sync' && mode1Overlay ? mode1Overlay : studioOverlay;

  const outsideViewportCount = useMemo(
    () =>
      overlayMath.intersectionPoints.filter(
        (p) => p.x < viewport.xMin || p.x > viewport.xMax || p.y < viewport.yMin || p.y > viewport.yMax
      ).length,
    [overlayMath.intersectionPoints, viewport]
  );

  const clickablePoints = useMemo(() => {
    if (mode === 'sync') {
      const m1Special = mode1Overlays.showMarkers
        ? overlayMath.specialPoints.filter(
            (p) => p.kind !== 'inflection_numeric' || (mode1Overlays.showInflections && !frozenModel.hasTrig)
          )
        : [];
      return [...m1Special, ...overlayMath.intersectionPoints];
    }
    return [...overlayMath.specialPoints, ...overlayMath.intersectionPoints];
  }, [mode, mode1Overlays.showMarkers, mode1Overlays.showInflections, frozenModel.hasTrig, overlayMath]);

  const activeSelectedPointIds = useMemo(() => {
    if (!selectedPick) return undefined;
    const pt = selectedPick.points[Math.min(Math.max(0, selectedPick.index), selectedPick.points.length - 1)];
    return pt ? [pt.id] : undefined;
  }, [selectedPick]);

  // Clear popover if the selected point is no longer available (e.g. curve hidden or formula changed)
  useEffect(() => {
    if (!selectedPick) return;
    const validIds = new Set(clickablePoints.map((p) => p.id));
    const current = selectedPick.points[Math.min(Math.max(0, selectedPick.index), selectedPick.points.length - 1)];
    if (!current || !validIds.has(current.id)) {
      setSelectedPick(null);
    }
  }, [clickablePoints, selectedPick]);

  // Keep popover anchored smoothly when panning/zooming while open
  useEffect(() => {
    if (!selectedPick) return;
    const pt = selectedPick.points[Math.min(Math.max(0, selectedPick.index), selectedPick.points.length - 1)];
    if (!pt) return;
    const nextPos = worldToScreen(pt.x, pt.y, viewport, canvasSize.width, canvasSize.height);
    if (
      Math.abs(nextPos.x - selectedPick.anchorPx.x) > 0.5 ||
      Math.abs(nextPos.y - selectedPick.anchorPx.y) > 0.5
    ) {
      setSelectedPick((prev) => (prev ? { ...prev, anchorPx: { x: nextPos.x, y: nextPos.y } } : null));
    }
  }, [viewport, canvasSize.width, canvasSize.height, selectedPick]);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const sizeRef = useRef(canvasSize);
  sizeRef.current = canvasSize;
  const lockRef = useRef(axisOptions.lockAspectRatio);
  lockRef.current = axisOptions.lockAspectRatio;
  const themeRef = useRef(svgTheme);
  themeRef.current = svgTheme;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;

  const paintCrosshair = useCallback((nextHover: PointerHoverState | null) => {
    hoverRef.current = nextHover;
    const chCanvas = crosshairCanvasRef.current;
    if (chCanvas) {
      const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      const { width, height } = sizeRef.current;
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (chCanvas.width !== targetW || chCanvas.height !== targetH) {
        chCanvas.width = targetW;
        chCanvas.height = targetH;
      }
      const ctx = chCanvas.getContext('2d');
      if (ctx) {
        renderCrosshairOverlay({ ctx, width, height, dpr, theme: themeRef.current, hover: nextHover });
      }
    }
    const labelEl = coordLabelRef.current;
    if (labelEl) {
      labelEl.textContent = nextHover
        ? `x = ${formatCoord(nextHover.worldX)}, y = ${formatCoord(nextHover.worldY)}`
        : isEnRef.current
          ? 'Drag to pan · Scroll to zoom · Click a dot to inspect'
          : 'Kéo để di chuyển · Cuộn để thu phóng · Bấm điểm để xem tọa độ';
    }
  }, []);

  const scheduleViewportUpdate = useCallback((updater: (prev: GraphViewport) => GraphViewport) => {
    const base = pendingViewportRef.current ?? viewportRef.current;
    pendingViewportRef.current = updater(base);

    if (!isInteractingRef.current) {
      isInteractingRef.current = true;
      setIsInteracting(true);
    }
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      isInteractingRef.current = false;
      setIsInteracting(false);
    }, 150);

    if (vpRafRef.current === null) {
      vpRafRef.current = window.requestAnimationFrame(() => {
        vpRafRef.current = null;
        const next = pendingViewportRef.current;
        pendingViewportRef.current = null;
        if (next) {
          viewportRef.current = next;
          setViewport(next);
        }
      });
    }
  }, []);

  const isPeriodicActive =
    (mode === 'sync' && frozenModel.isTruePeriodicTrig) ||
    (mode === 'studio' && studioDrawables.some((d) => d.periodicMeta?.isTruePeriodicTrig));

  // Main Canvas2D render (never depends on crosshair coordinates; only redraws labels on hoveredPointId change)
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
    renderCoordinatePlane({
      ctx,
      width: canvasSize.width,
      height: canvasSize.height,
      dpr,
      viewport,
      axisOptions,
      theme: 'light',
      hover: null,
      periodicMode: isPeriodicActive,
    });
    renderPlotLayers({
      ctx,
      width: canvasSize.width,
      height: canvasSize.height,
      dpr,
      viewport,
      theme: 'light',
      mode,
      frozenModel,
      mode1Overlays,
      mode1Polylines,
      studioDrawables,
      studioSpecialPoints: mode === 'studio' ? overlayMath.specialPoints : undefined,
      intersectionPoints: overlayMath.intersectionPoints,
      selectedPointIds: activeSelectedPointIds,
      hoveredPointId,
      locale,
    });
  }, [canvasSize, viewport, axisOptions, isPeriodicActive, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables, overlayMath, activeSelectedPointIds, hoveredPointId, locale]);

  // Repaint crosshair overlay when theme or canvas size changes
  useEffect(() => {
    paintCrosshair(hoverRef.current);
  }, [canvasSize, svgTheme, paintCrosshair]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.0014)));
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      scheduleViewportUpdate((prev) =>
        zoomViewportAt(prev, factor, sx, sy, sizeRef.current.width, sizeRef.current.height, lockRef.current)
      );
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [scheduleViewportUpdate]);

  const handleResetView = useCallback(() => setViewport(createDefaultViewport(canvasSize.width, canvasSize.height)), [canvasSize.width, canvasSize.height]);
  const handleZoomBy = useCallback((factor: number) => {
    setViewport((prev) => zoomViewportAt(prev, factor, canvasSize.width * 0.5, canvasSize.height * 0.5, canvasSize.width, canvasSize.height, axisOptions.lockAspectRatio));
  }, [canvasSize.width, canvasSize.height, axisOptions.lockAspectRatio]);

  const computeRobustYClip = (ys: number[]): { lo: number; hi: number } | null => {
    const clean = ys.filter((v) => Number.isFinite(v) && Math.abs(v) < 1e4).sort((a, b) => a - b);
    if (clean.length === 0) return null;
    if (clean.length < 20) return { lo: clean[0], hi: clean[clean.length - 1] };
    const q1 = clean[Math.floor(clean.length * 0.1)];
    const q3 = clean[Math.floor(clean.length * 0.9)];
    const iqr = Math.max(1, q3 - q1);
    return { lo: Math.max(clean[0], q1 - 2.5 * iqr), hi: Math.min(clean[clean.length - 1], q3 + 2.5 * iqr) };
  };

  const handleFitView = useCallback(() => {
    // True periodic trig functions open on [-3π, 3π] matching vtfs-mau-do-thi_5076a6ce.html
    if (mode === 'sync' && frozenModel.isTruePeriodicTrig && frozenModel.evalY) {
      let yHalf = 3;
      if (frozenModel.periodicAsymptotes.length > 0) {
        yHalf = 5;
      } else {
        const samples: number[] = [];
        for (let i = 0; i <= 200; i++) {
          const x = -3 * Math.PI + (6 * Math.PI * i) / 200;
          const y = frozenModel.evalY(x);
          if (Number.isFinite(y) && Math.abs(y) < 100) samples.push(y);
        }
        if (samples.length > 0) {
          const maxAbs = Math.max(...samples.map(Math.abs));
          yHalf = Math.max(2.5, Math.min(20, Math.ceil(maxAbs + 0.8)));
        }
      }
      if (mode1Overlays.showLineM && Number.isFinite(mode1Overlays.mValue)) {
        yHalf = Math.max(yHalf, Math.min(25, Math.abs(mode1Overlays.mValue) + 1.5));
      }
      setViewport({ xMin: -3 * Math.PI, xMax: 3 * Math.PI, yMin: -yHalf, yMax: yHalf });
      return;
    }

    const pts: FitPoint[] = [{ x: 0, y: 0 }];

    if (mode === 'sync') {
      // Include all markers (extrema, intercepts, endpoints, removable holes)
      for (const m of frozenModel.markers) {
        if (Number.isFinite(m.x) && Number.isFinite(m.y) && Math.abs(m.x) < 1e4 && Math.abs(m.y) < 1e4) {
          pts.push({ x: m.x, y: m.y });
        }
      }

      // Include finite domain endpoints
      for (const sp of frozenModel.domainSpans) {
        if (Number.isFinite(sp.left) && frozenModel.evalY) {
          const yL = frozenModel.evalY(sp.left);
          pts.push({ x: sp.left, y: Number.isFinite(yL) && Math.abs(yL) < 1e3 ? yL : 0 });
        }
        if (Number.isFinite(sp.right) && frozenModel.evalY) {
          const yR = frozenModel.evalY(sp.right);
          pts.push({ x: sp.right, y: Number.isFinite(yR) && Math.abs(yR) < 1e3 ? yR : 0 });
        }
      }

      // Sample curve across a mathematical window around markers/domain
      if (frozenModel.evalY) {
        const markerXs = pts.map((p) => p.x);
        const xSpanLo = markerXs.length > 1 ? Math.min(-6, Math.min(...markerXs) - 2) : -6;
        const xSpanHi = markerXs.length > 1 ? Math.max(6, Math.max(...markerXs) + 2) : 6;
        const probeSamples: FitPoint[] = [];
        const probeYs: number[] = [];
        const steps = 160;
        for (let i = 0; i <= steps; i++) {
          const x = xSpanLo + ((xSpanHi - xSpanLo) * i) / steps;
          const y = frozenModel.evalY(x);
          if (Number.isFinite(y) && Math.abs(y) < 500) {
            probeSamples.push({ x, y });
            probeYs.push(y);
          }
        }
        const clip = computeRobustYClip(probeYs);
        if (clip) {
          for (const sp of probeSamples) {
            if (sp.y >= clip.lo && sp.y <= clip.hi) pts.push(sp);
          }
        }
      }

      // Include y = m line and its intersections if visible
      if (mode1Overlays.showLineM && Number.isFinite(mode1Overlays.mValue)) {
        pts.push({ x: 0, y: mode1Overlays.mValue });
        for (const ix of overlayMath.intersectionPoints) {
          if (Number.isFinite(ix.x) && Number.isFinite(ix.y) && Math.abs(ix.x) < 1e4 && Math.abs(ix.y) < 1e4) {
            pts.push({ x: ix.x, y: ix.y });
          }
        }
      }
    } else {
      // Studio mode: collect points from visible curves across [-10, 10] and current drawables
      const rawYs: number[] = [];
      const cand: FitPoint[] = [];

      const activeEntries = studioCurves
        .filter((c) => c.visible && studioEffectiveParsedMap[c.id]?.ok && studioEffectiveParsedMap[c.id].ast);

      for (const c of activeEntries) {
        const p = studioEffectiveParsedMap[c.id];
        if (!p.ast) continue;
        if (p.kind === 'explicit_y') {
          const ast = p.ast;
          const evalFn = (x: number) => evalStudioAst(ast, x, 0, 0);
          const scanSegs = sampleExplicitFunction(evalFn, { xMin: -10, xMax: 10, yMin: -20, yMax: 20 }, 360);
          for (const poly of scanSegs) {
            for (const pt of poly.points) {
              if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && Math.abs(pt.y) < 500) {
                cand.push(pt);
                rawYs.push(pt.y);
              }
            }
          }
        } else if (p.kind === 'explicit_x') {
          const ast = p.ast;
          const evalFn = (y: number) => evalStudioAst(ast, 0, y, 0);
          const scanSegs = sampleExplicitInY(evalFn, { xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, 240);
          for (const poly of scanSegs) {
            for (const pt of poly.points) {
              if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && Math.abs(pt.x) < 500) {
                cand.push(pt);
                rawYs.push(pt.y);
              }
            }
          }
        } else if (p.kind === 'polar') {
          const ast = p.ast;
          const scanSegs = samplePolarCurve((th) => evalStudioAst(ast, 0, 0, th));
          for (const poly of scanSegs) {
            for (const pt of poly.points) {
              if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && Math.abs(pt.x) < 50 && Math.abs(pt.y) < 50) {
                cand.push(pt);
                rawYs.push(pt.y);
              }
            }
          }
        } else {
          const imp = implicitMap[c.id];
          if (imp?.segments) {
            for (let i = 0; i < imp.segments.length; i += 2) {
              const x = imp.segments[i];
              const y = imp.segments[i + 1];
              if (Number.isFinite(x) && Number.isFinite(y)) {
                cand.push({ x, y });
                rawYs.push(y);
              }
            }
          }
        }
      }

      // Always include computed special points and intersections in Fit View
      for (const sp of overlayMath.specialPoints) {
        if (Number.isFinite(sp.x) && Number.isFinite(sp.y) && Math.abs(sp.x) < 1e4 && Math.abs(sp.y) < 1e4) {
          pts.push({ x: sp.x, y: sp.y });
        }
      }
      for (const ix of overlayMath.intersectionPoints) {
        if (Number.isFinite(ix.x) && Number.isFinite(ix.y) && Math.abs(ix.x) < 1e4 && Math.abs(ix.y) < 1e4) {
          pts.push({ x: ix.x, y: ix.y });
        }
      }

      const clip = computeRobustYClip(rawYs);
      if (clip) {
        for (const pt of cand) {
          if (pt.y >= clip.lo && pt.y <= clip.hi) pts.push(pt);
        }
      }
    }

    setViewport(computeFitViewport(pts, sizeRef.current.width, sizeRef.current.height, lockRef.current, { minSpan: 6, paddingRatio: 0.16 }));
  }, [mode, frozenModel, mode1Overlays.showLineM, mode1Overlays.mValue, studioCurves, studioEffectiveParsedMap, implicitMap, overlayMath]);

  // Auto-fit once when the synced Mode 1 model changes
  const lastFittedModelKeyRef = useRef<string | null>(null);
  const modelKey = `${frozenModel.formulaUnicode}|${frozenModel.studyRangeLabel}`;
  useEffect(() => {
    if (mode !== 'sync' || !frozenModel.canPlot) return;
    if (lastFittedModelKeyRef.current === modelKey) return;
    lastFittedModelKeyRef.current = modelKey;
    handleFitView();
  }, [mode, frozenModel.canPlot, modelKey, handleFitView]);

  const exportArgs = useMemo(() => ({
    width: canvasSize.width,
    height: canvasSize.height,
    viewport,
    axisOptions,
    theme: svgTheme,
    mode,
    frozenModel,
    mode1Overlays,
    mode1Polylines,
    studioDrawables,
    studioSpecialPoints: mode === 'studio' ? overlayMath.specialPoints : undefined,
    intersectionPoints: overlayMath.intersectionPoints,
    locale,
  }), [canvasSize.width, canvasSize.height, viewport, axisOptions, svgTheme, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables, overlayMath, locale]);

  const subdivisionWarning = useMemo(() => {
    if (axisOptions.gridDivision <= 1 && !axisOptions.showGrid) return null;
    const xSub = generateAxisSubdivisions(viewport.xMin, viewport.xMax, canvasSize.width, axisOptions.gridDivision, {
      trigPi: axisOptions.trigTicks,
    });
    const ySub = generateAxisSubdivisions(viewport.yMin, viewport.yMax, canvasSize.height, axisOptions.gridDivision, {
      trigPi: false,
    });
    if (!xSub.hiddenFinest && !ySub.hiddenFinest) return null;
    const shownDiv = Math.pow(2, Math.min(xSub.maxVisibleLevel, ySub.maxVisibleLevel));
    const fellBack = xSub.fallbackDecimal || ySub.fallbackDecimal;
    return {
      requested: axisOptions.gridDivision,
      shownDiv,
      fellBack,
    };
  }, [viewport, canvasSize.width, canvasSize.height, axisOptions.gridDivision, axisOptions.trigTicks, axisOptions.showGrid]);

  const findNearbyPoints = useCallback(
    (sx: number, sy: number, radiusPx: number, vp: GraphViewport) => {
      const hits: Array<{ pt: PlotPointItem; dist: number; sx: number; sy: number }> = [];
      for (const pt of clickablePoints) {
        const sp = worldToScreen(pt.x, pt.y, vp, sizeRef.current.width, sizeRef.current.height);
        const dist = Math.hypot(sp.x - sx, sp.y - sy);
        if (dist <= radiusPx) {
          hits.push({ pt, dist, sx: sp.x, sy: sp.y });
        }
      }
      hits.sort((a, b) => a.dist - b.dist);
      return hits;
    },
    [clickablePoints]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size === 2) {
        const pts = Array.from(activeTouchesRef.current.values());
        lastPinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        dragRef.current = null;
        return;
      }
    }
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      downX: e.clientX,
      downY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      movedDist: 0,
      pointerType: e.pointerType,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouchesRef.current.size === 2) {
        const pts = Array.from(activeTouchesRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const cx = (pts[0].x + pts[1].x) * 0.5 - rect.left;
        const cy = (pts[0].y + pts[1].y) * 0.5 - rect.top;
        if (lastPinchDistRef.current && dist > 10) {
          const factor = lastPinchDistRef.current / dist;
          scheduleViewportUpdate((prev) =>
            zoomViewportAt(prev, factor, cx, cy, sizeRef.current.width, sizeRef.current.height, lockRef.current)
          );
        }
        lastPinchDistRef.current = dist;
        return;
      }
    }
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (dragRef.current?.active && dragRef.current.pointerId === e.pointerId) {
      const totalMove = Math.hypot(e.clientX - dragRef.current.downX, e.clientY - dragRef.current.downY);
      if (totalMove > dragRef.current.movedDist) {
        dragRef.current.movedDist = totalMove;
      }
      if (dragRef.current.movedDist >= 4) {
        const dx = e.clientX - dragRef.current.lastX;
        const dy = e.clientY - dragRef.current.lastY;
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
        if (hoverOnPointRef.current) {
          hoverOnPointRef.current = false;
          setHoverOnPoint(false);
        }
        const refVp = pendingViewportRef.current ?? viewportRef.current;
        const nextPreview = panViewport(refVp, dx, dy, sizeRef.current.width, sizeRef.current.height);
        const w = screenToWorld(sx, sy, nextPreview, sizeRef.current.width, sizeRef.current.height);
        paintCrosshair({ screenX: sx, screenY: sy, worldX: w.x, worldY: w.y });
        scheduleViewportUpdate((prev) => panViewport(prev, dx, dy, sizeRef.current.width, sizeRef.current.height));
      } else {
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
      }
      return;
    }
    const w = screenToWorld(sx, sy, viewportRef.current, sizeRef.current.width, sizeRef.current.height);
    paintCrosshair({ screenX: sx, screenY: sy, worldX: w.x, worldY: w.y });
    const nearby = findNearbyPoints(sx, sy, 14, viewportRef.current);
    const onPt = nearby.length > 0;
    const nextHoverId = onPt ? nearby[0].pt.id : null;
    if (onPt !== hoverOnPointRef.current) {
      hoverOnPointRef.current = onPt;
      setHoverOnPoint(onPt);
    }
    if (nextHoverId !== hoveredPointIdRef.current) {
      hoveredPointIdRef.current = nextHoverId;
      setHoveredPointId(nextHoverId);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
      if (activeTouchesRef.current.size < 2) lastPinchDistRef.current = null;
    }
    const drag = dragRef.current;
    if (drag?.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);

      // Click / tap picking (drag >= 6 px does not count as a click)
      if (drag.movedDist < 6) {
        const rect = e.currentTarget.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const hitRadius = drag.pointerType === 'touch' ? 22 : 12;
        const hits = findNearbyPoints(sx, sy, hitRadius, viewportRef.current);
        if (hits.length > 0) {
          setSelectedPick({
            points: hits.map((h) => h.pt),
            index: 0,
            anchorPx: { x: hits[0].sx, y: hits[0].sy },
          });
        } else {
          setSelectedPick(null);
        }
      }
    }
  };

  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const stepPx = e.shiftKey ? 120 : 48;
    if (e.key === 'ArrowLeft') { e.preventDefault(); scheduleViewportUpdate((p) => panViewport(p, stepPx, 0, sizeRef.current.width, sizeRef.current.height)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); scheduleViewportUpdate((p) => panViewport(p, -stepPx, 0, sizeRef.current.width, sizeRef.current.height)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); scheduleViewportUpdate((p) => panViewport(p, 0, stepPx, sizeRef.current.width, sizeRef.current.height)); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); scheduleViewportUpdate((p) => panViewport(p, 0, -stepPx, sizeRef.current.width, sizeRef.current.height)); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); handleZoomBy(0.8); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); handleZoomBy(1.25); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); handleResetView(); }
    else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); handleFitView(); }
  };

  return (
    <div className="flex flex-col">
      <GraphToolbar
        mode={mode}
        onChangeMode={setMode}
        axisOptions={axisOptions}
        onToggleOption={(key) => setAxisOptions((p) => ({ ...p, [key]: !p[key] }))}
        onChangeGridDivision={(div: GridDivision) => setAxisOptions((p) => ({ ...p, gridDivision: div }))}
        onZoomIn={() => handleZoomBy(0.8)}
        onZoomOut={() => handleZoomBy(1.25)}
        onFitView={handleFitView}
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

      <div className="flex flex-col lg:flex-row">
        {mode === 'studio' && (
          <StudioSidebar curves={studioCurves} parsedMap={studioParsedMap} onChangeCurves={setStudioCurves} locale={locale} />
        )}

        <div
          ref={containerRef}
          className="relative h-[480px] flex-1 min-w-0 overflow-hidden select-none bg-white"
        >
          <canvas
            ref={canvasRef}
            tabIndex={0}
            aria-label={isEn ? 'Interactive function graph' : 'Đồ thị hàm số tương tác'}
            onKeyDown={handleCanvasKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => {
              paintCrosshair(null);
              if (hoverOnPointRef.current) {
                hoverOnPointRef.current = false;
                setHoverOnPoint(false);
              }
              if (hoveredPointIdRef.current !== null) {
                hoveredPointIdRef.current = null;
                setHoveredPointId(null);
              }
            }}
            onDoubleClick={handleResetView}
            className={`block h-full w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#8e44c9]/40 ${
              hoverOnPoint ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
            }`}
          />
          <canvas
            ref={crosshairCanvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 block h-full w-full"
          />

          {subdivisionWarning && (
            <div
              role="status"
              className={`pointer-events-none absolute right-2.5 top-2.5 max-w-[300px] rounded-[6px] border px-2.5 py-1 text-[10.5px] leading-snug ${
                svgTheme === 'dark'
                  ? 'border-[#E0B46A]/35 bg-[#15181D]/95 text-[#E0B46A]'
                  : 'border-amber-500/60 bg-amber-50/95 text-amber-900'
              }`}
            >
              {isEn
                ? subdivisionWarning.fellBack
                  ? `Subdivision 1:${subdivisionWarning.requested} ticks hidden (< 5 px apart). Zoom in to see them.`
                  : `Showing 1:${subdivisionWarning.shownDiv} (finer 1:${subdivisionWarning.requested} ticks < 5 px). Zoom in to reveal.`
                : subdivisionWarning.fellBack
                  ? `Tạm ẩn vạch 1:${subdivisionWarning.requested} (cách nhau < 5 px). Phóng to để hiện.`
                  : `Đang hiện đến 1:${subdivisionWarning.shownDiv} (vạch 1:${subdivisionWarning.requested} < 5 px). Phóng to để hiện đủ.`}
            </div>
          )}

          {selectedPick && (
            <PointInspectorPopover
              points={selectedPick.points}
              selectedIndex={selectedPick.index}
              onSelectIndex={(index) => {
                const pt = selectedPick.points[index];
                const pos = pt
                  ? worldToScreen(pt.x, pt.y, viewport, canvasSize.width, canvasSize.height)
                  : selectedPick.anchorPx;
                setSelectedPick((prev) => (prev ? { ...prev, index, anchorPx: { x: pos.x, y: pos.y } } : null));
              }}
              anchorPx={selectedPick.anchorPx}
              containerSize={canvasSize}
              onClose={() => setSelectedPick(null)}
              theme={svgTheme}
              locale={locale}
            />
          )}

          {isPeriodicActive && (() => {
            const firstPeriodicColor =
              mode === 'studio'
                ? studioDrawables.find((d) => d.periodicMeta?.isTruePeriodicTrig)?.color
                : undefined;
            return (
              <div
                style={{ fontFamily: '"Times New Roman", Times, serif' }}
                className="pointer-events-none absolute left-2 top-2 rounded-[6px] border border-zinc-200 bg-white/92 px-2.5 py-0.5 text-[12px] text-zinc-900"
              >
                {firstPeriodicColor ? (
                  <>
                    <span
                      className="mr-1 inline-block h-2 w-2 rounded-full align-middle"
                      style={{ backgroundColor: firstPeriodicColor }}
                      aria-hidden="true"
                    />
                    <span className="font-semibold" style={{ color: firstPeriodicColor }}>
                      {isEn ? 'Curve' : 'Màu đường'}
                    </span>
                  </>
                ) : (
                  <span className="font-semibold text-[#8e44c9]">{isEn ? 'Purple' : 'Tím'}</span>
                )}
                {isEn ? ': y = f(x) · ' : ': đồ thị y = f(x) · '}
                <span className="font-semibold text-[#2176c7]">{isEn ? 'Dashed blue' : 'Xanh đứt'}</span>
                {isEn ? ': each period · ' : ': từng chu kỳ · '}
                <span className="font-semibold text-[#f57c00]">{isEn ? 'Dashed orange' : 'Cam đứt'}</span>
                {isEn ? ': asymptotes' : ': tiệm cận'}
              </div>
            );
          })()}
        </div>
      </div>

      {/* Slim white footer strip below canvas so coordinate readout & guide never cover k = ±n labels */}
      <div
        ref={coordLabelRef}
        style={{ fontFamily: '"Times New Roman", Times, serif' }}
        className="border-t border-zinc-200 bg-white px-3.5 py-1 text-[12.5px] text-zinc-700"
      >
        {isEn
          ? 'Drag to pan · Scroll/pinch to zoom · Click a dot to inspect · Arrows/+/−/R/F'
          : 'Kéo để di chuyển · Cuộn/chụm để thu phóng · Bấm điểm để xem tọa độ · Phím mũi tên/+/−/R/F'}
      </div>

      {/* Intersection summary, outside-viewport warning, and honest math notices */}
      {(() => {
        const visibleCurveCount =
          mode === 'studio'
            ? studioCurves.filter((c) => c.visible && studioParsedMap[c.id]?.ok).length
            : mode1Overlays.showLineM
              ? 2
              : 1;
        const showIxSummary = visibleCurveCount >= 2;
        if (!showIxSummary && overlayMath.notices.length === 0) return null;
        return (
          <div
            className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-1.5 text-[11.5px] ${
              svgTheme === 'dark'
                ? 'border-white/[0.08] bg-[#15181D] text-[#9BA3B0]'
                : 'border-zinc-200 bg-zinc-50 text-zinc-700'
            }`}
          >
            {showIxSummary && (
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <span className="h-2 w-2 rounded-full bg-rose-500" aria-hidden="true" />
                <span>
                  {isEn
                    ? `Intersections: ${overlayMath.intersectionPoints.length}`
                    : `Giao điểm: ${overlayMath.intersectionPoints.length}`}
                </span>
              </span>
            )}
            {outsideViewportCount > 0 && (
              <span className={`inline-flex items-center gap-1.5 ${svgTheme === 'dark' ? 'text-amber-300' : 'text-amber-700'}`}>
                <span>
                  {isEn
                    ? `(${outsideViewportCount} outside view)`
                    : `(${outsideViewportCount} điểm ngoài khung)`}
                </span>
                <button
                  type="button"
                  onClick={handleFitView}
                  className="underline hover:opacity-80 cursor-pointer"
                >
                  {isEn ? 'Fit view' : 'Vừa khung'}
                </button>
              </span>
            )}
            {overlayMath.notices.map((n, idx) => (
              <span
                key={`${n.curveIds.join('_')}_${idx}`}
                className={svgTheme === 'dark' ? 'text-amber-300' : 'text-amber-700'}
              >
                {n.message}
              </span>
            ))}
          </div>
        );
      })()}
    </div>
  );
}

export default GraphingTab;
