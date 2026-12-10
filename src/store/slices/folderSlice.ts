import { ApiHttpError, api } from '../../services/api.ts';
import { applyFolderDeletionToStoreState } from '../../utils/folderDeletion.ts';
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
  removeFolder: (path: string) => Promise<void>;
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
    try {
      await api.removeFolder(path);
    } catch (error: unknown) {
      if (error instanceof ApiHttpError && error.status === 404) {
        await get().fetchFolders();
      }
      throw error;
    }
    set((state) => applyFolderDeletionToStoreState(state, path));
    await get().fetchFolders();
  },
});
