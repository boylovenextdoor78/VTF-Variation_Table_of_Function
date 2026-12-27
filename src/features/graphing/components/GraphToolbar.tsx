import {
  Compass,
  FileCode,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Lock,
  RotateCcw,
  Tag,
  Unlock,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ResolvedLocale } from '../../../i18n';
import { AxisOptions, GraphMode } from '../core/types';

interface GraphToolbarProps {
  mode: GraphMode;
  onChangeMode: (mode: GraphMode) => void;
  axisOptions: AxisOptions;
  onToggleOption: (key: keyof AxisOptions) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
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
  onZoomIn,
  onZoomOut,
  onResetView,
  pngScale,
  onTogglePngScale,
  onExportSvg,
  onExportPng,
  locale,
}: GraphToolbarProps) {
  const isEn = locale === 'en';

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

        <button
          type="button"
          onClick={() => onToggleOption('lockAspectRatio')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            axisOptions.lockAspectRatio
              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
          }`}
        >
          {axisOptions.lockAspectRatio ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          1:1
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
