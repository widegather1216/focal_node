import type { PhotoDetail } from '../types/photo.ts';
import type { CritiqueCancelResponse, CritiqueResponse } from '../types/critique.ts';
import type { CritiqueRecoveryDeps, CritiqueRecoveryResult } from './critiqueStatusHelpers.ts';

export const DEFAULT_CRITIQUE_ERROR_MESSAGE = '비평을 생성하는 도중 오류가 발생했습니다.';
const JOB_CLEANUP_DELAY_MS = 3500;

/**
 * Shared registry mapping active critique photo IDs to their AbortController so both
 * DetailPanel cancellation and GlobalCritiqueToast cancellation abort the live fetch.
 */
export const activeCritiqueAbortControllers = new Map<string, AbortController>();
const pendingPostControllers = new Map<string, AbortController>();
const postPendingListeners = new Set<() => void>();
let nextCritiqueRunKeySeq = 0;

function allocateCritiqueRunKey(): number {
  nextCritiqueRunKeySeq += 1;
  return nextCritiqueRunKeySeq;
}

function notifyPostPendingListeners(): void {
  postPendingListeners.forEach((listener) => listener());
}

function markCritiquePostPending(photoId: string, controller: AbortController): void {
  pendingPostControllers.set(photoId, controller);
  notifyPostPendingListeners();
}

function clearCritiquePostPending(photoId: string, controller?: AbortController): void {
  const existing = pendingPostControllers.get(photoId);
  if (!existing) return;
  if (controller && existing !== controller) return;
  pendingPostControllers.delete(photoId);
  notifyPostPendingListeners();
}

export function isCritiquePostPending(photoId: string | null | undefined): boolean {
  if (!photoId) return false;
  return pendingPostControllers.has(photoId);
}

export function subscribeCritiquePostPending(listener: () => void): () => void {
  postPendingListeners.add(listener);
  return () => {
    postPendingListeners.delete(listener);
  };
}

export interface CritiqueQueryClient {
  setQueryData: <T>(
    queryKey: readonly unknown[],
    updater: (existing: T | undefined) => T | undefined,
  ) => unknown;
  invalidateQueries: (filters: { queryKey: readonly unknown[] }) => Promise<void> | void;
}

export interface ExecuteCritiqueRequestDeps {
  photoId: string | null;
  fileName?: string;
  controllersByPhoto: Map<string, AbortController>;
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>;
  isGenerating: (photoId: string) => boolean;
  isMounted: () => boolean;
  getSelectedPhotoId: () => string | null;
  requestCritique: (photoId: string, signal: AbortSignal) => Promise<CritiqueResponse>;
  recoverCritique: (photoId: string, signal: AbortSignal) => Promise<CritiqueRecoveryResult>;
  recoverInterruptedCritique: (deps: CritiqueRecoveryDeps, originalError: unknown) => Promise<void>;
  addGeneratingPhotoId: (photoId: string) => void;
  removeGeneratingPhotoId: (photoId: string) => void;
  setActiveCritiqueJob: (job: { photoId: string; fileName?: string; runKey?: number } | null) => void;
  getActiveCritiqueJobPhotoId: () => string | null;
  onSetActiveCritiqueText: (critiqueText: string) => void;
  onSetError: (photoId: string, errorMessage: string) => void;
  onClearError: (photoId: string) => void;
  invalidateCritiqueQueries: (photoId: string) => void;
}

export interface ExecuteCritiqueCancelDeps {
  photoId: string | null;
  controllersByPhoto: Map<string, AbortController>;
  timersByPhoto?: Map<string, ReturnType<typeof setTimeout>>;
  isMounted: () => boolean;
  cancelCritique: (photoId: string) => Promise<CritiqueCancelResponse>;
  removeGeneratingPhotoId: (photoId: string) => void;
  getActiveCritiqueJobPhotoId: () => string | null;
  clearActiveCritiqueJob: () => void;
  onClearError?: (photoId: string) => void;
  invalidateCritiqueQueries?: (photoId: string) => void;
}

export function setCritiqueError(
  currentErrors: Readonly<Record<string, string>>,
  photoId: string,
  errorMessage: string,
): Record<string, string> {
  if (currentErrors[photoId] === errorMessage) {
    return currentErrors as Record<string, string>;
  }
  return { ...currentErrors, [photoId]: errorMessage };
}

