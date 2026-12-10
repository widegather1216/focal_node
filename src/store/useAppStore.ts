import { create } from 'zustand';
import { configureApiPortProvider } from '../services/api.ts';
import type { SearchFilters } from '../types/photo.ts';
import { createCritiqueSlice } from './slices/critiqueSlice.ts';
import { createFolderSlice, type IndexedFolder } from './slices/folderSlice.ts';
import { createIndexingSlice, type IndexingProgress } from './slices/indexingSlice.ts';
import { createSearchSlice, type AppTab } from './slices/searchSlice.ts';
import { createSelectionSlice } from './slices/selectionSlice.ts';
import { createSystemSlice } from './slices/systemSlice.ts';
import type { AppState } from './slices/types.ts';

export type { AppState, AppTab, IndexedFolder, IndexingProgress, SearchFilters };

export const useAppStore = create<AppState>((...args) => ({
  ...createSystemSlice(...args),
  ...createIndexingSlice(...args),
  ...createSearchSlice(...args),
  ...createSelectionSlice(...args),
  ...createCritiqueSlice(...args),
  ...createFolderSlice(...args),
}));

// Inject the port reader after store creation so api.ts never imports useAppStore directly.
configureApiPortProvider(() => useAppStore.getState().apiPort);
