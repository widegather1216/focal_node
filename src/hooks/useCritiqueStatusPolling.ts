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
  const onTerminalRef = useRef(options?.onTerminal);
  const [status, setStatus] = useState<CritiqueStatus | null>(null);

  useEffect(() => {
    onTerminalRef.current = options?.onTerminal;
  }, [options?.onTerminal]);

  useEffect(() => {
    if (!enabled || !photoId) {
      setStatus(null);
      return;
    }

    let isMounted = true;
    let isStopped = false;
    let inFlight = false;
    let onTerminalCalled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const clearScheduledTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const pollStatus = async () => {
      if (!isMounted || isStopped || inFlight) return;
      clearScheduledTimer();
      inFlight = true;

      try {
        const fetchedStatus = await api.getCritiqueStatus(photoId);
        if (!isMounted || !fetchedStatus) return;

        setStatus(fetchedStatus);
        if (isTerminalCritiqueStatus(fetchedStatus)) {
          isStopped = true;
          if (!onTerminalCalled) {
            onTerminalCalled = true;
            onTerminalRef.current?.(fetchedStatus);
          }
        }
      } catch (error: unknown) {
        console.debug('[useCritiqueStatusPolling] Transient status poll error:', error);
      } finally {
        inFlight = false;
        if (isMounted && !isStopped) {
          clearScheduledTimer();
          timerId = setTimeout(pollStatus, intervalMs);
        }
      }
    };

    const handleWake = () => {
      if (document.visibilityState === 'hidden') return;
      clearScheduledTimer();
      void pollStatus();
    };

    void pollStatus();
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);
    document.addEventListener('visibilitychange', handleWake);

    return () => {
      isMounted = false;
      isStopped = true;
      clearScheduledTimer();
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, [photoId, enabled, intervalMs]);

  return status;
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
