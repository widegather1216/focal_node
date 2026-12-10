import { useCallback, useState } from 'react';
import { clearPhotoErrorById, setPhotoErrorById } from '../utils/photoMetadataEdit';

export interface PhotoScopedErrorState {
  error: string | null;
  setError: (photoId: string, errorMessage: string) => void;
  clearError: (photoId: string) => void;
  dismiss: () => void;
}

/**
 * Manages per-photo error messages so errors stay isolated when switching photos.
 */
export function usePhotoScopedError(
  selectedPhotoId: string | null,
  getSelectedPhotoId: () => string | null,
): PhotoScopedErrorState {
  const [errorsByPhoto, setErrorsByPhoto] = useState<Record<string, string>>({});

  const setError = useCallback((photoId: string, errorMessage: string) => {
    setErrorsByPhoto((prev) => setPhotoErrorById(prev, photoId, errorMessage));
  }, []);

  const clearError = useCallback((photoId: string) => {
    setErrorsByPhoto((prev) => clearPhotoErrorById(prev, photoId));
  }, []);

  const dismiss = useCallback(() => {
    const activeId = getSelectedPhotoId();
    if (activeId) {
      clearError(activeId);
    }
  }, [clearError, getSelectedPhotoId]);

  return {
    error: selectedPhotoId ? (errorsByPhoto[selectedPhotoId] ?? null) : null,
    setError,
    clearError,
    dismiss,
  };
}
