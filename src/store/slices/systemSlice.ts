import type { AppSliceCreator } from './types.ts';

export interface SystemSlice {
  apiPort: number | null;
  setApiPort: (port: number | null) => void;

  backendStatus: string;
  setBackendStatus: (status: string) => void;

  backendError: string | null;
  setBackendError: (error: string | null) => void;

  isDownloadingModel: boolean;
  setIsDownloadingModel: (isDownloading: boolean) => void;
  downloadProgress: number;
  setDownloadProgress: (progress: number) => void;
  downloadedBytes: number;
  totalBytes: number;
  setDownloadBytes: (downloaded: number, total: number) => void;
  downloadModelName: string;
  setDownloadModelName: (name: string) => void;
  downloadError: string | null;
  setDownloadError: (error: string | null) => void;
}

export const createSystemSlice: AppSliceCreator<SystemSlice> = (set) => ({
  apiPort: null,
  setApiPort: (port) => set({ apiPort: port }),

  backendStatus: '로컬 엔진 준비 중...',
  setBackendStatus: (status) => set({ backendStatus: status }),

  backendError: null,
  setBackendError: (error) => set({ backendError: error }),

  isDownloadingModel: false,
  setIsDownloadingModel: (isDownloadingModel) => set({ isDownloadingModel }),
  downloadProgress: 0,
  setDownloadProgress: (downloadProgress) => set({ downloadProgress }),
  downloadedBytes: 0,
  totalBytes: 0,
  setDownloadBytes: (downloadedBytes, totalBytes) => set({ downloadedBytes, totalBytes }),
  downloadModelName: 'AI 모델',
  setDownloadModelName: (downloadModelName) => set({ downloadModelName }),
  downloadError: null,
  setDownloadError: (downloadError) => set({ downloadError }),
});
