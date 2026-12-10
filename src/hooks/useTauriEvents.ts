import { useEffect, useRef } from 'react';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';

export function useTauriEvents() {
  const {
    setIsIndexing,
    setIndexingState,
    setIndexingProgress,
    setIndexingError,
    setCurrentIndexingRunId,
    reportIndexingError,
    recordTerminalEvent,
    setIsDownloadingModel,
    setDownloadProgress,
    setDownloadModelName
  } = useAppStore(
    useShallow((state) => ({
      setIsIndexing: state.setIsIndexing,
      setIndexingState: state.setIndexingState,
      setIndexingProgress: state.setIndexingProgress,
      setIndexingError: state.setIndexingError,
      setCurrentIndexingRunId: state.setCurrentIndexingRunId,
      reportIndexingError: state.reportIndexingError,
      recordTerminalEvent: state.recordTerminalEvent,
      setIsDownloadingModel: state.setIsDownloadingModel,
      setDownloadProgress: state.setDownloadProgress,
      setDownloadModelName: state.setDownloadModelName,
    })),
  );
  const queryClient = useQueryClient();
  const invalidateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let isSubscribed = true;
    const unlisteners: UnlistenFn[] = [];

    const clearCompletionTimer = () => {
      if (completionTimerRef.current) {
        clearTimeout(completionTimerRef.current);
        completionTimerRef.current = null;
      }
    };

    const registerListener = async <T>(
      eventName: string,
      handler: (event: { payload: T }) => void
    ) => {
      try {
        const unlisten = await listen<T>(eventName, handler);
        if (isSubscribed) {
          unlisteners.push(unlisten);
        } else {
          unlisten();
        }
      } catch (err) {
        console.error(`Failed to register Tauri event listener [${eventName}]:`, err);
      }
    };

    // 1. Indexing Progress
    registerListener<{ processed: number; total: number; file_path: string }>(
      "indexing-progress",
      (event) => {
        if (useAppStore.getState().indexingState === 'cancelling') {
          return;
        }
        clearCompletionTimer();
        setIndexingError(null);
        setIndexingState('processing');
        setIndexingProgress({
          processed: event.payload.processed,
          total: event.payload.total,
          filePath: event.payload.file_path,
        });

        // Throttled intermediate query invalidation
        if (event.payload.processed % 100 === 0) {
          if (invalidateTimerRef.current) clearTimeout(invalidateTimerRef.current);
          invalidateTimerRef.current = setTimeout(() => {
            queryClient.invalidateQueries({ queryKey: ['photos'] });
          }, 1500);
        }
      }
    );

    // 2. Indexing Lifecycle
    registerListener("indexing-completed", () => {
      if (invalidateTimerRef.current) clearTimeout(invalidateTimerRef.current);
      clearCompletionTimer();
      recordTerminalEvent();
      setCurrentIndexingRunId(null);
      setIndexingState('idle');
      completionTimerRef.current = setTimeout(() => {
        if (isSubscribed && useAppStore.getState().indexingState === 'idle') {
          setIsIndexing(false);
          setIndexingProgress(null);
        }
      }, 1200);
      queryClient.invalidateQueries({ queryKey: ['photos'] });
      queryClient.invalidateQueries({ queryKey: ['analyticsStats'] });
    });

    registerListener<{ run_id?: number; message?: string }>("indexing-error", (event) => {
      if (invalidateTimerRef.current) clearTimeout(invalidateTimerRef.current);
      clearCompletionTimer();
      recordTerminalEvent();
      setCurrentIndexingRunId(null);
      const message = event.payload?.message || '데이터베이스 저장 중 오류가 발생했습니다.';
      const runId = typeof event.payload?.run_id === 'number' ? event.payload.run_id : null;
      reportIndexingError(message, runId);
      queryClient.invalidateQueries({ queryKey: ['photos'] });
      queryClient.invalidateQueries({ queryKey: ['analyticsStats'] });
    });

    registerListener("indexing-paused", () => {
      if (useAppStore.getState().indexingState === 'cancelling') {
        return;
      }
      clearCompletionTimer();
      setIndexingState('paused');
    });

    registerListener("indexing-resumed", () => {
      if (useAppStore.getState().indexingState === 'cancelling') {
        return;
      }
      clearCompletionTimer();
      setIndexingError(null);
      setIndexingState('processing');
      setIsIndexing(true);
    });

    registerListener("indexing-cancelled", () => {
      if (invalidateTimerRef.current) clearTimeout(invalidateTimerRef.current);
      clearCompletionTimer();
      recordTerminalEvent();
      setCurrentIndexingRunId(null);
      setIndexingState('cancelled');
      setIndexingProgress(null);
      queryClient.invalidateQueries({ queryKey: ['photos'] });
      queryClient.invalidateQueries({ queryKey: ['analyticsStats'] });
    });

    registerListener("sync-completed", () => {
      queryClient.invalidateQueries({ queryKey: ['photos'] });
    });

    // 3. Model Download Lifecycle
    registerListener<string>("model-download-started", (event) => {
      setIsDownloadingModel(true);
      setDownloadProgress(0);
      if (event.payload) {
        setDownloadModelName(event.payload);
      }
    });

    registerListener<number>("model-download-progress", (event) => {
      setDownloadProgress(event.payload);
    });

    registerListener("model-download-completed", () => {
      if (!useAppStore.getState().downloadError) {
        setIsDownloadingModel(false);
      }
    });

    return () => {
      isSubscribed = false;
      clearCompletionTimer();
      if (invalidateTimerRef.current) {
        clearTimeout(invalidateTimerRef.current);
      }
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [
    setIsIndexing,
    setIndexingState,
    setIndexingProgress,
    setIndexingError,
    setCurrentIndexingRunId,
    reportIndexingError,
    recordTerminalEvent,
    queryClient,
    setIsDownloadingModel,
    setDownloadProgress,
    setDownloadModelName
  ]);
}