export function clearCritiqueError(
  currentErrors: Readonly<Record<string, string>>,
  photoId: string,
): Record<string, string> {
  if (!Object.prototype.hasOwnProperty.call(currentErrors, photoId)) {
    return currentErrors as Record<string, string>;
  }
  const nextErrors: Record<string, string> = { ...currentErrors };
  delete nextErrors[photoId];
  return nextErrors;
}

export function registerCritiqueAbortController(
  controllersByPhoto: Map<string, AbortController>,
  photoId: string,
): AbortController {
  const existingController = controllersByPhoto.get(photoId);
  if (existingController) {
    existingController.abort();
  }
  const nextController = new AbortController();
  controllersByPhoto.set(photoId, nextController);
  return nextController;
}

export function releaseCritiqueAbortController(
  controllersByPhoto: Map<string, AbortController>,
  photoId: string,
  controller: AbortController,
): void {
  if (controllersByPhoto.get(photoId) === controller) controllersByPhoto.delete(photoId);
}

export function abortCritiqueControllerForPhoto(
  controllersByPhoto: Map<string, AbortController>,
  photoId: string,
): boolean {
  const existingController = controllersByPhoto.get(photoId);
  if (!existingController) return false;
  controllersByPhoto.delete(photoId);
  clearCritiquePostPending(photoId, existingController);
  existingController.abort();
  return true;
}

export function clearPhotoJobCleanupTimer(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
  photoId: string,
): void {
  const timerId = timersByPhoto.get(photoId);
  if (timerId !== undefined) {
    clearTimeout(timerId);
    timersByPhoto.delete(photoId);
  }
}

export function clearAllPhotoJobCleanupTimers(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
): void {
  timersByPhoto.forEach((timerId) => clearTimeout(timerId));
  timersByPhoto.clear();
}

export function schedulePhotoJobCleanupTimer(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
  photoId: string,
  onExpire: () => void,
  delayMs: number = JOB_CLEANUP_DELAY_MS,
): void {
  clearPhotoJobCleanupTimer(timersByPhoto, photoId);
  const timerId = setTimeout(() => {
    timersByPhoto.delete(photoId);
    onExpire();
  }, delayMs);
  timersByPhoto.set(photoId, timerId);
}

/**
 * Patches cached photoDetail critique fields to null synchronously so re-opening
 * DetailPanel or CritiqueDocumentModal never flashes deleted critique content,
 * then invalidates critiques and photoDetail queries.
 */
export function clearPhotoDetailCritiqueCache(
  queryClient: CritiqueQueryClient,
  photoId: string,
): void {
  queryClient.setQueryData<PhotoDetail | null>(['photoDetail', photoId], (existing) => {
    if (!existing) {
      return existing;
    }
    return {
      ...existing,
      ai_analysis: {
        ...existing.ai_analysis,
        critique: null,
        critique_en: null,
        overall_score: null,
        iaa_score: null,
        iqa_score: null,
        ista_score: null,
        critique_updated_at: null,
      },
    };
  });
  queryClient.invalidateQueries({ queryKey: ['critiques'] });
  queryClient.invalidateQueries({ queryKey: ['photoDetail', photoId] });
}

function createRecoveryDeps(
  deps: ExecuteCritiqueRequestDeps,
  photoId: string,
  signal: AbortSignal,
): CritiqueRecoveryDeps {
  return {
    photoId,
    signal,
    recoverCritique: deps.recoverCritique,
    getSelectedPhotoId: deps.getSelectedPhotoId,
    onRecoveredCritique: (recoveredCritique) => {
      if (!deps.isMounted()) return;
      deps.onClearError(photoId);
      deps.onSetActiveCritiqueText(recoveredCritique);
    },
    onRecoveryFailed: () => {
      if (deps.isMounted()) {
        deps.onSetError(photoId, DEFAULT_CRITIQUE_ERROR_MESSAGE);
      }
    },
    onRecoveryCancelled: () => {
      if (deps.isMounted()) {
        deps.onClearError(photoId);
      }
    },
    invalidateCritiqueQueries: deps.invalidateCritiqueQueries,
  };
}

