export type ValidationStatusCode =
  | 'SUCCESS'
  | 'SUCCESS_APPROXIMATE'
  | 'PARTIALLY_VERIFIED'
  | 'ANALYSIS_INCOMPLETE'
  | 'INVALID_EXPRESSION'
  | 'UNSUPPORTED_FUNCTION'
  | 'MULTIVARIABLE_NOT_SUPPORTED'
  | 'ROOT_ISOLATION_FAILED'
  | 'SIGN_UNCERTAIN'
  | 'INFINITE_CRITICAL_POINTS'
  | 'NUMERICAL_PRECISION_LIMIT'
  | 'DOMAIN_ERROR'
  | 'SVG_RENDER_ERROR';

export type PrecisionLevel = 25 | 50 | 100 | 200;

export type ConfidenceLevel = 'EXACT' | 'CERTIFIED' | 'APPROXIMATE' | 'INCOMPLETE';

export type PointClassificationType =
  | 'endpoint_minus_inf'
  | 'endpoint_plus_inf'
  | 'domain_boundary'
  | 'study_boundary'
  | 'stationary_non_extremum'
  | 'local_max'
  | 'local_min'
  | 'non_differentiable'
  | 'discontinuity_vertical_asymptote'
  | 'discontinuity_removable'
  | 'discontinuity_jump'
  | 'discontinuity_essential'
  | 'inflection';

export type MonotonicityDirection =
  | 'increasing'
  | 'decreasing'
  | 'constant'
  | 'undefined'
  | 'uncertain';

export type BinaryOp = '+' | '-' | '*' | '/' | '^';

export type UnaryFuncName =
  | 'neg'
  | 'sin'
  | 'cos'
  | 'tan'
  | 'cot'
  | 'sec'
  | 'csc'
  | 'asin'
  | 'acos'
  | 'atan'
  | 'sinh'
  | 'cosh'
  | 'tanh'
  | 'acot'
  | 'ln'
  | 'log10'
  | 'log2'
  | 'exp'
  | 'sqrt'
  | 'cbrt'
  | 'abs';

export type ASTNode =
  | { type: 'number'; value: number; raw: string; rational?: { num: bigint; den: bigint } }
  | { type: 'constant'; name: 'pi' | 'e' }
  | { type: 'variable'; name: string }
  | { type: 'binary'; op: BinaryOp; left: ASTNode; right: ASTNode }
  | { type: 'unary'; fn: UnaryFuncName; arg: ASTNode }
  | { type: 'nthroot'; n: number; arg: ASTNode };

export interface ExactNumberFormat {
  raw: string;
  unicode: string;
  latex: string;
  isExact: boolean;
  isParametric?: boolean;
  parametricFamily?: {
    raw: string;
    unicode: string;
    latex: string;
  };
}

export interface StudyRangeConfig {
  mode: 'auto_real' | 'bounded' | 'left_unbounded' | 'right_unbounded';
  aText: string;
  bText: string;
  aInclusive: boolean;
  bInclusive: boolean;
}

export interface DomainBound {
  numeric: number; // -Infinity or +Infinity or finite
  decimalStr: string;
  decFull?: string;
  exact?: ExactNumberFormat;
  inclusive: boolean;
  isInfinity?: 'neg' | 'pos';
}

export interface DomainInterval {
  left: DomainBound;
  right: DomainBound;
  isSinglePoint?: boolean;
}

export interface ExcludedPoint {
  numeric: number;
  decimalStr: string;
  exact?: ExactNumberFormat;
  reason: string;
}

export interface LimitResult {
  kind: 'finite' | 'pos_inf' | 'neg_inf' | 'dne' | 'uncertain';
  numeric?: number;
  decimalStr?: string;
  exact?: ExactNumberFormat;
  displayRaw: string;
  displayUnicode: string;
  displayLatex: string;
  confidence: ConfidenceLevel;
}

export interface SpecialPoint {
  id: string;
  alias?: string; // e.g., x₁
  yAlias?: string; // e.g., y₁
  yLeftAlias?: string;
  yRightAlias?: string;
  xNumeric: number; // -Infinity or +Infinity for ±∞
  xDecimal: string;
  xDecFull?: string;
  xExact?: ExactNumberFormat;
  xErrorBound?: string;
  xIsolation?: [string, string];
  xConfidence: ConfidenceLevel;
  isInfinity?: 'neg' | 'pos';
  inDomain: boolean;
  fExists: boolean;
  fValue?: {
    numeric: number;
    decimalStr: string;
    exact?: ExactNumberFormat;
    confidence: ConfidenceLevel;
  };
  fPrimeExists: boolean;
  fPrimeValue?: {
    numeric: number;
    decimalStr: string;
    exact?: ExactNumberFormat;
    isZero: boolean;
    sign?: '+' | '-' | '0';
  };
  fDoublePrimeSign?: '+' | '-' | '0' | 'undefined' | 'uncertain';
  leftLimit?: LimitResult;
  rightLimit?: LimitResult;
  pointTypes: PointClassificationType[];
  leftMonotonicity?: MonotonicityDirection;
  rightMonotonicity?: MonotonicityDirection;
  methodUsed: string;
  isCardanoNumerical?: boolean;
  notes: string[];
}

