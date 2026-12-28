import { CircleDot, Eye, EyeOff, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { ResolvedLocale } from '../../../i18n';
import { ParsedStudioExpr } from '../core/expression';
import { MAX_STUDIO_CURVES, STUDIO_COLORS, StudioCurveItem } from '../core/types';

interface StudioSidebarProps {
  curves: StudioCurveItem[];
  parsedMap: Record<string, ParsedStudioExpr>;
  onChangeCurves: (next: StudioCurveItem[]) => void;
  locale: ResolvedLocale;
}

const STUDIO_PRESETS: Array<{ labelVi: string; labelEn: string; expr: string }> = [
  { labelVi: 'Đường tròn', labelEn: 'Circle', expr: 'x^2 + y^2 = 16' },
  { labelVi: 'Elip', labelEn: 'Ellipse', expr: 'x^2/16 + y^2/9 = 1' },
  { labelVi: 'Hypebol', labelEn: 'Hyperbola', expr: 'x^2/4 - y^2/4 = 1' },
  { labelVi: 'Cực hoa 3 cánh', labelEn: '3-Petal Rose', expr: 'r = 4*cos(3*theta)' },
  { labelVi: 'Đường ẩn Folium', labelEn: 'Folium', expr: 'x^3 + y^3 - 3*x*y = 0' },
  { labelVi: 'Hyperbolic sinh', labelEn: 'sinh(x)', expr: 'y = sinh(x)' },
  { labelVi: 'Miền bất đẳng thức', labelEn: 'Inequality', expr: 'y <= sin(x) + 1' },
  { labelVi: 'Nửa đường tròn √(9−x²)', labelEn: 'Semicircle √(9−x²)', expr: 'y = sqrt(9 - x^2)' },
  { labelVi: '|x² − 4|', labelEn: '|x² − 4|', expr: 'y = |x^2 - 4|' },
];

export function StudioSidebar({
  curves,
  parsedMap,
  onChangeCurves,
  locale,
}: StudioSidebarProps) {
  const isEn = locale === 'en';
  const isFull = curves.length >= MAX_STUDIO_CURVES;
  const [pendingPreset, setPendingPreset] = useState<{ label: string; expr: string } | null>(null);

  const handleAdd = (expr = 'y = cos(x)') => {
    if (curves.length >= MAX_STUDIO_CURVES) return;
    const idx = curves.length;
    const item: StudioCurveItem = {
      id: `st_${Date.now().toString(36)}_${idx}`,
      expr,
      color: STUDIO_COLORS[idx % STUDIO_COLORS.length],
      visible: true,
      lineStyle: 'solid',
      showPoints: true,
    };
    onChangeCurves([...curves, item]);
  };

  const handlePresetClick = (label: string, expr: string) => {
    if (curves.length >= MAX_STUDIO_CURVES) {
      setPendingPreset({ label, expr });
      return;
    }
    handleAdd(expr);
  };

  const handleReplaceCurve = (targetId: string, expr: string) => {
    onChangeCurves(curves.map((c) => (c.id === targetId ? { ...c, expr, visible: true } : c)));
    setPendingPreset(null);
  };

  const updateItem = (id: string, patch: Partial<StudioCurveItem>) => {
    onChangeCurves(curves.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeItem = (id: string) => {
    const next = curves.filter((c) => c.id !== id);
    onChangeCurves(next);
    if (next.length < MAX_STUDIO_CURVES) setPendingPreset(null);
  };

  return (
    <aside className="w-full lg:w-72 shrink-0 rounded-md border border-slate-800 bg-slate-950/80 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-emerald-300 tabular-nums">
          {isEn
            ? `Curves (${curves.length}/${MAX_STUDIO_CURVES})`
            : `Danh sách đường (${curves.length}/${MAX_STUDIO_CURVES})`}
        </span>
        <button
          type="button"
          disabled={isFull}
          onClick={() => handleAdd()}
          title={
            isFull
              ? isEn
                ? `Maximum ${MAX_STUDIO_CURVES} curves reached`
                : `Đã đạt tối đa ${MAX_STUDIO_CURVES} đường`
              : undefined
          }
          className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-emerald-500/15 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {isEn ? 'Add' : 'Thêm'}
        </button>
      </div>

      {isFull && (
        <p className="text-[11px] leading-snug text-amber-300/90">
          {isEn
            ? `Maximum ${MAX_STUDIO_CURVES} curves. Remove one or choose a preset to replace.`
            : `Tối đa ${MAX_STUDIO_CURVES} đường. Xóa bớt hoặc chọn mẫu nhanh để thay thế.`}
        </p>
      )}

      <div className="space-y-2 max-h-[320px] overflow-y-auto pr-0.5">
        {curves.map((c, idx) => {
          const parsed = parsedMap[c.id];
          const hasErr = parsed && !parsed.ok && c.expr.trim().length > 0;
          return (
            <div
              key={c.id}
              className="rounded border border-slate-800 bg-slate-900/70 p-2 space-y-1.5"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={c.color}
                  onChange={(e) => updateItem(c.id, { color: e.target.value })}
                  className="h-6 w-6 shrink-0 cursor-pointer rounded border border-slate-700 bg-transparent p-0"
                  aria-label={isEn ? `Curve ${idx + 1} color` : `Màu đường ${idx + 1}`}
                />
                <input
                  type="text"
                  value={c.expr}
                  onChange={(e) => updateItem(c.id, { expr: e.target.value })}
                  placeholder="y = f(x), x = g(y), F(x,y)=0, r=f(theta)"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => updateItem(c.id, { showPoints: c.showPoints === false ? true : false })}
                  className={`rounded p-1 transition-colors ${
                    c.showPoints !== false
                      ? 'text-cyan-300 hover:bg-slate-800'
                      : 'text-slate-500 hover:bg-slate-800 hover:text-slate-300'
                  }`}
                  title={isEn ? 'Toggle special points' : 'Bật/tắt điểm đặc biệt'}
                  aria-label={isEn ? 'Toggle special points' : 'Bật/tắt điểm đặc biệt'}
                >
                  <CircleDot className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateItem(c.id, { visible: !c.visible })}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                  aria-label={isEn ? 'Toggle visibility' : 'Ẩn/hiện đường'}
                >
                  {c.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(c.id)}
                  className="rounded p-1 text-slate-400 hover:bg-rose-950/60 hover:text-rose-300"
                  aria-label={isEn ? 'Remove curve' : 'Xóa đường'}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className={hasErr ? 'text-rose-400 truncate' : 'text-slate-400'}>
                  {hasErr
                    ? parsed.error
                    : parsed?.kind === 'polar'
                      ? 'r = f(θ)'
                      : parsed?.kind === 'implicit'
                        ? 'F(x, y) = 0'
                        : parsed?.kind === 'inequality'
                          ? (isEn ? 'Region' : 'Miền nghiệm')
                          : parsed?.kind === 'explicit_x'
                            ? 'x = g(y)'
                            : 'y = f(x)'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateItem(c.id, { lineStyle: c.lineStyle === 'solid' ? 'dashed' : 'solid' })
                  }
                  className="font-mono text-slate-400 hover:text-slate-200 whitespace-nowrap"
                >
                  {c.lineStyle === 'dashed' ? '---' : '───'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {pendingPreset && (
        <div
          role="dialog"
          aria-label={isEn ? 'Replace an existing curve' : 'Chọn đường cần thay thế'}
          className="rounded border border-amber-500/50 bg-amber-950/25 p-2.5 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="text-[11px] leading-snug text-amber-200">
              {isEn ? (
                <>
                  Already {MAX_STUDIO_CURVES} curves. Replace which one with{' '}
                  <span className="font-mono text-white">{pendingPreset.label}</span>?
                </>
              ) : (
                <>
                  Đã đủ {MAX_STUDIO_CURVES} đường. Thay thế đường nào bằng{' '}
                  <span className="font-mono text-white">{pendingPreset.label}</span>?
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPendingPreset(null)}
              className="rounded p-0.5 text-amber-300/80 hover:bg-amber-900/40 hover:text-white shrink-0"
              aria-label={isEn ? 'Cancel' : 'Hủy'}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1">
            {curves.map((c, idx) => (
              <button
                key={c.id}
                type="button"
                onClick={() => handleReplaceCurve(c.id, pendingPreset.expr)}
                className="flex w-full items-center gap-2 rounded border border-slate-700/80 bg-slate-900/90 px-2 py-1.5 text-left text-[11px] text-slate-200 hover:border-amber-400/70 hover:bg-slate-800"
              >
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: c.color }}
                  aria-hidden="true"
                />
                <span className="font-medium shrink-0">
                  {isEn ? `Curve ${idx + 1}:` : `Đường ${idx + 1}:`}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-slate-300">
                  {c.expr || '—'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
        <div className="text-[11px] font-medium text-slate-400">
          {isEn ? 'Quick presets:' : 'Mẫu nhanh:'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STUDIO_PRESETS.map((p) => {
            const lbl = isEn ? p.labelEn : p.labelVi;
            return (
              <button
                key={p.expr}
                type="button"
                onClick={() => handlePresetClick(lbl, p.expr)}
                className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-white whitespace-nowrap"
              >
                {lbl}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
