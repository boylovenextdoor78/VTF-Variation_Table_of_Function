import fs from 'fs';
import path from 'path';

export interface QuotaStoreData {
  dateKey: string;
  usedToday: number;
  updatedAtIso: string;
}

export interface QuotaStatusSnapshot {
  ok: true;
  dateKey: string;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  minuteWindowMax: number;
  wolframConfigured: boolean;
}

const DEFAULT_DAILY_LIMIT = 50;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 30;
const ipHitsMap = new Map<string, number[]>();

export function getVietnamDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function getDailyLimit(): number {
  const raw = Number(process.env.VTFS_DAILY_LIMIT);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 100000) {
    return Math.floor(raw);
  }
  return DEFAULT_DAILY_LIMIT;
}

function getQuotaFilePath(): string {
  const custom = (process.env.VTFS_QUOTA_FILE ?? '').trim();
  return custom ? path.resolve(custom) : path.resolve(process.cwd(), '.vtfs-quota-store.json');
}

let memoryStore: QuotaStoreData | null = null;

function readQuotaStore(): QuotaStoreData {
  const todayKey = getVietnamDateKey();
  const filePath = getQuotaFilePath();

  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<QuotaStoreData>;
      if (parsed && parsed.dateKey === todayKey && typeof parsed.usedToday === 'number' && parsed.usedToday >= 0) {
        memoryStore = {
          dateKey: todayKey,
          usedToday: Math.floor(parsed.usedToday),
          updatedAtIso: typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : new Date().toISOString(),
        };
        return memoryStore;
      }
    }
  } catch {
    // Fallback to memory store if file unreadable
  }

  if (memoryStore && memoryStore.dateKey === todayKey) {
    return memoryStore;
  }

  const fresh: QuotaStoreData = {
    dateKey: todayKey,
    usedToday: 0,
    updatedAtIso: new Date().toISOString(),
  };
  writeQuotaStore(fresh);
  return fresh;
}

function writeQuotaStore(data: QuotaStoreData): void {
  memoryStore = data;
  const filePath = getQuotaFilePath();
  const tmpPath = `${filePath}.tmp`;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Ignore disk write failure on read-only containers; memoryStore remains active
  }
}

export function isMinuteRateLimited(ipKey: string, now = Date.now()): { limited: boolean; retryAfterSec: number } {
  const prev = ipHitsMap.get(ipKey) ?? [];
  const recent = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    ipHitsMap.set(ipKey, recent);
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    return { limited: true, retryAfterSec };
  }
  recent.push(now);
  ipHitsMap.set(ipKey, recent);
  if (ipHitsMap.size > 1000) {
    for (const [k, list] of ipHitsMap.entries()) {
      if (list.every((ts) => now - ts >= RATE_WINDOW_MS)) ipHitsMap.delete(k);
    }
  }
  return { limited: false, retryAfterSec: 0 };
}

export function getQuotaStatusSnapshot(): QuotaStatusSnapshot {
  const store = readQuotaStore();
  const dailyLimit = getDailyLimit();
  const remainingToday = Math.max(0, dailyLimit - store.usedToday);
  return {
    ok: true,
    dateKey: store.dateKey,
    dailyLimit,
    usedToday: store.usedToday,
    remainingToday,
    minuteWindowMax: RATE_MAX_REQUESTS,
    wolframConfigured: Boolean((process.env.WOLFRAM_APP_ID ?? '').trim()),
  };
}

export function consumeServerDailyTurn(ipKey: string):
  | { allowed: true; status: QuotaStatusSnapshot }
  | { allowed: false; scope: 'minute' | 'daily'; retryAfterSec?: number; status: QuotaStatusSnapshot } {
  const rate = isMinuteRateLimited(ipKey);
  if (rate.limited) {
    return {
      allowed: false,
      scope: 'minute',
      retryAfterSec: rate.retryAfterSec,
      status: getQuotaStatusSnapshot(),
    };
  }

  const store = readQuotaStore();
  const dailyLimit = getDailyLimit();
  if (store.usedToday >= dailyLimit) {
    return {
      allowed: false,
      scope: 'daily',
      status: getQuotaStatusSnapshot(),
    };
  }

  const next: QuotaStoreData = {
    dateKey: store.dateKey,
    usedToday: store.usedToday + 1,
    updatedAtIso: new Date().toISOString(),
  };
  writeQuotaStore(next);

  return {
    allowed: true,
    status: {
      ok: true,
      dateKey: next.dateKey,
      dailyLimit,
      usedToday: next.usedToday,
      remainingToday: Math.max(0, dailyLimit - next.usedToday),
      minuteWindowMax: RATE_MAX_REQUESTS,
      wolframConfigured: Boolean((process.env.WOLFRAM_APP_ID ?? '').trim()),
    },
  };
}
