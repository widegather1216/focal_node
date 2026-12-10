import type { IndexingLifecycleState } from '../../types/system.ts';
import type { AppSliceCreator, AppState } from './types.ts';

export interface IndexingProgress {
  processed: number;
  total: number;
  filePath: string;
}

export interface IndexingSlice {
  isIndexing: boolean;
  indexingState: IndexingLifecycleState;
  indexingProgress: IndexingProgress | null;
  indexingError: string | null;
  indexingErrorRunId: number | null;
  dismissedErrorRunId: number | null;
  lastTerminalRunId: number;
  currentIndexingRunId: number | null;
  terminalEventSeq: number;
  setIndexingProgress: (progress: IndexingProgress | null) => void;
  setIsIndexing: (isIndexing: boolean) => void;
  setIndexingState: (state: IndexingLifecycleState) => void;
  setIndexingError: (error: string | null) => void;
  setCurrentIndexingRunId: (runId: number | null) => void;
  reportIndexingError: (message: string, runId?: number | null) => void;
  dismissIndexingError: () => void;
  markIndexingTerminal: (runId?: number | null) => void;
  recordTerminalEvent: () => void;
}

function shouldIgnoreRunError(state: AppState, runId: number | null): boolean {
  if (runId === null || runId <= 0) {
    return false;
  }
  return state.dismissedErrorRunId === runId || runId <= state.lastTerminalRunId;
}

function resolveNextTerminalRunId(currentLastRunId: number, runId: number | null): number {
  return runId !== null && runId > currentLastRunId ? runId : currentLastRunId;
}

export const createIndexingSlice: AppSliceCreator<IndexingSlice> = (set) => ({
  isIndexing: false,
  indexingState: 'idle',
  indexingProgress: null,
  indexingError: null,
  indexingErrorRunId: null,
  dismissedErrorRunId: null,
  lastTerminalRunId: 0,
  currentIndexingRunId: null,
  terminalEventSeq: 0,

  setIndexingProgress: (progress) => set({ indexingProgress: progress }),
  setIsIndexing: (isIndexing) => set({
    isIndexing,
    indexingState: isIndexing ? 'processing' : 'idle',
    ...(isIndexing ? { indexingError: null, indexingErrorRunId: null } : {}),
  }),
  setIndexingState: (indexingState) => set({
    indexingState,
    isIndexing:
      indexingState === 'processing' ||
      indexingState === 'paused' ||
      indexingState === 'cancelling',
  }),
  setIndexingError: (indexingError) => set({ indexingError }),
  setCurrentIndexingRunId: (currentIndexingRunId) => set({ currentIndexingRunId }),

  reportIndexingError: (message, runId = null) => set((state) => {
    if (shouldIgnoreRunError(state, runId)) {
      return state;
    }
    return {
      indexingState: 'error',
      isIndexing: false,
      indexingError: message,
      indexingErrorRunId: runId ?? state.indexingErrorRunId,
      lastTerminalRunId: resolveNextTerminalRunId(state.lastTerminalRunId, runId),
    };
  }),

  dismissIndexingError: () => set((state) => ({
    indexingState: 'idle',
    isIndexing: false,
    indexingError: null,
    indexingProgress: null,
    dismissedErrorRunId: state.indexingErrorRunId ?? state.dismissedErrorRunId,
  })),

  markIndexingTerminal: (runId = null) => set((state) => ({
    lastTerminalRunId: resolveNextTerminalRunId(state.lastTerminalRunId, runId),
  })),

  recordTerminalEvent: () => set((state) => ({
    lastTerminalRunId: resolveNextTerminalRunId(
      state.lastTerminalRunId,
      state.currentIndexingRunId,
    ),
    terminalEventSeq: state.terminalEventSeq + 1,
  })),
});
