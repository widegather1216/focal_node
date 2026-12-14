import type { CritiqueStatus } from '../types/critique.ts';

export type CritiqueToastPhase = 'processing' | 'completed' | 'error' | 'cancelled';

export interface CritiqueToastViewState {
  phase: CritiqueToastPhase;
  isTerminal: boolean;
  title: string;
  progress: number;
  accentColor: string;
  closeButtonTitle: string;
  telemetrySummary?: string;
}

export interface CritiqueLiveScoreChip {
  key: 'iaa' | 'iqa' | 'ista';
  label: 'IAA' | 'IQA' | 'ISTA';
  score: number;
  formatted: string;
}

const LIVE_SCORE_SPECS: ReadonlyArray<{
  key: CritiqueLiveScoreChip['key'];
  label: CritiqueLiveScoreChip['label'];
}> = [
  { key: 'iaa', label: 'IAA' },
  { key: 'iqa', label: 'IQA' },
  { key: 'ista', label: 'ISTA' },
];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Normalizes a raw progress value to a clamped integer within 0..100,
 * returning the clamped fallback when input is non-finite or non-numeric.
 */
export function normalizeCritiqueProgress(progress: unknown, fallback = 0): number {
  const safeFallback = isFiniteNumber(fallback)
    ? Math.max(0, Math.min(100, Math.round(fallback)))
    : 0;
  if (!isFiniteNumber(progress)) {
    return safeFallback;
  }
  return Math.max(0, Math.min(100, Math.round(progress)));
}

/**
 * Formats elapsed critique seconds as `mm:ss` when finite and non-negative.
 */
