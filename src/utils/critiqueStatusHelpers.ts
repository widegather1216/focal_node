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

export function isFiniteNumber(value: unknown): value is number {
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

export function formatItemProgressMetric(
  loadedItems?: number | null,
  totalItems?: number | null,
  unitSuffix = ''
): string | null {
  if (!isFiniteNumber(loadedItems) || loadedItems < 0) return null;
  if (!isFiniteNumber(totalItems) || totalItems <= 0) return null;
  return unitSuffix ? `${loadedItems}/${totalItems} ${unitSuffix}` : `${loadedItems}/${totalItems}`;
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

export type CritiqueRecoveryResult =
  | { status: 'completed'; critique: string }
  | { status: 'cancelled'; critique: null }
  | { status: 'aborted'; critique: null }
  | { status: 'timeout'; critique: null };

export interface CritiqueRecoveryPollOptions {
  maxAttempts?: number;
  intervalMs?: number;
  maxConsecutiveIdle?: number;
  maxConsecutiveStale?: number;
  baselineUpdatedAt?: string | null;
  requestStartedAtMs?: number;
}

export interface CritiqueRecoveryDeps {
  photoId: string;
  signal: AbortSignal;
  baselineUpdatedAt?: string | null;
  requestStartedAtMs?: number;
  recoverCritique: (
    photoId: string,
    signal: AbortSignal,
    options?: CritiqueRecoveryPollOptions,
  ) => Promise<CritiqueRecoveryResult>;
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

const RECOVERY_CLOCK_SKEW_TOLERANCE_MS = 5000;
const ISO_NAIVE_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

function normalizeTimestampText(rawTimestamp: string | null | undefined): string | null {
  if (typeof rawTimestamp !== 'string') return null;
  const trimmed = rawTimestamp.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Parses an ISO timestamp as UTC when timezone offset is omitted so SQLite
 * naive UTC strings compare accurately against client UTC timestamps.
 */
export function parseCritiqueUtcTimestampMs(rawTimestamp: string | null | undefined): number | null {
  const trimmed = normalizeTimestampText(rawTimestamp);
  if (!trimmed) return null;
  const isoCandidate = trimmed.includes(' ') && !trimmed.includes('T')
    ? trimmed.replace(' ', 'T')
    : trimmed;
  const utcNormalized = ISO_NAIVE_DATETIME_RE.test(isoCandidate) ? `${isoCandidate}Z` : isoCandidate;
  const parsedMs = Date.parse(utcNormalized);
  return Number.isFinite(parsedMs) ? parsedMs : null;
}

/**
 * Rejects completed recovery poll responses that reflect pre-existing DB rows
 * rather than a newly finished critique run.
 */
export function isStaleCompletedCritique(
  critiqueStatus: CritiqueStatus,
  options?: CritiqueRecoveryPollOptions,
): boolean {
  const baselineRaw = normalizeTimestampText(options?.baselineUpdatedAt);
  const requestStartedAtMs = isFiniteNumber(options?.requestStartedAtMs) ? options.requestStartedAtMs : null;
  if (baselineRaw === null && requestStartedAtMs === null) {
    return false;
  }

  const updatedRaw = normalizeTimestampText(critiqueStatus.critique_updated_at);
  if (updatedRaw === null) {
    return baselineRaw !== null;
  }
  if (baselineRaw !== null && updatedRaw === baselineRaw) {
    return true;
  }

  const updatedMs = parseCritiqueUtcTimestampMs(updatedRaw);
  if (updatedMs === null) {
    return true;
  }
  if (baselineRaw !== null) {
    const baselineMs = parseCritiqueUtcTimestampMs(baselineRaw);
    if (baselineMs !== null && updatedMs <= baselineMs) {
      return true;
    }
  }
  if (requestStartedAtMs !== null && updatedMs < requestStartedAtMs - RECOVERY_CLOCK_SKEW_TOLERANCE_MS) {
    return true;
  }
  return false;
}

function evaluateRecoveryPollStatus(
  critiqueStatus: CritiqueStatus,
  options?: CritiqueRecoveryPollOptions,
): CritiqueRecoveryResult | null {
  if (critiqueStatus.status === 'error') {
    throw new CritiqueRecoveryError(critiqueStatus.message || '비평 생성 오류');
  }
  if (critiqueStatus.status === 'cancelled') {
    return { status: 'cancelled', critique: null };
  }
  if (critiqueStatus.status === 'completed') {
    if (isStaleCompletedCritique(critiqueStatus, options)) {
      return null;
    }
    if (critiqueStatus.critique && critiqueStatus.critique.trim()) {
      return { status: 'completed', critique: critiqueStatus.critique };
    }
    throw new CritiqueRecoveryError(critiqueStatus.message || '비평 결과가 비어 있습니다.');
  }
  return null;
}

interface RecoveryPollCounters {
  idle: number;
  stale: number;
}

function resolveRepeatedWaitTimeout(
  critiqueStatus: CritiqueStatus,
  counters: RecoveryPollCounters,
  maxConsecutiveIdle: number,
  maxConsecutiveStale: number,
): boolean {
  if (critiqueStatus.status === 'completed') {
    counters.stale += 1;
    counters.idle = 0;
    return counters.stale >= maxConsecutiveStale;
  }
  counters.stale = 0;
  counters.idle = critiqueStatus.status === 'idle' ? counters.idle + 1 : 0;
  return counters.idle >= maxConsecutiveIdle;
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
  const maxConsecutiveStale = options?.maxConsecutiveStale ?? maxConsecutiveIdle;
  const counters: RecoveryPollCounters = { idle: 0, stale: 0 };

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) {
      return { status: 'aborted', critique: null };
    }
    const critiqueStatus = await fetchCritiqueStatusSafely(photoId, getCritiqueStatus);
    if (critiqueStatus) {
      const terminalResult = evaluateRecoveryPollStatus(critiqueStatus, options);
      if (terminalResult) {
        return terminalResult;
      }
      if (resolveRepeatedWaitTimeout(critiqueStatus, counters, maxConsecutiveIdle, maxConsecutiveStale)) {
        return { status: 'timeout', critique: null };
      }
    }
    await sleepWithAbort(intervalMs, signal);
  }
  return signal.aborted ? { status: 'aborted', critique: null } : { status: 'timeout', critique: null };
}

function buildRecoveryPollOptions(
  deps: CritiqueRecoveryDeps,
): CritiqueRecoveryPollOptions | undefined {
  const hasBaseline = deps.baselineUpdatedAt !== undefined;
  const hasStartedAt = deps.requestStartedAtMs !== undefined;
  if (!hasBaseline && !hasStartedAt) {
    return undefined;
  }
  return {
    ...(hasBaseline ? { baselineUpdatedAt: deps.baselineUpdatedAt } : {}),
    ...(hasStartedAt ? { requestStartedAtMs: deps.requestStartedAtMs } : {}),
  };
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
    const recoveryOptions = buildRecoveryPollOptions(deps);
    const recoveryResult = recoveryOptions
      ? await deps.recoverCritique(deps.photoId, deps.signal, recoveryOptions)
      : await deps.recoverCritique(deps.photoId, deps.signal);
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
