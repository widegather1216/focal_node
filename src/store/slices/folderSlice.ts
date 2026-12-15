import { ApiHttpError, api } from '../../services/api.ts';
import { cleanupCritiqueClientStateForPhotoIds } from '../../utils/critiqueRequestHelpers.ts';
import {
  applyFolderDeletionToStoreState,
  collectMatchingActiveCritiquePhotoIds,
} from '../../utils/folderDeletion.ts';
import type { AppSliceCreator } from './types.ts';

export interface IndexedFolder {
  path: string;
  created_at: string;
}

export interface FolderSlice {
  folders: IndexedFolder[];
  folderError: string | null;
  clearFolderError: () => void;
  fetchFolders: () => Promise<void>;
  removeFolder: (path: string) => Promise<string[]>;
}

function formatFolderErrorMessage(error: unknown, fallbackMessage: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallbackMessage;
}

export const createFolderSlice: AppSliceCreator<FolderSlice> = (set, get) => ({
  folders: [],
  folderError: null,
  clearFolderError: () => set({ folderError: null }),

  fetchFolders: async () => {
    if (!get().apiPort) {
      return;
    }
    set({ folderError: null });
    try {
      const folders = await api.fetchFolders();
      set({ folders, folderError: null });
    } catch (error: unknown) {
      console.error('Failed to fetch folders:', error);
      set({
        folderError: formatFolderErrorMessage(error, '폴더 목록을 불러오는데 실패했습니다.'),
      });
    }
  },

  removeFolder: async (path: string) => {
    set({ folderError: null });
    let deletedPhotoIds: string[] = [];
    try {
      deletedPhotoIds = await api.removeFolder(path);
    } catch (error: unknown) {
      if (error instanceof ApiHttpError && error.status === 404) {
        await get().fetchFolders();
      }
      throw error;
    }
    const matchedIds = collectMatchingActiveCritiquePhotoIds(path, {
      deletedPhotoIds,
      activeCritiqueJob: get().activeCritiqueJob,
    });
    if (matchedIds.length > 0) {
      cleanupCritiqueClientStateForPhotoIds(matchedIds);
    }
    set((state) => applyFolderDeletionToStoreState(state, path, { deletedPhotoIds: matchedIds }));
    await get().fetchFolders();
    return deletedPhotoIds;
  },
});
