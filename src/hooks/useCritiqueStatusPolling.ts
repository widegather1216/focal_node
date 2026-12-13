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
  fetchStatus: (photoId: string) => Promise<CritiqueStatus>;
  isRequestInFlight?: () => boolean;
  onStatus: (status: CritiqueStatus) => void;
  onTerminal?: (terminalStatus: CritiqueStatus) => void;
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

    try {
      const fetchedStatus = await fetchStatus(photoId);
      if (!isStopped && fetchedStatus) {
        handleFetchedStatus(fetchedStatus, wasInFlightAtDispatch);
      }
    } catch (error: unknown) {
      console.debug('[useCritiqueStatusPolling] Transient status poll error:', error);
    } finally {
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

    let isMounted = true;
    const poller = createCritiqueStatusPoller({
      photoId,
      intervalMs,
      fetchStatus: (targetId) => api.getCritiqueStatus(targetId),
      isRequestInFlight: () => isRequestInFlightRef.current,
      onStatus: (fetchedStatus) => {
        if (isMounted) {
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
  }, [photoId, enabled, intervalMs, activeKey]);

  return enabled && statusEntry?.key === activeKey ? statusEntry.data : null;
}

/**
 * Polls critique status after a transient disconnect during generation
 * until a terminal status is reached or maxAttempts is exhausted.
 */
export async function pollAndRecoverCritique(
  photoId: string,
  signal: AbortSignal
): Promise<CritiqueRecoveryResult> {
  return pollAndRecoverCritiqueWith(photoId, signal, (targetId) => api.getCritiqueStatus(targetId));
}
