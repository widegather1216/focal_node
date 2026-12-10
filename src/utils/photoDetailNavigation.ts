import type { AppTab } from '../store/slices/searchSlice.ts';

export interface TagClickNavigationTarget {
  setSearchQuery: (query: string) => void;
  setActiveTab: (tab: AppTab) => void;
  setSelectedPhotoId: (id: string | null) => void;
}

/**
 * Navigates to the gallery search view filtered by the clicked tag and closes the detail panel.
 */
export function applyTagClickNavigation(
  tag: string,
  target: TagClickNavigationTarget,
): void {
  target.setSearchQuery(tag);
  target.setActiveTab('gallery');
  target.setSelectedPhotoId(null);
}
