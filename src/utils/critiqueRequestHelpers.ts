import type { PhotoDetail } from '../types/photo.ts';
import type { CritiqueCancelResponse, CritiqueResponse } from '../types/critique.ts';
import type {
  CritiqueRecoveryDeps,
  CritiqueRecoveryPollOptions,
  CritiqueRecoveryResult,
} from './critiqueStatusHelpers.ts';
import { formatPhotoErrorMessage } from './photoMetadataEdit.ts';

export const DEFAULT_CRITIQUE_ERROR_MESSAGE = '비평을 생성하는 도중 오류가 발생했습니다.';
export const DEFAULT_CRITIQUE_DELETE_ERROR_MESSAGE = '비평을 삭제하는 도중 오류가 발생했습니다.';
export const CRITIQUE_JOB_CLEANUP_DELAY_MS = 4000;

/**
 * Shared registry mapping active critique photo IDs to their AbortController so both
 * DetailPanel cancellation and GlobalCritiqueToast cancellation abort the live fetch.
 */
export const activeCritiqueAbortControllers = new Map<string, AbortController>();
export const activeCritiqueCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
export const activeCritiquePhotoPaths = new Map<string, string>();
const activeCritiquePathControllers = new Map<string, AbortController>();
const timerRunKeysByMap = new WeakMap<
  Map<string, ReturnType<typeof setTimeout>>,
  Map<string, number | null>
>();
const pendingPostControllers = new Map<string, AbortController>();
const postPendingListeners = new Set<() => void>();
let nextCritiqueRunKeySeq = 0;

function getTimerRunKeyRegistry(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
): Map<string, number | null> {
  let registry = timerRunKeysByMap.get(timersByPhoto);
  if (!registry) {
    registry = new Map<string, number | null>();
    timerRunKeysByMap.set(timersByPhoto, registry);
  }
  return registry;
}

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

function setActiveCritiquePhotoPath(
  photoId: string,
  filePath: string,
  controller: AbortController,
): void {
  activeCritiquePhotoPaths.set(photoId, filePath);
  activeCritiquePathControllers.set(photoId, controller);
}

function clearActiveCritiquePhotoPath(
  photoId: string,
  controller?: AbortController,
): void {
  const owningController = activeCritiquePathControllers.get(photoId);
  if (controller && owningController && owningController !== controller) {
    return;
  }
  activeCritiquePhotoPaths.delete(photoId);
  activeCritiquePathControllers.delete(photoId);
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
  filePath?: string;
  baselineUpdatedAt?: string | null;
  requestStartedAtMs?: number;
  controllersByPhoto: Map<string, AbortController>;
  timersByPhoto?: Map<string, ReturnType<typeof setTimeout>>;
  isGenerating: (photoId: string) => boolean;
  isMounted: () => boolean;
  getSelectedPhotoId: () => string | null;
  requestCritique: (photoId: string, signal: AbortSignal) => Promise<CritiqueResponse>;
  recoverCritique: (
    photoId: string,
    signal: AbortSignal,
    options?: CritiqueRecoveryPollOptions,
  ) => Promise<CritiqueRecoveryResult>;
  recoverInterruptedCritique: (deps: CritiqueRecoveryDeps, originalError: unknown) => Promise<void>;
  addGeneratingPhotoId: (photoId: string) => void;
  removeGeneratingPhotoId: (photoId: string) => void;
  setActiveCritiqueJob: (job: { photoId: string; fileName?: string; filePath?: string; runKey?: number } | null) => void;
  getActiveCritiqueJob?: () => { photoId: string; runKey?: number; filePath?: string } | null;
  getActiveCritiqueJobPhotoId?: () => string | null;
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
  getActiveCritiqueJob?: () => { photoId: string; runKey?: number } | null;
  getActiveCritiqueJobPhotoId?: () => string | null;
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
  clearActiveCritiquePhotoPath(photoId, existingController);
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
  getTimerRunKeyRegistry(timersByPhoto).delete(photoId);
}

export function clearAllPhotoJobCleanupTimers(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
): void {
  timersByPhoto.forEach((timerId) => clearTimeout(timerId));
  timersByPhoto.clear();
  getTimerRunKeyRegistry(timersByPhoto).clear();
}

export function isOwnedCritiqueJob(
  job: { photoId: string; runKey?: number } | null | undefined,
  photoId: string,
  runKey: number | null | undefined,
): boolean {
  if (!job || job.photoId !== photoId) return false;
  return (job.runKey ?? null) === (runKey ?? null);
}

