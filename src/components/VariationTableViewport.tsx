import {
  AlertTriangle,
  Columns2,
  Download,
  FileCode,
  FileText,
  GitCommitHorizontal,
  Image as ImageIcon,
  LineChart,
  Moon,
  Slash,
  Sun,
  Table2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { renderVariationTableSvgSafe, SvgThemeMode, TableDomainDisplayMode } from '../engine/m13_svg_renderer';
import { exportPngFile, exportSvgFile, exportTxtFile } from '../engine/m15_export_and_tests';
import { MathematicalDataModel } from '../engine/types';
import { ResolvedLocale } from '../i18n';
import { GraphErrorBoundary } from '../features/graphing/ErrorBoundary';

const LazyIntersectionOverlayLab = lazy(() =>
  import('./IntersectionOverlayLab').then((m) => ({ default: m.IntersectionOverlayLab }))
);
const LazyGraphingTab = lazy(() => import('../features/graphing/GraphingTab'));

interface VariationTableViewportProps {
  model: MathematicalDataModel;
  svgTheme: SvgThemeMode;
  onChangeSvgTheme: (t: SvgThemeMode) => void;
  domainMode: TableDomainDisplayMode;
  onChangeDomainMode: (m: TableDomainDisplayMode) => void;
  onQuickSwitchToBounded?: () => void;
  locale: ResolvedLocale;
}

export function VariationTableViewport({
  model,
  svgTheme,
  onChangeSvgTheme,
  domainMode,
  onChangeDomainMode,
  onQuickSwitchToBounded,
  locale,
}: VariationTableViewportProps) {
  const [viewMode, setViewMode] = useState<'table' | 'intersection' | 'graphing'>('table');
  const [zoom, setZoom] = useState<number>(1);
  const [pngScale, setPngScale] = useState<2 | 4>(2);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [pendingDraftExport, setPendingDraftExport] = useState<'svg' | 'png' | null>(null);
  const isEn = locale === 'en';
  const isDraft = !model.canRenderVariationTable && Boolean(model.isDraftTable);

  const svgRenderResult = useMemo(() => {
    if ((!model.canRenderVariationTable && !isDraft) || model.criticalPoints.length === 0) return null;
    return renderVariationTableSvgSafe(model, svgTheme, domainMode, locale);
  }, [model, isDraft, svgTheme, domainMode, locale]);
  const svgOutput = svgRenderResult?.ok ? svgRenderResult.output : null;
  const svgErrorMsg = svgRenderResult && !svgRenderResult.ok ? svgRenderResult.message : null;

  const handleExportPng = async () => {
    try {
      await exportPngFile(model, svgTheme, pngScale, domainMode, locale);
      setExportNote(isEn ? `Exported PNG (${pngScale}x)` : `Đã xuất PNG (${pngScale}x)`);
      setTimeout(() => setExportNote(null), 2500);
    } catch {
      setExportNote(isEn ? 'PNG export failed' : 'Lỗi xuất PNG');
      setTimeout(() => setExportNote(null), 2500);
    }
  };

  if (svgErrorMsg) {
    return (
      <section className="rounded-lg border border-rose-500/40 bg-slate-900/80 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" aria-hidden="true" />
          <div className="space-y-1.5">
            <h3 className="font-display text-base font-semibold text-rose-300">
              {isEn ? 'Variation table SVG rendering error' : 'Lỗi kết xuất SVG bảng biến thiên'}
            </h3>
            <p className="text-xs font-mono text-slate-300">{svgErrorMsg}</p>
          </div>
        </div>
      </section>
    );
  }

  if ((!model.canRenderVariationTable && !isDraft) || !svgOutput) {
    const isInfTrap = model.status === 'INFINITE_CRITICAL_POINTS';
    const primaryMsg = isEn
      ? model.renderBlockReason?.en ?? 'Unable to render variation table'
      : model.renderBlockReason?.vi ?? 'Không thể kết xuất bảng biến thiên';
    const secondaryMsg = isEn ? undefined : model.renderBlockReason?.en;

    return (
      <section className="rounded-lg border border-amber-500/30 bg-slate-900/80 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="space-y-3">
            <div>
              <h3 className="font-display text-base font-semibold text-amber-300">
                {primaryMsg}
              </h3>
              {secondaryMsg && (
                <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
                  {secondaryMsg}
                </p>
              )}
            </div>
            {model.renderBlockReason?.detail && model.renderBlockReason.detail !== primaryMsg && (
              <p className="text-xs font-mono text-slate-400">
                {isEn ? 'Analysis detail' : 'Chi tiết phân tích'}: {model.renderBlockReason.detail}
              </p>
            )}
            {isInfTrap && onQuickSwitchToBounded && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onQuickSwitchToBounded}
                  className="inline-flex items-center gap-2 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 focus-visible:outline-2 focus-visible:outline-cyan-400 whitespace-nowrap"
                >
                  {isEn
                    ? 'Switch to bounded interval [0, 3]'
                    : 'Chuyển sang khảo sát trên đoạn hữu hạn [0, 3]'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-slate-800 bg-slate-900/70">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Primary View Mode Switcher: Standard Table vs Interactive y = m Intersection */}
          <div className="flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'table'
                  ? 'bg-cyan-600/25 text-cyan-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Variation Table (SVG)' : 'Bảng biến thiên (SVG)'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('intersection')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'intersection'
                  ? 'bg-orange-500/25 text-orange-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Line Intersection y = m' : 'Tương giao y = m'}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('graphing')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'graphing'
                  ? 'bg-emerald-600/25 text-emerald-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LineChart className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Function Graph' : 'Đồ thị hàm số'}
            </button>
          </div>

          {viewMode === 'table' && (
            <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
              {svgOutput.width} × {svgOutput.height} px
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Undefined domain display toggle (standard table mode) */}
          {viewMode === 'table' && (
            <div className="flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => onChangeDomainMode('split')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  domainMode === 'split' ? 'bg-cyan-600/25 text-cyan-200' : 'text-slate-400 hover:text-slate-200'
                }`}
                title={
                  isEn
                    ? 'Optimized: omit trailing undefined rays or split disjoint branches into separate tables'
                    : 'Tối ưu: bỏ miền thừa hoặc tách bảng riêng cho từng nhánh xác định'
                }
              >
                <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Split Domains' : 'Tách miền'}
              </button>
              <button
                type="button"
                onClick={() => onChangeDomainMode('hatched')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  domainMode === 'hatched' ? 'bg-emerald-600/25 text-emerald-200' : 'text-slate-400 hover:text-slate-200'
                }`}
                title={
                  isEn
                    ? 'Fill undefined regions across both f′(x) and f(x) rows with green diagonal hatching (/)'
                    : 'Phủ nét gạch chéo xanh (/) tại miền không xác định trên cả f′(x) và f(x)'
                }
              >
                <Slash className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Hatched' : 'Gạch chéo'}
              </button>
            </div>
          )}

          {/* Theme toggle */}
          <div className="flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => onChangeSvgTheme('dark')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                svgTheme === 'dark' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
              title={isEn ? 'Technical dark surface' : 'Nền tối kỹ thuật'}
            >
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Dark' : 'Nền tối'}
            </button>
            <button
              type="button"
              onClick={() => onChangeSvgTheme('light')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                svgTheme === 'light' ? 'bg-white text-slate-900' : 'text-slate-400 hover:text-slate-200'
              }`}
              title={isEn ? 'Academic print light surface' : 'Nền sáng in tài liệu'}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Print Light' : 'In học thuật'}
            </button>
          </div>

          {viewMode === 'table' && (
            <>
              {/* Zoom controls */}
              <div className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-1.5 py-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                  aria-label={isEn ? 'Zoom out' : 'Thu nhỏ'}
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="px-1.5 text-xs font-mono tabular-nums text-slate-300 hover:text-white whitespace-nowrap"
                  title={isEn ? 'Reset zoom to 100%' : 'Đặt lại tỷ lệ 100%'}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.0, +(z + 0.15).toFixed(2)))}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                  aria-label={isEn ? 'Zoom in' : 'Phóng to'}
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Export Actions */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (isDraft) {
                      setPendingDraftExport('svg');
                      return;
                    }
                    exportSvgFile(model, svgTheme, domainMode, locale);
                    setExportNote(isEn ? 'Exported SVG' : 'Đã xuất SVG');
                    setTimeout(() => setExportNote(null), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/50 hover:text-white whitespace-nowrap"
                >
                  <FileCode className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  SVG
                </button>

                <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDraft) {
                        setPendingDraftExport('png');
                        return;
                      }
                      void handleExportPng();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:text-white whitespace-nowrap"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => setPngScale((s) => (s === 2 ? 4 : 2))}
                    className="border-l border-slate-700 px-2 py-1.5 text-xs font-mono text-slate-400 hover:text-slate-100 whitespace-nowrap"
                    title={isEn ? 'Toggle PNG scale 2x / 4x' : 'Chuyển độ phân giải PNG 2x / 4x'}
                  >
                    {pngScale}x
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    exportTxtFile(model, locale);
                    setExportNote(isEn ? 'Exported TXT' : 'Đã xuất TXT');
                    setTimeout(() => setExportNote(null), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  TXT
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {isDraft && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              {isEn
                ? 'Draft Preview Only — Uncertified Variation Table'
                : 'Bản nháp tham khảo — Bảng biến thiên CHƯA ĐƯỢC CHỨNG NHẬN ĐẦY ĐỦ'}
            </div>
            <div className="text-amber-200/85">
              {isEn
                ? model.renderBlockReason?.en ??
                  'Intervals marked with "?" could not be certified rigorously; do not use as a formal proof.'
                : model.renderBlockReason?.vi ??
                  'Các khoảng đánh dấu "?" chưa chứng nhận được bằng chứng chặt chẽ; không dùng thay cho kết luận chính thức.'}
            </div>
          </div>
        </div>
      )}

      {pendingDraftExport && isDraft && viewMode === 'table' && (
        <div className="border-b border-amber-500/40 bg-amber-950/50 px-4 py-2.5 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
          <span>
            {isEn
              ? `This table is uncertified. Exported ${pendingDraftExport.toUpperCase()} will include an "UNCERTIFIED" watermark. Continue?`
              : `Bảng hiện tại là bản nháp chưa chứng nhận. Tệp ${pendingDraftExport.toUpperCase()} xuất ra sẽ gắn watermark "CHƯA CHỨNG NHẬN". Tiếp tục?`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingDraftExport(null)}
              className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 hover:text-white"
            >
              {isEn ? 'Cancel' : 'Hủy'}
            </button>
            <button
              type="button"
              onClick={() => {
                const kind = pendingDraftExport;
                setPendingDraftExport(null);
                if (kind === 'svg') {
                  exportSvgFile(model, svgTheme, domainMode, locale);
                  setExportNote(isEn ? 'Exported draft SVG (watermarked)' : 'Đã xuất bản nháp SVG (có watermark)');
                  setTimeout(() => setExportNote(null), 2500);
                } else {
                  void handleExportPng();
                }
              }}
              className="rounded bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-500"
            >
              {isEn ? 'Confirm Draft Export' : 'Xác nhận xuất bản nháp'}
            </button>
          </div>
        </div>
      )}

      {exportNote && viewMode === 'table' && (
        <div className="border-b border-slate-800 bg-emerald-950/30 px-4 py-1.5 text-xs text-emerald-300 flex items-center gap-2">
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{exportNote}</span>
        </div>
      )}

      {viewMode === 'table' ? (
        <div className="overflow-x-auto p-4">
          <div
            className="mx-auto transition-[width]"
            style={{
              width: `${Math.round(svgOutput.width * zoom)}px`,
            }}
          >
            <div
              className={`overflow-hidden rounded border [&_svg]:w-full [&_svg]:h-auto [&_svg]:block ${
                svgTheme === 'dark' ? 'border-slate-800 bg-[#090d16]' : 'border-slate-200 bg-white'
              }`}
              dangerouslySetInnerHTML={{ __html: svgOutput.svgString }}
            />
          </div>
        </div>
      ) : viewMode === 'intersection' ? (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-slate-400">
              {isEn ? 'Loading intersection lab…' : 'Đang tải phòng thí nghiệm tương giao…'}
            </div>
          }
        >
          <LazyIntersectionOverlayLab model={model} svgTheme={svgTheme} locale={locale} />
        </Suspense>
      ) : (
        <GraphErrorBoundary locale={locale}>
          <Suspense
            fallback={
              <div className="p-8 text-center text-xs text-slate-400">
                {isEn ? 'Loading graphing workspace…' : 'Đang tải không gian đồ thị…'}
              </div>
            }
          >
            <LazyGraphingTab model={model} svgTheme={svgTheme} locale={locale} />
          </Suspense>
        </GraphErrorBoundary>
      )}
    </section>
  );
}
