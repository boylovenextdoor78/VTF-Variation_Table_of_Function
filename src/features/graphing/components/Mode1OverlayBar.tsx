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
    <div className="space-y-2 border-b border-zinc-200 bg-white px-4 py-2.5 text-xs text-zinc-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-medium text-zinc-500 shrink-0">
            {isEn ? 'Synced Curve:' : 'Đồ thị đồng bộ:'}
          </span>
          <span className="font-mono text-zinc-900 truncate">
            y = {frozenModel.formulaUnicode}
          </span>
          <span aria-hidden="true" className="text-zinc-300">·</span>
          <span className="text-zinc-600 whitespace-nowrap font-mono tabular-nums">
            {isEn ? 'Domain' : 'Miền'}: {frozenModel.studyRangeLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => toggle('showAsymptotes')}
            className={`rounded-[6px] border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showAsymptotes
                ? 'border-orange-300 bg-orange-50 text-orange-800'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
            }`}
          >
            {isEn ? `Asymptotes (${frozenModel.asymptotes.length})` : `Tiệm cận (${frozenModel.asymptotes.length})`}
          </button>

          <button
            type="button"
            onClick={() => toggle('showMarkers')}
            className={`rounded-[6px] border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showMarkers
                ? 'border-purple-300 bg-purple-50 text-purple-800'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
            }`}
          >
            {isEn ? `Key Points (${frozenModel.markers.length})` : `Điểm đặc biệt (${frozenModel.markers.length})`}
          </button>

          {!frozenModel.hasTrig && (
            <button
              type="button"
              onClick={() => toggle('showInflections')}
              className={`rounded-[6px] border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                overlays.showInflections
                  ? 'border-violet-300 bg-violet-50 text-violet-800'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
              }`}
              title={isEn ? 'Numerical inflection estimate (f\'\'=0)' : 'Điểm uốn nội suy số (f\'\'=0)'}
            >
              {isEn ? 'Inflections (num.)' : 'Điểm uốn (số)'}
            </button>
          )}

          <button
            type="button"
            onClick={() => toggle('showLineM')}
            className={`rounded-[6px] border px-2 py-0.5 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 ${
              overlays.showLineM
                ? 'border-sky-300 bg-sky-50 text-sky-800'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
            }`}
          >
            y = m
          </button>
        </div>
      </div>

      {overlays.showLineM && (
        <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-2">
          <label className="font-mono text-[11.5px] text-orange-700 tabular-nums whitespace-nowrap">
            m = {overlays.mValue.toFixed(2).replace(/-/g, '−')}
          </label>
          <input
            type="range"
            min={mRange.min}
            max={mRange.max}
            step={mRange.step}
            value={Math.max(mRange.min, Math.min(mRange.max, overlays.mValue))}
            onChange={(e) => onChange({ ...overlays, mValue: Number(e.target.value) })}
            className="h-1 flex-1 min-w-[160px] accent-orange-600 cursor-pointer"
          />
          <input
            type="number"
            step={0.1}
            value={overlays.mValue}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onChange({ ...overlays, mValue: v });
            }}
            className="w-24 rounded-[6px] border border-zinc-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-zinc-900 focus:border-purple-500 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
