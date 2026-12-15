import { api } from '../../services/api.ts';
import {
  activeCritiqueAbortControllers,
  activeCritiqueCleanupTimers,
  executeCritiqueCancellation,
} from '../../utils/critiqueRequestHelpers.ts';
import type { AppSliceCreator } from './types.ts';

export interface ActiveCritiqueJob {
  photoId: string;
  fileName?: string;
  filePath?: string;
  runKey?: number;
}

export interface CritiqueSlice {
  generatingCritiquePhotoIds: Set<string>;
  addGeneratingCritiquePhotoId: (id: string) => void;
  removeGeneratingCritiquePhotoId: (id: string) => void;

  activeCritiqueJob: ActiveCritiqueJob | null;
  setActiveCritiqueJob: (job: ActiveCritiqueJob | null) => void;
  cancelActiveCritique: (photoId: string) => Promise<void>;

  critiqueDocumentPhotoId: string | null;
  openCritiqueDocument: (photoId: string) => void;
  closeCritiqueDocument: () => void;
}

export const createCritiqueSlice: AppSliceCreator<CritiqueSlice> = (set, get) => ({
  generatingCritiquePhotoIds: new Set<string>(),
  addGeneratingCritiquePhotoId: (id) => set((state) => ({
    generatingCritiquePhotoIds: new Set(state.generatingCritiquePhotoIds).add(id),
  })),
  removeGeneratingCritiquePhotoId: (id) => set((state) => {
    const nextPhotoIds = new Set(state.generatingCritiquePhotoIds);
    nextPhotoIds.delete(id);
    return { generatingCritiquePhotoIds: nextPhotoIds };
  }),

  activeCritiqueJob: null,
  setActiveCritiqueJob: (activeCritiqueJob) => set({ activeCritiqueJob }),

  cancelActiveCritique: async (photoId: string) => {
    await executeCritiqueCancellation({
      photoId,
      controllersByPhoto: activeCritiqueAbortControllers,
      timersByPhoto: activeCritiqueCleanupTimers,
      isMounted: () => true,
      cancelCritique: async (targetId) => {
        if (!get().apiPort) {
          return { photo_id: targetId, status: 'cancelled' };
        }
        return api.cancelCritique(targetId);
      },
      removeGeneratingPhotoId: (targetId) => get().removeGeneratingCritiquePhotoId(targetId),
      getActiveCritiqueJob: () => get().activeCritiqueJob,
      getActiveCritiqueJobPhotoId: () => get().activeCritiqueJob?.photoId ?? null,
      clearActiveCritiqueJob: () => get().setActiveCritiqueJob(null),
    });
  },

  critiqueDocumentPhotoId: null,
  openCritiqueDocument: (photoId) => set({ critiqueDocumentPhotoId: photoId }),
  closeCritiqueDocument: () => set({ critiqueDocumentPhotoId: null }),
});