export function formatCritiqueElapsedTime(elapsedSec?: number | null): string | null {
  if (!isFiniteNumber(elapsedSec) || elapsedSec < 0) return null;
  const totalSeconds = Math.floor(elapsedSec);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatGeneratingMetric(
  generatedTokens?: number | null,
  tokensPerSec?: number | null
): string | null {
  if (!isFiniteNumber(generatedTokens) || generatedTokens <= 0) return null;
  if (isFiniteNumber(tokensPerSec) && tokensPerSec > 0) {
    return `${generatedTokens} tok · ${tokensPerSec.toFixed(1)} tok/s`;
  }
  return `${generatedTokens} tok`;
}

function formatPrefillMetric(
  promptTokens?: number | null,
  promptTps?: number | null
): string | null {
  if (!isFiniteNumber(promptTokens) || promptTokens <= 0) return null;
  if (isFiniteNumber(promptTps) && promptTps > 0) {
    return `Prefill ${promptTokens} tok (${promptTps.toFixed(1)} tok/s)`;
  }
  return `Prefill ${promptTokens} tok`;
}

function formatItemProgressMetric(
  loadedItems?: number | null,
  totalItems?: number | null,
  unitSuffix = ''
): string | null {
  if (!isFiniteNumber(loadedItems) || loadedItems < 0) return null;
  if (!isFiniteNumber(totalItems) || totalItems <= 0) return null;
  return unitSuffix ? `${loadedItems}/${totalItems} ${unitSuffix}` : `${loadedItems}/${totalItems}`;
}

/**
 * Formats the primary phase-specific telemetry metric from a critique status payload.
 */
export function formatCritiquePhaseMetric(critiqueStatus: CritiqueStatus | null): string | null {
  if (!critiqueStatus) return null;
  const { sub_phase: subPhase, loaded_items: loadedItems, total_items: totalItems } = critiqueStatus;
  if (subPhase === 'loading_model') return formatItemProgressMetric(loadedItems, totalItems, '텐서');
  if (subPhase === 'scoring') return formatItemProgressMetric(loadedItems, totalItems, '항목');
  if (subPhase === 'prefill') return formatPrefillMetric(critiqueStatus.prompt_tokens, critiqueStatus.prompt_tps);
  if (subPhase === 'generating') return formatGeneratingMetric(critiqueStatus.generated_tokens, critiqueStatus.tokens_per_sec);
  if (subPhase === 'vision_encode') return '비전 인코딩';
  if (subPhase === 'saving') return '결과 저장';
  return (
    formatGeneratingMetric(critiqueStatus.generated_tokens, critiqueStatus.tokens_per_sec) ??
    formatItemProgressMetric(loadedItems, totalItems) ??
    (isFiniteNumber(critiqueStatus.prompt_tokens) && critiqueStatus.prompt_tokens > 0
      ? `Prefill ${critiqueStatus.prompt_tokens} tok`
      : null)
  );
}

/**
 * Joins model name, phase metric, and elapsed time for the progress widget subtitle.
 */
export function formatCritiqueTelemetryLine(critiqueStatus: CritiqueStatus | null): string | null {
  if (!critiqueStatus) return null;
  const modelName = critiqueStatus.model_name?.trim() || null;
  const phaseMetric = formatCritiquePhaseMetric(critiqueStatus);
  const elapsedLabel = formatCritiqueElapsedTime(critiqueStatus.elapsed_sec);
  const segments = [modelName, phaseMetric, elapsedLabel].filter(
    (segment): segment is string => Boolean(segment)
  );
  return segments.length > 0 ? segments.join(' · ') : null;
}

function resolveCompactToastMetric(critiqueStatus: CritiqueStatus): string | null {
  const { sub_phase: subPhase, tokens_per_sec: tokensPerSec } = critiqueStatus;
  if (isFiniteNumber(tokensPerSec) && tokensPerSec > 0) {
    return `${tokensPerSec.toFixed(1)} tok/s`;
  }
  if (subPhase === 'loading_model') {
    const loadingMetric = formatItemProgressMetric(
      critiqueStatus.loaded_items,
      critiqueStatus.total_items,
      '텐서'
    );
    if (loadingMetric) return loadingMetric;
  }
  if (subPhase === 'scoring') {
    const ratio = formatItemProgressMetric(critiqueStatus.loaded_items, critiqueStatus.total_items);
    if (ratio) return `VR ${ratio}`;
  }
  if (subPhase === 'prefill' && isFiniteNumber(critiqueStatus.prompt_tokens) && critiqueStatus.prompt_tokens > 0) {
    return `Prefill ${critiqueStatus.prompt_tokens} tok`;
  }
  if (isFiniteNumber(critiqueStatus.generated_tokens) && critiqueStatus.generated_tokens > 0) {
    return `${critiqueStatus.generated_tokens} tok`;
  }
  return critiqueStatus.model_name?.trim() || null;
}

/**
 * Formats a compact single-line telemetry summary for the 260px GlobalCritiqueToast.
 */
export function formatCritiqueToastTelemetrySummary(critiqueStatus: CritiqueStatus | null): string | null {
  if (!critiqueStatus) return null;
  const metricLabel = resolveCompactToastMetric(critiqueStatus);
  const elapsedLabel = formatCritiqueElapsedTime(critiqueStatus.elapsed_sec);
  const parts = [metricLabel, elapsedLabel].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Extracts finite live VR score chips (IAA, IQA, ISTA) in display order.
 */
export function extractCritiqueLiveScoreChips(
  critiqueStatus: CritiqueStatus | null
): CritiqueLiveScoreChip[] {
  const liveScores = critiqueStatus?.live_scores;
  if (!liveScores) return [];
  const chips: CritiqueLiveScoreChip[] = [];
  for (const spec of LIVE_SCORE_SPECS) {
    const rawScore = liveScores[spec.key];
    if (!isFiniteNumber(rawScore)) continue;
    chips.push({
      key: spec.key,
      label: spec.label,
      score: rawScore,
      formatted: Number.isInteger(rawScore) ? String(rawScore) : rawScore.toFixed(1),
    });
  }
  return chips;
}

export const CRITIQUE_TIMELINE_TOTAL_STEPS = 3;

export type CritiqueTimelineStepNumber = 1 | 2 | 3;
export type CritiqueTimelineStepState = 'done' | 'active' | 'pending' | 'skipped';
export type CritiqueSectionItemState = 'done' | 'active' | 'pending';
export type CritiqueStep3DetailMode = 'preparing' | 'checklist' | 'saving';

export const CRITIQUE_TIMELINE_STEPS: ReadonlyArray<{
  readonly step: CritiqueTimelineStepNumber;
  readonly label: string;
}> = [
  { step: 1, label: '시각 채점' },
  { step: 2, label: '지각 앵커' },
  { step: 3, label: '심층 비평' },
];

export const CRITIQUE_SECTION_LABELS = [
  '한 줄 총평',
  '미학 · EXIF 광학 진단',
  '구도 · 화질 결함 분석',
  '재촬영 · 보정 솔루션',
] as const;

export interface CritiqueSectionChecklistItem {
  index: 0 | 1 | 2 | 3;
  label: string;
  state: CritiqueSectionItemState;
  tokenLabel: string | null;
}

export interface CritiqueStep3DetailViewModel {
  mode: CritiqueStep3DetailMode;
  statusText: string;
  sections: CritiqueSectionChecklistItem[];
}

export interface CritiqueTimelineStepViewModel {
  step: CritiqueTimelineStepNumber;
  label: string;
  state: CritiqueTimelineStepState;
  headerMeta: string | null;
  collapsedBadge: string | null;
  detailText: string | null;
  showLiveScores: boolean;
  step3Detail: CritiqueStep3DetailViewModel | null;
}

export interface CritiqueTimelineViewModel {
  progress: number;
  elapsedLabel: string | null;
  activeStep: CritiqueTimelineStepNumber;
  liveScoreChips: CritiqueLiveScoreChip[];
  steps: [
    CritiqueTimelineStepViewModel,
    CritiqueTimelineStepViewModel,
    CritiqueTimelineStepViewModel,
  ];
}

const SECTION_INDICES: ReadonlyArray<0 | 1 | 2 | 3> = [0, 1, 2, 3];

const NON_GENERATING_SUB_PHASES: ReadonlySet<string> = new Set([
  'loading_model',
  'vision_encode',
  'scoring',
  'prefill',
  'saving',
]);

const SECTION_MESSAGE_FALLBACKS: ReadonlyArray<{
  index: 0 | 1 | 2 | 3;
  keywords: ReadonlyArray<string>;
}> = [
  { index: 3, keywords: ['[3/3]', '## 3.', '재촬영', '보정 솔루션'] },
  { index: 2, keywords: ['[2/3]', '## 2.', '구도 및 화질', '결함', '왜곡'] },
  { index: 1, keywords: ['[1/3]', '## 1.', '시각적 미학', 'EXIF 광학'] },
  { index: 0, keywords: ['한 줄 총평'] },
];

const STEP1_SUB_PHASE_LABELS: Readonly<Record<string, string>> = {
  loading_model: '가중치 적재',
  vision_encode: '이미지 특징 인코딩',
  scoring: '3-Way 점수 채점',
};

/**
 * Clamps any raw step value into the 3-step critique timeline range (1..3),
 * mapping legacy step 4 to 3 and invalid/non-finite values to 1.
 */
export function normalizeCritiqueTimelineStep(step: unknown): CritiqueTimelineStepNumber {
  if (!isFiniteNumber(step)) {
    return 1;
  }
  const roundedStep = Math.round(step);
  if (roundedStep <= 1) {
    return 1;
  }
  if (roundedStep >= CRITIQUE_TIMELINE_TOTAL_STEPS) {
    return 3;
  }
  return 2;
}

/**
 * Collects valid integer timeline step numbers (1..3) from an arbitrary skipped_steps input.
 */
export function normalizeCritiqueSkippedSteps(
  skippedSteps: unknown
): ReadonlySet<CritiqueTimelineStepNumber> {
  const normalized = new Set<CritiqueTimelineStepNumber>();
  if (!Array.isArray(skippedSteps)) {
    return normalized;
  }
  for (const rawStep of skippedSteps) {
    if (rawStep === 1 || rawStep === 2 || rawStep === 3) {
      normalized.add(rawStep);
    }
  }
  return normalized;
}

function toValidSectionIndex(value: unknown): 0 | 1 | 2 | 3 | null {
  if (value === 0 || value === 1 || value === 2 || value === 3) {
    return value;
  }
  return null;
}

function resolveSectionIndexFromMessage(message?: string | null): 0 | 1 | 2 | 3 | null {
  if (typeof message !== 'string' || !message.trim()) {
    return null;
  }
  for (const entry of SECTION_MESSAGE_FALLBACKS) {
    if (entry.keywords.some((keyword) => message.includes(keyword))) {
      return entry.index;
    }
  }
  return null;
}

/**
 * Resolves the active Step 3 checklist section index (0..3) from structured telemetry
 * or legacy status message keywords while returning null before generation begins.
 */
export function resolveCritiqueActiveSectionIndex(
  critiqueStatus: CritiqueStatus | null
): 0 | 1 | 2 | 3 | null {
  if (!critiqueStatus) {
    return null;
  }
  if (critiqueStatus.sub_phase && NON_GENERATING_SUB_PHASES.has(critiqueStatus.sub_phase)) {
    return null;
  }
  const explicitSection = toValidSectionIndex(critiqueStatus.active_section);
  if (explicitSection !== null) {
    return explicitSection;
  }
  if (critiqueStatus.active_section != null) {
    return null;
  }
  return resolveSectionIndexFromMessage(critiqueStatus.message);
}

/**
 * Resolves a timeline step state while prioritizing skipped steps even after completion
 * so Gemma-only fallback runs never mark skipped stages as completed.
 */
export function resolveCritiqueTimelineStepState(
  step: CritiqueTimelineStepNumber,
  activeStep: CritiqueTimelineStepNumber,
  skippedSteps: ReadonlySet<CritiqueTimelineStepNumber>,
  isCompleted = false
): CritiqueTimelineStepState {
  if (skippedSteps.has(step)) {
    return 'skipped';
  }
  if (isCompleted || step < activeStep) {
    return 'done';
  }
  if (step === activeStep) {
    return 'active';
  }
  return 'pending';
}

function resolveChecklistItemState(
  sectionIndex: 0 | 1 | 2 | 3,
  activeIndex: 0 | 1 | 2 | 3 | null
): CritiqueSectionItemState {
  if (activeIndex === null || sectionIndex < activeIndex) {
    return 'done';
  }
  if (sectionIndex === activeIndex) {
    return 'active';
  }
  return 'pending';
}

function buildStep3ChecklistSections(
  activeIndex: 0 | 1 | 2 | 3 | null,
  generatedTokens?: number | null
): CritiqueSectionChecklistItem[] {
  const activeTokenLabel =
    isFiniteNumber(generatedTokens) && generatedTokens > 0
      ? `(${generatedTokens} tok)`
      : null;

  return SECTION_INDICES.map((sectionIndex) => {
    const itemState = resolveChecklistItemState(sectionIndex, activeIndex);
    return {
      index: sectionIndex,
      label: CRITIQUE_SECTION_LABELS[sectionIndex],
      state: itemState,
      tokenLabel: itemState === 'active' ? activeTokenLabel : null,
    };
  });
}

/**
 * Resolves the Step 3 expanded panel view model across preparing, checklist, and saving modes.
 */
export function resolveCritiqueStep3Detail(
  critiqueStatus: CritiqueStatus | null
): CritiqueStep3DetailViewModel {
  const subPhase = critiqueStatus?.sub_phase;
  if (subPhase === 'saving') {
    return {
      mode: 'saving',
      statusText: '결과 저장 중...',
      sections: buildStep3ChecklistSections(null),
    };
  }
  if (subPhase === 'loading_model') {
    const modelName = critiqueStatus?.model_name?.trim() || 'Gemma 4 12B';
    return { mode: 'preparing', statusText: `${modelName} 메모리 적재 중`, sections: [] };
  }
  if (subPhase === 'prefill') {
    const promptTokens = critiqueStatus?.prompt_tokens;
    const statusText =
      isFiniteNumber(promptTokens) && promptTokens > 0
        ? `프롬프트 분석 중 · Prefill ${promptTokens} tok`
        : '프롬프트 분석 중';
    return { mode: 'preparing', statusText, sections: [] };
  }
  const activeIdx = resolveCritiqueActiveSectionIndex(critiqueStatus);
  if (activeIdx === null) {
    return { mode: 'preparing', statusText: '비평 작성 준비 중', sections: [] };
  }
  return {
    mode: 'checklist',
    statusText: CRITIQUE_SECTION_LABELS[activeIdx],
    sections: buildStep3ChecklistSections(activeIdx, critiqueStatus?.generated_tokens),
  };
}

function joinTelemetryMeta(modelName: string | null, metric: string | null): string | null {
  if (modelName && metric) {
    return `${modelName} · ${metric}`;
  }
  return modelName ?? metric;
}

function resolveStep1HeaderMeta(critiqueStatus: CritiqueStatus): string | null {
  const modelName = critiqueStatus.model_name?.trim() || null;
  const subPhase = critiqueStatus.sub_phase;
  if (subPhase === 'loading_model') {
    const tensorMetric = formatItemProgressMetric(
      critiqueStatus.loaded_items,
      critiqueStatus.total_items,
      '텐서'
    );
    return joinTelemetryMeta(modelName, tensorMetric);
  }
  if (subPhase === 'scoring') {
    const itemMetric = formatItemProgressMetric(
      critiqueStatus.loaded_items,
      critiqueStatus.total_items,
      '항목'
    );
    return joinTelemetryMeta(modelName, itemMetric);
  }
  if (subPhase === 'vision_encode') {
    return joinTelemetryMeta(modelName, '비전 인코딩');
  }
  return modelName;
}

function resolveStepRateHeaderMeta(critiqueStatus: CritiqueStatus): string | null {
  const modelName = critiqueStatus.model_name?.trim() || null;
  if (isFiniteNumber(critiqueStatus.tokens_per_sec) && critiqueStatus.tokens_per_sec > 0) {
    return joinTelemetryMeta(modelName, `${critiqueStatus.tokens_per_sec.toFixed(1)} tok/s`);
  }
  if (
    critiqueStatus.sub_phase === 'prefill' &&
    isFiniteNumber(critiqueStatus.prompt_tps) &&
    critiqueStatus.prompt_tps > 0
  ) {
    return joinTelemetryMeta(modelName, `${critiqueStatus.prompt_tps.toFixed(1)} tok/s`);
  }
  return modelName;
}

function resolveTimelineHeaderMeta(
  step: CritiqueTimelineStepNumber,
  critiqueStatus: CritiqueStatus | null
): string | null {
  if (!critiqueStatus) {
    return null;
  }
  if (step === 1) {
    return resolveStep1HeaderMeta(critiqueStatus);
  }
  return resolveStepRateHeaderMeta(critiqueStatus);
}

function resolveTimelineCollapsedBadge(
  step: CritiqueTimelineStepNumber,
  state: CritiqueTimelineStepState,
  hasLiveScoreChips: boolean
): string | null {
  if (state === 'skipped') {
    return '생략';
  }
  if (state === 'done') {
    return step === 1 && hasLiveScoreChips ? null : '완료';
  }
  return null;
}

function resolveTimelineStepDetailText(
  step: CritiqueTimelineStepNumber,
  critiqueStatus: CritiqueStatus | null
): string | null {
  if (step === 3) {
    return null;
  }
  if (step === 1) {
    const subPhase = critiqueStatus?.sub_phase;
    if (subPhase && subPhase in STEP1_SUB_PHASE_LABELS) {
      return STEP1_SUB_PHASE_LABELS[subPhase];
    }
    return 'AI 모델 추론 진행 중';
  }
  if (critiqueStatus?.sub_phase === 'prefill') {
    const promptTokens = critiqueStatus.prompt_tokens;
    return isFiniteNumber(promptTokens) && promptTokens > 0
      ? `프롬프트 분석 (Prefill ${promptTokens} tok)`
      : '프롬프트 분석 중';
  }
  const generatedTokens = critiqueStatus?.generated_tokens;
  return isFiniteNumber(generatedTokens) && generatedTokens > 0
    ? `영문 지각 앵커 추출 (${generatedTokens} tok)`
    : '영문 지각 앵커 추출 중';
}

interface TimelineStepBuildContext {
  critiqueStatus: CritiqueStatus | null;
  activeStep: CritiqueTimelineStepNumber;
  skippedSteps: ReadonlySet<CritiqueTimelineStepNumber>;
  isCompleted: boolean;
  hasLiveScoreChips: boolean;
}

function buildTimelineStepViewModel(
  stepMeta: { readonly step: CritiqueTimelineStepNumber; readonly label: string },
  context: TimelineStepBuildContext
): CritiqueTimelineStepViewModel {
  const { step, label } = stepMeta;
  const state = resolveCritiqueTimelineStepState(
    step,
    context.activeStep,
    context.skippedSteps,
    context.isCompleted
  );
  const isActive = state === 'active';
  const showLiveScores =
    step === 1 && (state === 'done' || state === 'active') && context.hasLiveScoreChips;

  return {
    step,
    label,
    state,
    headerMeta: isActive ? resolveTimelineHeaderMeta(step, context.critiqueStatus) : null,
    collapsedBadge: resolveTimelineCollapsedBadge(step, state, context.hasLiveScoreChips),
    detailText: isActive ? resolveTimelineStepDetailText(step, context.critiqueStatus) : null,
    showLiveScores,
    step3Detail: isActive && step === 3 ? resolveCritiqueStep3Detail(context.critiqueStatus) : null,
  };
}

/**
 * Builds the 3-step vertical timeline accordion view model from CritiqueStatus telemetry,
 * clamping legacy or missing inputs without exposing NaN or undefined strings.
 */
export function buildCritiqueTimelineViewModel(
  critiqueStatus: CritiqueStatus | null
): CritiqueTimelineViewModel {
  const progress = normalizeCritiqueProgress(critiqueStatus?.progress, 5);
  const elapsedLabel = formatCritiqueElapsedTime(critiqueStatus?.elapsed_sec);
  const activeStep = normalizeCritiqueTimelineStep(critiqueStatus?.step);
  const skippedSteps = normalizeCritiqueSkippedSteps(critiqueStatus?.skipped_steps);
  const liveScoreChips = extractCritiqueLiveScoreChips(critiqueStatus);
  const isCompleted = Boolean(
    critiqueStatus &&
      critiqueStatus.status !== 'error' &&
      critiqueStatus.status !== 'cancelled' &&
      (critiqueStatus.status === 'completed' || progress === 100)
  );
  const stepContext: TimelineStepBuildContext = {
    critiqueStatus,
    activeStep,
    skippedSteps,
    isCompleted,
    hasLiveScoreChips: liveScoreChips.length > 0,
  };
  const [step1Meta, step2Meta, step3Meta] = CRITIQUE_TIMELINE_STEPS;

  return {
    progress,
    elapsedLabel,
    activeStep,
    liveScoreChips,
    steps: [
      buildTimelineStepViewModel(step1Meta, stepContext),
      buildTimelineStepViewModel(step2Meta, stepContext),
      buildTimelineStepViewModel(step3Meta, stepContext),
    ],
  };
}

export type CritiqueRecoveryResult =
  | { status: 'completed'; critique: string }
  | { status: 'cancelled'; critique: null }
  | { status: 'aborted'; critique: null }
  | { status: 'timeout'; critique: null };

export interface CritiqueRecoveryPollOptions {
  maxAttempts?: number;
  intervalMs?: number;
  maxConsecutiveIdle?: number;
}

export interface CritiqueRecoveryDeps {
  photoId: string;
  signal: AbortSignal;
  recoverCritique: (photoId: string, signal: AbortSignal) => Promise<CritiqueRecoveryResult>;
  getSelectedPhotoId: () => string | null;
  onRecoveredCritique: (critiqueText: string) => void;
  onRecoveryFailed: () => void;
  onRecoveryCancelled?: () => void;
  invalidateCritiqueQueries: (photoId: string) => void;
}

export class CritiqueRecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CritiqueRecoveryError';
  }
}