export interface SignInterval {
  id: string;
  leftPointId: string;
  rightPointId: string;
  leftNumeric: number;
  rightNumeric: number;
  inDomain: boolean;
  sign: '+' | '-' | '0' | 'undefined' | 'uncertain';
  monotonicity: MonotonicityDirection;
  certifiedByInterval: boolean;
  certificationNote: string;
}

export interface AsymptoteInfo {
  type: 'vertical' | 'horizontal' | 'oblique' | 'curvilinear';
  equationRaw: string;
  equationUnicode: string;
  equationLatex: string;
  side?: 'left' | 'right' | 'both';
  description: string;
}

export interface PeriodicityInfo {
  isPeriodic: boolean;
  hasInfiniteNonPeriodicExtrema: boolean;
  finiteExtremaBoundM?: number;
  periodExact?: ExactNumberFormat;
  periodNumeric?: number;
  analyzedCanonicalInterval?: [string, string];
  reason: string;
  warningVi?: string;
  warningEn?: string;
}

export interface ParametricFamilyInfo {
  source: 'derivative_zero' | 'domain_pole' | 'trig_equation';
  raw: string;
  unicode: string;
  latex: string;
  description: string;
}

export interface FunctionZeroPoint {
  id: string;
  alias?: string;
  xNumeric: number;
  xDecimal: string;
  xExact?: ExactNumberFormat;
  xErrorBound?: string;
  xIsolation?: [string, string];
  confidence: ConfidenceLevel;
  multiplicity: number;
  method: string;
  isBoundary?: boolean;
  isTangent?: boolean;
}

export interface FunctionZeroInterval {
  leftNumeric: number;
  rightNumeric: number;
  leftDisplay: string;
  rightDisplay: string;
  leftInclusive: boolean;
  rightInclusive: boolean;
  notationUnicode: string;
  notationLatex: string;
}

export interface FunctionZeroSolution {
  roots: FunctionZeroPoint[];
  zeroIntervals: FunctionZeroInterval[];
  parametricFamilies: ParametricFamilyInfo[];
  allIsolated: boolean;
  summaryUnicode: string;
  summaryLatex: string;
  notes: string[];
}

export interface PipelineStepTrace {
  step: number;
  phase: 'A' | 'B' | 'C' | 'D';
  name: string;
  status: 'ok' | 'warn' | 'blocked';
  detail: string;
}

export type VTFsLocale = 'vi' | 'en';

export interface MathematicalDataModel {
  locale?: VTFsLocale;
  originalInput: string;
  normalizedInput: string;
  ast: ASTNode | null;
  rawFormula: string;
  unicodeFormula: string;
  latexFormula: string;
  supported: boolean;
  status: ValidationStatusCode;
  statusSummary: string;
  precision: PrecisionLevel;
  studyRange: StudyRangeConfig;
  effectiveRangeLabel: string;
  naturalDomainDescription: {
    raw: string;
    unicode: string;
    latex: string;
    intervals: DomainInterval[];
    excludedPoints: ExcludedPoint[];
    isEmpty: boolean;
    isDiscretePointsOnly: boolean;
  };
  effectiveDomainIntervals: DomainInterval[];
  effectiveDomainDescription?: {
    raw: string;
    unicode: string;
    latex: string;
  };
  functionRangeDescription?: {
    raw: string;
    unicode: string;
    latex: string;
    isUncertain: boolean;
  };
  periodicity: PeriodicityInfo;
  derivative: {
    ast: ASTNode | null;
    raw: string;
    unicode: string;
    latex: string;
    nonDiffConditions: string[];
  };
  secondDerivative?: {
    ast: ASTNode | null;
    raw: string;
    unicode: string;
    latex: string;
  };
  criticalPoints: SpecialPoint[];
  intervals: SignInterval[];
  asymptotes: AsymptoteInfo[];
  parametricFamilies: ParametricFamilyInfo[];
  functionZeroSolution?: FunctionZeroSolution;
  diagnostics: string[];
  warnings: string[];
  steps: PipelineStepTrace[];
  canRenderVariationTable: boolean;
  isDraftTable?: boolean;
  renderBlockReason?: {
    vi: string;
    en: string;
    detail: string;
  };
  validationSummary: {
    intervalArithmeticCertified: boolean;
    allRootsIsolated: boolean;
    notes: string[];
  };
  wolframVerification?: WolframVerificationReport;
}

export interface WolframVerificationReport {
  status: 'match' | 'mismatch' | 'unavailable' | 'unconfigured' | 'trusted_fallback';
  discrepancies: string[];
  checkedCount: number;
  summary: string;
}
