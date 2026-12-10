import { create } from 'zustand';
import { api, ApiHttpError } from '../services/api';
import { SearchFilters } from '../types/photo';
import { IndexingLifecycleState } from '../types/system';
import { sanitizeSearchFilters } from '../utils/searchFilters';
import {
  abortCritiqueControllerForPhoto,
  activeCritiqueAbortControllers,
} from '../utils/critiqueRequestHelpers';
import { applyFolderDeletionToStoreState } from '../utils/folderDeletion';
import { resolveAnalyticsDrilldownState } from '../utils/analyticsDrilldown';

export type { SearchFilters };

interface IndexingProgress {
  processed: number;
  total: number;
  filePath: string;
}

export interface IndexedFolder {
  path: string;
  created_at: string;
}

interface AppState {
  activeTab: 'gallery' | 'analytics' | 'critique';
  setActiveTab: (tab: 'gallery' | 'analytics' | 'critique') => void;

  apiPort: number | null;
  setApiPort: (port: number | null) => void;
  
  backendStatus: string;
  setBackendStatus: (status: string) => void;
  
  backendError: string | null;
  setBackendError: (error: string | null) => void;

  searchQuery: string;
  setSearchQuery: (query: string) => void;

  searchFilters: SearchFilters;
  setSearchFilters: (filters: SearchFilters) => void;
  clearSearchFilters: () => void;
  findSimilarPhotos: (photoId: string) => void;
  applyAnalyticsDrilldown: (filterPatch: Partial<SearchFilters>) => void;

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

  isSearching: boolean;
  setIsSearching: (isSearching: boolean) => void;

  selectedPhotoId: string | null;
  setSelectedPhotoId: (id: string | null) => void;

  selectedFolder: string | null;
  setSelectedFolder: (folder: string | null) => void;

  isFullscreenOpen: boolean;
  fullscreenPhotoId: string | null;
  openFullscreen: (photoId: string) => void;
  closeFullscreen: () => void;

  selectedPhotoIds: Set<string>;
  togglePhotoSelection: (id: string) => void;
  deselectPhotoIds: (ids: Iterable<string>) => void;
  clearSelection: () => void;

  generatingCritiquePhotoIds: Set<string>;
  addGeneratingCritiquePhotoId: (id: string) => void;
  removeGeneratingCritiquePhotoId: (id: string) => void;

  activeCritiqueJob: { photoId: string; fileName?: string } | null;
  setActiveCritiqueJob: (job: { photoId: string; fileName?: string } | null) => void;
  cancelActiveCritique: (photoId: string) => Promise<void>;

  critiqueDocumentPhotoId: string | null;
  openCritiqueDocument: (photoId: string) => void;
  closeCritiqueDocument: () => void;

  folders: IndexedFolder[];
  setFolders: (folders: IndexedFolder[]) => void;
  fetchFolders: () => Promise<void>;
  removeFolder: (path: string) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: 'gallery',
  setActiveTab: (activeTab) => set({ activeTab }),

  apiPort: null,
  setApiPort: (port) => set({ apiPort: port }),

  backendStatus: "로컬 엔진 준비 중...",
  setBackendStatus: (status) => set({ backendStatus: status }),

  backendError: null,
  setBackendError: (error) => set({ backendError: error }),

  searchQuery: '',
  setSearchQuery: (query) => set({ searchQuery: query }),

