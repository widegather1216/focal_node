import type { AppSliceCreator } from './types.ts';

export interface SelectionSlice {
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
}

function removePhotoIdsFromSet(
  currentSelectedIds: Set<string>,
  idsToRemove: Set<string>,
): Set<string> | null {
  const nextSelectedIds = new Set(currentSelectedIds);
  let hasRemoved = false;
  for (const photoId of idsToRemove) {
    if (nextSelectedIds.delete(photoId)) {
      hasRemoved = true;
    }
  }
  return hasRemoved ? nextSelectedIds : null;
}

export const createSelectionSlice: AppSliceCreator<SelectionSlice> = (set) => ({
  selectedPhotoId: null,
  setSelectedPhotoId: (id) => set({ selectedPhotoId: id }),

  selectedFolder: null,
  setSelectedFolder: (selectedFolder) => set({ selectedFolder }),

  isFullscreenOpen: false,
  fullscreenPhotoId: null,
  openFullscreen: (photoId) => set({ isFullscreenOpen: true, fullscreenPhotoId: photoId }),
  closeFullscreen: () => set({ isFullscreenOpen: false, fullscreenPhotoId: null }),

  selectedPhotoIds: new Set<string>(),
  togglePhotoSelection: (id) => set((state) => {
    const nextSelectedIds = new Set(state.selectedPhotoIds);
    if (nextSelectedIds.has(id)) {
      nextSelectedIds.delete(id);
    } else {
      nextSelectedIds.add(id);
    }
    return { selectedPhotoIds: nextSelectedIds };
  }),

  deselectPhotoIds: (ids) => set((state) => {
    const idsToRemove = new Set(ids);
    if (idsToRemove.size === 0 || state.selectedPhotoIds.size === 0) {
      return state;
    }
    const nextSelectedIds = removePhotoIdsFromSet(state.selectedPhotoIds, idsToRemove);
    return nextSelectedIds ? { selectedPhotoIds: nextSelectedIds } : state;
  }),

  clearSelection: () => set({ selectedPhotoIds: new Set<string>() }),
});
