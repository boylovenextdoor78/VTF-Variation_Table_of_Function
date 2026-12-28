import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FlaskConical,
  Globe,
  Heart,
  ListFilter,
  Loader2,
  Play,
  Search,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibleMenu } from './components/AccessibleMenu';
import { DonateQrModal } from './components/DonateQrModal';
import { FooterDonateButton } from './components/DonateZaloBlock';
import { MathTex } from './components/MathTex';
import { QuotaNoticeOverlay } from './components/QuotaNoticeOverlay';
import { VariationTableViewport } from './components/VariationTableViewport';
import { SvgThemeMode, TableDomainDisplayMode } from './engine/m13_svg_renderer';
import { exportSvgFile, generateTechnicalTxtReport } from './engine/m15_export_and_tests';
import { parseBoundExpression } from './engine/m1_parser';
import { analyzeFunctionVTFs } from './engine/m7_to_m12_analysis';
import { MathematicalDataModel, PrecisionLevel, StudyRangeConfig, ValidationStatusCode } from './engine/types';

const LazySymbolicLegendInspector = lazy(() =>
  import('./components/SymbolicLegendInspector').then((m) => ({ default: m.SymbolicLegendInspector }))
);
const LazyTechSpecDrawer = lazy(() =>
  import('./components/TechSpecDrawer').then((m) => ({ default: m.TechSpecDrawer }))
);
const LazyVerificationSuiteModal = lazy(() =>
  import('./components/VerificationSuiteModal').then((m) => ({ default: m.VerificationSuiteModal }))
);
import type { VtfsWorkerResponse } from './engine/vtfs.worker';
import { reconcileWithWolframData, WolframVerifyPayload } from './engine/wolfram_reconciler';
import {
  detectBrowserLocale,
  getBracketGlyph,
  LanguagePreference,
  loadStoredLanguagePreference,
  ResolvedLocale,
  saveLanguagePreference,
} from './i18n';

interface PresetItem {
  label: string;
  formula: string;
  range: StudyRangeConfig;
  note: string;
}

const DEFAULT_RANGE_REAL: StudyRangeConfig = {
  mode: 'auto_real',
  aText: '-5',
  bText: '5',
  aInclusive: true,
  bInclusive: true,
};

function getPresets(locale: ResolvedLocale): PresetItem[] {
  if (locale === 'en') {
    return [
      {
        label: 'Example A · Rational (VA & Curvilinear)',
        formula: '(6x^3 - 9x - 3)/(x - 1)',
        range: DEFAULT_RANGE_REAL,
        note: 'Vertical asymptote x = 1, parabolic asymptote, 25+ digit critical root',
      },
      {
        label: 'Example B · Quartic Polynomial',
        formula: '(1/4)x^4 - (7/2)x^2 + 6x - 2',
        range: DEFAULT_RANGE_REAL,
        note: 'Exact roots −3, 1, 2 and extrema −125/4, 3/4, 0',
      },
      {
        label: 'Irreducible Cubic (No Cardano)',
        formula: 'x^4/4 - x^2/2 - x',
        range: DEFAULT_RANGE_REAL,
        note: 'f′(x) = x³ − x − 1 solved via Sturm + Brent/Newton (25–200 digits)',
      },
      {
        label: 'Periodic Trig · 2sin(x) + 3cos(x)',
        formula: '2sin(x) + 3cos(x)',
        range: DEFAULT_RANGE_REAL,
        note: 'Period T = 2π & exact parametric family arctan(2/3) + kπ, k ∈ ℤ',
      },
      {
        label: 'Infinite Extrema Guard · sin(x²)',
        formula: 'sin(x^2)',
        range: DEFAULT_RANGE_REAL,
        note: 'Detects non-periodic infinite extrema and blocks invalid table rendering',
      },
      {
        label: 'Absolute Value · |x² − 4|',
        formula: '|x^2 - 4|',
        range: DEFAULT_RANGE_REAL,
        note: 'Non-differentiable cusps at ±2 and local maximum at x = 0',
      },
      {
        label: 'Composite · √|x² − 4| + ln(x + 3)',
        formula: 'sqrt(|x^2 - 4|) + ln(x + 3)',
        range: DEFAULT_RANGE_REAL,
        note: 'Multi-layer domain x > −3 (]−3, +∞[) & cusps ±2',
      },
      {
        label: 'Quadratic Surds · x³ − 3x² + x + 1',
        formula: 'x^3 - 3x^2 + x + 1',
        range: DEFAULT_RANGE_REAL,
        note: 'f′(x) = 3x² − 6x + 1 yields exact normalized roots (3 ± √6)/3',
      },
      {
        label: 'Disjoint Radical · √(x² − 1)',
        formula: 'sqrt(x^2 - 1)',
        range: DEFAULT_RANGE_REAL,
        note: 'Splits into ]−∞, −1] & [1, +∞[ tables or hatches ]−1, 1[',
      },
      {
        label: 'Closed Interval [−1, 1] · √(1 − x²)',
        formula: 'sqrt(1 - x^2)',
        range: { mode: 'bounded', aText: '-1', bText: '1', aInclusive: true, bInclusive: true },
        note: 'Upper semicircle: exact endpoints f(±1) = 0, local max f(0) = 1',
      },
      {
        label: 'Rational Power · (x² − 1)^(1/3)',
        formula: '(x^2 - 1)^(1/3)',
        range: DEFAULT_RANGE_REAL,
        note: 'Defined on ℝ with vertical tangents (||) at ±1 & local min at x = 0',
      },
      {
        label: 'Removable Hole · (x² − 1)/(x − 1)',
        formula: '(x^2 - 1)/(x - 1)',
        range: DEFAULT_RANGE_REAL,
        note: 'Preserves x ≠ 1 restriction even when numerator cancels denominator',
      },
    ];
  }

  return [
    {
      label: 'Ví dụ A · Phân thức TCĐ & TCC',
      formula: '(6x^3 - 9x - 3)/(x - 1)',
      range: DEFAULT_RANGE_REAL,
      note: 'Tiệm cận đứng x=1, tiệm cận cong đa thức, nghiệm 25+ chữ số',
    },
    {
      label: 'Ví dụ B · Đa thức bậc 4',
      formula: '(1/4)x^4 - (7/2)x^2 + 6x - 2',
      range: DEFAULT_RANGE_REAL,
      note: 'Nghiệm chính xác −3, 1, 2 và cực trị −125/4, 3/4, 0',
    },
    {
      label: 'Bậc 3 bất khả quy (không Cardano)',
      formula: 'x^4/4 - x^2/2 - x',
      range: DEFAULT_RANGE_REAL,
      note: 'f′(x) = x³ − x − 1 giải bằng Sturm + Brent/Newton 25–200 chữ số',
    },
    {
      label: 'Lượng giác tuần hoàn · 2sin(x)+3cos(x)',
      formula: '2sin(x) + 3cos(x)',
      range: DEFAULT_RANGE_REAL,
      note: 'Dò chu kỳ 2π & họ nghiệm arctan(2/3) + kπ',
    },
    {
      label: 'Chặn cực trị vô hạn · sin(x²)',
      formula: 'sin(x^2)',
      range: DEFAULT_RANGE_REAL,
      note: 'Phát hiện vô số cực trị không tuần hoàn, từ chối vẽ bảng vô nghĩa',
    },
    {
      label: 'Trị tuyệt đối · |x² − 4|',
      formula: '|x^2 - 4|',
      range: DEFAULT_RANGE_REAL,
      note: 'Điểm không khả vi tại ±2 và cực đại địa phương tại 0',
    },
    {
      label: 'Hợp thành · √|x²−4| + ln(x+3)',
      formula: 'sqrt(|x^2 - 4|) + ln(x + 3)',
      range: DEFAULT_RANGE_REAL,
      note: 'Phân tích miền đa tầng x > −3 & các điểm gãy ±2',
    },
    {
      label: 'Nghiệm căn thức · x³ − 3x² + x + 1',
      formula: 'x^3 - 3x^2 + x + 1',
      range: DEFAULT_RANGE_REAL,
      note: 'f′(x)=3x²−6x+1 cho nghiệm chuẩn hóa (3 ± √6)/3',
    },
    {
      label: 'Căn gián đoạn · √(x² − 1)',
      formula: 'sqrt(x^2 - 1)',
      range: DEFAULT_RANGE_REAL,
      note: 'Tách 2 bảng riêng cho x ≤ −1, x ≥ 1 hoặc gạch chéo xanh khoảng (−1, 1)',
    },
    {
      label: 'Miền đóng [−1, 1] · √(1 − x²)',
      formula: 'sqrt(1 - x^2)',
      range: { mode: 'bounded', aText: '-1', bText: '1', aInclusive: true, bInclusive: true },
      note: 'Nửa đường tròn: f(±1)=0, cực đại f(0)=1, đạo hàm tại biên',
    },
    {
      label: 'Lũy thừa hữu tỉ · (x² − 1)^(1/3)',
      formula: '(x^2 - 1)^(1/3)',
      range: DEFAULT_RANGE_REAL,
      note: 'Xác định trên ℝ với 2 điểm gãy f′ không xác định tại ±1 & cực tiểu x=0',
    },
    {
      label: 'Gián đoạn khử được · (x²−1)/(x−1)',
      formula: '(x^2 - 1)/(x - 1)',
      range: DEFAULT_RANGE_REAL,
      note: 'Bảo toàn điều kiện x ≠ 1 dù biểu thức rút gọn được',
    },
  ];
}

