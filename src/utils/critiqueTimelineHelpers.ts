import type { CritiqueStatus } from '../types/critique.ts';
import {
  formatCritiqueElapsedTime,
  formatItemProgressMetric,
  isFiniteNumber,
  normalizeCritiqueProgress,
} from './critiqueStatusHelpers.ts';

export const CRITIQUE_TIMELINE_TOTAL_STEPS = 3;

export type CritiqueLiveScoreChipKey = 'iaa' | 'iqa' | 'ista' | 'overall';
export type CritiqueLiveScoreChipVariant = 'neutral' | 'accent';

export interface CritiqueLiveScoreChip {
  key: CritiqueLiveScoreChipKey;
  label: 'IAA' | 'IQA' | 'ISTA' | '종합';
  score: number;
  formatted: string;
  variant: CritiqueLiveScoreChipVariant;
}

export type CritiqueTimelineStepNumber = 1 | 2 | 3;
export type CritiqueTimelineStepState = 'done' | 'active' | 'pending' | 'skipped';
export type CritiqueSectionItemState = 'done' | 'active' | 'pending';
export type CritiqueStep3DetailMode = 'preparing' | 'checklist' | 'polishing' | 'saving';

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
}

export interface CritiqueStep3DetailViewModel {
  mode: CritiqueStep3DetailMode;
  statusText: string;
  cacheHint: string | null;
  sections: CritiqueSectionChecklistItem[];
}

export interface CritiqueTimelineStepViewModel {
  step: CritiqueTimelineStepNumber;
  label: string;
  state: CritiqueTimelineStepState;
  headerMeta: string | null;
  modelLabel: string | null;
  tokenBudgetLabel: string | null;
  expandedSubLabel: string | null;
  collapsedBadge: string | null;
  durationLabel: string | null;
  detailText: string | null;
  loadingRatio: number | null;
  isWaiting: boolean;
  showLiveScores: boolean;
  step3Detail: CritiqueStep3DetailViewModel | null;
}

export interface CritiqueTimelineViewModel {
  progress: number;
  elapsedLabel: string | null;
  etaLabel: string | null;
  activeStep: CritiqueTimelineStepNumber;
  liveScoreChips: CritiqueLiveScoreChip[];
  steps: [
    CritiqueTimelineStepViewModel,
    CritiqueTimelineStepViewModel,
    CritiqueTimelineStepViewModel,
  ];
}

const LIVE_SCORE_SPECS: ReadonlyArray<{
  key: CritiqueLiveScoreChipKey;
  label: CritiqueLiveScoreChip['label'];
  variant: CritiqueLiveScoreChipVariant;
}> = [
  { key: 'iaa', label: 'IAA', variant: 'neutral' },
  { key: 'iqa', label: 'IQA', variant: 'neutral' },
  { key: 'ista', label: 'ISTA', variant: 'neutral' },
  { key: 'overall', label: '종합', variant: 'accent' },
];

const SECTION_INDICES: ReadonlyArray<0 | 1 | 2 | 3> = [0, 1, 2, 3];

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
 * Extracts finite live VR score chips (neutral IAA/IQA/ISTA + accent 종합) in display order.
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
      variant: spec.variant,
    });
  }
  return chips;
}

/**
 * Formats estimated remaining time only during active token generation after warm-up (>= 10 tok).
 */
export function formatCritiqueEtaLabel(critiqueStatus: CritiqueStatus | null): string | null {
  if (critiqueStatus?.sub_phase !== 'generating') return null;
  const generatedTokens = critiqueStatus.generated_tokens;
  const expectedTokens = critiqueStatus.expected_tokens;
  const tokensPerSec = critiqueStatus.tokens_per_sec;
  if (!isFiniteNumber(generatedTokens) || generatedTokens < 10) return null;
  if (!isFiniteNumber(expectedTokens) || expectedTokens <= 0) return null;
  if (!isFiniteNumber(tokensPerSec) || tokensPerSec <= 0) return null;
  if (generatedTokens >= expectedTokens) return '마무리 중';
  const remainingSec = Math.round((expectedTokens - generatedTokens) / tokensPerSec);
  if (remainingSec <= 0) return '마무리 중';
  if (remainingSec < 60) return `~${remainingSec}초 남음`;
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `~${mins}분 ${secs}초 남음`;
}

