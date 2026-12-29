import { CircleDot, Eye, EyeOff, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ResolvedLocale } from '../../../i18n';
import { ParsedStudioExpr } from '../core/expression';
import { MAX_STUDIO_CURVES, STUDIO_COLORS, StudioCurveItem } from '../core/types';

interface StudioSidebarProps {
  curves: StudioCurveItem[];
  parsedMap: Record<string, ParsedStudioExpr>;
  onChangeCurves: (next: StudioCurveItem[]) => void;
  locale: ResolvedLocale;
}

const INPUT_DEBOUNCE_MS = 300;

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
  const [draftExprs, setDraftExprs] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const c of curves) init[c.id] = c.expr;
    return init;
  });
  const curvesRef = useRef(curves);
  curvesRef.current = curves;
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Sync drafts when curves are added/removed/replaced externally (without overwriting an active typing draft)
  useEffect(() => {
    setDraftExprs((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const c of curves) {
        if (timersRef.current[c.id] !== undefined && prev[c.id] !== undefined) {
          next[c.id] = prev[c.id];
        } else {
          next[c.id] = c.expr;
          if (prev[c.id] !== c.expr) changed = true;
        }
      }
      if (Object.keys(prev).length !== Object.keys(next).length) changed = true;
      return changed ? next : prev;
    });
  }, [curves]);

  useEffect(
    () => () => {
      for (const k of Object.keys(timersRef.current)) {
        clearTimeout(timersRef.current[k]);
      }
      timersRef.current = {};
    },
    []
  );

  const clearTimer = (id: string) => {
    const t = timersRef.current[id];
    if (t !== undefined) {
      clearTimeout(t);
      delete timersRef.current[id];
    }
  };

  const commitExpr = (id: string, expr: string) => {
    clearTimer(id);
    const cur = curvesRef.current;
    const target = cur.find((c) => c.id === id);
    if (!target || target.expr === expr) return;
    onChangeCurves(cur.map((c) => (c.id === id ? { ...c, expr } : c)));
  };

  const handleDraftChange = (id: string, value: string) => {
    setDraftExprs((prev) => ({ ...prev, [id]: value }));
    clearTimer(id);
    timersRef.current[id] = setTimeout(() => {
      delete timersRef.current[id];
      commitExpr(id, value);
    }, INPUT_DEBOUNCE_MS);
  };

  const handleAdd = (expr = 'y = cos(x)') => {
    if (curves.length >= MAX_STUDIO_CURVES) return;
    const idx = curves.length;
    const id = `st_${Date.now().toString(36)}_${idx}`;
    const item: StudioCurveItem = {
      id,
      expr,
      color: STUDIO_COLORS[idx % STUDIO_COLORS.length],
      visible: true,
      lineStyle: 'solid',
      showPoints: true,
    };
    setDraftExprs((prev) => ({ ...prev, [id]: expr }));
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
    clearTimer(targetId);
    setDraftExprs((prev) => ({ ...prev, [targetId]: expr }));
    onChangeCurves(curves.map((c) => (c.id === targetId ? { ...c, expr, visible: true } : c)));
    setPendingPreset(null);
  };

  const updateItem = (id: string, patch: Partial<StudioCurveItem>) => {
    onChangeCurves(curves.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeItem = (id: string) => {
    clearTimer(id);
    const next = curves.filter((c) => c.id !== id);
    onChangeCurves(next);
    if (next.length < MAX_STUDIO_CURVES) setPendingPreset(null);
  };

  return (
    <aside className="w-full lg:w-72 shrink-0 border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#15181D] flex flex-col">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-white/[0.08]">
        <span className="text-xs font-semibold text-[#F2F4F7] tabular-nums">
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
          className="inline-flex items-center gap-1 rounded-[6px] border border-[#62C3CF]/35 bg-[#1C7D8A]/20 px-2.5 py-1 text-[11px] font-medium text-[#62C3CF] hover:bg-[#1C7D8A]/30 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          {isEn ? 'Add' : 'Thêm'}
        </button>
      </div>

      {isFull && (
        <p className="px-3.5 py-2 border-b border-white/[0.08] text-[11px] leading-snug text-[#E0B46A] bg-[#E0B46A]/[0.06]">
          {isEn
            ? `Maximum ${MAX_STUDIO_CURVES} curves. Remove one or choose a preset to replace.`
            : `Tối đa ${MAX_STUDIO_CURVES} đường. Xóa bớt hoặc chọn mẫu nhanh để thay thế.`}
        </p>
      )}

      <div className="divide-y divide-white/[0.08] max-h-[320px] overflow-y-auto math-scroll">
        {curves.map((c, idx) => {
          const parsed = parsedMap[c.id];
          const draftVal = draftExprs[c.id] ?? c.expr;
          const isTypingPending = timersRef.current[c.id] !== undefined && draftVal !== c.expr;
          const hasErr = !isTypingPending && parsed && !parsed.ok && c.expr.trim().length > 0;
          return (
            <div
              key={c.id}
              className="px-3.5 py-2.5 space-y-1.5 bg-[#15181D]"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={c.color}
                  onChange={(e) => updateItem(c.id, { color: e.target.value })}
                  className="h-6 w-6 shrink-0 cursor-pointer rounded-[6px] border border-white/[0.12] bg-transparent p-0"
                  aria-label={isEn ? `Curve ${idx + 1} color` : `Màu đường ${idx + 1}`}
                />
                <input
                  type="text"
                  value={draftVal}
                  onChange={(e) => handleDraftChange(c.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitExpr(c.id, draftVal);
                    }
                  }}
                  onBlur={() => {
                    if (timersRef.current[c.id] !== undefined) {
                      commitExpr(c.id, draftVal);
                    }
                  }}
                  placeholder="y = f(x), x = g(y), F(x,y)=0, r=f(theta)"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-[6px] border border-white/[0.12] bg-[#0E1013] px-2.5 py-1 font-mono text-xs text-[#F2F4F7] placeholder:text-[#788292] focus:border-[#62C3CF] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => updateItem(c.id, { showPoints: c.showPoints === false ? true : false })}
                  className={`rounded-[6px] p-1 transition-colors ${
                    c.showPoints !== false
                      ? 'text-[#62C3CF] hover:bg-[#1C2027]'
                      : 'text-[#788292] hover:bg-[#1C2027] hover:text-[#F2F4F7]'
                  }`}
                  title={isEn ? 'Toggle special points' : 'Bật/tắt điểm đặc biệt'}
                  aria-label={isEn ? 'Toggle special points' : 'Bật/tắt điểm đặc biệt'}
                >
                  <CircleDot className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateItem(c.id, { visible: !c.visible })}
                  className="rounded-[6px] p-1 text-[#9BA3B0] hover:bg-[#232831] hover:text-[#F2F4F7]"
                  aria-label={isEn ? 'Toggle visibility' : 'Ẩn/hiện đường'}
                >
                  {c.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(c.id)}
                  className="rounded-[6px] p-1 text-[#788292] hover:bg-[#DC7B84]/15 hover:text-[#DC7B84]"
                  aria-label={isEn ? 'Remove curve' : 'Xóa đường'}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span className={hasErr ? 'text-[#DC7B84] truncate' : 'text-[#788292]'}>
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
                  className="font-mono text-[#788292] hover:text-[#D5DAE2] whitespace-nowrap"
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
          className="border-t border-amber-500/35 bg-amber-950/20 p-3 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="text-[11px] leading-snug text-amber-200">
              {isEn ? (
                <>
                  Already {MAX_STUDIO_CURVES} curves. Replace which one with{' '}
                  <span className="font-mono text-zinc-50">{pendingPreset.label}</span>?
                </>
              ) : (
                <>
                  Đã đủ {MAX_STUDIO_CURVES} đường. Thay thế đường nào bằng{' '}
                  <span className="font-mono text-zinc-50">{pendingPreset.label}</span>?
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPendingPreset(null)}
              className="rounded p-0.5 text-amber-300/80 hover:bg-amber-950/50 hover:text-white shrink-0"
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
                className="flex w-full items-center gap-2 rounded-[6px] border border-white/[0.08] bg-[#0E1013] px-2 py-1.5 text-left text-[11px] text-[#F2F4F7] hover:border-[#E0B46A]/50 hover:bg-[#1C2027]"
              >
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: c.color }}
                  aria-hidden="true"
                />
                <span className="font-medium shrink-0">
                  {isEn ? `Curve ${idx + 1}:` : `Đường ${idx + 1}:`}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[#9BA3B0]">
                  {c.expr || '—'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="border-t border-white/[0.08] px-3.5 py-3 space-y-2 mt-auto">
        <div className="text-[11px] font-medium text-[#788292]">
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
                className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 py-1 text-[11px] text-[#9BA3B0] hover:border-white/[0.15] hover:bg-[#232831] hover:text-[#F2F4F7] whitespace-nowrap"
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