export default function App() {
  const [langPref, setLangPref] = useState<LanguagePreference>(() => loadStoredLanguagePreference());
  const [browserLocale, setBrowserLocale] = useState<ResolvedLocale>(() => detectBrowserLocale());

  useEffect(() => {
    const onLanguageChange = () => {
      setBrowserLocale(detectBrowserLocale());
    };
    window.addEventListener('languagechange', onLanguageChange);
    return () => window.removeEventListener('languagechange', onLanguageChange);
  }, []);

  const resolvedLocale: ResolvedLocale = langPref === 'auto' ? browserLocale : langPref;
  const isEn = resolvedLocale === 'en';

  useEffect(() => {
    saveLanguagePreference(langPref);
  }, [langPref]);

  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
  }, [resolvedLocale]);

  const formulaInputRef = useRef<HTMLInputElement | null>(null);
  const [formulaInput, setFormulaInput] = useState<string>('(6x^3 - 9x - 3)/(x - 1)');
  const [studyRange, setStudyRange] = useState<StudyRangeConfig>(DEFAULT_RANGE_REAL);
  const [precision, setPrecision] = useState<PrecisionLevel>(25);
  const [svgTheme, setSvgTheme] = useState<SvgThemeMode>('dark');
  const [domainMode, setDomainMode] = useState<TableDomainDisplayMode>('split');

  // Committed analysis parameters (re-run on submit or preset click)
  const [committedFormula, setCommittedFormula] = useState<string>('(6x^3 - 9x - 3)/(x - 1)');
  const [committedRange, setCommittedRange] = useState<StudyRangeConfig>(DEFAULT_RANGE_REAL);
  const [committedPrecision, setCommittedPrecision] = useState<PrecisionLevel>(25);
  const [analysisNonce, setAnalysisNonce] = useState<number>(0);

  // Part 2: Server quota, notice & freeze state
  const [remainingToday, setRemainingToday] = useState<number | null>(null);
  const [quotaNoticeOpen, setQuotaNoticeOpen] = useState(false);
  const [uiFrozen, setUiFrozen] = useState(false);
  const [quotaWarningNote, setQuotaWarningNote] = useState<string | null>(null);

  useEffect(() => {
    const w = window as unknown as { __VTFS_SIGNAL_READY__?: () => void };
    w.__VTFS_SIGNAL_READY__?.();
  }, []);

  const fetchServerQuotaStatus = useCallback(async () => {
    setUiFrozen(false);
    setQuotaWarningNote(null);
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { remainingToday?: number };
      if (typeof data.remainingToday === 'number') {
        setRemainingToday(data.remainingToday);
        if (data.remainingToday <= 2) {
          setQuotaNoticeOpen(true);
        } else {
          setQuotaNoticeOpen(false);
        }
      }
    } catch {
      // Network loss must never count as quota exhausted
    }
  }, []);

  useEffect(() => {
    void fetchServerQuotaStatus();
  }, [fetchServerQuotaStatus]);

  const boundsValidation = useMemo(() => {
    if (studyRange.mode === 'auto_real') {
      return { valid: true, error: null as string | null };
    }
    const needA = studyRange.mode === 'bounded' || studyRange.mode === 'right_unbounded';
    const needB = studyRange.mode === 'bounded' || studyRange.mode === 'left_unbounded';

    let aVal: number | undefined;
    let bVal: number | undefined;

    if (needA) {
      if (!studyRange.aText.trim()) {
        return { valid: false, error: isEn ? 'Lower bound a cannot be empty.' : 'Cận trái a không được để trống.' };
      }
      const pA = parseBoundExpression(studyRange.aText, resolvedLocale);
      if (!pA.ok || pA.value === undefined || !Number.isFinite(pA.value)) {
        return {
          valid: false,
          error:
            pA.error ??
            (isEn ? 'Lower bound a must evaluate to a finite constant.' : 'Cận trái a phải là hằng số hữu hạn hợp lệ.'),
        };
      }
      aVal = pA.value;
    }

    if (needB) {
      if (!studyRange.bText.trim()) {
        return { valid: false, error: isEn ? 'Upper bound b cannot be empty.' : 'Cận phải b không được để trống.' };
      }
      const pB = parseBoundExpression(studyRange.bText, resolvedLocale);
      if (!pB.ok || pB.value === undefined || !Number.isFinite(pB.value)) {
        return {
          valid: false,
          error:
            pB.error ??
            (isEn ? 'Upper bound b must evaluate to a finite constant.' : 'Cận phải b phải là hằng số hữu hạn hợp lệ.'),
        };
      }
      bVal = pB.value;
    }

    if (studyRange.mode === 'bounded' && aVal !== undefined && bVal !== undefined) {
      if (aVal > bVal + 1e-12) {
        return {
          valid: false,
          error: isEn
            ? 'Left bound a cannot be greater than right bound b (a > b).'
            : 'Cận trái a không được lớn hơn cận phải b (a > b).',
        };
      }
      if (Math.abs(aVal - bVal) <= 1e-12 && (!studyRange.aInclusive || !studyRange.bInclusive)) {
        return {
          valid: false,
          error: isEn
            ? 'When a = b, both endpoints must be closed [a, a] (open endpoint yields ∅).'
            : 'Khi a = b, cả hai đầu mút phải đóng [a; a] (có đầu mở sẽ thành tập rỗng).',
        };
      }
    }

    return { valid: true, error: null as string | null };
  }, [
    studyRange.mode,
    studyRange.aText,
    studyRange.bText,
    studyRange.aInclusive,
    studyRange.bInclusive,
    isEn,
    resolvedLocale,
  ]);

  const [isTestSuiteOpen, setIsTestSuiteOpen] = useState(false);
  const [isSpecOpen, setIsSpecOpen] = useState(false);
  const [isDraftExportConfirmOpen, setIsDraftExportConfirmOpen] = useState(false);
  const [isDonateOpen, setIsDonateOpen] = useState(false);
  const [isOptionsOpen, setIsOptionsOpen] = useState(false);
  const [presetSearch, setPresetSearch] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const analysisKey = `${committedFormula}::${committedRange.mode}:${committedRange.aText}:${committedRange.bText}:${committedRange.aInclusive}:${committedRange.bInclusive}::${committedPrecision}`;

  const [baseModel, setBaseModel] = useState<MathematicalDataModel>(() =>
    analyzeFunctionVTFs('(6x^3 - 9x - 3)/(x - 1)', DEFAULT_RANGE_REAL, 25, resolvedLocale)
  );
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const analysisWorkerRef = useRef<Worker | null>(null);
  const analysisTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const analysisJobIdRef = useRef(0);
  const initialMountRef = useRef(true);

  const buildInterruptedModel = useCallback(
    (kind: 'timeout' | 'cancelled', detailMsg?: string): MathematicalDataModel => {
      const msg =
        kind === 'timeout'
          ? isEn
            ? 'Analysis exceeded the 10-second worker budget. Try a bounded interval or lower precision.'
            : 'Quá trình phân tích vượt quá 10 giây. Hãy thu hẹp khoảng xét hoặc giảm số chữ số.'
          : isEn
            ? 'Analysis was cancelled by user.'
            : 'Phân tích đã bị hủy bởi người dùng.';
      const status: ValidationStatusCode = kind === 'timeout' ? 'NUMERICAL_PRECISION_LIMIT' : 'ANALYSIS_INCOMPLETE';
      return {
        locale: resolvedLocale,
        originalInput: committedFormula,
        normalizedInput: committedFormula,
        ast: null,
        rawFormula: `f(x) = ${committedFormula}`,
        unicodeFormula: `f(x) = ${committedFormula}`,
        latexFormula: `f(x) = ${committedFormula}`,
        supported: false,
        status,
        statusSummary: msg,
        precision: committedPrecision,
        studyRange: committedRange,
        effectiveRangeLabel: '—',
        naturalDomainDescription: {
          raw: '—',
          unicode: '—',
          latex: '—',
          intervals: [],
          excludedPoints: [],
          isEmpty: true,
          isDiscretePointsOnly: false,
        },
        effectiveDomainIntervals: [],
        periodicity: {
          isPeriodic: false,
          hasInfiniteNonPeriodicExtrema: false,
          reason: msg,
        },
        derivative: { ast: null, raw: '—', unicode: '—', latex: '—', nonDiffConditions: [] },
        criticalPoints: [],
        intervals: [],
        asymptotes: [],
        parametricFamilies: [],
        diagnostics: detailMsg ? [msg, detailMsg] : [msg],
        warnings: [msg],
        steps: [],
        canRenderVariationTable: false,
        isDraftTable: false,
        renderBlockReason: { vi: msg, en: msg, detail: detailMsg ?? msg },
        validationSummary: {
          intervalArithmeticCertified: false,
          allRootsIsolated: false,
          notes: [msg],
        },
      };
    },
    [committedFormula, committedPrecision, committedRange, isEn, resolvedLocale]
  );

  const cancelRunningAnalysis = useCallback(
    (applyCancelledModel = true) => {
      if (analysisTimerRef.current !== null) {
        clearTimeout(analysisTimerRef.current);
        analysisTimerRef.current = null;
      }
      if (analysisWorkerRef.current) {
        analysisWorkerRef.current.terminate();
        analysisWorkerRef.current = null;
      }
      analysisJobIdRef.current += 1;
      setIsAnalyzing(false);
      if (applyCancelledModel) {
        setBaseModel(buildInterruptedModel('cancelled'));
      }
    },
    [buildInterruptedModel]
  );

  useEffect(() => {
    // Skip redundant worker execution on the very first mount since initial preset was hydrated synchronously
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }

    if (typeof Worker === 'undefined') {
      setBaseModel(analyzeFunctionVTFs(committedFormula, committedRange, committedPrecision, resolvedLocale));
      return;
    }

    if (analysisTimerRef.current !== null) {
      clearTimeout(analysisTimerRef.current);
      analysisTimerRef.current = null;
    }
    if (analysisWorkerRef.current) {
      analysisWorkerRef.current.terminate();
      analysisWorkerRef.current = null;
    }

    const jobId = ++analysisJobIdRef.current;
    setIsAnalyzing(true);
    const worker = new Worker(new URL('./engine/vtfs.worker.ts', import.meta.url), { type: 'module' });
    analysisWorkerRef.current = worker;

    analysisTimerRef.current = setTimeout(() => {
      if (analysisJobIdRef.current !== jobId) return;
      worker.terminate();
      if (analysisWorkerRef.current === worker) analysisWorkerRef.current = null;
      analysisTimerRef.current = null;
      setIsAnalyzing(false);
      setBaseModel(buildInterruptedModel('timeout'));
    }, 10000);

    worker.onmessage = (ev: MessageEvent<VtfsWorkerResponse>) => {
      const msg = ev.data;
      if (!msg || msg.jobId !== jobId || analysisJobIdRef.current !== jobId) return;
      if (msg.type === 'analyze_done' || msg.type === 'analyze_error') {
        if (analysisTimerRef.current !== null) {
          clearTimeout(analysisTimerRef.current);
          analysisTimerRef.current = null;
        }
        worker.terminate();
        if (analysisWorkerRef.current === worker) analysisWorkerRef.current = null;
        setIsAnalyzing(false);
        if (msg.type === 'analyze_done') {
          setBaseModel(msg.model);
        } else {
          setBaseModel(buildInterruptedModel('timeout', msg.error));
        }
      }
    };

    worker.onerror = (err) => {
      if (analysisJobIdRef.current !== jobId) return;
      if (analysisTimerRef.current !== null) {
        clearTimeout(analysisTimerRef.current);
        analysisTimerRef.current = null;
      }
      worker.terminate();
      if (analysisWorkerRef.current === worker) analysisWorkerRef.current = null;
      setIsAnalyzing(false);
      setBaseModel(buildInterruptedModel('timeout', err.message));
    };

    worker.postMessage({
      type: 'analyze',
      jobId,
      formula: committedFormula,
      range: committedRange,
      precision: committedPrecision,
      locale: resolvedLocale,
    });

    return () => {
      if (analysisTimerRef.current !== null) {
        clearTimeout(analysisTimerRef.current);
        analysisTimerRef.current = null;
      }
      if (analysisWorkerRef.current === worker) {
        worker.terminate();
        analysisWorkerRef.current = null;
      }
    };
  }, [committedFormula, committedRange, committedPrecision, resolvedLocale, analysisNonce, buildInterruptedModel]);

  const [wolframCache, setWolframCache] = useState<{ key: string; payload: WolframVerifyPayload } | null>(null);

  useEffect(() => {
    if (isAnalyzing || !baseModel.supported || !baseModel.ast) return;
    if (wolframCache && wolframCache.key === analysisKey) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/wolfram/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            formula: baseModel.normalizedInput || baseModel.originalInput,
            rangeMode: baseModel.studyRange.mode,
            aText: baseModel.studyRange.aText,
            bText: baseModel.studyRange.bText,
            isPeriodic: baseModel.periodicity.isPeriodic,
            periodRaw: baseModel.periodicity.periodExact?.raw,
          }),
        });
        if (!res.ok) {
          setWolframCache({ key: analysisKey, payload: { ok: false, configured: true } });
          return;
        }
        const payload = (await res.json()) as WolframVerifyPayload;
        setWolframCache({ key: analysisKey, payload });
      } catch {
        if (!ctrl.signal.aborted) {
          setWolframCache({ key: analysisKey, payload: { ok: false, configured: true } });
        }
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [analysisKey, baseModel, isAnalyzing, wolframCache]);

  const model: MathematicalDataModel = useMemo(() => {
    if (wolframCache && wolframCache.key === analysisKey) {
      return reconcileWithWolframData(baseModel, wolframCache.payload);
    }
    return baseModel;
  }, [baseModel, wolframCache, analysisKey]);

  const presets = useMemo(() => getPresets(resolvedLocale), [resolvedLocale]);

  const consumeTurnAndRun = useCallback(
    async (action: () => void) => {
      if (uiFrozen) return;
      setQuotaWarningNote(null);

      try {
        const res = await fetch('/api/quota/consume', { method: 'POST', cache: 'no-store' });
        const data = (await res.json().catch(() => ({}))) as {
          remainingToday?: number;
          scope?: 'minute' | 'daily';
          retryAfterSec?: number;
        };

        if (res.status === 429) {
          if (data.scope === 'minute') {
            setQuotaWarningNote(
              isEn
                ? `Rate limit per minute reached (${data.retryAfterSec ?? 10}s). Please wait a moment and try again.`
                : `Đã chạm giới hạn lượt mỗi phút (RESOURCE_EXHAUSTED). Vui lòng đợi ${data.retryAfterSec ?? 10}s rồi thử lại.`
            );
            return;
          }
          setRemainingToday(0);
          setQuotaNoticeOpen(true);
          return;
        }

        if (typeof data.remainingToday === 'number') {
          setRemainingToday(data.remainingToday);
          if (data.remainingToday <= 2) {
            setQuotaNoticeOpen(true);
          }
        }
        action();
      } catch {
        setQuotaWarningNote(
          isEn
            ? 'Network unavailable while checking daily quota — running local calculation without deducting turns.'
            : 'Mất kết nối máy chủ kiểm tra lượt — không tính là hết lượt ngày, tiếp tục chạy phân tích cục bộ.'
        );
        action();
      }
    },
    [uiFrozen, isEn]
  );

  const handleAnalyze = useCallback(() => {
    if (!boundsValidation.valid) return;
    void consumeTurnAndRun(() => {
      setCommittedFormula(formulaInput);
      setCommittedRange({ ...studyRange });
      setCommittedPrecision(precision);
      setAnalysisNonce((n) => n + 1);
    });
  }, [boundsValidation.valid, consumeTurnAndRun, formulaInput, studyRange, precision]);

  const handleSelectPreset = (p: PresetItem) => {
    void consumeTurnAndRun(() => {
      setFormulaInput(p.formula);
      setStudyRange({ ...p.range });
      setCommittedFormula(p.formula);
      setCommittedRange({ ...p.range });
      setCommittedPrecision(precision);
      setAnalysisNonce((n) => n + 1);
    });
  };

  const handleQuickSwitchBounded = () => {
    const bounded: StudyRangeConfig = {
      mode: 'bounded',
      aText: '0',
      bText: '3',
      aInclusive: true,
      bInclusive: true,
    };
    void consumeTurnAndRun(() => {
      setStudyRange(bounded);
      setCommittedRange(bounded);
      setAnalysisNonce((n) => n + 1);
    });
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const insertToken = (tok: string) => {
    const el = formulaInputRef.current;
    const start = el?.selectionStart ?? formulaInput.length;
    const end = el?.selectionEnd ?? formulaInput.length;
    const selected = formulaInput.slice(start, end);

    let nextValue: string;
    let nextCursorPos: number;

    if (tok.endsWith('()') && selected.length > 0) {
      const fnHead = tok.slice(0, -2);
      const wrapped = `${fnHead}(${selected})`;
      nextValue = `${formulaInput.slice(0, start)}${wrapped}${formulaInput.slice(end)}`;
      nextCursorPos = start + wrapped.length;
    } else {
      nextValue = `${formulaInput.slice(0, start)}${tok}${formulaInput.slice(end)}`;
      nextCursorPos = tok.endsWith('()') ? start + tok.length - 1 : start + tok.length;
    }

    setFormulaInput(nextValue);
    requestAnimationFrame(() => {
      const target = formulaInputRef.current;
      if (target) {
        target.focus();
        target.setSelectionRange(nextCursorPos, nextCursorPos);
      }
    });
  };

  const statusToneMap: Record<ValidationStatusCode, { color: string; label: string }> = {
    SUCCESS: {
      color: 'text-emerald-400',
      label: isEn
        ? '● Verified · Independent symbolic & interval check passed'
        : '● Thành công · Đã kiểm chứng độc lập',
    },
    SUCCESS_APPROXIMATE: {
      color: 'text-cyan-300',
      label: isEn
        ? '● Certified Numerical · High-precision roots & certified monotonicity'
        : '● Hoàn tất · Nghiệm số chứng nhận độ chính xác cao & dấu đã kiểm chứng',
    },
    PARTIALLY_VERIFIED: {
      color: 'text-amber-300',
      label: isEn
        ? '▲ Draft · Partially verified (some limits or cross-checks unresolved)'
        : '▲ Bản nháp · Kiểm chứng một phần (cận hoặc đối chiếu chưa đồng nhất)',
    },
    ANALYSIS_INCOMPLETE: {
      color: 'text-amber-300',
      label: isEn
        ? '▲ Draft · Domain or unbounded analysis incomplete'
        : '▲ Bản nháp · Phân tích miền hoặc vô hạn chưa hoàn tất',
    },
    ROOT_ISOLATION_FAILED: {
      color: 'text-amber-300',
      label: isEn
        ? '▲ Draft · Could not isolate all derivative roots'
        : '▲ Bản nháp · Chưa cô lập được toàn bộ nghiệm đạo hàm',
    },
    SIGN_UNCERTAIN: {
      color: 'text-amber-300',
      label: isEn
        ? '▲ Draft · Derivative sign uncertified on some intervals'
        : '▲ Bản nháp · Có khoảng chưa chứng nhận được dấu đạo hàm',
    },
    NUMERICAL_PRECISION_LIMIT: {
      color: 'text-amber-300',
      label: isEn
        ? '▲ Limit · Numerical range or precision threshold exceeded'
        : '▲ Giới hạn · Vượt ngưỡng số học hoặc độ chính xác',
    },
    INFINITE_CRITICAL_POINTS: {
      color: 'text-amber-300',
      label: isEn
        ? '▲ Blocked · Non-periodic infinite critical points'
        : '▲ Đã chặn · Vô số điểm cực trị không tuần hoàn',
    },
    INVALID_EXPRESSION: {
      color: 'text-rose-400',
      label: isEn ? '✖ Invalid Expression Syntax' : '✖ Lỗi cú pháp biểu thức',
    },
    UNSUPPORTED_FUNCTION: {
      color: 'text-rose-400',
      label: isEn ? '✖ Unsupported Function' : '✖ Hàm chưa được hỗ trợ',
    },
    MULTIVARIABLE_NOT_SUPPORTED: {
      color: 'text-rose-400',
      label: isEn ? '✖ Single Variable x Only' : '✖ Chỉ hỗ trợ hàm 1 biến x',
    },
    DOMAIN_ERROR: {
      color: 'text-rose-400',
      label: isEn ? '✖ Empty or Undefined Domain' : '✖ Miền xác định rỗng / không xác định',
    },
    SVG_RENDER_ERROR: {
      color: 'text-rose-400',
      label: isEn ? '✖ SVG Rendering Error' : '✖ Lỗi kết xuất đồ họa SVG',
    },
  };
  const statusTone = statusToneMap[model.status];

  const studyRangeOptions: Array<{
    key: string;
    mode: StudyRangeConfig['mode'];
    aIncl: boolean;
    bIncl: boolean;
    label: string;
  }> = isEn
    ? [
        { key: 'R', mode: 'auto_real', aIncl: false, bIncl: false, label: 'ℝ' },
        { key: 'cc', mode: 'bounded', aIncl: true, bIncl: true, label: '[a, b]' },
        { key: 'oo', mode: 'bounded', aIncl: false, bIncl: false, label: ']a, b[' },
        { key: 'oc', mode: 'bounded', aIncl: false, bIncl: true, label: ']a, b]' },
        { key: 'co', mode: 'bounded', aIncl: true, bIncl: false, label: '[a, b[' },
        { key: 'ic', mode: 'left_unbounded', aIncl: false, bIncl: true, label: ']−∞, b]' },
        { key: 'io', mode: 'left_unbounded', aIncl: false, bIncl: false, label: ']−∞, b[' },
        { key: 'ci', mode: 'right_unbounded', aIncl: true, bIncl: false, label: '[a, +∞[' },
        { key: 'oi', mode: 'right_unbounded', aIncl: false, bIncl: false, label: ']a, +∞[' },
      ]
    : [
        { key: 'R', mode: 'auto_real', aIncl: false, bIncl: false, label: 'ℝ' },
        { key: 'cc', mode: 'bounded', aIncl: true, bIncl: true, label: '[a; b]' },
        { key: 'oo', mode: 'bounded', aIncl: false, bIncl: false, label: '(a; b)' },
        { key: 'oc', mode: 'bounded', aIncl: false, bIncl: true, label: '(a; b]' },
        { key: 'co', mode: 'bounded', aIncl: true, bIncl: false, label: '[a; b)' },
        { key: 'ic', mode: 'left_unbounded', aIncl: false, bIncl: true, label: '(−∞; b]' },
        { key: 'io', mode: 'left_unbounded', aIncl: false, bIncl: false, label: '(−∞; b)' },
        { key: 'ci', mode: 'right_unbounded', aIncl: true, bIncl: false, label: '[a; +∞)' },
        { key: 'oi', mode: 'right_unbounded', aIncl: false, bIncl: false, label: '(a; +∞)' },
      ];

  const isRangeOptionSelected = (opt: (typeof studyRangeOptions)[number]): boolean => {
    if (studyRange.mode !== opt.mode) return false;
    if (opt.mode === 'auto_real') return true;
    if (opt.mode === 'bounded') {
      return studyRange.aInclusive === opt.aIncl && studyRange.bInclusive === opt.bIncl;
    }
    if (opt.mode === 'left_unbounded') return studyRange.bInclusive === opt.bIncl;
    return studyRange.aInclusive === opt.aIncl;
  };

  const liveStudyPreview = useMemo(() => {
    if (studyRange.mode === 'auto_real') {
      return isEn ? 'ℝ = ]−∞, +∞[' : 'ℝ = (−∞; +∞)';
    }
    const sep = isEn ? ', ' : '; ';
    const lB =
      studyRange.mode === 'left_unbounded'
        ? isEn
          ? ']'
          : '('
        : getBracketGlyph('left', studyRange.aInclusive, resolvedLocale);
    const rB =
      studyRange.mode === 'right_unbounded'
        ? isEn
          ? '['
          : ')'
        : getBracketGlyph('right', studyRange.bInclusive, resolvedLocale);
    const aPart = studyRange.mode === 'left_unbounded' ? '−∞' : studyRange.aText.trim() || 'a';
    const bPart = studyRange.mode === 'right_unbounded' ? '+∞' : studyRange.bText.trim() || 'b';
    return `${lB}${aPart}${sep}${bPart}${rB}`;
  }, [studyRange, isEn, resolvedLocale]);

  const filteredPresets = useMemo(() => {
    const q = presetSearch.trim().toLowerCase();
    if (!q) return presets;
    return presets.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        p.formula.toLowerCase().includes(q) ||
        p.note.toLowerCase().includes(q)
    );
  }, [presets, presetSearch]);

  const selectedRangeOptionKey =
    studyRangeOptions.find((opt) => isRangeOptionSelected(opt))?.key ?? 'R';

  const handleSelectRangeKey = (key: string) => {
    const opt = studyRangeOptions.find((item) => item.key === key);
    if (!opt) return;
    setStudyRange((prev) => ({
      ...prev,
      mode: opt.mode,
      aInclusive: opt.mode === 'left_unbounded' ? false : opt.aIncl,
      bInclusive: opt.mode === 'right_unbounded' ? false : opt.bIncl,
    }));
  };

  const copyItems = [
    { key: 'raw', label: 'Raw Text', getText: () => model.rawFormula },
    { key: 'uni', label: 'Unicode', getText: () => model.unicodeFormula },
    { key: 'deriv', label: isEn ? 'Derivative' : 'Đạo hàm', getText: () => model.derivative.raw },
    {
      key: 'dom',
      label: isEn ? 'Domain' : 'Miền xác định',
      getText: () => model.effectiveDomainDescription?.unicode ?? model.naturalDomainDescription.unicode,
    },
    ...(model.functionRangeDescription
      ? [
          {
            key: 'range',
            label: isEn ? 'Range' : 'Tập giá trị',
            getText: () => model.functionRangeDescription!.unicode,
          },
        ]
      : []),
    {
      key: 'full',
      label: isEn ? 'Full Report (TXT)' : 'Full Analysis (TXT)',
      getText: () => generateTechnicalTxtReport(model, resolvedLocale),
    },
  ];

  return (
    <div className="min-h-screen overflow-x-clip bg-[#070b14] text-slate-100 flex flex-col">
      {/* Minimal Academic Top Bar */}
      <header className="border-b border-slate-800 bg-[#070b14] px-4 sm:px-6">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 py-3">
          <a
            href="#workspace"
            className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            VTFs
            <span className="hidden lg:inline font-normal text-slate-400">
              {' '}
              — Variation Table of Functions
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-300">
            <button
              type="button"
              onClick={() => setIsTestSuiteOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <FlaskConical className="h-4 w-4 text-slate-400" aria-hidden="true" />
              {isEn ? '8-Group Tests' : 'Kiểm thử 8 nhóm'}
            </button>
            <button
              type="button"
              onClick={() => setIsSpecOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <BookOpen className="h-4 w-4 text-slate-400" aria-hidden="true" />
              {isEn ? 'Technical Spec' : 'Quy trình kỹ thuật'}
            </button>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-950 px-2">
              <Globe className="h-3.5 w-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
              <label htmlFor="vtfs-lang-select" className="sr-only">
                {isEn ? 'Language and mathematical notation' : 'Chọn ngôn ngữ và quy cách toán'}
              </label>
              <select
                id="vtfs-lang-select"
                value={langPref}
                onChange={(e) => setLangPref(e.target.value as LanguagePreference)}
                className="min-h-[44px] sm:min-h-[36px] bg-transparent pr-1 text-xs font-medium text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="auto" className="bg-[#0b1120] text-slate-100">
                  Auto ({browserLocale.toUpperCase()})
                </option>
                <option value="vi" className="bg-[#0b1120] text-slate-100">
                  Tiếng Việt
                </option>
                <option value="en" className="bg-[#0b1120] text-slate-100">
                  English (EU)
                </option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setIsDonateOpen(true)}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/20 hover:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
            >
              <Heart className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              <span>{isEn ? 'Support' : 'Ủng hộ dự án'}</span>
            </button>
          </div>
        </div>

        {/* Mobile compact utility strip */}
        <div className="mx-auto flex max-w-[1280px] gap-2 border-t border-slate-800/70 py-2 md:hidden">
          <button
            type="button"
            onClick={() => setIsTestSuiteOpen(true)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-800 bg-slate-950 px-2 text-xs font-medium text-slate-200"
          >
            <FlaskConical className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
            {isEn ? '8-Group Tests' : 'Kiểm thử 8 nhóm'}
          </button>
          <button
            type="button"
            onClick={() => setIsSpecOpen(true)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-800 bg-slate-950 px-2 text-xs font-medium text-slate-200"
          >
            <BookOpen className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
            {isEn ? 'Technical Spec' : 'Quy trình kỹ thuật'}
          </button>
        </div>
      </header>

      {/* Main Single-Column Academic Workspace */}
      <main id="workspace" className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-5 sm:px-6 sm:py-7 space-y-6">
        {quotaWarningNote && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <span>{quotaWarningNote}</span>
            <button
              type="button"
              onClick={() => setQuotaWarningNote(null)}
              className="min-h-[44px] sm:min-h-[30px] rounded border border-amber-500/40 px-3 py-1 text-xs hover:bg-amber-500/20 whitespace-nowrap"
            >
              {isEn ? 'Dismiss' : 'Đóng'}
            </button>
          </div>
        )}

        {/* 1. Primary Input Band */}
        <section className="space-y-3 border-b border-slate-800 pb-5">
          <div className="flex flex-col gap-2.5 md:flex-row md:items-stretch">
            <div className="flex flex-1 min-w-0 items-center rounded-md border border-slate-700 bg-slate-950 focus-within:border-cyan-400 transition-colors">
              <label
                htmlFor="vtfs-formula-input"
                className="pl-3.5 pr-2 font-mono text-sm font-medium text-slate-400 select-none whitespace-nowrap shrink-0"
              >
                f(x) =
              </label>
              <input
                ref={formulaInputRef}
                id="vtfs-formula-input"
                type="text"
                value={formulaInput}
                onChange={(e) => setFormulaInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAnalyze();
                }}
                placeholder={isEn ? 'e.g. (6x^3 - 9x - 3)/(x - 1)' : 'Ví dụ: (6x^3 - 9x - 3)/(x - 1)'}
                className="min-h-[48px] w-full min-w-0 bg-transparent pr-3.5 font-mono text-sm sm:text-base text-white placeholder:text-slate-500 focus:outline-none"
                spellCheck={false}
                autoComplete="off"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!boundsValidation.valid}
                onClick={handleAnalyze}
                className="inline-flex min-h-[48px] flex-1 md:flex-initial items-center justify-center gap-2 rounded-md bg-cyan-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-cyan-400 whitespace-nowrap"
              >
                {isAnalyzing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4" aria-hidden="true" />
                )}
                {isAnalyzing
                  ? isEn
                    ? 'Analyzing…'
                    : 'Đang phân tích…'
                  : isEn
                    ? 'Analyze'
                    : 'Phân tích'}
              </button>

              {isAnalyzing && (
                <button
                  type="button"
                  onClick={() => cancelRunningAnalysis(true)}
                  className="inline-flex min-h-[48px] items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-600/20 px-4 py-2.5 text-sm font-semibold text-amber-200 transition-colors hover:bg-amber-600/30 whitespace-nowrap"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  {isEn ? 'Cancel' : 'Hủy'}
                </button>
              )}
            </div>
          </div>

          {/* Quick Math Symbols + Collapsed Presets & Options */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-1.5" aria-label={isEn ? 'Quick symbols' : 'Chèn nhanh ký hiệu'}>
              {[
                { lbl: '√()', val: 'sqrt()' },
                { lbl: '|·|', val: 'abs()' },
                { lbl: 'x²', val: '^2' },
                { lbl: 'π', val: 'pi' },
                { lbl: 'ln()', val: 'ln()' },
                { lbl: 'sin()', val: 'sin()' },
                { lbl: 'cos()', val: 'cos()' },
                { lbl: 'tan()', val: 'tan()' },
              ].map((b) => (
                <button
                  key={b.lbl}
                  type="button"
                  onClick={() => insertToken(b.val)}
                  className="min-h-[44px] sm:min-h-[34px] min-w-[44px] sm:min-w-[38px] rounded border border-slate-800 bg-slate-950 px-2.5 font-mono text-xs text-slate-300 transition-colors hover:border-cyan-500/60 hover:text-white"
                >
                  {b.lbl}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Collapsed Presets Selector (with search & scroll) */}
              <AccessibleMenu
                align="left"
                panelClassName="w-[min(360px,calc(100vw-32px))] p-2"
                ariaLabel={isEn ? 'Reference presets' : 'Mẫu kiểm chứng chuẩn'}
                label={
                  <>
                    <ListFilter className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                    <span>{isEn ? 'Reference Cases' : 'Mẫu kiểm chứng'}</span>
                  </>
                }
              >
                {(close) => (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={presetSearch}
                        onChange={(e) => setPresetSearch(e.target.value)}
                        placeholder={isEn ? 'Search cases…' : 'Tìm kiếm mẫu…'}
                        className="min-h-[44px] sm:min-h-[36px] w-full rounded border border-slate-700 bg-slate-950 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                        aria-label={isEn ? 'Filter reference cases' : 'Lọc mẫu kiểm chứng'}
                      />
                    </div>
                    <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5 math-scroll">
                      {filteredPresets.length === 0 ? (
                        <p className="px-2 py-4 text-center text-xs text-slate-400">
                          {isEn ? 'No matching cases.' : 'Không tìm thấy mẫu phù hợp.'}
                        </p>
                      ) : (
                        filteredPresets.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              handleSelectPreset(p);
                              setPresetSearch('');
                              close();
                            }}
                            className="w-full min-h-[44px] rounded px-2.5 py-2 text-left transition-colors hover:bg-slate-800 focus:bg-slate-800 focus:outline-none"
                          >
                            <div className="text-xs font-medium text-slate-100">{p.label}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-cyan-300 truncate">
                              {p.formula}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-400">{p.note}</div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </AccessibleMenu>

              {/* Collapsed Options Toggle (Domain & Precision) */}
              <button
                type="button"
                aria-expanded={isOptionsOpen}
                aria-controls="vtfs-options-panel"
                onClick={() => setIsOptionsOpen((v) => !v)}
                className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  isOptionsOpen
                    ? 'border-cyan-500/70 bg-cyan-500/10 text-cyan-100'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/60 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                <span>{isEn ? 'Options' : 'Tùy chọn'}</span>
                <span className="font-mono text-[11px] text-slate-300 border-l border-slate-700 pl-2 max-w-[140px] truncate">
                  {liveStudyPreview} · {precision}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-400 transition-transform ${isOptionsOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Collapsible Domain & Precision Panel (CLOSED by default) */}
          {isOptionsOpen && (
            <div
              id="vtfs-options-panel"
              className="mt-2 rounded-md border border-slate-800 bg-[#0b1120] p-4 space-y-4"
            >
              <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
                {/* Study Domain Dropdown */}
                <div className="space-y-1.5">
                  <label htmlFor="vtfs-domain-select" className="block text-xs font-medium text-slate-200">
                    {isEn ? 'Study Domain & Interval' : 'Miền khảo sát & vẽ bảng'}
                  </label>
                  <select
                    id="vtfs-domain-select"
                    value={selectedRangeOptionKey}
                    onChange={(e) => handleSelectRangeKey(e.target.value)}
                    className="min-h-[44px] sm:min-h-[38px] w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none cursor-pointer"
                  >
                    {studyRangeOptions.map((opt) => (
                      <option key={opt.key} value={opt.key} className="bg-[#0b1120] text-slate-100">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Numerical Precision Dropdown */}
                <div className="space-y-1.5">
                  <label htmlFor="vtfs-precision-select" className="block text-xs font-medium text-slate-200">
                    {isEn ? 'Precision' : 'Độ chính xác'}
                  </label>
                  <select
                    id="vtfs-precision-select"
                    value={precision}
                    onChange={(e) => setPrecision(Number(e.target.value) as PrecisionLevel)}
                    className="min-h-[44px] sm:min-h-[38px] w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none cursor-pointer"
                  >
                    {([25, 50, 100, 200] as PrecisionLevel[]).map((p) => (
                      <option key={p} value={p} className="bg-[#0b1120] text-slate-100">
                        {p} {isEn ? 'digits' : 'chữ số'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {studyRange.mode !== 'auto_real' && (
                <div className="space-y-2 border-t border-slate-800/80 pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {/* Left endpoint */}
                    <div className="space-y-1">
                      <label className="block text-xs text-slate-300">
                        {studyRange.mode === 'left_unbounded'
                          ? isEn
                            ? 'Left end (fixed open)'
                            : 'Đầu trái (vô cực mở)'
                          : isEn
                            ? 'Lower bound a'
                            : 'Cận trái a'}
                      </label>
                      {studyRange.mode === 'left_unbounded' ? (
                        <div className="flex min-h-[44px] sm:min-h-[38px] items-center rounded border border-slate-800 bg-slate-950/60 font-mono text-xs text-slate-300 select-none">
                          <span className="border-r border-slate-800 px-3 py-2 text-slate-400">
                            {isEn ? ']' : '('}
                          </span>
                          <span className="px-3 py-2 text-cyan-300">−∞</span>
                        </div>
                      ) : (
                        <div className="flex items-center rounded border border-slate-700 bg-slate-950 focus-within:border-cyan-400">
                          <button
                            type="button"
                            onClick={() =>
                              setStudyRange((s) => ({ ...s, aInclusive: !s.aInclusive }))
                            }
                            className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] border-r border-slate-700 font-mono text-sm font-bold text-cyan-300 hover:bg-slate-800 transition-colors"
                            title={
                              isEn
                                ? 'Toggle closed [ or open ] bracket'
                                : 'Bấm để đổi ngoặc đóng [ ↔ mở ('
                            }
                          >
                            {getBracketGlyph('left', studyRange.aInclusive, resolvedLocale)}
                          </button>
                          <input
                            type="text"
                            value={studyRange.aText}
                            onChange={(e) =>
                              setStudyRange((s) => ({ ...s, aText: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleAnalyze();
                            }}
                            placeholder="1-2*sqrt(2)"
                            className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 bg-transparent px-3 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none"
                            spellCheck={false}
                          />
                        </div>
                      )}
                    </div>

                    {/* Right endpoint */}
                    <div className="space-y-1">
                      <label className="block text-xs text-slate-300">
                        {studyRange.mode === 'right_unbounded'
                          ? isEn
                            ? 'Right end (fixed open)'
                            : 'Đầu phải (vô cực mở)'
                          : isEn
                            ? 'Upper bound b'
                            : 'Cận phải b'}
                      </label>
                      {studyRange.mode === 'right_unbounded' ? (
                        <div className="flex min-h-[44px] sm:min-h-[38px] items-center justify-between rounded border border-slate-800 bg-slate-950/60 font-mono text-xs text-slate-300 select-none">
                          <span className="px-3 py-2 text-cyan-300">+∞</span>
                          <span className="border-l border-slate-800 px-3 py-2 text-slate-400">
                            {isEn ? '[' : ')'}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center rounded border border-slate-700 bg-slate-950 focus-within:border-cyan-400">
                          <input
                            type="text"
                            value={studyRange.bText}
                            onChange={(e) =>
                              setStudyRange((s) => ({ ...s, bText: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleAnalyze();
                            }}
                            placeholder="2*pi"
                            className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 bg-transparent px-3 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none"
                            spellCheck={false}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setStudyRange((s) => ({ ...s, bInclusive: !s.bInclusive }))
                            }
                            className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] border-l border-slate-700 font-mono text-sm font-bold text-cyan-300 hover:bg-slate-800 transition-colors"
                            title={
                              isEn
                                ? 'Toggle closed ] or open [ bracket'
                                : 'Bấm để đổi ngoặc đóng ] ↔ mở )'
                            }
                          >
                            {getBracketGlyph('right', studyRange.bInclusive, resolvedLocale)}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] leading-snug text-slate-400">
                    {isEn
                      ? 'Click brackets to toggle closed/open. Supports expressions like 1-2*sqrt(2), pi/2.'
                      : 'Bấm ngoặc để đổi đóng/mở ([ ↔ ( , ] ↔ )). Hỗ trợ biểu thức như 1-2*sqrt(2), pi/2.'}
                  </p>
                </div>
              )}

              {studyRange.mode !== 'auto_real' && !boundsValidation.valid && boundsValidation.error && (
                <p className="text-xs text-rose-400" role="alert">
                  {boundsValidation.error}
                </p>
              )}
            </div>
          )}

          {studyRange.mode !== 'auto_real' && !isOptionsOpen && !boundsValidation.valid && boundsValidation.error && (
            <p className="text-xs text-rose-400" role="alert">
              {boundsValidation.error}
            </p>
          )}
        </section>

        {/* 2. Clean Mathematical Summary Band */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
              <div
                className={`flex items-center gap-2 text-xs sm:text-sm font-medium ${
                  isAnalyzing ? 'text-cyan-300' : statusTone.color
                }`}
              >
                {isAnalyzing ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                ) : model.status === 'SUCCESS' || model.status === 'SUCCESS_APPROXIMATE' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isAnalyzing
                    ? isEn
                      ? 'Analyzing in background worker…'
                      : 'Đang phân tích trong Web Worker…'
                    : statusTone.label}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300">
                {model.wolframVerification && (
                  <span
                    className={
                      model.wolframVerification.status === 'match'
                        ? 'text-emerald-400 font-medium'
                        : model.wolframVerification.status === 'trusted_fallback'
                          ? 'text-cyan-300 font-medium'
                          : model.wolframVerification.status === 'mismatch'
                            ? 'text-amber-300 font-medium'
                            : 'text-slate-400'
                    }
                    title={
                      model.wolframVerification.discrepancies.length > 0
                        ? model.wolframVerification.discrepancies.join(' | ')
                        : model.wolframVerification.summary
                    }
                  >
                    {model.wolframVerification.summary}
                  </span>
                )}
                <span className="text-slate-400">
                  {isEn ? 'Study interval' : 'Miền xét'}:{' '}
                  <span className="font-mono text-slate-200">{model.effectiveRangeLabel}</span>
                </span>
                <span className="text-slate-400 tabular-nums">
                  {model.precision} {isEn ? 'digits' : 'chữ số'}
                </span>
              </div>
            </div>

            {/* Consolidated Copy Dropdown Menu */}
            <AccessibleMenu
              align="right"
              ariaLabel={isEn ? 'Copy menu' : 'Menu sao chép'}
              label={
                <>
                  {copiedKey ? (
                    <Check className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  )}
                  <span>{copiedKey ? (isEn ? 'Copied' : 'Đã chép') : isEn ? 'Copy' : 'Sao chép'}</span>
                </>
              }
            >
              {(close) => (
                <div className="flex flex-col gap-0.5">
                  {copyItems.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        void handleCopy(item.key, item.getText());
                        close();
                      }}
                      className="flex min-h-[44px] sm:min-h-[36px] w-full items-center justify-between gap-3 rounded px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white"
                    >
                      <span>{item.label}</span>
                      {copiedKey === item.key ? (
                        <Check className="h-3.5 w-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </AccessibleMenu>
          </div>

          {/* 3-Column Hairline Math Readout (no nested card clutter) */}
          <div className="grid divide-y divide-slate-800 border-y border-slate-800 md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="min-w-0 py-3.5 md:pr-5">
              <div className="text-xs text-slate-400">{isEn ? 'Input Function' : 'Hàm số ban đầu'}</div>
              <div className="mt-1.5 text-sm sm:text-base text-white overflow-x-auto overflow-y-hidden py-1 math-scroll">
                {model.ast ? (
                  <MathTex tex={model.latexFormula} />
                ) : (
                  <span className="font-mono text-rose-300">{model.originalInput}</span>
                )}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400 truncate" title={model.rawFormula}>
                {model.rawFormula}
              </div>
            </div>

            <div className="min-w-0 py-3.5 md:px-5">
              <div className="text-xs text-slate-400">
                {isEn ? 'Natural & Effective Domain' : 'Miền xác định & Miền xét'}
              </div>
              <div className="mt-1.5 text-sm sm:text-base text-cyan-200 overflow-x-auto overflow-y-hidden py-1 math-scroll">
                {model.naturalDomainDescription.latex !== '—' ? (
                  <MathTex tex={model.naturalDomainDescription.latex} />
                ) : (
                  <span>—</span>
                )}
              </div>
              <div
                className="mt-1 font-mono text-[11px] text-slate-300 truncate"
                title={model.effectiveDomainDescription?.raw ?? model.effectiveRangeLabel}
              >
                {isEn ? 'Effective:' : 'Thực tế:'}{' '}
                {model.effectiveDomainDescription?.unicode ?? model.effectiveRangeLabel}
              </div>
            </div>

            <div className="min-w-0 py-3.5 md:pl-5">
              <div className="text-xs text-slate-400">{isEn ? 'First Derivative' : 'Đạo hàm cấp 1'}</div>
              <div className="mt-1.5 text-sm sm:text-base text-slate-100 overflow-x-auto overflow-y-hidden py-1 math-scroll">
                {model.derivative.ast ? (
                  <MathTex tex={model.derivative.latex} />
                ) : (
                  <span>—</span>
                )}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400 truncate" title={model.derivative.raw}>
                {model.derivative.unicode}
              </div>
            </div>
          </div>

          {(model.periodicity.isPeriodic ||
            model.functionRangeDescription ||
            model.derivative.nonDiffConditions.length > 0) && (
            <div className="space-y-1 text-xs leading-relaxed text-slate-300">
              {model.functionRangeDescription && (
                <div className="font-mono text-cyan-200">
                  {isEn ? 'Image range f(D_study)' : 'Tập giá trị trên miền xét'}:{' '}
                  {model.functionRangeDescription.unicode}
                </div>
              )}
              {model.periodicity.isPeriodic && (
                <div>
                  {isEn ? 'Periodicity' : 'Tuần hoàn'}: {model.periodicity.reason}
                </div>
              )}
              {model.derivative.nonDiffConditions.length > 0 && (
                <div className="text-amber-300 font-mono">
                  {isEn ? 'Non-differentiability checks' : 'Điểm cần xét khả vi riêng'}:{' '}
                  {model.derivative.nonDiffConditions.join(' · ')}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3. Primary Focal Anchor: Variation Table / Intersection / Graph Tabs */}
        <VariationTableViewport
          model={model}
          svgTheme={svgTheme}
          onChangeSvgTheme={setSvgTheme}
          domainMode={domainMode}
          onChangeDomainMode={setDomainMode}
          onQuickSwitchToBounded={handleQuickSwitchBounded}
          locale={resolvedLocale}
        />

        {/* 4. Secondary Detailed Symbolic Inspector */}
        <Suspense fallback={<div className="h-20 border-t border-slate-800/80" />}>
          <LazySymbolicLegendInspector model={model} locale={resolvedLocale} />
        </Suspense>
      </main>

      {isTestSuiteOpen && (
        <Suspense fallback={null}>
          <LazyVerificationSuiteModal
            isOpen={isTestSuiteOpen}
            onClose={() => setIsTestSuiteOpen(false)}
            precision={precision}
            locale={resolvedLocale}
            onLoadCase={(f, r) => {
              void consumeTurnAndRun(() => {
                setFormulaInput(f);
                setStudyRange(r);
                setCommittedFormula(f);
                setCommittedRange(r);
                setCommittedPrecision(precision);
                setAnalysisNonce((n) => n + 1);
              });
            }}
          />
        </Suspense>
      )}

      {isSpecOpen && (
        <Suspense fallback={null}>
          <LazyTechSpecDrawer
            isOpen={isSpecOpen}
            onClose={() => setIsSpecOpen(false)}
            model={model}
            locale={resolvedLocale}
          />
        </Suspense>
      )}

      {isDraftExportConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-amber-500/40 bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="space-y-1.5">
                <h3 className="font-display text-sm font-semibold text-amber-200">
                  {isEn ? 'Confirm Draft SVG Export' : 'Xác nhận xuất bản nháp SVG'}
                </h3>
                <p className="text-xs leading-relaxed text-slate-300">
                  {isEn
                    ? 'This variation table has NOT passed full mathematical certification. The exported SVG will carry an "UNCERTIFIED" watermark and "?" markers on unverified intervals.'
                    : 'Bảng biến thiên này CHƯA được chứng nhận toán học đầy đủ. Tệp SVG xuất ra sẽ gắn watermark "CHƯA CHỨNG NHẬN" và dấu "?" tại các khoảng chưa kiểm chứng.'}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsDraftExportConfirmOpen(false)}
                className="min-h-[44px] sm:min-h-[34px] rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                {isEn ? 'Cancel' : 'Hủy'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDraftExportConfirmOpen(false);
                  exportSvgFile(model, svgTheme, domainMode, resolvedLocale);
                }}
                className="min-h-[44px] sm:min-h-[34px] rounded bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500"
              >
                {isEn ? 'Export Draft SVG' : 'Xuất bản nháp SVG'}
              </button>
            </div>
          </div>
        </div>
      )}

      <QuotaNoticeOverlay
        remainingToday={remainingToday}
        noticeOpen={quotaNoticeOpen}
        uiFrozen={uiFrozen}
        onOpenDonate={() => setIsDonateOpen(true)}
        onDismiss={() => {
          setQuotaNoticeOpen(false);
          if (remainingToday !== null && remainingToday <= 0) {
            setUiFrozen(true);
          }
        }}
      />

      <DonateQrModal
        isOpen={isDonateOpen}
        onClose={() => setIsDonateOpen(false)}
        isEn={isEn}
      />

      <footer className="border-t border-slate-800 bg-[#070b14] px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-[1280px] space-y-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-display text-sm font-semibold text-slate-200">
              VTFs — Variation Table of Functions
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="font-medium text-slate-300">
                {isEn ? 'Author: Lê Hoàng Minh (34% contribution)' : 'Author: Lê Hoàng Minh (đóng góp 34%)'}
              </div>
              <FooterDonateButton
                onOpenDonate={() => setIsDonateOpen(true)}
                label={isEn ? 'Support Project' : 'Ủng hộ dự án'}
              />
            </div>
          </div>
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 text-xs leading-relaxed text-slate-400">
            <div>
              {isEn
                ? '• Gemini AI Studio (Gemini 4 Hydrogen): 48% code contribution (full codebase implementation).'
                : '• Gemini A.I Studio (Gemini 4 Hydrogen): đóng góp code 48% (toàn phần viết code).'}
            </div>
            <div>
              {isEn
                ? '• Web mathematical reference materials: 8% (including 2.75% new variation table standard contribution by Lê Hoàng Minh).'
                : '• Tài liệu toán học dùng cho web: 8% (trong đó Lê Hoàng Minh đóng góp mới về tiêu chuẩn BBT là 2.75%).'}
            </div>
            <div>
              {isEn
                ? '• High school teachers across Ho Chi Minh City & their materials: 15.75% contribution.'
                : '• Các giáo viên các trường THPT khắp TP.HCM cùng các tài liệu của họ: đóng góp 15.75%.'}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
