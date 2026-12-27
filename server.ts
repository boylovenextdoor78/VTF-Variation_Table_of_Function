import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { consumeServerDailyTurn, getQuotaStatusSnapshot, isMinuteRateLimited } from './server_quota';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const WA_QUERY_ENDPOINT = 'https://api.wolframalpha.com/v2/query';

interface VerifyRequestBody {
  formula?: unknown;
  rangeMode?: unknown;
  aText?: unknown;
  bText?: unknown;
  isPeriodic?: unknown;
  periodRaw?: unknown;
}

export interface ParsedWolframExtremum {
  kind: 'local_max' | 'local_min';
  yRaw: string;
  xRaw: string;
  isApprox: boolean;
}

interface WolframPod {
  title?: string;
  subpods?: Array<{ plaintext?: string }>;
}

function sanitizeMathInput(raw: string): string | null {
  const cleaned = raw.trim().replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '');
  if (!cleaned || cleaned.length > 220) return null;
  if (/[\x00-\x1f\x7f<>`$;\\]/.test(cleaned)) return null;
  return cleaned;
}

function sanitizeBound(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 48) return null;
  if (!/^[a-zA-Z0-9.+\-*/^()\s]+$/.test(trimmed)) return null;
  return trimmed;
}

function toWolframExpr(formula: string): string {
  return formula
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/π/g, 'pi')
    .replace(/−/g, '-');
}

async function queryWolframPods(inputQuery: string, appId: string): Promise<WolframPod[]> {
  const params = new URLSearchParams({
    input: inputQuery,
    appid: appId,
    output: 'json',
    format: 'plaintext',
  });
  const res = await fetch(`${WA_QUERY_ENDPOINT}?${params.toString()}`, {
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Wolfram HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    queryresult?: {
      success?: boolean;
      error?: boolean | { msg?: string };
      pods?: WolframPod[];
    };
  };
  const qr = data.queryresult;
  if (!qr || qr.error) {
    throw new Error('Wolfram query error');
  }
  return qr.pods ?? [];
}

function parseLocalExtremaLines(pods: WolframPod[]): ParsedWolframExtremum[] {
  const results: ParsedWolframExtremum[] = [];
  for (const pod of pods) {
    const title = (pod.title ?? '').toLowerCase();
    if (!title.includes('result') && !title.includes('local')) continue;
    for (const sp of pod.subpods ?? []) {
      const text = (sp.plaintext ?? '').trim();
      if (!text || text.includes('no local')) continue;
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        const m = /^(?:local\s+)?(max|maximum|min|minimum)(?:\{[^}]+\})?\s*(=|≈)\s*(.+?)\s+at\s+x\s*(=|≈)\s*(.+)$/i.exec(trimmed);
        if (!m) continue;
        const kind = m[1].toLowerCase().startsWith('max') ? 'local_max' : 'local_min';
        const yApprox = m[2] === '≈';
        const yRaw = m[3].trim();
        const xBlock = m[5].trim();
        // Split multiple x values on the same line if separated by ", x =" or ", x ≈"
        const xParts = xBlock.split(/,\s*x\s*(?==|≈)/i);
        for (let idx = 0; idx < xParts.length; idx++) {
          let part = xParts[idx].trim();
          let xApprox = m[4] === '≈';
          if (idx > 0) {
            if (part.startsWith('≈')) {
              xApprox = true;
              part = part.slice(1).trim();
            } else if (part.startsWith('=')) {
              xApprox = false;
              part = part.slice(1).trim();
            }
          }
          if (!part) continue;
          results.push({
            kind,
            yRaw,
            xRaw: part,
            isApprox: yApprox || xApprox || /\d+\.\d*$/.test(yRaw) || /\d+\.\d*$/.test(part),
          });
        }
      }
    }
  }
  return results;
}

function parseAsymptoteLines(pods: WolframPod[]): string[] {
  const lines: string[] = [];
  for (const pod of pods) {
    const title = (pod.title ?? '').toLowerCase();
    if (title.includes('input') || title.includes('plot') || title.includes('number line')) continue;
    for (const sp of pod.subpods ?? []) {
      const text = (sp.plaintext ?? '').trim();
      if (text) {
        for (const line of text.split('\n')) {
          const l = line.trim();
          if (l) lines.push(l);
        }
      }
    }
  }
  return lines;
}

interface CachedWolframResponse {
  expiresAt: number;
  payload: {
    ok: boolean;
    configured: boolean;
    localExtrema: ParsedWolframExtremum[];
    asymptotes: string[];
  };
}

const VERIFY_CACHE_TTL_MS = 30 * 60 * 1000;
const VERIFY_CACHE_MAX = 200;
const verifyCache = new Map<string, CachedWolframResponse>();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getQuotaStatusSnapshot());
  });

  app.post('/api/quota/consume', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').trim();
    const outcome = consumeServerDailyTurn(clientIp);
    if (!outcome.allowed) {
      res.status(429).json({
        ...outcome.status,
        ok: false,
        errorCode: 'RESOURCE_EXHAUSTED',
        scope: outcome.scope,
        retryAfterSec: outcome.retryAfterSec,
      });
      return;
    }
    res.json(outcome.status);
  });

  app.post('/api/wolfram/verify', async (req: Request, res: Response) => {
    const appId = (process.env.WOLFRAM_APP_ID ?? '').trim();
    if (!appId) {
      res.status(200).json({ ok: false, configured: false });
      return;
    }

    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').trim();
    const now = Date.now();
    const rate = isMinuteRateLimited(clientIp, now);
    if (rate.limited) {
      res.status(429).json({
        ok: false,
        configured: true,
        errorCode: 'RESOURCE_EXHAUSTED',
        scope: 'minute',
        retryAfterSec: rate.retryAfterSec,
        rateLimited: true,
      });
      return;
    }

    const body = (req.body ?? {}) as VerifyRequestBody;
    if (typeof body.formula !== 'string') {
      res.status(400).json({ ok: false, configured: true });
      return;
    }
    const cleanFormula = sanitizeMathInput(body.formula);
    if (!cleanFormula) {
      res.status(400).json({ ok: false, configured: true });
      return;
    }

    const wfExpr = toWolframExpr(cleanFormula);
    const rangeMode = typeof body.rangeMode === 'string' ? body.rangeMode : 'auto_real';
    const aBound = sanitizeBound(body.aText);
    const bBound = sanitizeBound(body.bText);
    const periodRaw = sanitizeBound(body.periodRaw);
    const isPeriodic = body.isPeriodic === true;

    const cacheKey = `${wfExpr}|${rangeMode}|${aBound ?? ''}|${bBound ?? ''}|${isPeriodic ? 'P' : 'N'}|${periodRaw ?? ''}`;
    const cached = verifyCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json(cached.payload);
      return;
    }
    if (cached) verifyCache.delete(cacheKey);

    // Strictly request LOCAL extrema (Local Min / Local Max), NOT Global Extrema!
    let localExtremaQuery = `local extrema of ${wfExpr}`;
    if (rangeMode === 'bounded' && aBound && bBound) {
      localExtremaQuery = `local extrema of ${wfExpr} on [${aBound}, ${bBound}]`;
    } else if (isPeriodic && periodRaw) {
      localExtremaQuery = `local extrema of ${wfExpr} on [0, ${periodRaw}]`;
    }

    try {
      const [localPods, asymPods] = await Promise.all([
        queryWolframPods(localExtremaQuery, appId).catch(() => []),
        rangeMode === 'bounded'
          ? Promise.resolve([] as WolframPod[])
          : queryWolframPods(`asymptotes of ${wfExpr}`, appId).catch(() => []),
      ]);

      const payload = {
        ok: true,
        configured: true,
        localExtrema: parseLocalExtremaLines(localPods),
        asymptotes: parseAsymptoteLines(asymPods),
      };

      if (verifyCache.size >= VERIFY_CACHE_MAX) {
        const oldestKey = verifyCache.keys().next().value;
        if (oldestKey) verifyCache.delete(oldestKey);
      }
      verifyCache.set(cacheKey, { expiresAt: now + VERIFY_CACHE_TTL_MS, payload });

      res.json(payload);
    } catch {
      res.status(200).json({ ok: false, configured: true });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not built');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VTFs server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
