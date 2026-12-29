import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Component, ErrorInfo, ReactNode } from 'react';
import { ResolvedLocale } from '../../i18n';
import { clearGraphingState } from './core/storage';

interface GraphErrorBoundaryProps {
  locale: ResolvedLocale;
  children: ReactNode;
}

interface GraphErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class GraphErrorBoundary extends Component<
  GraphErrorBoundaryProps,
  GraphErrorBoundaryState
> {
  state: GraphErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): GraphErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Unknown graphing error',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error captured cleanly by scoped boundary without impacting Variation Table
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleResetAndRetry = () => {
    clearGraphingState();
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isEn = this.props.locale === 'en';
    return (
      <div className="p-5">
        <div className="rounded-[14px] border border-[#DC7B84]/30 bg-[#15181D] p-5 space-y-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC7B84]" aria-hidden="true" />
            <div className="space-y-1.5 min-w-0">
              <h3 className="font-display text-sm font-semibold text-[#DC7B84]">
                {isEn
                  ? 'Function Graphing module encountered an error'
                  : 'Phân hệ Đồ thị hàm số gặp sự cố hiển thị'}
              </h3>
              <p className="text-xs leading-relaxed text-[#9BA3B0]">
                {isEn
                  ? 'The variation table and algebraic analysis remain intact. You can retry or reset saved graph settings.'
                  : 'Bảng biến thiên và dữ liệu phân tích đại số vẫn an toàn. Bạn có thể thử lại hoặc đặt lại cấu hình đồ thị.'}
              </p>
              {this.state.errorMessage && (
                <p className="font-mono text-[11px] text-[#788292] break-all">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-white/[0.15] hover:bg-[#232831] transition-colors whitespace-nowrap"
            >
              {isEn ? 'Retry' : 'Thử lại'}
            </button>
            <button
              type="button"
              onClick={this.handleResetAndRetry}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#62C3CF]/35 bg-[#1C7D8A]/20 px-3 py-1.5 text-xs font-medium text-[#62C3CF] hover:bg-[#1C7D8A]/30 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isEn ? 'Reset Graph Settings' : 'Đặt lại cài đặt đồ thị'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
