import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SvgThemeMode } from '../../engine/m13_svg_renderer';
import { MathematicalDataModel } from '../../engine/types';
import { ResolvedLocale } from '../../i18n';
import { GraphToolbar } from './components/GraphToolbar';
import { Mode1OverlayBar } from './components/Mode1OverlayBar';
import { PointInspectorPopover } from './components/PointInspectorPopover';
import { StudioSidebar } from './components/StudioSidebar';
import { adaptVariationModelForGraph } from './core/analysisAdapter';
import { evalStudioAst, ParsedStudioExpr, parseStudioEntry } from './core/expression';
import { buildMode1OverlayPoints, buildStudioOverlayPoints, PlotPointItem } from './core/pointsAndIntersections';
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
  const [hoverOnPoint, setHoverOnPoint] = useState(false);
  const [selectedPick, setSelectedPick] = useState<{
    points: PlotPointItem[];
    index: number;
    anchorPx: { x: number; y: number };
  } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 480 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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

  // Mathematical-domain special points & intersections (independent of pixels / viewport!)
  const MATH_NEUTRAL_VP: GraphViewport = useMemo(() => ({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }), []);
  const overlayMath = useMemo(() => {
    if (mode === 'sync') {
      return buildMode1OverlayPoints(frozenModel, mode1Overlays.showLineM, mode1Overlays.mValue, MATH_NEUTRAL_VP, locale);
    }
    return buildStudioOverlayPoints(studioCurves, studioParsedMap, MATH_NEUTRAL_VP, locale);
  }, [mode, frozenModel, mode1Overlays.showLineM, mode1Overlays.mValue, studioCurves, studioParsedMap, MATH_NEUTRAL_VP, locale]);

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
        ? overlayMath.specialPoints.filter((p) => p.kind !== 'inflection_numeric' || mode1Overlays.showInflections)
        : [];
      return [...m1Special, ...overlayMath.intersectionPoints];
    }
    return [...overlayMath.specialPoints, ...overlayMath.intersectionPoints];
  }, [mode, mode1Overlays.showMarkers, mode1Overlays.showInflections, overlayMath]);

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
      renderPlotLayers({
        ctx,
        width: canvasSize.width,
        height: canvasSize.height,
        dpr,
        viewport,
        theme: svgTheme,
        mode,
        frozenModel,
        mode1Overlays,
        mode1Polylines,
        studioDrawables,
        studioSpecialPoints: mode === 'studio' ? overlayMath.specialPoints : undefined,
        intersectionPoints: overlayMath.intersectionPoints,
        selectedPointIds: activeSelectedPointIds,
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [canvasSize, viewport, axisOptions, svgTheme, hover, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables, overlayMath, activeSelectedPointIds]);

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
        .filter((c) => c.visible && studioParsedMap[c.id]?.ok && studioParsedMap[c.id].ast);

      for (const c of activeEntries) {
        const p = studioParsedMap[c.id];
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
  }, [mode, frozenModel, mode1Overlays.showLineM, mode1Overlays.mValue, studioCurves, studioParsedMap, implicitMap, overlayMath]);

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
  }), [canvasSize.width, canvasSize.height, viewport, axisOptions, svgTheme, mode, frozenModel, mode1Overlays, mode1Polylines, studioDrawables, overlayMath]);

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
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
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
        setHoverOnPoint(false);
        setViewport((prev) => {
          const next = panViewport(prev, dx, dy, canvasSize.width, canvasSize.height);
          const w = screenToWorld(sx, sy, next, canvasSize.width, canvasSize.height);
          setHover({ screenX: sx, screenY: sy, worldX: w.x, worldY: w.y });
          return next;
        });
      } else {
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
      }
      return;
    }
    const w = screenToWorld(sx, sy, viewportRef.current, canvasSize.width, canvasSize.height);
    setHover({ screenX: sx, screenY: sy, worldX: w.x, worldY: w.y });
    const nearby = findNearbyPoints(sx, sy, 12, viewportRef.current);
    setHoverOnPoint(nearby.length > 0);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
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

  return (
    <div className="p-4 space-y-3">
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
            onPointerLeave={() => { setHover(null); setHoverOnPoint(false); }}
            onDoubleClick={handleResetView}
            className={`block h-full w-full touch-none ${
              hoverOnPoint ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
            }`}
          />

          {subdivisionWarning && (
            <div
              role="status"
              className={`pointer-events-none absolute right-2.5 top-2.5 max-w-[300px] rounded border px-2.5 py-1 text-[10.5px] leading-snug ${
                svgTheme === 'dark'
                  ? 'border-amber-500/40 bg-slate-950/90 text-amber-200'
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

          <div
            className={`pointer-events-none absolute bottom-2.5 left-2.5 rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums ${
              svgTheme === 'dark' ? 'border-slate-700/80 bg-slate-950/90 text-slate-200' : 'border-slate-300 bg-white/90 text-slate-800'
            }`}
          >
            {hover ? `x = ${formatCoord(hover.worldX)}, y = ${formatCoord(hover.worldY)}` : isEn ? 'Drag to pan · Scroll to zoom · Click a dot to inspect' : 'Kéo để di chuyển · Cuộn để thu phóng · Bấm điểm để xem tọa độ'}
          </div>
        </div>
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
            className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-1.5 text-[11.5px] ${
              svgTheme === 'dark'
                ? 'border-slate-800 bg-slate-950/70 text-slate-300'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            {showIxSummary && (
              <span className="inline-flex items-center gap-1.5">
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
