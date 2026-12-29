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
    <div className="flex flex-wrap items-center justify-between gap-y-1.5 gap-x-2 border-b border-zinc-200 bg-white px-4 py-2 text-zinc-900">
      {/* Mode switcher */}
      <div className="flex items-center rounded-[6px] border border-zinc-200 bg-zinc-100 p-0.5">
        <button
          type="button"
          onClick={() => onChangeMode('sync')}
          className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            mode === 'sync'
              ? 'bg-white text-zinc-900 shadow-xs'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          <Compass className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Mode 1 · Sync with Variation Table' : 'Chế độ 1 · Đồng bộ với BBT'}
        </button>
        <button
          type="button"
          onClick={() => onChangeMode('studio')}
          className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            mode === 'studio'
              ? 'bg-white text-zinc-900 shadow-xs'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Mode 2 · Multi-Curve Studio' : 'Chế độ 2 · Studio nhiều đường'}
        </button>
      </div>

      {/* Slim tool strip separated by hairline vertical dividers */}
      <div className="flex flex-wrap items-center gap-0.5">
        <button
          type="button"
          onClick={onZoomIn}
          className="rounded-[6px] p-1.5 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
          title={isEn ? 'Zoom in' : 'Phóng to'}
          aria-label={isEn ? 'Zoom in' : 'Phóng to'}
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          className="rounded-[6px] p-1.5 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
          title={isEn ? 'Zoom out' : 'Thu nhỏ'}
          aria-label={isEn ? 'Zoom out' : 'Thu nhỏ'}
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onFitView}
          className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium text-sky-700 hover:bg-sky-50 hover:text-sky-900 whitespace-nowrap shrink-0"
          title={isEn ? 'Auto-fit axes, extrema, endpoints and intersections' : 'Tự vừa khung để thấy trục, cực trị, đầu mút và giao điểm'}
        >
          <Maximize2 className="h-3 w-3" aria-hidden="true" />
          {isEn ? 'Fit' : 'Vừa khung'}
        </button>
        <button
          type="button"
          onClick={onResetView}
          className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          {isEn ? 'Reset' : 'Đặt lại'}
        </button>

        <span className="mx-1 h-4 w-px bg-zinc-200 hidden sm:inline-block" aria-hidden="true" />

        <button
          type="button"
          onClick={() => onToggleOption('showGrid')}
          className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.showGrid
              ? 'bg-sky-50 text-sky-800 border border-sky-200'
              : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 border border-transparent'
          }`}
        >
          <Grid3X3 className="h-3 w-3" aria-hidden="true" />
          {isEn ? 'Grid' : 'Lưới'}
        </button>

        <div ref={divMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setDivMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={divMenuOpen}
            className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              axisOptions.gridDivision > 1
                ? 'bg-sky-50 text-sky-800 border border-sky-200'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 border border-transparent'
            }`}
            title={isEn ? 'Subdivisions per unit on both axes' : 'Số phần chia trên mỗi đơn vị (cả hai trục)'}
          >
            <Ruler className="h-3 w-3" aria-hidden="true" />
            <span>{isEn ? 'Grid div' : 'Chia ô'}: 1:{axisOptions.gridDivision}</span>
            <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
          </button>

          {divMenuOpen && (
            <div
              role="menu"
              aria-label={isEn ? 'Grid subdivisions' : 'Chọn mức chia ô'}
              className="absolute left-0 top-full z-30 mt-1 w-40 rounded-[10px] border border-zinc-200 bg-white p-1 shadow-md"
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
                    className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'bg-sky-50 font-semibold text-sky-800'
                        : 'text-zinc-800 hover:bg-zinc-100'
                    }`}
                  >
                    <span className="font-mono tabular-nums">1:{div}</span>
                    <span className="text-[10.5px] text-zinc-500">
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
          className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.lockAspectRatio
              ? 'bg-sky-50 text-sky-800 border border-sky-200'
              : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 border border-transparent'
          }`}
          title={isEn ? 'Keep x and y scales equal' : 'Giữ hai trục Ox và Oy cùng tỉ lệ đơn vị'}
        >
          {axisOptions.lockAspectRatio ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
          {isEn ? 'Lock axis ratio' : 'Khóa tỉ lệ trục'}
        </button>

        <button
          type="button"
          onClick={() => onToggleOption('trigTicks')}
          className={`inline-flex items-center rounded-[6px] px-2 py-1 text-[11.5px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.trigTicks
              ? 'bg-sky-50 text-sky-800 border border-sky-200'
              : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 border border-transparent'
          }`}
          title={isEn ? 'Use π fractions on Ox' : 'Chia vạch Ox theo bội số π'}
        >
          π
        </button>

        <button
          type="button"
          onClick={() => onToggleOption('showLabels')}
          className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.showLabels
              ? 'bg-sky-50 text-sky-800 border border-sky-200'
              : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 border border-transparent'
          }`}
        >
          <Tag className="h-3 w-3" aria-hidden="true" />
          {isEn ? 'Labels' : 'Nhãn số'}
        </button>

        <span className="mx-1 h-4 w-px bg-zinc-200 hidden sm:inline-block" aria-hidden="true" />

        <button
          type="button"
          onClick={onExportSvg}
          className="inline-flex items-center gap-1 rounded-[6px] border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11.5px] font-medium text-zinc-800 hover:border-zinc-300 hover:bg-zinc-100 whitespace-nowrap shrink-0"
        >
          <FileCode className="h-3 w-3 text-sky-700" aria-hidden="true" />
          SVG
        </button>

        <div className="inline-flex items-center rounded-[6px] border border-zinc-200 bg-zinc-50 ml-1 shrink-0 overflow-hidden">
          <button
            type="button"
            onClick={onExportPng}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-zinc-800 hover:bg-zinc-100 whitespace-nowrap"
          >
            <ImageIcon className="h-3 w-3 text-zinc-600" aria-hidden="true" />
            PNG
          </button>
          <button
            type="button"
            onClick={onTogglePngScale}
            className="border-l border-zinc-200 px-1.5 py-1 font-mono text-[11px] tabular-nums text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 whitespace-nowrap"
          >
            {pngScale}x
          </button>
        </div>
      </div>
    </div>
  );
}
