import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';

export function useModelDownloadStatus() {
  const {
    apiPort,
    setIsDownloadingModel,
    setDownloadModelName,
    setDownloadProgress,
    setDownloadBytes,
    setDownloadError,
  } = useAppStore(
    useShallow((state) => ({
      apiPort: state.apiPort,
      setIsDownloadingModel: state.setIsDownloadingModel,
      setDownloadModelName: state.setDownloadModelName,
      setDownloadProgress: state.setDownloadProgress,
      setDownloadBytes: state.setDownloadBytes,
      setDownloadError: state.setDownloadError,
    })),
  );

  useEffect(() => {
    if (!apiPort) return;

    let isMounted = true;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const checkStatus = async () => {
      try {
        const data = await api.getModelDownloadStatus();
        if (!isMounted || !data || !data.statuses) return;

        const statusList = Object.values(data.statuses);
        const downloadingModel = statusList.find((item) => item.status === 'downloading');

        if (downloadingModel) {
          setIsDownloadingModel(true);
          setDownloadError(null);
          setDownloadModelName(downloadingModel.label);

          const realProgress = typeof downloadingModel.progress === 'number' ? downloadingModel.progress : 0;
          setDownloadProgress(realProgress);

          if (typeof downloadingModel.downloaded_bytes === 'number' && typeof downloadingModel.total_bytes === 'number') {
            setDownloadBytes(downloadingModel.downloaded_bytes, downloadingModel.total_bytes);
          }
          // Fast poll when downloading
          scheduleNext(2000);
        } else {
          const errorModel = statusList.find((item) => item.status === 'error');
          if (errorModel) {
            setIsDownloadingModel(true);
            setDownloadModelName(errorModel.label);
            setDownloadError(errorModel.error_message || '모델 다운로드 중 오류가 발생했습니다.');
            scheduleNext(5000);
          } else {
            const isAllDone = typeof data.overall?.is_all_done === 'boolean'
              ? data.overall.is_all_done
              : (statusList.length >= 3 && statusList.every((item) => item.status === 'completed' || item.status === 'cached'));

            if (isAllDone) {
              setDownloadProgress(100);
              setDownloadError(null);
              setTimeout(() => {
                if (isMounted) {
                  setIsDownloadingModel(false);
                }
              }, 800);
              // Slow poll (15s) when all models are cached/idle
              scheduleNext(15000);
            } else {
              // Fast poll (2500ms) during initialization or pending transitions
              scheduleNext(2500);
            }
          }
        }
      } catch (err) {
        scheduleNext(15000);
      }
    };

    const scheduleNext = (delay: number) => {
      if (!isMounted) return;
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(checkStatus, delay);
    };

    checkStatus();

    return () => {
      isMounted = false;
      if (timerId) clearTimeout(timerId);
    };
  }, [apiPort, setIsDownloadingModel, setDownloadModelName, setDownloadProgress, setDownloadBytes, setDownloadError]);
}
