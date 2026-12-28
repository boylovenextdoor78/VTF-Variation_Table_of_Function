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
import { AccessibleMenu } from './AccessibleMenu';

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

  const handleExportPng = async (scaleOverride?: 2 | 4) => {
    const scaleToUse = scaleOverride ?? pngScale;
    setPngScale(scaleToUse);
    try {
      await exportPngFile(model, svgTheme, scaleToUse, domainMode, locale);
      setExportNote(isEn ? `Exported PNG (${scaleToUse}x)` : `Đã xuất PNG (${scaleToUse}x)`);
      setTimeout(() => setExportNote(null), 2500);
    } catch {
      setExportNote(isEn ? 'PNG export failed' : 'Lỗi xuất PNG');
      setTimeout(() => setExportNote(null), 2500);
    }
  };

  if (svgErrorMsg) {
    return (
      <section className="border-y border-rose-500/40 bg-rose-950/15 py-6 px-4">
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
      <section className="border-y border-amber-500/35 bg-amber-950/10 py-6 px-4">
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
                  className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-md border border-cyan-500/50 bg-cyan-500/10 px-4 py-2 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 focus-visible:outline-2 focus-visible:outline-cyan-400 whitespace-nowrap"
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
    <section className="border border-slate-800 rounded-lg bg-[#0b1120]/80">
      {/* Unified Tabs Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 sm:px-4">
        <div
          className="flex items-center overflow-x-auto math-scroll -mb-px"
          role="tablist"
          aria-label={isEn ? 'Visualization modes' : 'Chế độ hiển thị'}
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'table'}
            onClick={() => setViewMode('table')}
            className={`inline-flex min-h-[46px] items-center gap-1.5 border-b-2 px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
              viewMode === 'table'
                ? 'border-cyan-400 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Table2 className="h-4 w-4" aria-hidden="true" />
            {isEn ? 'Variation Table' : 'Bảng biến thiên'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'intersection'}
            onClick={() => setViewMode('intersection')}
            className={`inline-flex min-h-[46px] items-center gap-1.5 border-b-2 px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
              viewMode === 'intersection'
                ? 'border-cyan-400 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCommitHorizontal className="h-4 w-4" aria-hidden="true" />
            {isEn ? 'Intersection y = m' : 'Tương giao y = m'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'graphing'}
            onClick={() => setViewMode('graphing')}
            className={`inline-flex min-h-[46px] items-center gap-1.5 border-b-2 px-3 sm:px-4 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
              viewMode === 'graphing'
                ? 'border-cyan-400 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <LineChart className="h-4 w-4" aria-hidden="true" />
            {isEn ? 'Function Graph' : 'Đồ thị hàm số'}
          </button>
        </div>

        {viewMode === 'table' && (
          <span className="hidden sm:inline text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
            {svgOutput.width} × {svgOutput.height} px
          </span>
        )}
      </div>

      {/* Compact Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3 sm:px-4 py-2.5 bg-slate-950/35">
        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'table' && (
            <div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => onChangeDomainMode('split')}
                className={`inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  domainMode === 'split' ? 'bg-cyan-600/25 text-cyan-100' : 'text-slate-400 hover:text-slate-200'
                }`}
                title={
                  isEn
                    ? 'Optimized: omit trailing undefined rays or split disjoint branches into separate tables'
                    : 'Tối ưu: bỏ miền thừa hoặc tách bảng riêng cho từng nhánh xác định'
                }
              >
                <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Split' : 'Tách miền'}
              </button>
              <button
                type="button"
                onClick={() => onChangeDomainMode('hatched')}
                className={`inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  domainMode === 'hatched' ? 'bg-cyan-600/25 text-cyan-100' : 'text-slate-400 hover:text-slate-200'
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
          <div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => onChangeSvgTheme('dark')}
              className={`inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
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
              className={`inline-flex min-h-[40px] sm:min-h-[32px] items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                svgTheme === 'light' ? 'bg-white text-slate-900' : 'text-slate-400 hover:text-slate-200'
              }`}
              title={isEn ? 'Academic print light surface' : 'Nền sáng in tài liệu'}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Print' : 'In học thuật'}
            </button>
          </div>
        </div>

        {viewMode === 'table' && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Zoom controls */}
            <div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                className="inline-flex min-h-[40px] min-w-[36px] sm:min-h-[32px] sm:min-w-[30px] items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white"
                aria-label={isEn ? 'Zoom out' : 'Thu nhỏ'}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="min-h-[40px] sm:min-h-[32px] px-2 text-xs font-mono tabular-nums text-slate-200 hover:text-white whitespace-nowrap"
                title={isEn ? 'Reset zoom to 100%' : 'Đặt lại tỷ lệ 100%'}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.0, +(z + 0.15).toFixed(2)))}
                className="inline-flex min-h-[40px] min-w-[36px] sm:min-h-[32px] sm:min-w-[30px] items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white"
                aria-label={isEn ? 'Zoom in' : 'Phóng to'}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Consolidated Export Menu (SVG / PNG 2x / PNG 4x / TXT) */}
            <AccessibleMenu
              align="right"
              ariaLabel={isEn ? 'Export menu' : 'Menu xuất tệp'}
              label={
                <>
                  <Download className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  <span>{isEn ? 'Export' : 'Xuất'}</span>
                </>
              }
            >
              {(close) => (
                <div className="flex flex-col gap-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      if (isDraft) {
                        setPendingDraftExport('svg');
                        return;
                      }
                      exportSvgFile(model, svgTheme, domainMode, locale);
                      setExportNote(isEn ? 'Exported SVG' : 'Đã xuất SVG');
                      setTimeout(() => setExportNote(null), 2000);
                    }}
                    className="flex min-h-[44px] sm:min-h-[36px] w-full items-center gap-2.5 rounded px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
                  >
                    <FileCode className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                    <span>{isEn ? 'Export SVG (Vector)' : 'Xuất SVG (Vector)'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      if (isDraft) {
                        setPngScale(2);
                        setPendingDraftExport('png');
                        return;
                      }
                      void handleExportPng(2);
                    }}
                    className="flex min-h-[44px] sm:min-h-[36px] w-full items-center gap-2.5 rounded px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
                  >
                    <ImageIcon className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                    <span>{isEn ? 'Export PNG (2x)' : 'Xuất PNG (2x)'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      if (isDraft) {
                        setPngScale(4);
                        setPendingDraftExport('png');
                        return;
                      }
                      void handleExportPng(4);
                    }}
                    className="flex min-h-[44px] sm:min-h-[36px] w-full items-center gap-2.5 rounded px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
                  >
                    <ImageIcon className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                    <span>{isEn ? 'Export PNG (4x HD)' : 'Xuất PNG (4x HD)'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      exportTxtFile(model, locale);
                      setExportNote(isEn ? 'Exported TXT' : 'Đã xuất TXT');
                      setTimeout(() => setExportNote(null), 2000);
                    }}
                    className="flex min-h-[44px] sm:min-h-[36px] w-full items-center gap-2.5 rounded px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
                  >
                    <FileText className="h-4 w-4 text-slate-300" aria-hidden="true" />
                    <span>{isEn ? 'Export Report (TXT)' : 'Xuất báo cáo (TXT)'}</span>
                  </button>
                </div>
              )}
            </AccessibleMenu>
          </div>
        )}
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
              className="min-h-[44px] sm:min-h-[34px] rounded border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300 hover:text-white"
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
                  void handleExportPng(pngScale);
                }
              }}
              className="min-h-[44px] sm:min-h-[34px] rounded bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-500"
            >
              {isEn ? 'Confirm Draft Export' : 'Xác nhận xuất bản nháp'}
            </button>
          </div>
        </div>
      )}

      {exportNote && viewMode === 'table' && (
        <div className="border-b border-slate-800 bg-cyan-950/30 px-4 py-2 text-xs text-cyan-200 flex items-center gap-2">
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{exportNote}</span>
        </div>
      )}

      {viewMode === 'table' ? (
        <div className="overflow-x-auto p-4 sm:p-6">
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
