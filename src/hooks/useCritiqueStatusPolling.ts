import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { CritiqueStatus } from '../types/critique';
import {
  CritiqueRecoveryError,
  CritiqueRecoveryPollOptions,
  CritiqueRecoveryResult,
  isTerminalCritiqueStatus,
  pollAndRecoverCritiqueWith,
} from '../utils/critiqueStatusHelpers';

export { CritiqueRecoveryError, isTerminalCritiqueStatus };
export type { CritiqueRecoveryResult };

export const DEFAULT_CRITIQUE_POLL_INTERVAL_MS = 400;

export interface UseCritiqueStatusPollingOptions {
  intervalMs?: number;
  onTerminal?: (terminalStatus: CritiqueStatus) => void;
  runKey?: string | number | null;
  isRequestInFlight?: boolean;
}

export interface CritiqueStatusPollerConfig {
  photoId: string;
  intervalMs: number;
  fetchStatus: (photoId: string, signal?: AbortSignal) => Promise<CritiqueStatus>;
  isRequestInFlight?: () => boolean;
  onStatus: (status: CritiqueStatus) => void;
  onTerminal?: (terminalStatus: CritiqueStatus) => void;
}

const MAX_CACHED_RUN_STATUS_ENTRIES = 16;
const cachedStatusByRunKey = new Map<string, CritiqueStatus>();

function getCachedRunStatus(
  photoId: string | null | undefined,
  runKey: string | number | null | undefined,
): CritiqueStatus | null {
  if (!photoId || runKey == null) return null;
  return cachedStatusByRunKey.get(`${photoId}:${runKey}`) ?? null;
}

function setCachedRunStatus(
  photoId: string,
  runKey: string | number | null | undefined,
  status: CritiqueStatus,
): void {
  if (runKey == null) return;
  const cacheKey = `${photoId}:${runKey}`;
  if (cachedStatusByRunKey.has(cacheKey)) {
    cachedStatusByRunKey.delete(cacheKey);
  } else if (cachedStatusByRunKey.size >= MAX_CACHED_RUN_STATUS_ENTRIES) {
    const oldestKey = cachedStatusByRunKey.keys().next().value;
    if (oldestKey !== undefined) {
      cachedStatusByRunKey.delete(oldestKey);
    }
  }
  cachedStatusByRunKey.set(cacheKey, status);
}

export interface CritiqueStatusPoller {
  start: () => void;
  stop: () => void;
  wake: () => void;
  notifyRequestSettled: () => void;
}

interface PollerRuntimeState {
  isStopped: boolean;
  inFlight: boolean;
  hasSeenNonTerminal: boolean;
  onTerminalCalled: boolean;
  repollRequested: boolean;
  timerId: ReturnType<typeof setTimeout> | null;
  activeAbortController: AbortController | null;
}

function createInitialPollerState(): PollerRuntimeState {
  return {
    isStopped: false,
    inFlight: false,
    hasSeenNonTerminal: false,
    onTerminalCalled: false,
    repollRequested: false,
    timerId: null,
    activeAbortController: null,
  };
}

function evaluatePolledStatus(
  state: PollerRuntimeState,
  fetchedStatus: CritiqueStatus,
  wasInFlightAtDispatch: boolean,
  config: CritiqueStatusPollerConfig,
): void {
  const terminal = isTerminalCritiqueStatus(fetchedStatus);
  const inFlightAtCheck = Boolean(config.isRequestInFlight?.());
  if (!terminal && fetchedStatus.status !== 'idle') {
    state.hasSeenNonTerminal = true;
  }
  if (terminal && !state.hasSeenNonTerminal && (wasInFlightAtDispatch || inFlightAtCheck)) {
    if (!inFlightAtCheck) {
      state.repollRequested = true;
    }
    return;
  }
  config.onStatus(fetchedStatus);
  if (!terminal) return;
  state.isStopped = true;
  if (!state.onTerminalCalled) {
    state.onTerminalCalled = true;
    config.onTerminal?.(fetchedStatus);
  }
}

function bindPollerWakeListeners(poller: CritiqueStatusPoller): () => void {
  const handleWake = () => {
    if (document.visibilityState === 'hidden') return;
    poller.wake();
  };
  window.addEventListener('focus', handleWake);
  window.addEventListener('online', handleWake);
  document.addEventListener('visibilitychange', handleWake);
  return () => {
    window.removeEventListener('focus', handleWake);
    window.removeEventListener('online', handleWake);
    document.removeEventListener('visibilitychange', handleWake);
  };
}

/**
 * Pure polling state machine that ignores pre-POST stale terminal statuses while the
 * request is in flight and enforces a causal barrier against delayed pre-settlement polls.
 */
