import { ResolvedLocale } from '../../../i18n';
import { ParsedStudioExpr } from '../core/expression';
import {
  buildStudioOverlayPoints,
  GraphAnalysisOverlay,
  PlotPointItem,
} from '../core/pointsAndIntersections';
import { GraphViewport, StudioCurveItem } from '../core/types';

export interface OverlayWorkerRequest {
  jobId: number;
  curves: StudioCurveItem[];
  parsedMap: Record<string, ParsedStudioExpr>;
  viewport: GraphViewport;
  locale: ResolvedLocale;
}

export interface OverlayWorkerResponse {
  jobId: number;
  overlay: GraphAnalysisOverlay;
}

const specialPointsCache = new Map<string, PlotPointItem[]>();

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<OverlayWorkerRequest>) => void) | null;
  postMessage: (msg: OverlayWorkerResponse) => void;
};

workerScope.onmessage = (ev: MessageEvent<OverlayWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;
  const overlay = buildStudioOverlayPoints(
    msg.curves,
    msg.parsedMap,
    msg.viewport,
    msg.locale,
    { specialPointsCache }
  );
  workerScope.postMessage({ jobId: msg.jobId, overlay });
};
