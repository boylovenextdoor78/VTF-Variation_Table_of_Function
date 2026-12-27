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
      <div className="p-6">
        <div className="rounded-lg border border-rose-500/40 bg-slate-950/80 p-5 space-y-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" aria-hidden="true" />
            <div className="space-y-1.5 min-w-0">
              <h3 className="font-display text-sm font-semibold text-rose-300">
                {isEn
                  ? 'Function Graphing module encountered an error'
                  : 'Phân hệ Đồ thị hàm số gặp sự cố hiển thị'}
              </h3>
              <p className="text-xs leading-relaxed text-slate-300">
                {isEn
                  ? 'The variation table and algebraic analysis remain intact. You can retry or reset saved graph settings.'
                  : 'Bảng biến thiên và dữ liệu phân tích đại số vẫn an toàn. Bạn có thể thử lại hoặc đặt lại cấu hình đồ thị.'}
              </p>
              {this.state.errorMessage && (
                <p className="font-mono text-[11px] text-slate-400 break-all">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap"
            >
              {isEn ? 'Retry' : 'Thử lại'}
            </button>
            <button
              type="button"
              onClick={this.handleResetAndRetry}
              className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 transition-colors whitespace-nowrap"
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