/**
 * Formats generated token count with optional EMA expected-token budget (`615 / ~1,400 tok`).
 */
export function formatCritiqueTokenBudget(
  generatedTokens?: number | null,
  expectedTokens?: number | null
): string | null {
  if (!isFiniteNumber(generatedTokens) || generatedTokens <= 0) return null;
  const formattedGenerated = Math.round(generatedTokens).toLocaleString('en-US');
  if (isFiniteNumber(expectedTokens) && expectedTokens > 0) {
    const formattedExpected = Math.round(expectedTokens).toLocaleString('en-US');
    return `${formattedGenerated} / ~${formattedExpected} tok`;
  }
  return `${formattedGenerated} tok`;
}

/**
 * Formats a completed timeline step duration as `11.2s` or `1m 05s` when finite and non-negative.
 */
export function formatCritiqueStepDuration(durationSec?: number | null): string | null {
  if (!isFiniteNumber(durationSec) || durationSec < 0) return null;
  const roundedTenths = Math.round(durationSec * 10) / 10;
  if (roundedTenths < 60) return `${roundedTenths.toFixed(1)}s`;
  const wholeSecs = Math.round(durationSec);
  const mins = Math.floor(wholeSecs / 60);
  const secs = wholeSecs % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

/**
 * Computes clamped 0..1 weight-loading ratio during `loading_model`, returning null otherwise.
 */
export function resolveCritiqueLoadingRatio(critiqueStatus: CritiqueStatus | null): number | null {
  if (critiqueStatus?.sub_phase !== 'loading_model') return null;
  const loaded = critiqueStatus.loaded_items;
  const total = critiqueStatus.total_items;
  if (!isFiniteNumber(loaded) || loaded < 0) return null;
  if (!isFiniteNumber(total) || total <= 0) return null;
  return Math.max(0, Math.min(1, loaded / total));
}

/**
 * Clamps any raw step value into the 3-step critique timeline range (1..3),
 * mapping legacy step 4 to 3 and invalid/non-finite values to 1.
 */
export function normalizeCritiqueTimelineStep(step: unknown): CritiqueTimelineStepNumber {
  if (!isFiniteNumber(step)) return 1;
  const roundedStep = Math.round(step);
  if (roundedStep <= 1) return 1;
  if (roundedStep >= CRITIQUE_TIMELINE_TOTAL_STEPS) return 3;
  return 2;
}

/**
 * Collects valid integer timeline step numbers (1..3) from an arbitrary skipped_steps input.
 */
export function normalizeCritiqueSkippedSteps(
  skippedSteps: unknown
): ReadonlySet<CritiqueTimelineStepNumber> {
  const normalized = new Set<CritiqueTimelineStepNumber>();
  if (!Array.isArray(skippedSteps)) return normalized;
  for (const rawStep of skippedSteps) {
    if (rawStep === 1 || rawStep === 2 || rawStep === 3) {
      normalized.add(rawStep);
    }
  }
  return normalized;
}

function toValidSectionIndex(value: unknown): 0 | 1 | 2 | 3 | null {
  if (value === 0 || value === 1 || value === 2 || value === 3) return value;
  return null;
}

function resolveSectionIndexFromMessage(message?: string | null): 0 | 1 | 2 | 3 | null {
  if (typeof message !== 'string' || !message.trim()) return null;
  for (const entry of SECTION_MESSAGE_FALLBACKS) {
    if (entry.keywords.some((keyword) => message.includes(keyword))) {
      return entry.index;
    }
  }
  return null;
}

/**
 * Resolves the active Step 3 checklist section index (0..3) from structured telemetry
 * or legacy status message keywords while returning null outside active generation.
 */
export function resolveCritiqueActiveSectionIndex(
  critiqueStatus: CritiqueStatus | null
): 0 | 1 | 2 | 3 | null {
  if (!critiqueStatus) return null;
  if (critiqueStatus.sub_phase && critiqueStatus.sub_phase !== 'generating') return null;
  const explicitSection = toValidSectionIndex(critiqueStatus.active_section);
  if (explicitSection !== null) return explicitSection;
  if (critiqueStatus.active_section != null) return null;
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
  if (skippedSteps.has(step)) return 'skipped';
  if (isCompleted || step < activeStep) return 'done';
  if (step === activeStep) return 'active';
  return 'pending';
}

function resolveChecklistItemState(
  sectionIndex: 0 | 1 | 2 | 3,
  activeIndex: 0 | 1 | 2 | 3 | null
): CritiqueSectionItemState {
  if (activeIndex === null || sectionIndex < activeIndex) return 'done';
  if (sectionIndex === activeIndex) return 'active';
  return 'pending';
}

function buildStep3ChecklistSections(
  activeIndex: 0 | 1 | 2 | 3 | null
): CritiqueSectionChecklistItem[] {
  return SECTION_INDICES.map((sectionIndex) => ({
    index: sectionIndex,
    label: CRITIQUE_SECTION_LABELS[sectionIndex],
    state: resolveChecklistItemState(sectionIndex, activeIndex),
  }));
}

function resolveStep3PreparingDetail(
  critiqueStatus: CritiqueStatus | null
): CritiqueStep3DetailViewModel {
  const subPhase = critiqueStatus?.sub_phase;
  const cacheHint = critiqueStatus?.model_cache_hit === true ? '메모리 캐시 유지' : null;
  if (subPhase === 'loading_model') {
    const modelName = critiqueStatus?.model_name?.trim() || 'Gemma 4 12B';
    return {
      mode: 'preparing',
      statusText: `${modelName} 메모리 적재 중`,
      cacheHint: null,
      sections: [],
    };
  }
  if (subPhase === 'prefill') {
    const promptTokens = critiqueStatus?.prompt_tokens;
    const statusText =
      isFiniteNumber(promptTokens) && promptTokens > 0
        ? `프롬프트 분석 중 · Prefill ${promptTokens} tok`
        : '프롬프트 분석 중';
    return { mode: 'preparing', statusText, cacheHint, sections: [] };
  }
  const fallbackText = critiqueStatus?.message?.trim() || '비평 작성 준비 중';
  return { mode: 'preparing', statusText: fallbackText, cacheHint, sections: [] };
}

/**
 * Resolves the Step 3 expanded panel view model across preparing, checklist, polishing, and saving modes.
 */
export function resolveCritiqueStep3Detail(
  critiqueStatus: CritiqueStatus | null
): CritiqueStep3DetailViewModel {
  const subPhase = critiqueStatus?.sub_phase;
  if (subPhase === 'saving') {
    return {
      mode: 'saving',
      statusText: '결과 저장 중...',
      cacheHint: null,
      sections: buildStep3ChecklistSections(null),
    };
  }
  if (subPhase === 'polishing') {
    return {
      mode: 'polishing',
      statusText: '문서 양식 정돈 중...',
      cacheHint: null,
      sections: buildStep3ChecklistSections(null),
    };
  }
  if (subPhase === 'loading_model' || subPhase === 'prefill') {
    return resolveStep3PreparingDetail(critiqueStatus);
  }
  const activeIdx = resolveCritiqueActiveSectionIndex(critiqueStatus);
  if (activeIdx === null) {
    return resolveStep3PreparingDetail(critiqueStatus);
  }
  return {
    mode: 'checklist',
    statusText: CRITIQUE_SECTION_LABELS[activeIdx],
    cacheHint: null,
    sections: buildStep3ChecklistSections(activeIdx),
  };
}

function resolveStep1HeaderMeta(critiqueStatus: CritiqueStatus): string | null {
  const subPhase = critiqueStatus.sub_phase;
  if (subPhase === 'loading_model') {
    return formatItemProgressMetric(critiqueStatus.loaded_items, critiqueStatus.total_items, '텐서');
  }
  if (subPhase === 'scoring') {
    return formatItemProgressMetric(critiqueStatus.loaded_items, critiqueStatus.total_items, '항목');
  }
  if (subPhase === 'vision_encode') {
    return '비전 인코딩';
  }
  return null;
}

function resolveStepRateHeaderMeta(critiqueStatus: CritiqueStatus): string | null {
  if (isFiniteNumber(critiqueStatus.tokens_per_sec) && critiqueStatus.tokens_per_sec > 0) {
    return `${critiqueStatus.tokens_per_sec.toFixed(1)} tok/s`;
  }
  if (
    critiqueStatus.sub_phase === 'prefill' &&
    isFiniteNumber(critiqueStatus.prompt_tps) &&
    critiqueStatus.prompt_tps > 0
  ) {
    return `${critiqueStatus.prompt_tps.toFixed(1)} tok/s`;
  }
  return null;
}

function resolveTimelineHeaderMeta(
  step: CritiqueTimelineStepNumber,
  critiqueStatus: CritiqueStatus | null
): string | null {
  if (!critiqueStatus) return null;
  return step === 1
    ? resolveStep1HeaderMeta(critiqueStatus)
    : resolveStepRateHeaderMeta(critiqueStatus);
}

function resolveStepTokenBudget(
  step: CritiqueTimelineStepNumber,
  critiqueStatus: CritiqueStatus | null
): string | null {
  if (!critiqueStatus || step === 1) return null;
  const subPhase = critiqueStatus.sub_phase;
  if (step === 3 && subPhase === 'polishing') {
    return formatCritiqueTokenBudget(critiqueStatus.generated_tokens, null);
  }
  if (subPhase === 'generating' || !subPhase) {
    return formatCritiqueTokenBudget(
      critiqueStatus.generated_tokens,
      critiqueStatus.expected_tokens
    );
  }
  return null;
}

function resolveStepExpandedSubLabel(
  step: CritiqueTimelineStepNumber,
  modelLabel: string | null,
  tokenBudgetLabel: string | null
): string | null {
  if (step !== 3) return modelLabel;
  const parts = [modelLabel, tokenBudgetLabel].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : null;
}

function resolveTimelineCollapsedBadge(
  step: CritiqueTimelineStepNumber,
  state: CritiqueTimelineStepState,
  hasLiveScoreChips: boolean,
  durationLabel: string | null
): string | null {
  if (state === 'skipped') return '생략';
  if (state !== 'done') return null;
  if (step === 1 && hasLiveScoreChips) return durationLabel;
  return durationLabel ?? '완료';
}

function resolveTimelineStepDetailText(
  step: CritiqueTimelineStepNumber,
  critiqueStatus: CritiqueStatus | null,
  tokenBudgetLabel: string | null
): string | null {
  if (step === 3) return null;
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
  return tokenBudgetLabel ? `영문 지각 앵커 추출 (${tokenBudgetLabel})` : '영문 지각 앵커 추출 중';
}

function isWaitingSubPhase(subPhase?: string | null): boolean {
  return subPhase === 'loading_model' || subPhase === 'vision_encode' || subPhase === 'prefill';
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
  const modelLabel = isActive ? context.critiqueStatus?.model_name?.trim() || null : null;
  const tokenBudgetLabel = isActive ? resolveStepTokenBudget(step, context.critiqueStatus) : null;
  const durationLabel =
    state === 'done'
      ? formatCritiqueStepDuration(context.critiqueStatus?.step_durations?.[String(step)])
      : null;

  return {
    step,
    label,
    state,
    headerMeta: isActive ? resolveTimelineHeaderMeta(step, context.critiqueStatus) : null,
    modelLabel,
    tokenBudgetLabel,
    expandedSubLabel: isActive ? resolveStepExpandedSubLabel(step, modelLabel, tokenBudgetLabel) : null,
    collapsedBadge: resolveTimelineCollapsedBadge(
      step,
      state,
      context.hasLiveScoreChips,
      durationLabel
    ),
    durationLabel,
    detailText: isActive ? resolveTimelineStepDetailText(step, context.critiqueStatus, tokenBudgetLabel) : null,
    loadingRatio: isActive && step === 1 ? resolveCritiqueLoadingRatio(context.critiqueStatus) : null,
    isWaiting: isActive && isWaitingSubPhase(context.critiqueStatus?.sub_phase),
    showLiveScores:
      step === 1 && (state === 'done' || state === 'active') && context.hasLiveScoreChips,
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
  const etaLabel = formatCritiqueEtaLabel(critiqueStatus);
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
    etaLabel,
    activeStep,
    liveScoreChips,
    steps: [
      buildTimelineStepViewModel(step1Meta, stepContext),
      buildTimelineStepViewModel(step2Meta, stepContext),
      buildTimelineStepViewModel(step3Meta, stepContext),
    ],
  };
}
