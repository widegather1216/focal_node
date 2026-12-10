import type { SearchFilters } from '../../types/photo.ts';
import { resolveAnalyticsDrilldownState } from '../../utils/analyticsDrilldown.ts';
import { sanitizeSearchFilters } from '../../utils/searchFilters.ts';
import type { AppSliceCreator } from './types.ts';

export type AppTab = 'gallery' | 'analytics' | 'critique';

export interface SearchSlice {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;

  searchQuery: string;
  setSearchQuery: (query: string) => void;

  searchFilters: SearchFilters;
  setSearchFilters: (filters: SearchFilters) => void;
  clearSearchFilters: () => void;
  findSimilarPhotos: (photoId: string) => void;
  applyAnalyticsDrilldown: (filterPatch: Partial<SearchFilters>) => void;
}

export const createSearchSlice: AppSliceCreator<SearchSlice> = (set) => ({
  activeTab: 'gallery',
  setActiveTab: (activeTab) => set({ activeTab }),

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
});
