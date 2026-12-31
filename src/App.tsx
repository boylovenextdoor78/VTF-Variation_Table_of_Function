import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Globe,
  Heart,
  ListFilter,
  Loader2,
  Play,
  Search,
  Square,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibleMenu } from './components/AccessibleMenu';
import { DelaunayFrameOverlay } from './components/DelaunayFrameOverlay';
import { DonateQrModal } from './components/DonateQrModal';
import { FooterDonateButton } from './components/DonateZaloBlock';
import { MathTex, promoteDisplayFractions } from './components/MathTex';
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

function splitFormulaPrefix(
  rawTex: string,
  defaultLabel: string
): { label: string; expr: string; hasEquals: boolean } {
  const trimmed = rawTex.trim();
  const match = trimmed.match(/^(f(?:'{1,2}|′{1,2})?\s*\(\s*x\s*\))\s*=\s*([\s\S]+)$/);
  if (match) {
    return {
      label: match[1].replace(/''/g, '″').replace(/'/g, '′').replace(/\s+/g, ''),
      expr: match[2].trim(),
      hasEquals: true,
    };
  }
  return { label: defaultLabel, expr: trimmed, hasEquals: false };
}

function stripLeadingFnEq(raw: string): string {
  return raw.trim().replace(/^f(?:'{1,2}|′{1,2})?\s*\(\s*x\s*\)\s*=\s*/, '');
}

function summaryExprSizeClass(tex: string, hasFrac: boolean): string {
  const approxLen = tex
    .replace(/\\(?:left|right|cdot|frac|dfrac|sqrt|pi|sin|cos|tan|cot|sec|csc|ln|log|arcsin|arccos|arctan)/g, ' ')
    .replace(/[{}^_\\\s]+/g, '').length;
  if (approxLen > 75) {
    return hasFrac
      ? 'text-[15px] sm:text-[16px] xl:text-[17px]'
      : 'text-[15.5px] sm:text-[16.5px] xl:text-[17.5px]';
  }
  if (approxLen > 42) {
    return hasFrac
      ? 'text-[16.5px] sm:text-[17.5px] xl:text-[19px]'
      : 'text-[17px] sm:text-[18.5px] xl:text-[20px]';
  }
  return hasFrac
    ? 'text-[18px] sm:text-[20px] xl:text-[21px]'
    : 'text-[19px] sm:text-[21px] xl:text-[23px]';
}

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
  const workspaceCoreRef = useRef<HTMLDivElement | null>(null);
  const clockRef = useRef<HTMLTimeElement | null>(null);
  const initialSessionRef = useRef<{ formula: string; range: StudyRangeConfig; precision: PrecisionLevel } | null>(null);
  if (initialSessionRef.current === null) {
    let formula = '(6x^3 - 9x - 3)/(x - 1)';
    let range: StudyRangeConfig = DEFAULT_RANGE_REAL;
    let prec: PrecisionLevel = 25;
    try {
      const h = window.location.hash.replace(/^#/, '');
      if (h.startsWith('vtfs=')) {
        const params = new URLSearchParams(h.slice(5));
        const fParam = params.get('f');
        if (fParam && fParam.trim()) formula = fParam.trim();
      } else {
        const raw = localStorage.getItem('vtfs_session_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as { formula?: string; range?: StudyRangeConfig; precision?: PrecisionLevel };
          if (typeof parsed.formula === 'string' && parsed.formula.trim()) formula = parsed.formula.trim();
          if (parsed.range && typeof parsed.range.mode === 'string') range = parsed.range;
          if (parsed.precision === 25 || parsed.precision === 50 || parsed.precision === 100 || parsed.precision === 200) {
            prec = parsed.precision;
          }
        }
      }
    } catch {
      // Safe fallback on restricted storage / malformed hash
    }
    initialSessionRef.current = { formula, range, precision: prec };
  }

  const [formulaInput, setFormulaInput] = useState<string>(() => initialSessionRef.current!.formula);
  const [studyRange, setStudyRange] = useState<StudyRangeConfig>(() => initialSessionRef.current!.range);
  const [precision, setPrecision] = useState<PrecisionLevel>(() => initialSessionRef.current!.precision);
  const [svgTheme, setSvgTheme] = useState<SvgThemeMode>('dark');
  const [domainMode, setDomainMode] = useState<TableDomainDisplayMode>('split');
  const [formulaHistory, setFormulaHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('vtfs_history_v1');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === 'string').slice(0, 12);
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Committed analysis parameters (re-run on submit or preset click)
  const [committedFormula, setCommittedFormula] = useState<string>(() => initialSessionRef.current!.formula);
  const [committedRange, setCommittedRange] = useState<StudyRangeConfig>(() => initialSessionRef.current!.range);
  const [committedPrecision, setCommittedPrecision] = useState<PrecisionLevel>(() => initialSessionRef.current!.precision);
  const [analysisNonce, setAnalysisNonce] = useState<number>(0);

  // Auto-save session & maintain recent input history safely
  useEffect(() => {
    try {
      localStorage.setItem(
        'vtfs_session_v1',
        JSON.stringify({ formula: committedFormula, range: committedRange, precision: committedPrecision })
      );
      if (committedFormula.trim()) {
        setFormulaHistory((prev) => {
          const next = [committedFormula.trim(), ...prev.filter((x) => x !== committedFormula.trim())].slice(0, 12);
          try {
            localStorage.setItem('vtfs_history_v1', JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    } catch {
      // ignore storage quota errors
    }
  }, [committedFormula, committedRange, committedPrecision]);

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

  const insertToken = (tok: string, cursorOffset?: number) => {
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
    } else if (tok === '^(/)') {
      const wrapped = selected.length > 0 ? `^(${selected}/)` : '^(/)';
      nextValue = `${formulaInput.slice(0, start)}${wrapped}${formulaInput.slice(end)}`;
      nextCursorPos = selected.length > 0 ? start + wrapped.length - 1 : start + 2;
    } else {
      nextValue = `${formulaInput.slice(0, start)}${tok}${formulaInput.slice(end)}`;
      nextCursorPos =
        typeof cursorOffset === 'number'
          ? start + cursorOffset
          : tok.endsWith('()')
            ? start + tok.length - 1
            : start + tok.length;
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
    <div className="min-h-screen overflow-x-clip bg-[#0E1013] text-[#F2F4F7] flex flex-col">
      <div ref={workspaceCoreRef} className="workspace-core">
      {/* Top Bar (Trần Văn Khoa template backbone) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#15181D] px-4 sm:px-6">
        <div className="mx-auto flex max-w-[1180px] min-h-[56px] items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-6 min-w-0">
            <a
              href="#workspace"
              className="font-display inline-flex items-baseline gap-2 text-sm sm:text-[15px] font-bold tracking-tight text-[#F2F4F7] whitespace-nowrap shrink-0"
            >
              <span>VTFs</span>
              <span className="hidden lg:inline font-normal text-[#788292]">—</span>
              <span className="hidden lg:inline font-medium text-[#9BA3B0]">
                Variation Table of Functions
              </span>
            </a>

            <nav className="hidden md:flex items-center gap-4 text-[13px] text-[#9BA3B0]">
              <button
                type="button"
                onClick={() => setIsTestSuiteOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] px-2 hover:bg-[#1C2027] hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0"
              >
                <FlaskConical className="h-3.5 w-3.5 text-[#788292]" aria-hidden="true" />
                {isEn ? '8-Group Tests' : 'Kiểm thử 8 nhóm'}
              </button>
              <button
                type="button"
                onClick={() => setIsSpecOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] px-2 hover:bg-[#1C2027] hover:text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0"
              >
                <BookOpen className="h-3.5 w-3.5 text-[#788292]" aria-hidden="true" />
                {isEn ? 'Technical Spec' : 'Quy trình kỹ thuật'}
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2.5 hover:border-white/[0.15] transition-colors">
              <Globe className="h-3.5 w-3.5 text-[#9BA3B0] shrink-0" aria-hidden="true" />
              <label htmlFor="vtfs-lang-select" className="sr-only">
                {isEn ? 'Language and mathematical notation' : 'Chọn ngôn ngữ và quy cách toán'}
              </label>
              <select
                id="vtfs-lang-select"
                value={langPref}
                onChange={(e) => setLangPref(e.target.value as LanguagePreference)}
                className="min-h-[38px] sm:min-h-[34px] bg-transparent pr-1 text-[13px] font-medium text-[#F2F4F7] focus:outline-none cursor-pointer"
              >
                <option value="auto" className="bg-[#1C2027] text-[#F2F4F7]">
                  Auto ({browserLocale.toUpperCase()})
                </option>
                <option value="vi" className="bg-[#1C2027] text-[#F2F4F7]">
                  Tiếng Việt
                </option>
                <option value="en" className="bg-[#1C2027] text-[#F2F4F7]">
                  English (EU)
                </option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setIsDonateOpen(true)}
              className="inline-flex min-h-[38px] sm:min-h-[34px] items-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-1 text-[13px] font-medium text-[#F2F4F7] transition-colors hover:border-white/[0.15] hover:bg-[#232831] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#62C3CF]"
            >
              <Heart className="h-3.5 w-3.5 text-[#62C3CF]" aria-hidden="true" />
              <span>{isEn ? 'Support' : 'Ủng hộ dự án'}</span>
            </button>
          </div>
        </div>

        {/* Mobile compact utility strip */}
        <div className="mx-auto flex max-w-[1180px] gap-2 border-t border-white/[0.08] py-2 md:hidden">
          <button
            type="button"
            onClick={() => setIsTestSuiteOpen(true)}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 text-xs font-medium text-[#F2F4F7]"
          >
            <FlaskConical className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
            {isEn ? '8-Group Tests' : 'Kiểm thử 8 nhóm'}
          </button>
          <button
            type="button"
            onClick={() => setIsSpecOpen(true)}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2 text-xs font-medium text-[#F2F4F7]"
          >
            <BookOpen className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
            {isEn ? 'Technical Spec' : 'Quy trình kỹ thuật'}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main id="workspace" className="mx-auto w-full max-w-[1180px] flex-1 px-4 py-5 sm:px-6 sm:py-6 space-y-5">
        {quotaWarningNote && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#E0B46A]/30 bg-[#E0B46A]/[0.08] px-4 py-2.5 text-xs text-[#E0B46A]">
            <span>{quotaWarningNote}</span>
            <button
              type="button"
              onClick={() => setQuotaWarningNote(null)}
              className="min-h-[34px] sm:min-h-[28px] rounded-[6px] border border-[#E0B46A]/30 px-2.5 py-1 text-xs hover:bg-[#E0B46A]/15 whitespace-nowrap"
            >
              {isEn ? 'Dismiss' : 'Đóng'}
            </button>
          </div>
        )}

        {/* 1. Primary Input Panel (form-top + form-bar) */}
        <section className="rounded-[14px] border border-white/[0.08] bg-[#15181D] min-w-0">
          {/* form-top: f(x) recessed input box + Primary Analyze CTA */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 px-4 py-3.5 sm:px-[18px] sm:py-4">
            <div className="flex flex-1 min-w-0 h-[46px] items-center rounded-[10px] border border-white/[0.15] bg-[#0E1013] px-3.5 focus-within:border-[#62C3CF] transition-colors">
              <label
                htmlFor="vtfs-formula-input"
                className="pr-2.5 font-mono text-[15px] font-medium text-[#788292] select-none whitespace-nowrap shrink-0"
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
                list="vtfs-formula-history"
                className="h-full w-full min-w-0 bg-transparent font-mono text-[15px] sm:text-base text-[#F2F4F7] placeholder:text-[#788292] focus:outline-none"
                spellCheck={false}
                autoComplete="off"
              />
              {formulaHistory.length > 0 && (
                <datalist id="vtfs-formula-history">
                  {formulaHistory.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!boundsValidation.valid}
                onClick={handleAnalyze}
                className="inline-flex h-[46px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-[10px] border border-[#1C7D8A] bg-[#1C7D8A] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#23909F] hover:border-[#23909F] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[#62C3CF] whitespace-nowrap"
              >
                {isAnalyzing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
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
                  className="inline-flex h-[46px] items-center gap-1.5 rounded-[10px] border border-[#E0B46A]/35 bg-[#E0B46A]/[0.08] px-3.5 text-xs font-medium text-[#E0B46A] transition-colors hover:bg-[#E0B46A]/15 whitespace-nowrap"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  {isEn ? 'Cancel' : 'Hủy'}
                </button>
              )}
            </div>
          </div>

          {/* form-bar: keypad + inline Domain / Precision / Bounds / Presets */}
          <div className="border-t border-white/[0.08] px-4 py-3 sm:px-[18px] space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
              <div
                className="flex flex-wrap items-center gap-1.5"
                aria-label={isEn ? 'Quick symbols' : 'Chèn nhanh ký hiệu'}
              >
                {[
                  { lbl: '√', val: 'sqrt()' },
                  { lbl: '|·|', val: 'abs()' },
                  { lbl: 'x²', val: '^2' },
                  { lbl: 'x³', val: '^3' },
                  { lbl: 'xⁿ', val: '^()' },
                  { lbl: 'x^(a/b)', val: '^(/)', title: isEn ? 'Fractional exponent ^(a/b)' : 'Mũ phân thức ^(a/b)' },
                  { lbl: 'exp', val: 'exp()', title: isEn ? 'exp(x) = eˣ' : 'Hàm mũ exp(x)' },
                  { lbl: 'eˣ', val: 'e^()', title: isEn ? 'e^(...) e.g. e^(x+1), e^(1/x)' : 'Số e mũ sẵn e^(...), ví dụ e^(x+1), e^(1/x)' },
                  { lbl: 'π', val: 'pi' },
                  { lbl: 'ln', val: 'ln()' },
                  { lbl: 'sin', val: 'sin()' },
                  { lbl: 'cos', val: 'cos()' },
                  { lbl: 'tan', val: 'tan()' },
                ].map((b) => (
                  <button
                    key={b.lbl}
                    type="button"
                    title={b.title}
                    onClick={() => insertToken(b.val)}
                    className="min-h-[34px] min-w-[36px] rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2.5 font-mono text-[13px] text-[#9BA3B0] transition-colors hover:border-white/[0.15] hover:bg-[#232831] hover:text-[#F2F4F7]"
                  >
                    {b.lbl}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <label htmlFor="vtfs-domain-select" className="text-[12px] text-[#788292] whitespace-nowrap">
                    {isEn ? 'Domain' : 'Miền'}
                  </label>
                  <select
                    id="vtfs-domain-select"
                    value={selectedRangeOptionKey}
                    onChange={(e) => handleSelectRangeKey(e.target.value)}
                    className="h-[34px] rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2.5 font-mono text-[12.5px] text-[#F2F4F7] hover:border-white/[0.15] focus:border-[#62C3CF] focus:outline-none cursor-pointer"
                  >
                    {studyRangeOptions.map((opt) => (
                      <option key={opt.key} value={opt.key} className="bg-[#1C2027] text-[#F2F4F7]">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5 min-w-0">
                  <label htmlFor="vtfs-precision-select" className="text-[12px] text-[#788292] whitespace-nowrap">
                    {isEn ? 'Digits' : 'Chữ số'}
                  </label>
                  <select
                    id="vtfs-precision-select"
                    value={precision}
                    onChange={(e) => setPrecision(Number(e.target.value) as PrecisionLevel)}
                    className="h-[34px] rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-2.5 font-mono text-[12.5px] text-[#F2F4F7] hover:border-white/[0.15] focus:border-[#62C3CF] focus:outline-none cursor-pointer"
                  >
                    {([25, 50, 100, 200] as PrecisionLevel[]).map((p) => (
                      <option key={p} value={p} className="bg-[#1C2027] text-[#F2F4F7]">
                        {p} {isEn ? 'digits' : 'chữ số'}
                      </option>
                    ))}
                  </select>
                </div>

                <AccessibleMenu
                  align="right"
                  triggerClassName="h-[34px] min-h-[34px] rounded-[6px] border-white/[0.08] bg-[#1C2027] text-[#F2F4F7] hover:border-white/[0.15] hover:bg-[#232831]"
                  panelClassName="w-[min(360px,calc(100vw-32px))] p-2 rounded-[10px] border-white/[0.12] bg-[#15181D]"
                  ariaLabel={isEn ? 'Reference presets' : 'Mẫu kiểm chứng chuẩn'}
                  label={
                    <>
                      <ListFilter className="h-3.5 w-3.5 text-[#9BA3B0]" aria-hidden="true" />
                      <span>{isEn ? 'Presets' : 'Mẫu kiểm chứng'}</span>
                    </>
                  }
                >
                  {(close) => (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#788292]"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={presetSearch}
                          onChange={(e) => setPresetSearch(e.target.value)}
                          placeholder={isEn ? 'Search cases…' : 'Tìm kiếm mẫu…'}
                          className="min-h-[34px] w-full rounded-[6px] border border-white/[0.12] bg-[#0E1013] pl-8 pr-3 text-xs text-[#F2F4F7] placeholder:text-[#788292] focus:border-[#62C3CF] focus:outline-none"
                          aria-label={isEn ? 'Filter reference cases' : 'Lọc mẫu kiểm chứng'}
                        />
                      </div>
                      <div className="max-h-72 overflow-y-auto space-y-0.5 pr-0.5 math-scroll">
                        {filteredPresets.length === 0 ? (
                          <p className="px-2 py-4 text-center text-xs text-[#788292]">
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
                              className="w-full min-h-[40px] rounded-[6px] px-2.5 py-1.5 text-left transition-colors hover:bg-[#1C2027] focus:bg-[#1C2027] focus:outline-none"
                            >
                              <div className="text-xs font-medium text-[#F2F4F7]">{p.label}</div>
                              <div className="mt-0.5 font-mono text-[11px] text-[#62C3CF] truncate">
                                {p.formula}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#788292]">{p.note}</div>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </AccessibleMenu>
              </div>
            </div>

            {studyRange.mode !== 'auto_real' && (
              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-white/[0.06] min-w-0">
                <span className="text-[12px] text-[#788292]">
                  {isEn ? 'Study bounds:' : 'Cận miền khảo sát:'}
                </span>
                {studyRange.mode !== 'left_unbounded' && (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="vtfs-bound-a" className="text-[12px] text-[#9BA3B0]">
                      {isEn ? 'a =' : 'a ='}
                    </label>
                    <div className="flex h-[34px] w-[140px] items-center rounded-[6px] border border-white/[0.12] bg-[#0E1013] focus-within:border-[#62C3CF] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setStudyRange((s) => ({ ...s, aInclusive: !s.aInclusive }))}
                        className="h-full w-8 shrink-0 border-r border-white/[0.08] font-mono text-xs font-bold text-[#62C3CF] hover:bg-[#1C2027] transition-colors"
                        title={isEn ? 'Toggle [ / ] bracket' : 'Đổi ngoặc [ ↔ ('}
                      >
                        {getBracketGlyph('left', studyRange.aInclusive, resolvedLocale)}
                      </button>
                      <input
                        id="vtfs-bound-a"
                        type="text"
                        value={studyRange.aText}
                        onChange={(e) => setStudyRange((s) => ({ ...s, aText: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleAnalyze();
                        }}
                        placeholder="-1"
                        className="h-full w-full min-w-0 bg-transparent px-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#788292] focus:outline-none"
                        spellCheck={false}
                      />
                    </div>
                  </div>
                )}

                {studyRange.mode !== 'right_unbounded' && (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="vtfs-bound-b" className="text-[12px] text-[#9BA3B0]">
                      {isEn ? 'b =' : 'b ='}
                    </label>
                    <div className="flex h-[34px] w-[140px] items-center rounded-[6px] border border-white/[0.12] bg-[#0E1013] focus-within:border-[#62C3CF] overflow-hidden">
                      <input
                        id="vtfs-bound-b"
                        type="text"
                        value={studyRange.bText}
                        onChange={(e) => setStudyRange((s) => ({ ...s, bText: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleAnalyze();
                        }}
                        placeholder="1"
                        className="h-full w-full min-w-0 bg-transparent px-2 font-mono text-xs text-[#F2F4F7] placeholder:text-[#788292] focus:outline-none"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        onClick={() => setStudyRange((s) => ({ ...s, bInclusive: !s.bInclusive }))}
                        className="h-full w-8 shrink-0 border-l border-white/[0.08] font-mono text-xs font-bold text-[#62C3CF] hover:bg-[#1C2027] transition-colors"
                        title={isEn ? 'Toggle ] / [ bracket' : 'Đổi ngoặc ] ↔ )'}
                      >
                        {getBracketGlyph('right', studyRange.bInclusive, resolvedLocale)}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {studyRange.mode !== 'auto_real' && !boundsValidation.valid && boundsValidation.error && (
              <p className="text-xs text-[#DC7B84]" role="alert">
                {boundsValidation.error}
              </p>
            )}
          </div>
        </section>

        {/* 2. Summary Panel (Status strip + 4-column summary-grid) */}
        <section className="rounded-[14px] border border-white/[0.08] bg-[#15181D] divide-y divide-white/[0.08] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-[18px] py-2.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
              <div
                className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                  isAnalyzing
                    ? 'border-[#62C3CF]/30 bg-[#1C7D8A]/15 text-[#62C3CF]'
                    : model.status === 'SUCCESS'
                      ? 'border-[#5BB98C]/30 bg-[#5BB98C]/[0.10] text-[#5BB98C]'
                      : model.status === 'SUCCESS_APPROXIMATE'
                        ? 'border-[#62C3CF]/30 bg-[#1C7D8A]/15 text-[#62C3CF]'
                        : model.status.startsWith('INVALID') ||
                            model.status === 'UNSUPPORTED_FUNCTION' ||
                            model.status === 'MULTIVARIABLE_NOT_SUPPORTED' ||
                            model.status === 'DOMAIN_ERROR' ||
                            model.status === 'SVG_RENDER_ERROR'
                          ? 'border-[#DC7B84]/30 bg-[#DC7B84]/[0.10] text-[#DC7B84]'
                          : 'border-[#E0B46A]/30 bg-[#E0B46A]/[0.10] text-[#E0B46A]'
                }`}
              >
                {isAnalyzing ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                ) : model.status === 'SUCCESS' || model.status === 'SUCCESS_APPROXIMATE' ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isAnalyzing
                    ? isEn
                      ? 'Analyzing in background worker…'
                      : 'Đang phân tích trong Web Worker…'
                    : statusTone.label}
                </span>
              </div>

              {model.wolframVerification && (
                <span
                  className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                    model.wolframVerification.status === 'match'
                      ? 'border-[#5BB98C]/30 bg-[#5BB98C]/[0.10] text-[#5BB98C]'
                      : model.wolframVerification.status === 'trusted_fallback'
                        ? 'border-[#62C3CF]/30 bg-[#1C7D8A]/15 text-[#62C3CF]'
                        : model.wolframVerification.status === 'mismatch'
                          ? 'border-[#E0B46A]/30 bg-[#E0B46A]/[0.10] text-[#E0B46A]'
                          : 'border-white/[0.08] bg-[#1C2027] text-[#9BA3B0]'
                  }`}
                  title={
                    model.wolframVerification.discrepancies.length > 0
                      ? model.wolframVerification.discrepancies.join(' | ')
                      : model.wolframVerification.summary
                  }
                >
                  {model.wolframVerification.summary}
                </span>
              )}

              <span className="text-[11.5px] text-[#788292]">
                {isEn ? 'Study interval' : 'Miền xét'}:{' '}
                <span className="font-mono text-[#F2F4F7] tabular-nums">{model.effectiveRangeLabel}</span>
              </span>
              <span className="text-[11.5px] text-[#788292] font-mono tabular-nums">
                {model.precision} {isEn ? 'digits' : 'chữ số'}
              </span>
            </div>

            <AccessibleMenu
              align="right"
              triggerClassName="min-h-[30px] sm:min-h-[28px] rounded-[6px] border-white/[0.08] bg-[#1C2027] px-2.5 py-1 text-[12px] text-[#F2F4F7] hover:bg-[#232831] hover:border-white/[0.15]"
              panelClassName="rounded-[10px] border-white/[0.12] bg-[#15181D]"
              ariaLabel={isEn ? 'Copy menu' : 'Menu sao chép'}
              label={
                <>
                  {copiedKey ? (
                    <Check className="h-3 w-3 text-[#5BB98C]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3 text-[#9BA3B0]" aria-hidden="true" />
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
                      className="flex min-h-[36px] sm:min-h-[32px] w-full items-center justify-between gap-3 rounded-[6px] px-2.5 py-1.5 text-left text-xs font-medium text-[#F2F4F7] hover:bg-[#1C2027]"
                    >
                      <span>{item.label}</span>
                      {copiedKey === item.key ? (
                        <Check className="h-3.5 w-3.5 text-[#5BB98C] shrink-0" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#788292] shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </AccessibleMenu>
          </div>

          {/* Template summary-grid (Hàm số | Đạo hàm | Tập xác định | Tập giá trị) */}
          {(() => {
            const isPrint = svgTheme === 'light';
            const fnParts = splitFormulaPrefix(model.latexFormula, 'f(x)');
            const dfParts = splitFormulaPrefix(model.derivative.latex, 'f′(x)');
            const fnFrac = Boolean(model.ast) && promoteDisplayFractions(fnParts.expr).hasDisplayFraction;
            const dfFrac = Boolean(model.derivative.ast) && promoteDisplayFractions(dfParts.expr).hasDisplayFraction;
            const cellDivider = isPrint ? 'border-zinc-200' : 'border-white/[0.08]';
            const captionCls = isPrint ? 'text-zinc-500' : 'text-[#788292]';
            const badgeCls = isPrint
              ? 'border-zinc-300 bg-zinc-100 text-zinc-700'
              : 'border-white/[0.12] bg-[#1C2027] text-[#9BA3B0]';
            const eqCls = isPrint ? 'text-zinc-500' : 'text-[#788292]';
            const exprInkCls = isPrint ? 'text-zinc-950' : 'text-[#F2F4F7]';
            const subRawCls = isPrint ? 'text-zinc-500' : 'text-[#788292]';

            return (
              <div
                className={`vtf-summary-strip grid grid-cols-1 divide-y items-stretch ${
                  isPrint ? 'bg-white divide-zinc-200' : 'divide-white/[0.08]'
                } ${
                  model.functionRangeDescription
                    ? 'sm:grid-cols-2 lg:grid-cols-[minmax(0,1.18fr)_minmax(0,1.32fr)_minmax(0,0.85fr)_minmax(0,0.85fr)] sm:divide-y-0'
                    : 'md:grid-cols-[minmax(0,1.15fr)_minmax(0,1.3fr)_minmax(0,0.85fr)] md:divide-x md:divide-y-0'
                }`}
              >
                <div className="vtf-summary-cell flex flex-col min-w-0 px-4 sm:px-[18px] py-3.5 sm:py-4">
                  <div className={`text-[12px] font-medium ${captionCls}`}>
                    {isEn ? 'Function' : 'Hàm số'}
                  </div>
                  <div className="mt-1.5 flex-1 flex items-center gap-2 min-h-[3.2rem] sm:min-h-[3.5rem] min-w-0">
                    {model.ast && (
                      <span
                        className={`vtf-fn-badge inline-flex shrink-0 items-center gap-1 rounded-[5px] border px-1.5 py-[3px] font-serif italic text-[11.5px] leading-none tracking-tight select-none ${badgeCls}`}
                      >
                        <span>{fnParts.label}</span>
                        {fnParts.hasEquals && (
                          <span className={`not-italic font-mono text-[10.5px] ${eqCls}`}>=</span>
                        )}
                      </span>
                    )}
                    <div
                      className={`min-w-0 flex-1 overflow-x-auto py-1.5 math-scroll vtf-math-expr ${
                        fnFrac ? 'vtf-math-expr--frac' : ''
                      } ${summaryExprSizeClass(fnParts.expr, fnFrac)} ${exprInkCls}`}
                    >
                      {model.ast ? (
                        <MathTex tex={fnParts.expr} displayFractions />
                      ) : (
                        <span className="font-mono text-[15px] text-[#DC7B84]">{model.originalInput}</span>
                      )}
                    </div>
                  </div>
                  <div className={`mt-1 font-mono text-[11px] truncate ${subRawCls}`} title={model.rawFormula}>
                    {stripLeadingFnEq(model.rawFormula)}
                  </div>
                </div>

                <div
                  className={`vtf-summary-cell flex flex-col min-w-0 px-4 sm:px-[18px] py-3.5 sm:py-4 ${
                    model.functionRangeDescription ? `sm:border-l ${cellDivider}` : ''
                  }`}
                >
                  <div className={`text-[12px] font-medium ${captionCls}`}>
                    {isEn ? 'Derivative' : 'Đạo hàm'}
                  </div>
                  <div className="mt-1.5 flex-1 flex items-center gap-2 min-h-[3.2rem] sm:min-h-[3.5rem] min-w-0">
                    {model.derivative.ast && (
                      <span
                        className={`vtf-fn-badge inline-flex shrink-0 items-center gap-1 rounded-[5px] border px-1.5 py-[3px] font-serif italic text-[11.5px] leading-none tracking-tight select-none ${badgeCls}`}
                      >
                        <span>{dfParts.label}</span>
                        {dfParts.hasEquals && (
                          <span className={`not-italic font-mono text-[10.5px] ${eqCls}`}>=</span>
                        )}
                      </span>
                    )}
                    <div
                      className={`min-w-0 flex-1 overflow-x-auto py-1.5 math-scroll vtf-math-expr ${
                        dfFrac ? 'vtf-math-expr--frac' : ''
                      } ${summaryExprSizeClass(dfParts.expr, dfFrac)} ${exprInkCls}`}
                    >
                      {model.derivative.ast ? (
                        <MathTex tex={dfParts.expr} displayFractions />
                      ) : (
                        <span className="text-[16px]">—</span>
                      )}
                    </div>
                  </div>
                  <div className={`mt-1 font-mono text-[11px] truncate ${subRawCls}`} title={model.derivative.raw}>
                    {stripLeadingFnEq(model.derivative.unicode)}
                  </div>
                </div>

                <div
                  className={`vtf-summary-cell flex flex-col min-w-0 px-4 sm:px-[18px] py-3.5 sm:py-4 ${
                    model.functionRangeDescription ? `sm:border-t lg:border-t-0 lg:border-l ${cellDivider}` : ''
                  }`}
                >
                  <div className={`text-[12px] font-medium ${captionCls}`}>
                    {isEn ? 'Domain' : 'Tập xác định'}
                  </div>
                  <div
                    className={`mt-1.5 flex-1 flex items-center min-h-[3.2rem] sm:min-h-[3.5rem] text-[15px] overflow-x-auto py-1 math-scroll ${
                      isPrint ? 'text-[#0E7490]' : 'text-[#62C3CF]'
                    }`}
                  >
                    {model.naturalDomainDescription.latex !== '—' ? (
                      <MathTex tex={model.naturalDomainDescription.latex} />
                    ) : (
                      <span>—</span>
                    )}
                  </div>
                  <div
                    className={`mt-1 font-mono text-[11.5px] truncate ${isPrint ? 'text-zinc-600' : 'text-[#9BA3B0]'}`}
                    title={model.effectiveDomainDescription?.raw ?? model.effectiveRangeLabel}
                  >
                    {isEn ? 'Effective:' : 'Miền xét:'}{' '}
                    {model.effectiveDomainDescription?.unicode ?? model.effectiveRangeLabel}
                  </div>
                </div>

                {model.functionRangeDescription && (
                  <div className={`vtf-summary-cell flex flex-col min-w-0 px-4 sm:px-[18px] py-3.5 sm:py-4 sm:border-t sm:border-l lg:border-t-0 ${cellDivider}`}>
                    <div className={`text-[12px] font-medium ${captionCls}`}>
                      {isEn ? 'Range' : 'Tập giá trị'}
                    </div>
                    <div
                      className={`mt-1.5 flex-1 flex items-center min-h-[3.2rem] sm:min-h-[3.5rem] font-mono text-[14px] overflow-x-auto py-1 math-scroll tabular-nums ${exprInkCls}`}
                    >
                      {model.functionRangeDescription.unicode}
                    </div>
                    <div className={`mt-1 text-[11.5px] ${subRawCls}`}>
                      {isEn ? 'Image range f(D_study)' : 'Trên miền xét'}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {(model.periodicity.isPeriodic || model.derivative.nonDiffConditions.length > 0) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 sm:px-[18px] py-2 text-[11.5px] leading-relaxed text-[#9BA3B0] bg-[#0E1013]/60">
              {model.periodicity.isPeriodic && (
                <div>
                  {isEn ? 'Periodicity' : 'Tuần hoàn'}: {model.periodicity.reason}
                </div>
              )}
              {model.derivative.nonDiffConditions.length > 0 && (
                <div className="text-[#E0B46A] font-mono">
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
        <Suspense fallback={<div className="h-20 border-t border-white/[0.08]" />}>
          <LazySymbolicLegendInspector model={model} locale={resolvedLocale} />
        </Suspense>
      </main>
      <time id="vtf-clock" ref={clockRef} />
      </div>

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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-[14px] border border-[#E0B46A]/35 bg-[#15181D] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#E0B46A]" aria-hidden="true" />
              <div className="space-y-1.5">
                <h3 className="font-display text-sm font-semibold text-[#E0B46A]">
                  {isEn ? 'Confirm Draft SVG Export' : 'Xác nhận xuất bản nháp SVG'}
                </h3>
                <p className="text-xs leading-relaxed text-[#9BA3B0]">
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
                className="min-h-[36px] sm:min-h-[32px] rounded-[6px] border border-white/[0.08] bg-[#1C2027] px-3 py-1.5 text-xs font-medium text-[#9BA3B0] hover:text-[#F2F4F7] hover:bg-[#232831]"
              >
                {isEn ? 'Cancel' : 'Hủy'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDraftExportConfirmOpen(false);
                  exportSvgFile(model, svgTheme, domainMode, resolvedLocale);
                }}
                className="min-h-[36px] sm:min-h-[32px] rounded-[6px] border border-[#E0B46A]/40 bg-[#E0B46A]/[0.12] px-3 py-1.5 text-xs font-semibold text-[#E0B46A] hover:bg-[#E0B46A]/20"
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

      <footer className="border-t border-white/[0.08] bg-[#15181D] px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-[1180px] space-y-2.5 text-xs text-[#788292]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-display text-sm font-semibold text-[#F2F4F7]">
              VTFs — Variation Table of Functions
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="font-medium text-[#9BA3B0]">
                {isEn
                  ? 'Authors: Lê Hoàng Minh & Trần Văn Khoa (joint 34% contribution)'
                  : 'Tác giả: Lê Hoàng Minh & Trần Văn Khoa (cùng đóng góp 34%)'}
              </div>
              <FooterDonateButton
                onOpenDonate={() => setIsDonateOpen(true)}
                label={isEn ? 'Support Project' : 'Ủng hộ dự án'}
              />
            </div>
          </div>
          <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 text-xs leading-relaxed text-[#788292]">
            <div>
              {isEn
                ? '• UI layout template proposed by Trần Văn Khoa (joint 34% with Lê Hoàng Minh).'
                : '• Mẫu giao diện do Trần Văn Khoa đề xuất (cùng Lê Hoàng Minh đóng góp 34% xây dựng app).'}
            </div>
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
            <div className="sm:col-span-2 lg:col-span-3">
              {isEn
                ? '• High school teachers across Ho Chi Minh City & their materials: 15.75% contribution.'
                : '• Các giáo viên các trường THPT khắp TP.HCM cùng các tài liệu của họ: đóng góp 15.75%.'}
            </div>
          </div>
        </div>
      </footer>

      <DelaunayFrameOverlay frameRef={workspaceCoreRef} clockRef={clockRef} />
    </div>
  );
}