  searchFilters: {},
  setSearchFilters: (filters) => set({ searchFilters: sanitizeSearchFilters(filters) }),
  clearSearchFilters: () => set({ searchFilters: {} }),
  findSimilarPhotos: (photoId) => set({
    searchQuery: `similar:${photoId}`,
    searchFilters: {},
    activeTab: 'gallery',
    selectedPhotoId: null,
  }),
  applyAnalyticsDrilldown: (filterPatch) => set((state) => {
    const nextState = resolveAnalyticsDrilldownState(filterPatch);
    return nextState ?? state;
  }),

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
    if (runId !== null && runId > 0) {
      if (state.dismissedErrorRunId === runId || runId <= state.lastTerminalRunId) {
        return state;
      }
    }
    const nextTerminalRunId =
      runId !== null && runId > state.lastTerminalRunId ? runId : state.lastTerminalRunId;
    return {
      indexingState: 'error',
      isIndexing: false,
      indexingError: message,
      indexingErrorRunId: runId ?? state.indexingErrorRunId,
      lastTerminalRunId: nextTerminalRunId,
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
    lastTerminalRunId:
      runId !== null && runId > state.lastTerminalRunId ? runId : state.lastTerminalRunId,
  })),
  recordTerminalEvent: () => set((state) => {
    const activeRunId = state.currentIndexingRunId;
    const nextTerminalRunId =
      activeRunId !== null && activeRunId > state.lastTerminalRunId
        ? activeRunId
        : state.lastTerminalRunId;
    return {
      lastTerminalRunId: nextTerminalRunId,
      terminalEventSeq: state.terminalEventSeq + 1,
    };
  }),

  isDownloadingModel: false,
  setIsDownloadingModel: (isDownloadingModel) => set({ isDownloadingModel }),
  downloadProgress: 0,
  setDownloadProgress: (downloadProgress) => set({ downloadProgress }),
  downloadedBytes: 0,
  totalBytes: 0,
  setDownloadBytes: (downloadedBytes, totalBytes) => set({ downloadedBytes, totalBytes }),
  downloadModelName: "AI 모델",
  setDownloadModelName: (downloadModelName) => set({ downloadModelName }),
  downloadError: null,
  setDownloadError: (downloadError) => set({ downloadError }),

  isSearching: false,
  setIsSearching: (isSearching) => set({ isSearching }),

  selectedPhotoId: null,
  setSelectedPhotoId: (id) => set({ selectedPhotoId: id }),

  selectedFolder: null,
  setSelectedFolder: (selectedFolder) => set({ selectedFolder }),

  isFullscreenOpen: false,
  fullscreenPhotoId: null,
  openFullscreen: (photoId) => set({ isFullscreenOpen: true, fullscreenPhotoId: photoId }),
  closeFullscreen: () => set({ isFullscreenOpen: false, fullscreenPhotoId: null }),

  selectedPhotoIds: new Set(),
  togglePhotoSelection: (id) => set((state) => {
    const nextSet = new Set(state.selectedPhotoIds);
    if (nextSet.has(id)) {
      nextSet.delete(id);
    } else {
      nextSet.add(id);
    }
    return { selectedPhotoIds: nextSet };
  }),
  deselectPhotoIds: (ids) => set((state) => {
    const idsToRemove = new Set(ids);
    if (idsToRemove.size === 0 || state.selectedPhotoIds.size === 0) {
      return state;
    }
    const nextSet = new Set(state.selectedPhotoIds);
    let hasRemoved = false;
    idsToRemove.forEach((photoId) => {
      if (nextSet.delete(photoId)) {
        hasRemoved = true;
      }
    });
    return hasRemoved ? { selectedPhotoIds: nextSet } : state;
  }),
  clearSelection: () => set({ selectedPhotoIds: new Set() }),

  generatingCritiquePhotoIds: new Set(),
  addGeneratingCritiquePhotoId: (id) => set((state) => ({ generatingCritiquePhotoIds: new Set(state.generatingCritiquePhotoIds).add(id) })),
  removeGeneratingCritiquePhotoId: (id) => set((state) => {
    const nextSet = new Set(state.generatingCritiquePhotoIds);
    nextSet.delete(id);
    return { generatingCritiquePhotoIds: nextSet };
  }),

  activeCritiqueJob: null,
  setActiveCritiqueJob: (activeCritiqueJob) => set({ activeCritiqueJob }),
  cancelActiveCritique: async (photoId: string) => {
    abortCritiqueControllerForPhoto(activeCritiqueAbortControllers, photoId);
    const port = get().apiPort;
    if (port) {
      try {
        await api.cancelCritique(photoId);
      } catch (err) {
        console.warn("Failed to send cancel critique request:", err);
      }
    }
    set((state) => {
      const nextSet = new Set(state.generatingCritiquePhotoIds);
      nextSet.delete(photoId);
      const nextJob = state.activeCritiqueJob?.photoId === photoId ? null : state.activeCritiqueJob;
      return { generatingCritiquePhotoIds: nextSet, activeCritiqueJob: nextJob };
    });
  },

  critiqueDocumentPhotoId: null,
  openCritiqueDocument: (photoId) => set({ critiqueDocumentPhotoId: photoId }),
  closeCritiqueDocument: () => set({ critiqueDocumentPhotoId: null }),

  folders: [],
  setFolders: (folders) => set({ folders }),
  fetchFolders: async () => {
    const port = get().apiPort;
    if (!port) return;
    try {
      const folders = await api.fetchFolders();
      set({ folders });
    } catch (error) {
      console.error('Failed to fetch folders:', error);
    }
  },
  removeFolder: async (path: string) => {
    try {
      await api.removeFolder(path);
    } catch (error) {
      if (error instanceof ApiHttpError && error.status === 404) {
        await get().fetchFolders();
      }
      throw error;
    }
    set((state) => applyFolderDeletionToStoreState(state, path));
    await get().fetchFolders();
  },
}));
