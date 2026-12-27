import { analyzeFunctionVTFs } from './m7_to_m12_analysis';
import { getBenchmarkTestSuite, TestCaseOutcome } from './m15_export_and_tests';
import {
  MathematicalDataModel,
  PrecisionLevel,
  StudyRangeConfig,
  VTFsLocale,
} from './types';

export type VtfsWorkerRequest =
  | {
      type: 'analyze';
      jobId: number;
      formula: string;
      range: StudyRangeConfig;
      precision: PrecisionLevel;
      locale: VTFsLocale;
    }
  | {
      type: 'run_suite';
      jobId: number;
      precision: PrecisionLevel;
      locale: VTFsLocale;
    };

export type VtfsWorkerResponse =
  | { type: 'analyze_done'; jobId: number; model: MathematicalDataModel }
  | { type: 'analyze_error'; jobId: number; error: string }
  | {
      type: 'suite_progress';
      jobId: number;
      completed: number;
      total: number;
      outcome: TestCaseOutcome;
    }
  | { type: 'suite_done'; jobId: number }
  | { type: 'suite_error'; jobId: number; error: string };

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<VtfsWorkerRequest>) => void) | null;
  postMessage: (msg: VtfsWorkerResponse) => void;
};

workerScope.onmessage = (ev: MessageEvent<VtfsWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'analyze') {
    try {
      const model = analyzeFunctionVTFs(msg.formula, msg.range, msg.precision, msg.locale);
      workerScope.postMessage({ type: 'analyze_done', jobId: msg.jobId, model });
    } catch (err) {
      workerScope.postMessage({
        type: 'analyze_error',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : 'Worker analysis failure',
      });
    }
    return;
  }

  if (msg.type === 'run_suite') {
    try {
      const specs = getBenchmarkTestSuite(msg.locale);
      const total = specs.length;
      for (let i = 0; i < total; i++) {
        const tc = specs[i];
        const t0 = performance.now();
        const model = analyzeFunctionVTFs(tc.formula, tc.range, msg.precision, msg.locale);
        const check = tc.expectedChecks(model);
        const t1 = performance.now();
        const outcome: TestCaseOutcome = {
          id: tc.id,
          group: tc.group,
          title: tc.title,
          formula: tc.formula,
          passed: check.passed,
          status: model.status,
          notes: check.notes,
          durationMs: Math.round(t1 - t0),
        };
        workerScope.postMessage({
          type: 'suite_progress',
          jobId: msg.jobId,
          completed: i + 1,
          total,
          outcome,
        });
      }
      workerScope.postMessage({ type: 'suite_done', jobId: msg.jobId });
    } catch (err) {
      workerScope.postMessage({
        type: 'suite_error',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : 'Worker test suite failure',
      });
    }
  }
};