export function isTerminalCritiqueStatus(critiqueStatus: CritiqueStatus): boolean {
  return (
    critiqueStatus.status === 'completed' ||
    critiqueStatus.status === 'error' ||
    critiqueStatus.status === 'cancelled' ||
    critiqueStatus.progress === 100
  );
}

/**
 * Resolves GlobalCritiqueToast presentation state by prioritizing explicit error/cancelled
 * terminal statuses ahead of completion/progress checks so failures never render as success.
 */
export function resolveCritiqueToastViewState(
  critiqueStatus: CritiqueStatus | null
): CritiqueToastViewState {
  if (critiqueStatus?.status === 'error') {
    return {
      phase: 'error',
      isTerminal: true,
      title: critiqueStatus.message || '비평 생성 중 오류가 발생했습니다.',
      progress: 0,
      accentColor: 'var(--status-danger)',
      closeButtonTitle: '닫기',
    };
  }
  if (critiqueStatus?.status === 'cancelled') {
    return {
      phase: 'cancelled',
      isTerminal: true,
      title: critiqueStatus.message || '비평 생성이 중단되었습니다.',
      progress: 0,
      accentColor: 'var(--text-muted)',
      closeButtonTitle: '닫기',
    };
  }
  if (critiqueStatus?.status === 'completed' || critiqueStatus?.progress === 100) {
    const completedProgress = normalizeCritiqueProgress(critiqueStatus.progress, 100);
    return {
      phase: 'completed',
      isTerminal: true,
      title: '비평 생성 완료',
      progress: completedProgress > 0 ? completedProgress : 100,
      accentColor: 'var(--accent-focal)',
      closeButtonTitle: '닫기',
    };
  }
  const normalizedProgress = normalizeCritiqueProgress(critiqueStatus?.progress, 5);
  const activeProgress = normalizedProgress > 0 ? normalizedProgress : 5;
  const telemetrySummary = formatCritiqueToastTelemetrySummary(critiqueStatus);
  return {
    phase: 'processing',
    isTerminal: false,
    title: critiqueStatus?.message || '비평 생성 진행 중',
    progress: activeProgress,
    accentColor: 'var(--accent-focal)',
    closeButtonTitle: '비평 중단',
    ...(telemetrySummary ? { telemetrySummary } : {}),
  };
}

