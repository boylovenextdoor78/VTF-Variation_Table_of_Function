import { evalStudioAst, InequalityOp, StudioAst } from '../core/expression';
import { GraphViewport } from '../core/types';

export interface ImplicitWorkerRequest {
  jobId: number;
  viewport: GraphViewport;
  cols: number;
  rows: number;
  items: Array<{
    id: string;
    kind: 'implicit' | 'inequality';
    ast: StudioAst;
    ineqOp?: InequalityOp;
  }>;
}

export interface ImplicitWorkerResponse {
  jobId: number;
  results: Record<
    string,
    {
      segments: Float32Array;
      ineqRects?: Float32Array;
    }
  >;
}

const MS_TABLE: number[][][] = [
  [],
  [[3, 0]],
  [[0, 1]],
  [[3, 1]],
  [[1, 2]],
  [[3, 0], [1, 2]],
  [[0, 2]],
  [[3, 2]],
  [[2, 3]],
  [[2, 0]],
  [[0, 1], [2, 3]],
  [[2, 1]],
  [[1, 3]],
  [[1, 0]],
  [[0, 3]],
  [],
];

function interp(v0: number, v1: number): number {
  const d = v1 - v0;
  if (Math.abs(d) < 1e-12) return 0.5;
  return Math.max(0, Math.min(1, -v0 / d));
}

function checkIneq(val: number, op: InequalityOp): boolean {
  if (!Number.isFinite(val)) return false;
  switch (op) {
    case '<': return val < 0;
    case '<=': return val <= 0;
    case '>': return val > 0;
    case '>=': return val >= 0;
  }
}

function solveMarchingSquares(
  ast: StudioAst,
  vp: GraphViewport,
  cols: number,
  rows: number,
  ineqOp?: InequalityOp
): { segments: Float32Array; ineqRects?: Float32Array } {
  const w = vp.xMax - vp.xMin;
  const h = vp.yMax - vp.yMin;
  const dx = w / cols;
  const dy = h / rows;

  const grid = new Float64Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) {
    const y = vp.yMin + r * dy;
    const rowOff = r * (cols + 1);
    for (let c = 0; c <= cols; c++) {
      const x = vp.xMin + c * dx;
      grid[rowOff + c] = evalStudioAst(ast, x, y, 0);
    }
  }

  const segBuf: number[] = [];
  const rectBuf: number[] = [];
  const jumpGuard = Math.max(w, h) * 0.65;

  for (let r = 0; r < rows; r++) {
    const y0 = vp.yMin + r * dy;
    const y1 = y0 + dy;
    const r0 = r * (cols + 1);
    const r1 = (r + 1) * (cols + 1);

    for (let c = 0; c < cols; c++) {
      const x0 = vp.xMin + c * dx;
      const x1 = x0 + dx;

      // Corners: bl(0), br(1), tr(2), tl(3)
      const v0 = grid[r0 + c];
      const v1 = grid[r0 + c + 1];
      const v2 = grid[r1 + c + 1];
      const v3 = grid[r1 + c];

      if (ineqOp) {
        const midV = evalStudioAst(ast, x0 + dx * 0.5, y0 + dy * 0.5, 0);
        if (checkIneq(midV, ineqOp)) {
          rectBuf.push(x0, y0, dx, dy);
        }
      }

      if (!Number.isFinite(v0) || !Number.isFinite(v1) || !Number.isFinite(v2) || !Number.isFinite(v3)) {
        continue;
      }
      if (
        Math.abs(v0 - v1) > jumpGuard * 120 ||
        Math.abs(v2 - v3) > jumpGuard * 120
      ) {
        // Likely asymptote/pole across cell if value explodes drastically
        const minAbs = Math.min(Math.abs(v0), Math.abs(v1), Math.abs(v2), Math.abs(v3));
        if (minAbs > 25) continue;
      }

      const mask =
        (v0 >= 0 ? 1 : 0) |
        (v1 >= 0 ? 2 : 0) |
        (v2 >= 0 ? 4 : 0) |
        (v3 >= 0 ? 8 : 0);

      const edges = MS_TABLE[mask];
      if (!edges || edges.length === 0) continue;

      const edgePt = (e: number): [number, number] => {
        switch (e) {
          case 0: return [x0 + interp(v0, v1) * dx, y0];
          case 1: return [x1, y0 + interp(v1, v2) * dy];
          case 2: return [x0 + interp(v3, v2) * dx, y1];
          default: return [x0, y0 + interp(v0, v3) * dy];
        }
      };

      for (const [eA, eB] of edges) {
        const [px1, py1] = edgePt(eA);
        const [px2, py2] = edgePt(eB);
        segBuf.push(px1, py1, px2, py2);
      }
    }
  }

  return {
    segments: new Float32Array(segBuf),
    ...(ineqOp ? { ineqRects: new Float32Array(rectBuf) } : {}),
  };
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<ImplicitWorkerRequest>) => void) | null;
  postMessage: (msg: ImplicitWorkerResponse) => void;
};

workerScope.onmessage = (ev: MessageEvent<ImplicitWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;
  const results: ImplicitWorkerResponse['results'] = {};
  for (const item of msg.items) {
    results[item.id] = solveMarchingSquares(
      item.ast,
      msg.viewport,
      msg.cols,
      msg.rows,
      item.kind === 'inequality' ? item.ineqOp : undefined
    );
  }
  workerScope.postMessage({ jobId: msg.jobId, results });
};
