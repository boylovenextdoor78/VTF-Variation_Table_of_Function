import { ResolvedLocale } from '../../../i18n';
import { FrozenGraphModel } from '../core/analysisAdapter';
import { Mode1OverlayOptions } from '../core/types';

interface Mode1OverlayBarProps {
  frozenModel: FrozenGraphModel;
  overlays: Mode1OverlayOptions;
  onChange: (next: Mode1OverlayOptions) => void;
  mRange: { min: number; max: number; step: number };
  locale: ResolvedLocale;
}

export function Mode1OverlayBar({
  frozenModel,
  overlays,
  onChange,
  mRange,
  locale,
}: Mode1OverlayBarProps) {
  const isEn = locale === 'en';

  const toggle = (key: 'showAsymptotes' | 'showMarkers' | 'showInflections' | 'showLineM') => {
    onChange({ ...overlays, [key]: !overlays[key] });
  };

  return (
    <div className="space-y-2 rounded-md border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-medium text-cyan-300 shrink-0">
            {isEn ? 'Synced Curve:' : 'Đồ thị đồng bộ:'}
          </span>
          <span className="font-mono text-slate-100 truncate">
            y = {frozenModel.formulaUnicode}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-slate-400 whitespace-nowrap">
            {isEn ? 'Domain' : 'Miền'}: {frozenModel.studyRangeLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => toggle('showAsymptotes')}
            className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showAsymptotes
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {isEn ? `Asymptotes (${frozenModel.asymptotes.length})` : `Tiệm cận (${frozenModel.asymptotes.length})`}
          </button>

          <button
            type="button"
            onClick={() => toggle('showMarkers')}
            className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showMarkers
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {isEn ? `Key Points (${frozenModel.markers.length})` : `Điểm đặc biệt (${frozenModel.markers.length})`}
          </button>

          <button
            type="button"
            onClick={() => toggle('showInflections')}
            className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showInflections
                ? 'border-purple-500/40 bg-purple-500/15 text-purple-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
            title={isEn ? 'Numerical inflection estimate (f\'\'=0)' : 'Điểm uốn nội suy số (f\'\'=0)'}
          >
            {isEn ? 'Inflections (num.)' : 'Điểm uốn (số)'}
          </button>

          <button
            type="button"
            onClick={() => toggle('showLineM')}
            className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showLineM
                ? 'border-orange-500/50 bg-orange-500/15 text-orange-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            y = m
          </button>
        </div>
      </div>

      {overlays.showLineM && (
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-800/80 pt-2">
          <label className="font-mono text-[11px] text-orange-300 whitespace-nowrap">
            m = {overlays.mValue.toFixed(2).replace(/-/g, '−')}
          </label>
          <input
            type="range"
            min={mRange.min}
            max={mRange.max}
            step={mRange.step}
            value={Math.max(mRange.min, Math.min(mRange.max, overlays.mValue))}
            onChange={(e) => onChange({ ...overlays, mValue: Number(e.target.value) })}
            className="h-1.5 flex-1 min-w-[160px] accent-orange-400 cursor-pointer"
          />
          <input
            type="number"
            step={0.1}
            value={overlays.mValue}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onChange({ ...overlays, mValue: v });
            }}
            className="w-24 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-white focus:border-orange-400 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
