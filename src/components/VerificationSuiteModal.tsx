import { CheckCircle2, Loader2, Play, Square, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBenchmarkTestSuite, TestCaseOutcome } from '../engine/m15_export_and_tests';
import { PrecisionLevel, StudyRangeConfig } from '../engine/types';
import type { VtfsWorkerResponse } from '../engine/vtfs.worker';
import { ResolvedLocale } from '../i18n';

interface VerificationSuiteModalProps {
  isOpen: boolean;
  onClose: () => void;
  precision: PrecisionLevel;
  onLoadCase: (formula: string, range: StudyRangeConfig) => void;
  locale: ResolvedLocale;
}

export function VerificationSuiteModal({
  isOpen,
  onClose,
  precision,
  onLoadCase,
  locale,
}: VerificationSuiteModalProps) {
  const [results, setResults] = useState<TestCaseOutcome[] | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number }>({ completed: 0, total: 0 });
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const jobIdRef = useRef(0);
  const isEn = locale === 'en';

  const specs = useMemo(() => getBenchmarkTestSuite(locale), [locale]);

  const stopWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    setIsRunning(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopWorker();
    }
  }, [isOpen, stopWorker]);

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  // Clear stale language/precision results cleanly when inputs change
  useEffect(() => {
    setResults(null);
    setProgress({ completed: 0, total: specs.length });
    setErrorNote(null);
  }, [locale, precision, specs.length]);

  if (!isOpen) return null;

  const handleRun = () => {
    stopWorker();
    const jobId = ++jobIdRef.current;
    setResults([]);
    setErrorNote(null);
    setProgress({ completed: 0, total: specs.length });
    setIsRunning(true);

    const worker = new Worker(new URL('../engine/vtfs.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<VtfsWorkerResponse>) => {
      const msg = ev.data;
      if (!msg || msg.jobId !== jobId) return;
      if (msg.type === 'suite_progress') {
        setProgress({ completed: msg.completed, total: msg.total });
        setResults((prev) => [...(prev ?? []), msg.outcome]);
      } else if (msg.type === 'suite_done') {
        setIsRunning(false);
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
      } else if (msg.type === 'suite_error') {
        setErrorNote(msg.error);
        setIsRunning(false);
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
      }
    };

    worker.onerror = (err) => {
      if (jobIdRef.current !== jobId) return;
      setErrorNote(err.message || (isEn ? 'Worker error' : 'Lỗi Web Worker'));
      setIsRunning(false);
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };

    worker.postMessage({ type: 'run_suite', jobId, precision, locale });
  };

  const passCount = results ? results.filter((r) => r.passed).length : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? 'VTFs automated verification suite' : 'Bộ kiểm thử tự động VTFs'}
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[14px] border border-white/[0.12] bg-[#0E1013]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#15181D] px-5 py-3.5">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
              {isEn
                ? '8-Group Automated Verification Suite (§15 Spec)'
                : 'Bộ kiểm thử & nghiệm thu 8 nhóm (Mục 15 Quy trình kỹ thuật)'}
            </h2>
            <p className="mt-0.5 text-xs text-[#9BA3B0]">
              {isEn
                ? `Non-blocking Web Worker verification across M1–M15 at ${precision}-digit precision`
                : `Kiểm chứng trên Web Worker không khóa giao diện cho M1–M15 tại độ chính xác ${precision} chữ số`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={stopWorker}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E0B46A]/40 bg-[#E0B46A]/10 px-3 py-1.5 text-xs font-semibold text-[#E0B46A] transition-colors hover:bg-[#E0B46A]/20 whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Cancel' : 'Hủy'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#1C7D8A] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#23909F] whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? `Run All (${specs.length} cases)` : `Chạy toàn bộ (${specs.length} ca)`}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] p-1.5 text-[#9BA3B0] transition-colors hover:border-white/[0.15] hover:bg-[#232831] hover:text-[#F2F4F7]"
              aria-label={isEn ? 'Close' : 'Đóng'}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {(isRunning || (results && results.length > 0)) && (
          <div className="border-b border-white/[0.08] bg-[#15181D] px-5 py-2.5 text-xs space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-medium text-[#F2F4F7] tabular-nums">
                {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#62C3CF]" aria-hidden="true" />}
                {isRunning
                  ? isEn
                    ? `Running ${progress.completed} / ${progress.total} cases...`
                    : `Đang chạy ${progress.completed} / ${progress.total} ca...`
                  : isEn
                    ? `Acceptance result: ${passCount} / ${results?.length ?? 0} cases passed`
                    : `Kết quả nghiệm thu: ${passCount} / ${results?.length ?? 0} ca đạt yêu cầu`}
              </span>
              {results && (
                <span className="font-mono text-[#9BA3B0] tabular-nums">
                  {isEn ? 'Total duration' : 'Tổng thời gian'}: {results.reduce((s, r) => s + r.durationMs, 0)} ms
                </span>
              )}
            </div>
            {progress.total > 0 && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={`h-full transition-all ${isRunning ? 'bg-[#62C3CF]' : passCount === results?.length ? 'bg-[#5BB98C]' : 'bg-[#E0B46A]'}`}
                  style={{ width: `${Math.round((progress.completed / progress.total) * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {errorNote && (
          <div className="border-b border-[#DC7B84]/30 bg-[#DC7B84]/10 px-5 py-2 text-xs text-[#DC7B84]">
            {errorNote}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.08]">
          {specs.map((spec) => {
            const res = results?.find((r) => r.id === spec.id);
            return (
              <div
                key={spec.id}
                className="flex flex-wrap items-start justify-between gap-3 bg-[#0E1013] px-5 py-3 hover:bg-[#15181D] transition-colors"
              >
                <div className="space-y-1 flex-1 min-w-[260px]">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#9BA3B0]">
                    <span>{spec.group}</span>
                    {res && (
                      <>
                        <span
                          className={`inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            res.passed
                              ? 'border border-[#5BB98C]/30 bg-[#5BB98C]/10 text-[#5BB98C]'
                              : 'border border-[#DC7B84]/30 bg-[#DC7B84]/10 text-[#DC7B84]'
                          }`}
                        >
                          {res.passed ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                          {res.passed ? (isEn ? 'PASS' : 'ĐẠT') : isEn ? 'FAIL' : 'KHÔNG ĐẠT'} ({res.status})
                        </span>
                        <span className="font-mono tabular-nums text-[#788292]">{res.durationMs} ms</span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-medium text-[#F2F4F7]">{spec.title}</div>
                  <div className="font-mono text-xs text-[#62C3CF]">f(x) = {spec.formula}</div>
                  {res && (
                    <div className="mt-1 space-y-0.5 text-[11px] font-mono text-[#9BA3B0]">
                      {res.notes.map((n, i) => (
                        <div key={i}>{n}</div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onLoadCase(spec.formula, spec.range);
                    onClose();
                  }}
                  className="rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-1.5 text-xs font-medium text-[#D5DAE2] transition-colors hover:border-[#62C3CF]/50 hover:bg-[#232831] hover:text-[#F2F4F7] whitespace-nowrap"
                >
                  {isEn ? 'Load into table' : 'Nạp vào bảng'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