export function createCritiqueStatusPoller(config: CritiqueStatusPollerConfig): CritiqueStatusPoller {
  const state = createInitialPollerState();
  const clearScheduledTimer = () => {
    if (state.timerId !== null) {
      clearTimeout(state.timerId);
      state.timerId = null;
    }
  };
  const scheduleNextPoll = (delayMs: number) => {
    if (state.isStopped) return;
    clearScheduledTimer();
    state.timerId = setTimeout(pollStatus, delayMs);
  };
  const pollStatus = async () => {
    if (state.isStopped || state.inFlight) return;
    clearScheduledTimer();
    state.inFlight = true;
    state.repollRequested = false;
    const wasInFlightAtDispatch = Boolean(config.isRequestInFlight?.());
    state.activeAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    try {
      const fetchedStatus = await config.fetchStatus(config.photoId, state.activeAbortController?.signal);
      if (!state.isStopped && fetchedStatus) {
        evaluatePolledStatus(state, fetchedStatus, wasInFlightAtDispatch, config);
      }
    } catch (error: unknown) {
      if (!state.isStopped && !(error instanceof Error && error.name === 'AbortError')) {
        console.debug('[useCritiqueStatusPolling] Transient status poll error:', error);
      }
    } finally {
      state.activeAbortController = null;
      state.inFlight = false;
      if (!state.isStopped) {
        scheduleNextPoll(state.repollRequested ? 0 : config.intervalMs);
      }
    }
  };

  return {
    start: () => { void pollStatus(); },
    stop: () => {
      state.isStopped = true;
      clearScheduledTimer();
      state.activeAbortController?.abort();
      state.activeAbortController = null;
    },
    wake: () => {
      if (state.isStopped) return;
      clearScheduledTimer();
      void pollStatus();
    },
    notifyRequestSettled: () => {
      if (state.isStopped || state.hasSeenNonTerminal) return;
      if (state.inFlight) {
        state.repollRequested = true;
        return;
      }
      clearScheduledTimer();
      void pollStatus();
    },
  };
}

/**
 * Polls backend critique generation progress with a single active timer chain
 * and deduplicated wake-up checks across focus, online, and visibility events.
 */
export function useCritiqueStatusPolling(
  photoId: string | null | undefined,
  enabled: boolean,
  options?: UseCritiqueStatusPollingOptions
): CritiqueStatus | null {
  const intervalMs = options?.intervalMs ?? DEFAULT_CRITIQUE_POLL_INTERVAL_MS;
  const runKey = options?.runKey ?? null;
  const isRequestInFlight = options?.isRequestInFlight ?? false;
  const activeKey = `${photoId ?? ''}:${runKey ?? ''}`;

  const onTerminalRef = useRef(options?.onTerminal);
  const isRequestInFlightRef = useRef(isRequestInFlight);
  const prevInFlightRef = useRef<{ key: string; inFlight: boolean }>({ key: activeKey, inFlight: isRequestInFlight });
  const pollerRef = useRef<CritiqueStatusPoller | null>(null);
  const pollerKeyRef = useRef<string | null>(null);
  const [statusEntry, setStatusEntry] = useState<{ key: string; status: CritiqueStatus } | null>(null);
  const cachedRunStatus = enabled && photoId ? getCachedRunStatus(photoId, runKey) : null;
  const isCachedTerminal = Boolean(cachedRunStatus && isTerminalCritiqueStatus(cachedRunStatus));

  useEffect(() => {
    onTerminalRef.current = options?.onTerminal;
  }, [options?.onTerminal]);

  useEffect(() => {
    const prevInFlight = prevInFlightRef.current;
    prevInFlightRef.current = { key: activeKey, inFlight: isRequestInFlight };
    isRequestInFlightRef.current = isRequestInFlight;
    if (prevInFlight.inFlight && !isRequestInFlight && prevInFlight.key === activeKey && pollerKeyRef.current === activeKey) {
      pollerRef.current?.notifyRequestSettled();
    }
  }, [isRequestInFlight, activeKey]);

  useEffect(() => {
    if (!enabled || !photoId || isCachedTerminal) {
      pollerRef.current = null;
      pollerKeyRef.current = null;
      if (!enabled || !photoId) setStatusEntry(null);
      return;
    }
    let isMounted = true;
    const poller = createCritiqueStatusPoller({
      photoId,
      intervalMs,
      fetchStatus: (targetId, signal) => api.getCritiqueStatus(targetId, signal),
      isRequestInFlight: () => isRequestInFlightRef.current,
      onStatus: (fetchedStatus) => {
        if (!isMounted) return;
        setCachedRunStatus(photoId, runKey, fetchedStatus);
        setStatusEntry({ key: activeKey, status: fetchedStatus });
      },
      onTerminal: (terminalStatus) => {
        if (isMounted) onTerminalRef.current?.(terminalStatus);
      },
    });
    pollerRef.current = poller;
    pollerKeyRef.current = activeKey;
    poller.start();
    const unbindListeners = bindPollerWakeListeners(poller);
    return () => {
      isMounted = false;
      poller.stop();
      if (pollerRef.current === poller) {
        pollerRef.current = null;
        pollerKeyRef.current = null;
      }
      unbindListeners();
    };
  }, [photoId, enabled, intervalMs, activeKey, runKey, isCachedTerminal]);

  if (!enabled) return null;
  if (statusEntry?.key === activeKey) return statusEntry.status;
  return cachedRunStatus;
}

/**
 * Polls critique status after a transient disconnect during generation
 * until a terminal status is reached or maxAttempts is exhausted.
 */
export async function pollAndRecoverCritique(
  photoId: string,
  signal: AbortSignal,
  options?: CritiqueRecoveryPollOptions,
): Promise<CritiqueRecoveryResult> {
  return pollAndRecoverCritiqueWith(
    photoId,
    signal,
    (targetId) => api.getCritiqueStatus(targetId, signal),
    options,
  );
}