function sleepWithAbort(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timerId);
      resolve();
    };
    const timerId = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchCritiqueStatusSafely(
  photoId: string,
  getCritiqueStatus: (id: string) => Promise<CritiqueStatus>
): Promise<CritiqueStatus | null> {
  try {
    return await getCritiqueStatus(photoId);
  } catch (error: unknown) {
    console.debug('[useCritiqueStatusPolling] Transient critique recovery poll error:', error);
    return null;
  }
}

function evaluateRecoveryPollStatus(critiqueStatus: CritiqueStatus): CritiqueRecoveryResult | null {
  if (critiqueStatus.status === 'error') {
    throw new CritiqueRecoveryError(critiqueStatus.message || '비평 생성 오류');
  }
  if (critiqueStatus.status === 'cancelled') {
    return { status: 'cancelled', critique: null };
  }
  if (critiqueStatus.status === 'completed') {
    if (critiqueStatus.critique && critiqueStatus.critique.trim()) {
      return { status: 'completed', critique: critiqueStatus.critique };
    }
    throw new CritiqueRecoveryError(critiqueStatus.message || '비평 결과가 비어 있습니다.');
  }
  return null;
}

/**
 * Polls critique status after a disconnect while keeping transient fetch catch scoped
 * strictly to network calls so backend error statuses propagate immediately.
 */
