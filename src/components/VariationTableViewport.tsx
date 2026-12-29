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
      <section className="rounded-[14px] border border-[#DC7B84]/30 bg-[#DC7B84]/[0.08] py-5 px-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC7B84]" aria-hidden="true" />
          <div className="space-y-1.5">
            <h3 className="font-display text-sm font-semibold text-[#DC7B84]">
              {isEn ? 'Variation table SVG rendering error' : 'Lỗi kết xuất SVG bảng biến thiên'}
            </h3>
            <p className="text-xs font-mono text-[#F2F4F7]">{svgErrorMsg}</p>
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
      <section className="rounded-[14px] border border-[#E0B46A]/30 bg-[#E0B46A]/[0.08] py-5 px-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#E0B46A]" aria-hidden="true" />
          <div className="space-y-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#E0B46A]">
                {primaryMsg}
              </h3>
              {secondaryMsg && (
                <p className="mt-1 text-xs leading-relaxed text-[#F2F4F7]">
                  {secondaryMsg}
                </p>
              )}
            </div>
            {model.renderBlockReason?.detail && model.renderBlockReason.detail !== primaryMsg && (
              <p className="text-xs font-mono text-[#9BA3B0]">
                {isEn ? 'Analysis detail' : 'Chi tiết phân tích'}: {model.renderBlockReason.detail}
              </p>
            )}
            {isInfTrap && onQuickSwitchToBounded && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onQuickSwitchToBounded}
                  className="inline-flex min-h-[36px] sm:min-h-[32px] items-center gap-2 rounded-[6px] border border-[#62C3CF]/35 bg-[#1C7D8A]/15 px-3 py-1.5 text-xs font-medium text-[#62C3CF] transition-colors hover:bg-[#1C7D8A]/25 focus-visible:outline-2 focus-visible:outline-[#62C3CF] whitespace-nowrap"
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
    <section className="rounded-[14px] border border-white/[0.08] bg-[#15181D] overflow-hidden">
      {/* workspace-head */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 sm:px-[18px] bg-[#15181D]">
        <div
          className="flex items-center gap-1 overflow-x-auto math-scroll -mb-px"
          role="tablist"
          aria-label={isEn ? 'Visualization modes' : 'Chế độ hiển thị'}
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'table'}
            onClick={() => setViewMode('table')}
            className={`inline-flex min-h-[48px] items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#62C3CF] ${
              viewMode === 'table'
                ? 'border-[#62C3CF] text-[#F2F4F7]'
                : 'border-transparent text-[#9BA3B0] hover:text-[#F2F4F7]'
            }`}
          >
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            {isEn ? 'Variation Table' : 'Bảng biến thiên'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'intersection'}
            onClick={() => setViewMode('intersection')}
            className={`inline-flex min-h-[48px] items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#62C3CF] ${
              viewMode === 'intersection'
                ? 'border-[#62C3CF] text-[#F2F4F7]'
                : 'border-transparent text-[#9BA3B0] hover:text-[#F2F4F7]'
            }`}
          >
            <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            {isEn ? 'Intersection y = m' : 'Tương giao y = m'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'graphing'}
            onClick={() => setViewMode('graphing')}
            className={`inline-flex min-h-[48px] items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#62C3CF] ${
              viewMode === 'graphing'
                ? 'border-[#62C3CF] text-[#F2F4F7]'
                : 'border-transparent text-[#9BA3B0] hover:text-[#F2F4F7]'
            }`}
          >
            <LineChart className="h-3.5 w-3.5" aria-hidden="true" />
            {isEn ? 'Function Graph' : 'Đồ thị hàm số'}
          </button>
        </div>

        <div className="flex items-center gap-2.5 py-2">
          {viewMode === 'table' && (
            <span className="hidden sm:inline text-[11.5px] text-[#788292] font-mono tabular-nums whitespace-nowrap">
              {svgOutput.width} × {svgOutput.height} px
            </span>
          )}

          {/* Theme segmented toggle */}
          <div className="inline-flex items-center rounded-[6px] border border-white/[0.08] bg-[#0E1013] p-0.5">
            <button
              type="button"
              onClick={() => onChangeSvgTheme('dark')}
              className={`inline-flex min-h-[28px] items-center gap-1 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                svgTheme === 'dark' ? 'bg-[#232831] text-[#F2F4F7]' : 'text-[#788292] hover:text-[#F2F4F7]'
              }`}
              title={isEn ? 'Technical dark surface' : 'Nền tối kỹ thuật'}
            >
              <Moon className="h-3 w-3" aria-hidden="true" />
              {isEn ? 'Dark' : 'Nền tối'}
            </button>
            <button
              type="button"
              onClick={() => onChangeSvgTheme('light')}
              className={`inline-flex min-h-[28px] items-center gap-1 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                svgTheme === 'light' ? 'bg-[#F2F4F7] text-[#0E1013]' : 'text-[#788292] hover:text-[#F2F4F7]'
              }`}
              title={isEn ? 'Academic print light surface' : 'Nền sáng in tài liệu'}
            >
              <Sun className="h-3 w-3" aria-hidden="true" />
              {isEn ? 'Print' : 'In học thuật'}
            </button>
          </div>
        </div>
      </div>

      {/* workspace-toolbar */}
      {viewMode === 'table' && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] px-4 sm:px-[18px] py-2.5 bg-[#15181D]">
          <div className="inline-flex items-center rounded-[6px] border border-white/[0.08] bg-[#0E1013] p-0.5">
            <button
              type="button"
              onClick={() => onChangeDomainMode('split')}
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-[4px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                domainMode === 'split' ? 'bg-[#232831] text-[#F2F4F7]' : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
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
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-[4px] px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                domainMode === 'hatched' ? 'bg-[#232831] text-[#F2F4F7]' : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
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

          <div className="flex flex-wrap items-center gap-2">
            {/* Zoom controls */}
            <div className="inline-flex items-center rounded-[6px] border border-white/[0.08] bg-[#1C2027] overflow-hidden">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                className="inline-flex min-h-[32px] min-w-[30px] items-center justify-center text-[#9BA3B0] hover:bg-[#232831] hover:text-[#F2F4F7]"
                aria-label={isEn ? 'Zoom out' : 'Thu nhỏ'}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="min-h-[32px] px-2.5 text-[12px] font-mono tabular-nums text-[#F2F4F7] border-x border-white/[0.08] hover:text-white whitespace-nowrap"
                title={isEn ? 'Reset zoom to 100%' : 'Đặt lại tỷ lệ 100%'}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.0, +(z + 0.15).toFixed(2)))}
                className="inline-flex min-h-[32px] min-w-[30px] items-center justify-center text-[#9BA3B0] hover:bg-[#232831] hover:text-[#F2F4F7]"
                aria-label={isEn ? 'Zoom in' : 'Phóng to'}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Consolidated Export Menu */}
            <AccessibleMenu
              align="right"
              triggerClassName="min-h-[32px] rounded-[6px] border-white/[0.08] bg-[#1C2027] px-3 py-1 text-[12.5px] text-[#F2F4F7] hover:bg-[#232831] hover:border-white/[0.15]"
              panelClassName="rounded-[10px] border-white/[0.12] bg-[#15181D]"
              ariaLabel={isEn ? 'Export menu' : 'Menu xuất tệp'}
              label={
                <>
                  <Download className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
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
                    className="flex min-h-[36px] sm:min-h-[32px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs font-medium text-[#F2F4F7] hover:bg-[#1C2027]"
                  >
                    <FileCode className="h-3.5 w-3.5 text-[#62C3CF]" aria-hidden="true" />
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
                    className="flex min-h-[36px] sm:min-h-[32px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs font-medium text-[#F2F4F7] hover:bg-[#1C2027]"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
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
                    className="flex min-h-[36px] sm:min-h-[32px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs font-medium text-[#F2F4F7] hover:bg-[#1C2027]"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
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
                    className="flex min-h-[36px] sm:min-h-[32px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs font-medium text-[#F2F4F7] hover:bg-[#1C2027]"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
                    <span>{isEn ? 'Export Report (TXT)' : 'Xuất báo cáo (TXT)'}</span>
                  </button>
                </div>
              )}
            </AccessibleMenu>
          </div>
        </div>
      )}

      {isDraft && (
        <div className="border-b border-[#E0B46A]/30 bg-[#E0B46A]/[0.08] px-4 py-2.5 text-xs text-[#E0B46A] flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E0B46A]" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-semibold">
              {isEn
                ? 'Draft Preview Only — Uncertified Variation Table'
                : 'Bản nháp tham khảo — Bảng biến thiên CHƯA ĐƯỢC CHỨNG NHẬN ĐẦY ĐỦ'}
            </div>
            <div className="text-[#E0B46A]/85">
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
        <div className="border-b border-[#E0B46A]/30 bg-[#E0B46A]/[0.10] px-4 py-2.5 text-xs text-[#E0B46A] flex flex-wrap items-center justify-between gap-3">
          <span>
            {isEn
              ? `This table is uncertified. Exported ${pendingDraftExport.toUpperCase()} will include an "UNCERTIFIED" watermark. Continue?`
              : `Bảng hiện tại là bản nháp chưa chứng nhận. Tệp ${pendingDraftExport.toUpperCase()} xuất ra sẽ gắn watermark "CHƯA CHỨNG NHẬN". Tiếp tục?`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingDraftExport(null)}
              className="min-h-[32px] rounded-[6px] border border-white/[0.12] bg-[#1C2027] px-2.5 py-1 text-xs text-[#F2F4F7] hover:bg-[#232831]"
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
              className="min-h-[32px] rounded-[6px] border border-[#E0B46A]/40 bg-[#E0B46A]/[0.15] px-2.5 py-1 text-xs font-semibold text-[#E0B46A] hover:bg-[#E0B46A]/25"
            >
              {isEn ? 'Confirm Draft Export' : 'Xác nhận xuất bản nháp'}
            </button>
          </div>
        </div>
      )}

      {exportNote && viewMode === 'table' && (
        <div className="border-b border-white/[0.08] bg-[#1C7D8A]/15 px-4 py-2 text-xs text-[#62C3CF] flex items-center gap-2">
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{exportNote}</span>
        </div>
      )}

      {viewMode === 'table' ? (
        <div className={`overflow-x-auto px-4 py-6 sm:px-6 sm:py-7 ${svgTheme === 'dark' ? 'bg-[#0E1013]' : 'bg-zinc-50'}`}>
          <div
            className="mx-auto transition-[width]"
            style={{
              width: `${Math.round(svgOutput.width * zoom)}px`,
            }}
          >
            <div
              className={`overflow-hidden rounded-[8px] border [&_svg]:w-full [&_svg]:h-auto [&_svg]:block ${
                svgTheme === 'dark' ? 'border-white/[0.12] bg-[#0E1013]' : 'border-zinc-200 bg-white'
              }`}
              dangerouslySetInnerHTML={{ __html: svgOutput.svgString }}
            />
          </div>
        </div>
      ) : viewMode === 'intersection' ? (
        <Suspense
          fallback={
            <div className="p-8 text-center text-xs text-[#788292]">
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
              <div className="p-8 text-center text-xs text-[#788292]">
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
