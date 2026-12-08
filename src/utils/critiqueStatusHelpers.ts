import type { CritiqueStatus } from '../types/critique.ts';

export type CritiqueToastPhase = 'processing' | 'completed' | 'error' | 'cancelled';

export interface CritiqueToastViewState {
  phase: CritiqueToastPhase;
  isTerminal: boolean;
  title: string;
  progress: number;
  accentColor: string;
  closeButtonTitle: string;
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
      accentColor: '#ef4444',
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
    return {
      phase: 'completed',
      isTerminal: true,
      title: '비평 생성 완료',
      progress: critiqueStatus.progress > 0 ? critiqueStatus.progress : 100,
      accentColor: 'var(--accent-focal)',
      closeButtonTitle: '닫기',
    };
  }
  const activeProgress = critiqueStatus?.progress && critiqueStatus.progress > 0 ? critiqueStatus.progress : 5;
  return {
    phase: 'processing',
    isTerminal: false,
    title: critiqueStatus?.message || '비평 생성 진행 중',
    progress: activeProgress,
    accentColor: 'var(--accent-focal)',
    closeButtonTitle: '비평 중단',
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