export async function pollAndRecoverCritiqueWith(
  photoId: string,
  signal: AbortSignal,
  getCritiqueStatus: (id: string) => Promise<CritiqueStatus>,
  options?: CritiqueRecoveryPollOptions
): Promise<CritiqueRecoveryResult> {
  const maxAttempts = options?.maxAttempts ?? 35;
  const intervalMs = options?.intervalMs ?? 1500;
  const maxConsecutiveIdle = options?.maxConsecutiveIdle ?? 3;
  let consecutiveIdleCount = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) {
      return { status: 'aborted', critique: null };
    }
    const critiqueStatus = await fetchCritiqueStatusSafely(photoId, getCritiqueStatus);
    if (critiqueStatus) {
      const terminalResult = evaluateRecoveryPollStatus(critiqueStatus);
      if (terminalResult) {
        return terminalResult;
      }
      consecutiveIdleCount = critiqueStatus.status === 'idle' ? consecutiveIdleCount + 1 : 0;
      if (consecutiveIdleCount >= maxConsecutiveIdle) {
        return { status: 'timeout', critique: null };
      }
    }
    await sleepWithAbort(intervalMs, signal);
  }
  return signal.aborted ? { status: 'aborted', critique: null } : { status: 'timeout', critique: null };
}

/**
 * Handles critique request failure recovery while preserving existing critique text
 * when the critique run was cancelled or aborted instead of failing.
 */
