import { useState, useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { resolveAdjacentPhotoId } from '../utils/activePhotoList';
import {
  KEY_FULLSCREEN_ZOOM_STEP,
  clampFullscreenScale,
  hasFullscreenModifierKey,
  resolveFullscreenKeyboardAction,
  type FullscreenFitMode,
  type FullscreenKeyboardAction,
} from '../utils/fullscreenKeyboard';
import {
  hasBlockingPhotoOverlay,
  hasDomModalDialogOpen,
  isEditableKeyboardTarget,
  type KeyboardTargetLike,
} from '../utils/photoDetailKeyboard';

export function useFullscreenControls() {
  const { isFullscreenOpen, fullscreenPhotoId, openFullscreen, setSelectedPhotoId, closeFullscreen } = useAppStore(
    useShallow((state) => ({
      isFullscreenOpen: state.isFullscreenOpen,
      fullscreenPhotoId: state.fullscreenPhotoId,
      openFullscreen: state.openFullscreen,
      setSelectedPhotoId: state.setSelectedPhotoId,
      closeFullscreen: state.closeFullscreen,
    })),
  );
  const [scale, setScale] = useState(1);
  const [showMetadata, setShowMetadata] = useState(true);
  const [imgError, setImgError] = useState(false);
  const [fitMode, setFitMode] = useState<FullscreenFitMode>('fit-height');
  const [isZenMode, setIsZenMode] = useState(false);

  const queryClient = useQueryClient();

  const navigateAdjacentPhoto = useCallback(
    (direction: 'ArrowLeft' | 'ArrowRight') => {
      if (!fullscreenPhotoId) return;
      const adjacentPhotoId = resolveAdjacentPhotoId(
        queryClient,
        fullscreenPhotoId,
        direction,
        useAppStore.getState().activeTab,
      );
      if (!adjacentPhotoId) return;
      openFullscreen(adjacentPhotoId);
      setSelectedPhotoId(adjacentPhotoId);
    },
    [fullscreenPhotoId, openFullscreen, queryClient, setSelectedPhotoId],
  );

  const handlePrevPhoto = useCallback(
    () => navigateAdjacentPhoto('ArrowLeft'),
    [navigateAdjacentPhoto],
  );

  const handleNextPhoto = useCallback(
    () => navigateAdjacentPhoto('ArrowRight'),
    [navigateAdjacentPhoto],
  );

  useEffect(() => {
    setScale(1);
    setImgError(false);
    setIsZenMode(false);
  }, [fullscreenPhotoId, isFullscreenOpen]);

  const toggleZenMode = useCallback(() => {
    setIsZenMode((prev) => !prev);
  }, []);

  const applyKeyboardAction = useCallback(
    (action: FullscreenKeyboardAction) => {
      switch (action) {
        case 'exit-zen':
          setIsZenMode(false);
          return;
        case 'close':
          closeFullscreen();
          return;
        case 'prev-photo':
          handlePrevPhoto();
          return;
        case 'next-photo':
          handleNextPhoto();
          return;
        case 'zoom-in':
          setScale((prev) => clampFullscreenScale(prev + KEY_FULLSCREEN_ZOOM_STEP));
          return;
        case 'zoom-out':
          setScale((prev) => clampFullscreenScale(prev - KEY_FULLSCREEN_ZOOM_STEP));
          return;
        case 'zoom-reset':
          setScale(1);
          return;
        case 'toggle-metadata':
          setShowMetadata((prev) => !prev);
          return;
        case 'toggle-zen':
          toggleZenMode();
          return;
        case 'ignore':
          return;
      }
    },
    [closeFullscreen, handleNextPhoto, handlePrevPhoto, toggleZenMode],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { critiqueDocumentPhotoId, isDownloadingModel } = useAppStore.getState();
      const isBlockedOverlay = hasBlockingPhotoOverlay({
        critiqueDocumentPhotoId,
        isDownloadingModel,
        hasOpenModalDialog: hasDomModalDialogOpen(),
      });
      if (
        !isFullscreenOpen ||
        event.defaultPrevented ||
        hasFullscreenModifierKey(event) ||
        isBlockedOverlay ||
        isEditableKeyboardTarget(event.target as KeyboardTargetLike | null)
      ) {
        return;
      }

      const action = resolveFullscreenKeyboardAction(event, isZenMode);
      if (action === 'toggle-zen') {
        event.preventDefault();
        event.stopPropagation();
      }
      applyKeyboardAction(action);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [applyKeyboardAction, isFullscreenOpen, isZenMode]);

  return {
    isFullscreenOpen,
    fullscreenPhotoId,
    scale,
    setScale,
    showMetadata,
    setShowMetadata,
    imgError,
    setImgError,
    fitMode,
    setFitMode,
    isZenMode,
    closeFullscreen,
    handlePrevPhoto,
    handleNextPhoto,
    toggleZenMode,
  };
}
