import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { CritiqueStatus } from '../types/critique';
import {
  CritiqueRecoveryError,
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

/**
 * Pure polling state machine that ignores pre-POST stale terminal statuses while the
 * request is in flight and enforces a causal barrier against delayed pre-settlement polls.
 */
export function createCritiqueStatusPoller(config: CritiqueStatusPollerConfig): CritiqueStatusPoller {
  const { photoId, intervalMs, fetchStatus, isRequestInFlight, onStatus, onTerminal } = config;
  let isStopped = false;
  let inFlight = false;
  let hasSeenNonTerminal = false;
  let onTerminalCalled = false;
  let repollRequested = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let activeAbortController: AbortController | null = null;

  const clearScheduledTimer = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const scheduleNextPoll = (delayMs: number) => {
    if (isStopped) return;
    clearScheduledTimer();
    timerId = setTimeout(pollStatus, delayMs);
  };

  const handleFetchedStatus = (fetchedStatus: CritiqueStatus, wasInFlightAtDispatch: boolean) => {
    const terminal = isTerminalCritiqueStatus(fetchedStatus);
    const inFlightAtCheck = Boolean(isRequestInFlight?.());
    if (!terminal && fetchedStatus.status !== 'idle') {
      hasSeenNonTerminal = true;
    }
    if (terminal && !hasSeenNonTerminal && (wasInFlightAtDispatch || inFlightAtCheck)) {
      if (!inFlightAtCheck) {
        repollRequested = true;
      }
      return;
    }
    onStatus(fetchedStatus);
    if (terminal) {
      isStopped = true;
      if (!onTerminalCalled) {
        onTerminalCalled = true;
        onTerminal?.(fetchedStatus);
      }
    }
  };

  const pollStatus = async () => {
    if (isStopped || inFlight) return;
    clearScheduledTimer();
    inFlight = true;
    repollRequested = false;
    const wasInFlightAtDispatch = Boolean(isRequestInFlight?.());
    activeAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

    try {
      const fetchedStatus = await fetchStatus(photoId, activeAbortController?.signal);
      if (!isStopped && fetchedStatus) {
        handleFetchedStatus(fetchedStatus, wasInFlightAtDispatch);
      }
    } catch (error: unknown) {
      if (!isStopped && !(error instanceof Error && error.name === 'AbortError')) {
        console.debug('[useCritiqueStatusPolling] Transient status poll error:', error);
      }
    } finally {
      activeAbortController = null;
      inFlight = false;
      if (!isStopped) {
        scheduleNextPoll(repollRequested ? 0 : intervalMs);
      }
    }
  };

  return {
    start: () => {
      void pollStatus();
    },
    stop: () => {
      isStopped = true;
      clearScheduledTimer();
      activeAbortController?.abort();
      activeAbortController = null;
    },
    wake: () => {
      if (isStopped) return;
      clearScheduledTimer();
      void pollStatus();
    },
    notifyRequestSettled: () => {
      if (isStopped || hasSeenNonTerminal) return;
      if (inFlight) {
        repollRequested = true;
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
  const prevInFlightRef = useRef<{ key: string; inFlight: boolean }>({
    key: activeKey,
    inFlight: isRequestInFlight,
  });
  const pollerRef = useRef<CritiqueStatusPoller | null>(null);
  const pollerKeyRef = useRef<string | null>(null);
  const [statusEntry, setStatusEntry] = useState<{ key: string; data: CritiqueStatus } | null>(null);
  const cachedRunStatus = enabled && photoId ? getCachedRunStatus(photoId, runKey) : null;
  const isCachedTerminal = Boolean(cachedRunStatus && isTerminalCritiqueStatus(cachedRunStatus));

  useEffect(() => {
    onTerminalRef.current = options?.onTerminal;
  }, [options?.onTerminal]);

  useEffect(() => {
    const prevInFlight = prevInFlightRef.current;
    prevInFlightRef.current = { key: activeKey, inFlight: isRequestInFlight };
    isRequestInFlightRef.current = isRequestInFlight;
    if (
      prevInFlight.inFlight &&
      !isRequestInFlight &&
      prevInFlight.key === activeKey &&
      pollerKeyRef.current === activeKey
    ) {
      pollerRef.current?.notifyRequestSettled();
    }
  }, [isRequestInFlight, activeKey]);

  useEffect(() => {
    if (!enabled || !photoId) {
      pollerRef.current = null;
      pollerKeyRef.current = null;
      setStatusEntry(null);
      return;
    }

    if (isCachedTerminal) {
      pollerRef.current = null;
      pollerKeyRef.current = null;
      return;
    }

    let isMounted = true;
    const poller = createCritiqueStatusPoller({
      photoId,
      intervalMs,
      fetchStatus: (targetId, signal) => api.getCritiqueStatus(targetId, signal),
      isRequestInFlight: () => isRequestInFlightRef.current,
      onStatus: (fetchedStatus) => {
        if (isMounted) {
          setCachedRunStatus(photoId, runKey, fetchedStatus);
          setStatusEntry({ key: activeKey, data: fetchedStatus });
        }
      },
      onTerminal: (terminalStatus) => {
        if (isMounted) {
          onTerminalRef.current?.(terminalStatus);
        }
      },
    });
    pollerRef.current = poller;
    pollerKeyRef.current = activeKey;

    const handleWake = () => {
      if (document.visibilityState === 'hidden') return;
      poller.wake();
    };

    poller.start();
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);
    document.addEventListener('visibilitychange', handleWake);

    return () => {
      isMounted = false;
      poller.stop();
      if (pollerRef.current === poller) {
        pollerRef.current = null;
        pollerKeyRef.current = null;
      }
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, [photoId, enabled, intervalMs, activeKey, runKey, isCachedTerminal]);

  if (!enabled) return null;
  if (statusEntry?.key === activeKey) return statusEntry.data;
  return cachedRunStatus;
}

/**
 * Polls critique status after a transient disconnect during generation
 * until a terminal status is reached or maxAttempts is exhausted.
 */
export async function pollAndRecoverCritique(
  photoId: string,
  signal: AbortSignal
): Promise<CritiqueRecoveryResult> {
  return pollAndRecoverCritiqueWith(
    photoId,
    signal,
    (targetId) => api.getCritiqueStatus(targetId, signal),
  );
}
