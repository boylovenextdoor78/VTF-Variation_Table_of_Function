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
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-lg border border-slate-700 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              {isEn
                ? '8-Group Automated Verification Suite (§15 Spec)'
                : 'Bộ kiểm thử & nghiệm thu 8 nhóm (Mục 15 Quy trình kỹ thuật)'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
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
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-600/20 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-600/30 whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? 'Cancel' : 'Hủy'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 rounded-md bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {isEn ? `Run All (${specs.length} cases)` : `Chạy toàn bộ (${specs.length} ca)`}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-800 p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={isEn ? 'Close' : 'Đóng'}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {(isRunning || (results && results.length > 0)) && (
          <div className="border-b border-slate-800 bg-slate-900/60 px-5 py-2.5 text-xs space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 font-medium text-slate-200 tabular-nums">
                {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" aria-hidden="true" />}
                {isRunning
                  ? isEn
                    ? `Running ${progress.completed} / ${progress.total} cases...`
                    : `Đang chạy ${progress.completed} / ${progress.total} ca...`
                  : isEn
                    ? `Acceptance result: ${passCount} / ${results?.length ?? 0} cases passed`
                    : `Kết quả nghiệm thu: ${passCount} / ${results?.length ?? 0} ca đạt yêu cầu`}
              </span>
              {results && (
                <span className="font-mono text-slate-400 tabular-nums">
                  {isEn ? 'Total duration' : 'Tổng thời gian'}: {results.reduce((s, r) => s + r.durationMs, 0)} ms
                </span>
              )}
            </div>
            {progress.total > 0 && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${isRunning ? 'bg-cyan-500' : passCount === results?.length ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  style={{ width: `${Math.round((progress.completed / progress.total) * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {errorNote && (
          <div className="border-b border-rose-500/30 bg-rose-950/30 px-5 py-2 text-xs text-rose-300">
            {errorNote}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {specs.map((spec) => {
            const res = results?.find((r) => r.id === spec.id);
            return (
              <div
                key={spec.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-slate-800 bg-slate-900/50 p-3.5"
              >
                <div className="space-y-1 flex-1 min-w-[260px]">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span>{spec.group}</span>
                    {res && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className={`inline-flex items-center gap-1 font-medium ${res.passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {res.passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                          {res.passed ? (isEn ? 'PASS' : 'ĐẠT') : isEn ? 'FAIL' : 'KHÔNG ĐẠT'} ({res.status})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{res.durationMs} ms</span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-medium text-slate-100">{spec.title}</div>
                  <div className="font-mono text-xs text-cyan-300">f(x) = {spec.formula}</div>
                  {res && (
                    <div className="mt-1.5 space-y-0.5 text-xs font-mono text-slate-400">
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
                  className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-white whitespace-nowrap"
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