export function schedulePhotoJobCleanupTimer(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
  photoId: string,
  onExpire: () => void,
  delayMs: number = CRITIQUE_JOB_CLEANUP_DELAY_MS,
): void {
  clearPhotoJobCleanupTimer(timersByPhoto, photoId);
  const timerId = setTimeout(() => {
    timersByPhoto.delete(photoId);
    getTimerRunKeyRegistry(timersByPhoto).delete(photoId);
    onExpire();
  }, delayMs);
  timersByPhoto.set(photoId, timerId);
}

/**
 * Schedules a single cleanup timer per (photoId, runKey) so duplicate completions
 * from polling and POST resolution cannot reset or race each other.
 */
export function scheduleOwnedPhotoJobCleanupTimer(
  timersByPhoto: Map<string, ReturnType<typeof setTimeout>>,
  photoId: string,
  runKey: number | null | undefined,
  onExpire: () => void,
  delayMs: number = CRITIQUE_JOB_CLEANUP_DELAY_MS,
): boolean {
  const normalizedRunKey = runKey ?? null;
  const runKeyRegistry = getTimerRunKeyRegistry(timersByPhoto);
  if (timersByPhoto.has(photoId) && runKeyRegistry.get(photoId) === normalizedRunKey) {
    return false;
  }
  clearPhotoJobCleanupTimer(timersByPhoto, photoId);
  runKeyRegistry.set(photoId, normalizedRunKey);
  const timerId = setTimeout(() => {
    timersByPhoto.delete(photoId);
    if (runKeyRegistry.get(photoId) === normalizedRunKey) {
      runKeyRegistry.delete(photoId);
    }
    onExpire();
  }, delayMs);
  timersByPhoto.set(photoId, timerId);
  return true;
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
  baselineUpdatedAt: string | null,
  requestStartedAtMs: number,
): CritiqueRecoveryDeps {
  return {
    photoId,
    signal,
    baselineUpdatedAt,
    requestStartedAtMs,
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

function ownsActiveCritiqueJob(
  deps: {
    getActiveCritiqueJob?: () => { photoId: string; runKey?: number } | null;
    getActiveCritiqueJobPhotoId?: () => string | null;
  },
  photoId: string,
  runKey: number | null | undefined,
): boolean {
  if (deps.getActiveCritiqueJob) {
    return isOwnedCritiqueJob(deps.getActiveCritiqueJob(), photoId, runKey);
  }
  return deps.getActiveCritiqueJobPhotoId?.() === photoId;
}

function finalizeCritiqueRequest(
  deps: ExecuteCritiqueRequestDeps,
  photoId: string,
  abortController: AbortController,
  runKey: number,
): void {
  const ownsRequest = deps.controllersByPhoto.get(photoId) === abortController;
  releaseCritiqueAbortController(deps.controllersByPhoto, photoId, abortController);
  if (!ownsRequest) {
    return;
  }
  clearActiveCritiquePhotoPath(photoId, abortController);
  deps.removeGeneratingPhotoId(photoId);
  const cleanupTimers = deps.timersByPhoto ?? activeCritiqueCleanupTimers;
  scheduleOwnedPhotoJobCleanupTimer(cleanupTimers, photoId, runKey, () => {
    if (!deps.isGenerating(photoId) && ownsActiveCritiqueJob(deps, photoId, runKey)) {
      deps.setActiveCritiqueJob(null);
    }
  });
}

export async function executeCritiqueRequest(deps: ExecuteCritiqueRequestDeps): Promise<void> {
  const { photoId, controllersByPhoto } = deps;
  if (!photoId || deps.isGenerating(photoId) || controllersByPhoto.has(photoId)) {
    return;
  }

  const cleanupTimers = deps.timersByPhoto ?? activeCritiqueCleanupTimers;
  clearPhotoJobCleanupTimer(cleanupTimers, photoId);
  const baselineUpdatedAt = deps.baselineUpdatedAt ?? null;
  const requestStartedAtMs = deps.requestStartedAtMs ?? Date.now();
  const abortController = registerCritiqueAbortController(controllersByPhoto, photoId);
  if (deps.filePath) {
    setActiveCritiquePhotoPath(photoId, deps.filePath, abortController);
  }
  markCritiquePostPending(photoId, abortController);
  if (deps.isMounted()) {
    deps.onClearError(photoId);
  }
  const runKey = allocateCritiqueRunKey();
  deps.addGeneratingPhotoId(photoId);
  deps.setActiveCritiqueJob({
    photoId,
    fileName: deps.fileName,
    filePath: deps.filePath,
    runKey,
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
      createRecoveryDeps(deps, photoId, abortController.signal, baselineUpdatedAt, requestStartedAtMs),
      caughtError,
    );
  } finally {
    clearCritiquePostPending(photoId, abortController);
    finalizeCritiqueRequest(deps, photoId, abortController, runKey);
  }
}

export interface CritiqueClientCleanupDeps {
  controllersByPhoto?: Map<string, AbortController>;
  timersByPhoto?: Map<string, ReturnType<typeof setTimeout>>;
  removeGeneratingPhotoId?: (photoId: string) => void;
  getActiveCritiqueJob?: () => { photoId: string; runKey?: number; filePath?: string } | null;
  clearActiveCritiqueJob?: () => void;
}

/**
 * Synchronously aborts in-flight requests, clears cleanup timers, and cleans
 * generating/toast store state strictly for the specified photo IDs.
 */
export function cleanupCritiqueClientStateForPhotoIds(
  photoIds: Iterable<string>,
  deps?: CritiqueClientCleanupDeps,
): void {
  const controllersByPhoto = deps?.controllersByPhoto ?? activeCritiqueAbortControllers;
  const timersByPhoto = deps?.timersByPhoto ?? activeCritiqueCleanupTimers;
  for (const photoId of photoIds) {
    if (!photoId) continue;
    clearPhotoJobCleanupTimer(timersByPhoto, photoId);
    abortCritiqueControllerForPhoto(controllersByPhoto, photoId);
    clearActiveCritiquePhotoPath(photoId);
    deps?.removeGeneratingPhotoId?.(photoId);
    if (deps?.getActiveCritiqueJob?.()?.photoId === photoId) {
      deps.clearActiveCritiqueJob?.();
    }
  }
}

export interface ExecuteCritiqueDeleteDeps {
  photoId: string | null;
  queryClient: CritiqueQueryClient;
  isMounted: () => boolean;
  getSelectedPhotoId: () => string | null;
  deleteCritique: (photoId: string) => Promise<unknown>;
  onSetError?: (photoId: string, errorMessage: string) => void;
  onClearError: (photoId: string) => void;
  onClearActiveCritiqueText: () => void;
  controllersByPhoto?: Map<string, AbortController>;
  timersByPhoto?: Map<string, ReturnType<typeof setTimeout>>;
  removeGeneratingPhotoId?: (photoId: string) => void;
  getActiveCritiqueJob?: () => { photoId: string; runKey?: number; filePath?: string } | null;
  clearActiveCritiqueJob?: () => void;
}

export async function executeCritiqueDeletion(deps: ExecuteCritiqueDeleteDeps): Promise<boolean> {
  const { photoId } = deps;
  if (!photoId) return false;
  if (deps.isMounted()) {
    deps.onClearError(photoId);
  }
  try {
    await deps.deleteCritique(photoId);
    cleanupCritiqueClientStateForPhotoIds([photoId], deps);
    if (deps.isMounted()) {
      deps.onClearError(photoId);
      if (deps.getSelectedPhotoId() === photoId) deps.onClearActiveCritiqueText();
    }
    clearPhotoDetailCritiqueCache(deps.queryClient, photoId);
    return true;
  } catch (caughtError: unknown) {
    console.error('Failed to delete critique:', caughtError);
    if (deps.isMounted()) {
      const errorMessage = formatPhotoErrorMessage(
        '비평 삭제 실패',
        DEFAULT_CRITIQUE_DELETE_ERROR_MESSAGE,
        caughtError,
      );
      deps.onSetError?.(photoId, errorMessage);
    }
    return false;
  }
}

export async function executeCritiqueCancellation(deps: ExecuteCritiqueCancelDeps): Promise<void> {
  const { photoId, controllersByPhoto, timersByPhoto } = deps;
  if (!photoId) return;

  const cleanupTimers = timersByPhoto ?? activeCritiqueCleanupTimers;
  clearPhotoJobCleanupTimer(cleanupTimers, photoId);
  const initialJob = deps.getActiveCritiqueJob?.();
  const targetRunKey = initialJob?.photoId === photoId ? initialJob.runKey : undefined;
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
    if (ownsActiveCritiqueJob(deps, photoId, targetRunKey)) {
      deps.clearActiveCritiqueJob();
    }
    deps.invalidateCritiqueQueries?.(photoId);
  }
}
