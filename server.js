// server.ts
import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT || 3e3);
var WA_QUERY_ENDPOINT = "https://api.wolframalpha.com/v2/query";
function sanitizeMathInput(raw) {
  const cleaned = raw.trim().replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, "");
  if (!cleaned || cleaned.length > 220) return null;
  if (/[\x00-\x1f\x7f<>`$;\\]/.test(cleaned)) return null;
  return cleaned;
}
function sanitizeBound(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 48) return null;
  if (!/^[a-zA-Z0-9.+\-*/^()\s]+$/.test(trimmed)) return null;
  return trimmed;
}
function toWolframExpr(formula) {
  return formula.replace(/√\s*\(/g, "sqrt(").replace(/π/g, "pi").replace(/−/g, "-");
}
async function queryWolframPods(inputQuery, appId) {
  const params = new URLSearchParams({
    input: inputQuery,
    appid: appId,
    output: "json",
    format: "plaintext"
  });
  const res = await fetch(`${WA_QUERY_ENDPOINT}?${params.toString()}`, {
    signal: AbortSignal.timeout(12e3)
  });
  if (!res.ok) {
    throw new Error(`Wolfram HTTP ${res.status}`);
  }
  const data = await res.json();
  const qr = data.queryresult;
  if (!qr || qr.error) {
    throw new Error("Wolfram query error");
  }
  return qr.pods ?? [];
}
function parseLocalExtremaLines(pods) {
  const results = [];
  for (const pod of pods) {
    const title = (pod.title ?? "").toLowerCase();
    if (!title.includes("result") && !title.includes("local")) continue;
    for (const sp of pod.subpods ?? []) {
      const text = (sp.plaintext ?? "").trim();
      if (!text || text.includes("no local")) continue;
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        const m = /^(?:local\s+)?(max|maximum|min|minimum)(?:\{[^}]+\})?\s*(=|≈)\s*(.+?)\s+at\s+x\s*(=|≈)\s*(.+)$/i.exec(trimmed);
        if (!m) continue;
        const kind = m[1].toLowerCase().startsWith("max") ? "local_max" : "local_min";
        const yApprox = m[2] === "\u2248";
        const yRaw = m[3].trim();
        const xBlock = m[5].trim();
        const xParts = xBlock.split(/,\s*x\s*(?==|≈)/i);
        for (let idx = 0; idx < xParts.length; idx++) {
          let part = xParts[idx].trim();
          let xApprox = m[4] === "\u2248";
          if (idx > 0) {
            if (part.startsWith("\u2248")) {
              xApprox = true;
              part = part.slice(1).trim();
            } else if (part.startsWith("=")) {
              xApprox = false;
              part = part.slice(1).trim();
            }
          }
          if (!part) continue;
          results.push({
            kind,
            yRaw,
            xRaw: part,
            isApprox: yApprox || xApprox || /\d+\.\d*$/.test(yRaw) || /\d+\.\d*$/.test(part)
          });
        }
      }
    }
  }
  return results;
}
function parseAsymptoteLines(pods) {
  const lines = [];
  for (const pod of pods) {
    const title = (pod.title ?? "").toLowerCase();
    if (title.includes("input") || title.includes("plot") || title.includes("number line")) continue;
    for (const sp of pod.subpods ?? []) {
      const text = (sp.plaintext ?? "").trim();
      if (text) {
        for (const line of text.split("\n")) {
          const l = line.trim();
          if (l) lines.push(l);
        }
      }
    }
  }
  return lines;
}
var VERIFY_CACHE_TTL_MS = 30 * 60 * 1e3;
var VERIFY_CACHE_MAX = 200;
var verifyCache = /* @__PURE__ */ new Map();
var RATE_WINDOW_MS = 60 * 1e3;
var RATE_MAX_REQUESTS = 30;
var ipHitsMap = /* @__PURE__ */ new Map();
function isRateLimited(ipKey, now) {
  const prev = ipHitsMap.get(ipKey) ?? [];
  const recent = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    ipHitsMap.set(ipKey, recent);
    return true;
  }
  recent.push(now);
  ipHitsMap.set(ipKey, recent);
  if (ipHitsMap.size > 1e3) {
    for (const [k, list] of ipHitsMap.entries()) {
      if (list.every((ts) => now - ts >= RATE_WINDOW_MS)) {
        ipHitsMap.delete(k);
      }
    }
  }
  return false;
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "16kb" }));
  app.post("/api/wolfram/verify", async (req, res) => {
    const appId = (process.env.WOLFRAM_APP_ID ?? "").trim();
    if (!appId) {
      res.status(200).json({ ok: false, configured: false });
      return;
    }
    const clientIp = (req.ip || req.socket.remoteAddress || "unknown").trim();
    const now = Date.now();
    if (isRateLimited(clientIp, now)) {
      res.status(429).json({ ok: false, configured: true, rateLimited: true });
      return;
    }
    const body = req.body ?? {};
    if (typeof body.formula !== "string") {
      res.status(400).json({ ok: false, configured: true });
      return;
    }
    const cleanFormula = sanitizeMathInput(body.formula);
    if (!cleanFormula) {
      res.status(400).json({ ok: false, configured: true });
      return;
    }
    const wfExpr = toWolframExpr(cleanFormula);
    const rangeMode = typeof body.rangeMode === "string" ? body.rangeMode : "auto_real";
    const aBound = sanitizeBound(body.aText);
    const bBound = sanitizeBound(body.bText);
    const periodRaw = sanitizeBound(body.periodRaw);
    const isPeriodic = body.isPeriodic === true;
    const cacheKey = `${wfExpr}|${rangeMode}|${aBound ?? ""}|${bBound ?? ""}|${isPeriodic ? "P" : "N"}|${periodRaw ?? ""}`;
    const cached = verifyCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json(cached.payload);
      return;
    }
    if (cached) verifyCache.delete(cacheKey);
    let localExtremaQuery = `local extrema of ${wfExpr}`;
    if (rangeMode === "bounded" && aBound && bBound) {
      localExtremaQuery = `local extrema of ${wfExpr} on [${aBound}, ${bBound}]`;
    } else if (isPeriodic && periodRaw) {
      localExtremaQuery = `local extrema of ${wfExpr} on [0, ${periodRaw}]`;
    }
    try {
      const [localPods, asymPods] = await Promise.all([
        queryWolframPods(localExtremaQuery, appId).catch(() => []),
        rangeMode === "bounded" ? Promise.resolve([]) : queryWolframPods(`asymptotes of ${wfExpr}`, appId).catch(() => [])
      ]);
      const payload = {
        ok: true,
        configured: true,
        localExtrema: parseLocalExtremaLines(localPods),
        asymptotes: parseAsymptoteLines(asymPods)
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
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Not built");
      }
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`VTFs server listening on http://0.0.0.0:${PORT}`);
  });
}
startServer();