export async function recoverInterruptedCritique(
  deps: CritiqueRecoveryDeps,
  originalError: unknown
): Promise<void> {
  if ((originalError instanceof Error && originalError.name === 'AbortError') || deps.signal.aborted) {
    return;
  }
  try {
    const recoveryResult = await deps.recoverCritique(deps.photoId, deps.signal);
    if (deps.signal.aborted || recoveryResult.status === 'aborted') {
      return;
    }
    if (recoveryResult.status === 'cancelled') {
      deps.onRecoveryCancelled?.();
      deps.invalidateCritiqueQueries(deps.photoId);
      return;
    }
    if (recoveryResult.status === 'completed') {
      if (deps.getSelectedPhotoId() === deps.photoId) {
        deps.onRecoveredCritique(recoveryResult.critique);
      }
      deps.invalidateCritiqueQueries(deps.photoId);
      return;
    }
  } catch (recoverError: unknown) {
    console.warn('Critique recovery attempt error:', recoverError);
  }
  console.error('Failed to generate critique:', originalError);
  deps.onRecoveryFailed();
}

export interface WakeCritiqueSyncDeps {
  activeJobPhotoId: string | null;
  generatingPhotoIds: Iterable<string>;
  selectedPhotoId: string | null;
  getCritiqueStatus: (photoId: string) => Promise<CritiqueStatus>;
  isMounted: () => boolean;
  getSelectedPhotoId: () => string | null;
  onCompleted: (photoId: string, critiqueText: string, isSelected: boolean) => void;
  invalidateCritiqueQueries: (photoId: string) => void;
}

export async function syncCritiquesOnWakeUp(deps: WakeCritiqueSyncDeps): Promise<void> {
  const candidateIds = new Set<string>(deps.generatingPhotoIds);
  if (deps.activeJobPhotoId) candidateIds.add(deps.activeJobPhotoId);
  if (deps.selectedPhotoId) candidateIds.add(deps.selectedPhotoId);
  for (const targetId of candidateIds) {
    try {
      const critiqueStatus = await deps.getCritiqueStatus(targetId);
      if (critiqueStatus.status !== 'completed' || !critiqueStatus.critique) continue;
      if (deps.isMounted()) {
        deps.onCompleted(targetId, critiqueStatus.critique, deps.getSelectedPhotoId() === targetId);
      }
      deps.invalidateCritiqueQueries(targetId);
    } catch (error: unknown) {
      console.debug('[usePhotoDetail] Wake-up critique status sync skipped:', error);
    }
  }
}