function finalizeCritiqueRequest(
  deps: ExecuteCritiqueRequestDeps,
  photoId: string,
  abortController: AbortController,
): void {
  const ownsRequest = deps.controllersByPhoto.get(photoId) === abortController;
  releaseCritiqueAbortController(deps.controllersByPhoto, photoId, abortController);
  if (!ownsRequest) {
    return;
  }
  deps.removeGeneratingPhotoId(photoId);
  schedulePhotoJobCleanupTimer(deps.timersByPhoto, photoId, () => {
    if (deps.getActiveCritiqueJobPhotoId() === photoId && !deps.isGenerating(photoId)) {
      deps.setActiveCritiqueJob(null);
    }
  });
}

export async function executeCritiqueRequest(deps: ExecuteCritiqueRequestDeps): Promise<void> {
  const { photoId, controllersByPhoto, timersByPhoto } = deps;
  if (!photoId || deps.isGenerating(photoId) || controllersByPhoto.has(photoId)) {
    return;
  }

  clearPhotoJobCleanupTimer(timersByPhoto, photoId);
  const abortController = registerCritiqueAbortController(controllersByPhoto, photoId);
  markCritiquePostPending(photoId, abortController);
  if (deps.isMounted()) {
    deps.onClearError(photoId);
  }
  deps.addGeneratingPhotoId(photoId);
  deps.setActiveCritiqueJob({
    photoId,
    fileName: deps.fileName,
    runKey: allocateCritiqueRunKey(),
  });

  try {
    const critiqueResult = await deps.requestCritique(photoId, abortController.signal);
    clearCritiquePostPending(photoId, abortController);
    if (critiqueResult.status === 'cancelled' || abortController.signal.aborted) {
      return;
    }
    if (deps.isMounted()) {
      deps.onClearError(photoId);
      if (deps.getSelectedPhotoId() === photoId) {
        deps.onSetActiveCritiqueText(critiqueResult.critique);
      }
    }
    deps.invalidateCritiqueQueries(photoId);
  } catch (caughtError: unknown) {
    clearCritiquePostPending(photoId, abortController);
    await deps.recoverInterruptedCritique(
      createRecoveryDeps(deps, photoId, abortController.signal),
      caughtError,
    );
  } finally {
    clearCritiquePostPending(photoId, abortController);
    finalizeCritiqueRequest(deps, photoId, abortController);
  }
}

export interface ExecuteCritiqueDeleteDeps {
  photoId: string | null;
  queryClient: CritiqueQueryClient;
  isMounted: () => boolean;
  getSelectedPhotoId: () => string | null;
  deleteCritique: (photoId: string) => Promise<unknown>;
  onClearError: (photoId: string) => void;
  onClearActiveCritiqueText: () => void;
}

export async function executeCritiqueDeletion(deps: ExecuteCritiqueDeleteDeps): Promise<void> {
  const { photoId } = deps;
  if (!photoId) return;
  try {
    await deps.deleteCritique(photoId);
    if (deps.isMounted()) {
      deps.onClearError(photoId);
      if (deps.getSelectedPhotoId() === photoId) deps.onClearActiveCritiqueText();
    }
    clearPhotoDetailCritiqueCache(deps.queryClient, photoId);
  } catch (caughtError: unknown) {
    console.error('Failed to delete critique:', caughtError);
  }
}

export async function executeCritiqueCancellation(deps: ExecuteCritiqueCancelDeps): Promise<void> {
  const { photoId, controllersByPhoto, timersByPhoto } = deps;
  if (!photoId) return;

  if (timersByPhoto) {
    clearPhotoJobCleanupTimer(timersByPhoto, photoId);
  }
  abortCritiqueControllerForPhoto(controllersByPhoto, photoId);

  try {
    await deps.cancelCritique(photoId);
  } catch (caughtError: unknown) {
    console.warn('Backend cancel critique error:', caughtError);
  } finally {
    if (deps.isMounted() && deps.onClearError) {
      deps.onClearError(photoId);
    }
    deps.removeGeneratingPhotoId(photoId);
    if (deps.getActiveCritiqueJobPhotoId() === photoId) {
      deps.clearActiveCritiqueJob();
    }
    deps.invalidateCritiqueQueries?.(photoId);
  }
}
