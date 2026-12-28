import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Compass,
  FileCode,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Lock,
  Maximize2,
  RotateCcw,
  Ruler,
  Tag,
  Unlock,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ResolvedLocale } from '../../../i18n';
import { AxisOptions, GRID_DIVISIONS, GraphMode, GridDivision } from '../core/types';

interface GraphToolbarProps {
  mode: GraphMode;
  onChangeMode: (mode: GraphMode) => void;
  axisOptions: AxisOptions;
  onToggleOption: (key: keyof AxisOptions) => void;
  onChangeGridDivision: (div: GridDivision) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onResetView: () => void;
  pngScale: 2 | 4;
  onTogglePngScale: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  locale: ResolvedLocale;
}

export function GraphToolbar({
  mode,
  onChangeMode,
  axisOptions,
  onToggleOption,
  onChangeGridDivision,
  onZoomIn,
  onZoomOut,
  onFitView,
  onResetView,
  pngScale,
  onTogglePngScale,
  onExportSvg,
  onExportPng,
  locale,
}: GraphToolbarProps) {
  const isEn = locale === 'en';
  const [divMenuOpen, setDivMenuOpen] = useState(false);
  const divMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!divMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (divMenuRef.current && !divMenuRef.current.contains(e.target as Node)) {
        setDivMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDivMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [divMenuOpen]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
        <button
          type="button"
          onClick={() => onChangeMode('sync')}
          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            mode === 'sync'
              ? 'bg-cyan-600/25 text-cyan-100'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Mode 1 · Sync with Variation Table' : 'Chế độ 1 · Đồng bộ với BBT'}
        </button>
        <button
          type="button"
          onClick={() => onChangeMode('studio')}
          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            mode === 'studio'
              ? 'bg-emerald-600/25 text-emerald-100'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Mode 2 · Multi-Curve Studio' : 'Chế độ 2 · Studio nhiều đường'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-0.5 rounded-md border border-slate-800 bg-slate-950 px-1 py-0.5">
          <button
            type="button"
            onClick={onZoomIn}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title={isEn ? 'Zoom in' : 'Phóng to'}
            aria-label={isEn ? 'Zoom in' : 'Phóng to'}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomOut}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title={isEn ? 'Zoom out' : 'Thu nhỏ'}
            aria-label={isEn ? 'Zoom out' : 'Thu nhỏ'}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onFitView}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-cyan-200 hover:bg-slate-800 hover:text-white whitespace-nowrap shrink-0"
            title={isEn ? 'Auto-fit axes, extrema, endpoints and intersections' : 'Tự vừa khung để thấy trục, cực trị, đầu mút và giao điểm'}
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            {isEn ? 'Fit' : 'Vừa khung'}
          </button>
          <button
            type="button"
            onClick={onResetView}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {isEn ? 'Reset' : 'Đặt lại'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => onToggleOption('showGrid')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.showGrid
              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Grid3X3 className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Grid' : 'Lưới'}
        </button>

        <div ref={divMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setDivMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={divMenuOpen}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              axisOptions.gridDivision > 1
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:text-white'
            }`}
            title={isEn ? 'Subdivisions per unit on both axes' : 'Số phần chia trên mỗi đơn vị (cả hai trục)'}
          >
            <Ruler className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isEn ? 'Grid div' : 'Chia ô'}: 1:{axisOptions.gridDivision}</span>
            <ChevronDown className="h-3 w-3 opacity-75" aria-hidden="true" />
          </button>

          {divMenuOpen && (
            <div
              role="menu"
              aria-label={isEn ? 'Grid subdivisions' : 'Chọn mức chia ô'}
              className="absolute left-0 top-full z-30 mt-1 w-40 rounded-md border border-slate-700 bg-[#0b1120] p-1 shadow-xl"
            >
              {GRID_DIVISIONS.map((div) => {
                const active = axisOptions.gridDivision === div;
                return (
                  <button
                    key={div}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onChangeGridDivision(div);
                      setDivMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'bg-cyan-500/20 font-semibold text-cyan-200'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <span className="font-mono">1:{div}</span>
                    <span className="text-[10.5px] text-slate-400">
                      {div === 1
                        ? isEn ? '1 unit' : '1 đơn vị'
                        : isEn ? `${div} parts` : `${div} phần`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onToggleOption('lockAspectRatio')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.lockAspectRatio
              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          }`}
          title={isEn ? 'Keep x and y scales equal' : 'Giữ hai trục Ox và Oy cùng tỉ lệ đơn vị'}
        >
          {axisOptions.lockAspectRatio ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          {isEn ? 'Lock axis ratio' : 'Khóa tỉ lệ trục'}
        </button>

        <button
          type="button"
          onClick={() => onToggleOption('trigTicks')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-mono font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.trigTicks
              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          }`}
          title={isEn ? 'Use π fractions on Ox' : 'Chia vạch Ox theo bội số π'}
        >
          π
        </button>

        <button
          type="button"
          onClick={() => onToggleOption('showLabels')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.showLabels
              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Tag className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Labels' : 'Nhãn số'}
        </button>

        <button
          type="button"
          onClick={onExportSvg}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-white whitespace-nowrap shrink-0"
        >
          <FileCode className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
          SVG
        </button>

        <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/80 shrink-0">
          <button
            type="button"
            onClick={onExportPng}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap"
          >
            <ImageIcon className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            PNG
          </button>
          <button
            type="button"
            onClick={onTogglePngScale}
            className="border-l border-slate-700 px-2 py-1.5 font-mono text-xs text-slate-400 hover:text-white whitespace-nowrap"
          >
            {pngScale}x
          </button>
        </div>
      </div>
    </div>
  );
}
