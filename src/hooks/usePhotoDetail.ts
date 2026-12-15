import { useState, useEffect, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';
import { PhotoDetail } from '../types/photo';
import { pollAndRecoverCritique } from './useCritiqueStatusPolling';
import { recoverInterruptedCritique, syncCritiquesOnWakeUp } from '../utils/critiqueStatusHelpers';
import { usePhotoDetailQuery, useUpdatePhotoMetadataMutation } from './usePhotoDetailQuery';
import { useToggleFavoriteMutation } from './usePhotosQuery';
import { usePhotoScopedError } from './usePhotoScopedError';
import { dispatchDetailKeyboardEvent, type KeyboardTargetLike } from '../utils/photoDetailKeyboard';
import { applyTagClickNavigation } from '../utils/photoDetailNavigation';
import {
  activeCritiqueAbortControllers, activeCritiqueCleanupTimers,
  executeCritiqueCancellation, executeCritiqueDeletion, executeCritiqueRequest,
} from '../utils/critiqueRequestHelpers';
import { addReindexingPhotoId, executePhotoReindex, removeReindexingPhotoId, shouldSyncPhotoEditFields } from '../utils/photoReindex';
import { executePhotoDetailAction, executePhotoMetadataSave } from '../utils/photoMetadataEdit';

export type { PhotoDetail };

export function usePhotoDetail() {
  const selectedPhotoId = useAppStore((state) => state.selectedPhotoId);
  const setSelectedPhotoId = useAppStore((state) => state.setSelectedPhotoId);
  const setSearchQuery = useAppStore((state) => state.setSearchQuery);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const generatingCritiquePhotoIds = useAppStore((state) => state.generatingCritiquePhotoIds);
  const addGeneratingCritiquePhotoId = useAppStore((state) => state.addGeneratingCritiquePhotoId);
  const removeGeneratingCritiquePhotoId = useAppStore((state) => state.removeGeneratingCritiquePhotoId);
  const queryClient = useQueryClient();

  const { data: photo, isLoading: loading } = usePhotoDetailQuery(selectedPhotoId);
  const updateMetadataMutation = useUpdatePhotoMetadataMutation();
  const toggleFavoriteMutation = useToggleFavoriteMutation();

  const [editing, setEditing] = useState(false);
  const [captionEdit, setCaptionEdit] = useState('');
  const [tagsEdit, setTagsEdit] = useState<string[]>([]);
  const [critique, setCritique] = useState<string | null>(null);
  const [reindexingPhotoIds, setReindexingPhotoIds] = useState<Set<string>>(() => new Set());

  const getSelectedId = useCallback(() => useAppStore.getState().selectedPhotoId, []);
  const critiqueErrorState = usePhotoScopedError(selectedPhotoId, getSelectedId);
  const reindexErrorState = usePhotoScopedError(selectedPhotoId, getSelectedId);
  const saveErrorState = usePhotoScopedError(selectedPhotoId, getSelectedId);
  const actionErrorState = usePhotoScopedError(selectedPhotoId, getSelectedId);
  const { error: critiqueError, clearError: clearCritiqueErrorForPhoto, dismiss: dismissCritiqueError } = critiqueErrorState;

  const loadingCritique = Boolean(selectedPhotoId && generatingCritiquePhotoIds.has(selectedPhotoId));
  const reindexing = Boolean(selectedPhotoId && reindexingPhotoIds.has(selectedPhotoId));

  const isMountedRef = useRef(true);
  const inFlightReindexIdsRef = useRef<Set<string>>(new Set());
  const reindexRequestSeqRef = useRef<Map<string, number>>(new Map());
  const lastSyncedPhotoIdRef = useRef<string | null>(null);
  const editingRef = useRef(editing);
  const critiqueAbortControllersRef = useRef<Map<string, AbortController>>(activeCritiqueAbortControllers);

  const resetEditingState = () => {
    editingRef.current = false;
    setEditing(false);
  };

  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    // Re-arm on mount because React.StrictMode invokes cleanup once between initial checks.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    resetEditingState();
  }, [selectedPhotoId]);

  useEffect(() => {
    if (!photo) {
      lastSyncedPhotoIdRef.current = null;
      resetEditingState();
      setCritique(null);
      return;
    }

    const shouldSyncEdits = shouldSyncPhotoEditFields(photo.id, lastSyncedPhotoIdRef.current, editingRef.current);
    if (lastSyncedPhotoIdRef.current !== photo.id) {
      resetEditingState();
    }
    lastSyncedPhotoIdRef.current = photo.id;
    setCritique(photo.ai_analysis?.critique || null);
    if (shouldSyncEdits) {
      setCaptionEdit(photo.ai_analysis?.caption || '');
      setTagsEdit(photo.ai_analysis?.tags ? [...photo.ai_analysis.tags] : []);
    }
  }, [photo]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const { isFullscreenOpen, critiqueDocumentPhotoId, isDownloadingModel, activeTab } = useAppStore.getState();
      dispatchDetailKeyboardEvent(
        { key: event.key, defaultPrevented: event.defaultPrevented, target: event.target as KeyboardTargetLike | null },
        {
          selectedPhotoId,
          isFullscreenOpen,
          critiqueDocumentPhotoId,
          isDownloadingModel,
          activeTab,
          setSelectedPhotoId,
        },
        editing,
        queryClient,
      );
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedPhotoId, setSelectedPhotoId, editing, queryClient]);

  const isHookMounted = () => isMountedRef.current;
  const invalidateCritiqueQueries = useCallback((targetId: string) => {
    queryClient.invalidateQueries({ queryKey: ['critiques'] });
    queryClient.invalidateQueries({ queryKey: ['photoDetail', targetId] });
  }, [queryClient]);

  // Re-sync on sleep wake-up (visibility change, window focus, network online)
  useEffect(() => {
    const handleWakeOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      const { activeCritiqueJob, generatingCritiquePhotoIds: activeIds, selectedPhotoId: currentSelectedId } =
        useAppStore.getState();
      void syncCritiquesOnWakeUp({
        activeJobPhotoId: activeCritiqueJob?.photoId ?? null,
        generatingPhotoIds: activeIds,
        selectedPhotoId: currentSelectedId,
        getCritiqueStatus: (targetId) => api.getCritiqueStatus(targetId),
        isMounted: isHookMounted,
        getSelectedPhotoId: getSelectedId,
        onCompleted: (targetId, critiqueText, isSelected) => {
          clearCritiqueErrorForPhoto(targetId);
          if (isSelected) setCritique(critiqueText);
        },
        invalidateCritiqueQueries,
      });
    };

    window.addEventListener('focus', handleWakeOrFocus);
    window.addEventListener('online', handleWakeOrFocus);
    document.addEventListener('visibilitychange', handleWakeOrFocus);
    return () => {
      window.removeEventListener('focus', handleWakeOrFocus);
      window.removeEventListener('online', handleWakeOrFocus);
      document.removeEventListener('visibilitychange', handleWakeOrFocus);
    };
  }, [clearCritiqueErrorForPhoto, getSelectedId, invalidateCritiqueQueries]);

  const handleSave = () =>
    executePhotoMetadataSave({
      targetId: getSelectedId(),
      caption: captionEdit,
      tags: tagsEdit,
      saveMetadata: (payload) => updateMetadataMutation.mutateAsync(payload),
      isMounted: isHookMounted,
      getSelectedPhotoId: getSelectedId,
      onStart: saveErrorState.clearError,
      onSuccessActive: resetEditingState,
      onError: saveErrorState.setError,
    });

  const runPhotoAction = (
    runAction: () => Promise<unknown>,
    actionPrefix: string,
    defaultErrorMessage: string,
    logContext: string,
  ) =>
    executePhotoDetailAction({
      targetId: photo?.id ?? null,
      runAction,
      actionPrefix,
      defaultErrorMessage,
      logContext,
      isMounted: isHookMounted,
      onStart: actionErrorState.clearError,
      onError: actionErrorState.setError,
    });

  const handleReveal = () =>
    runPhotoAction(
      () => invoke('reveal_in_finder', { path: photo?.file_path ?? '' }),
      'Finder 열기 실패', '파일 위치를 열 수 없습니다.', 'Failed to reveal in finder',
    );

  const sharedCritiqueLifecycleDeps = {
    controllersByPhoto: critiqueAbortControllersRef.current,
    timersByPhoto: activeCritiqueCleanupTimers,
    isMounted: isHookMounted,
    getSelectedPhotoId: getSelectedId,
    removeGeneratingPhotoId: removeGeneratingCritiquePhotoId,
    getActiveCritiqueJob: () => useAppStore.getState().activeCritiqueJob,
  };

  const handleRequestCritique = () => {
    const targetPhotoId = getSelectedId();
    const matchingPhoto = photo && photo.id === targetPhotoId ? photo : null;
    return executeCritiqueRequest({
      ...sharedCritiqueLifecycleDeps,
      photoId: targetPhotoId,
      fileName: matchingPhoto?.file_name,
      filePath: matchingPhoto?.file_path,
      baselineUpdatedAt: matchingPhoto?.ai_analysis?.critique_updated_at ?? null,
      isGenerating: (targetId) => useAppStore.getState().generatingCritiquePhotoIds.has(targetId),
      requestCritique: (targetId, signal) => api.getPhotoCritique(targetId, signal),
      recoverCritique: pollAndRecoverCritique,
      recoverInterruptedCritique,
      addGeneratingPhotoId: addGeneratingCritiquePhotoId,
      setActiveCritiqueJob: (job) => useAppStore.getState().setActiveCritiqueJob(job),
      getActiveCritiqueJobPhotoId: () => useAppStore.getState().activeCritiqueJob?.photoId ?? null,
      onSetActiveCritiqueText: setCritique,
      onSetError: critiqueErrorState.setError,
      onClearError: clearCritiqueErrorForPhoto,
      invalidateCritiqueQueries,
    });
  };

  const handleCancelCritique = () =>
    executeCritiqueCancellation({
      ...sharedCritiqueLifecycleDeps,
      photoId: getSelectedId(),
      cancelCritique: (targetId) => api.cancelCritique(targetId),
      getActiveCritiqueJobPhotoId: () => useAppStore.getState().activeCritiqueJob?.photoId ?? null,
      clearActiveCritiqueJob: () => useAppStore.getState().setActiveCritiqueJob(null),
      onClearError: clearCritiqueErrorForPhoto,
      invalidateCritiqueQueries,
    });

  const handleDeleteCritique = () =>
    executeCritiqueDeletion({
      ...sharedCritiqueLifecycleDeps,
      photoId: getSelectedId(),
      queryClient,
      deleteCritique: (targetId) => api.deleteCritique(targetId),
      onSetError: critiqueErrorState.setError,
      onClearError: clearCritiqueErrorForPhoto,
      onClearActiveCritiqueText: () => setCritique(null),
      clearActiveCritiqueJob: () => useAppStore.getState().setActiveCritiqueJob(null),
    });

  const handleReindex = () =>
    executePhotoReindex({
      targetId: getSelectedId(),
      inFlightIds: inFlightReindexIdsRef.current,
      requestSeqByPhoto: reindexRequestSeqRef.current,
      reindexPhoto: (photoId) => api.reindexPhoto(photoId),
      queryClient,
      getSelectedPhotoId: getSelectedId,
      isMounted: isHookMounted,
      onStart: (targetId) => {
        setReindexingPhotoIds((prev) => addReindexingPhotoId(prev, targetId));
        reindexErrorState.clearError(targetId);
      },
      onSuccessActive: (updatedPhoto) => {
        resetEditingState();
        setCaptionEdit(updatedPhoto.ai_analysis?.caption || '');
        setTagsEdit(updatedPhoto.ai_analysis?.tags ? [...updatedPhoto.ai_analysis.tags] : []);
        setCritique(updatedPhoto.ai_analysis?.critique || null);
      },
      onError: reindexErrorState.setError,
      onFinish: (targetId) => setReindexingPhotoIds((prev) => removeReindexingPhotoId(prev, targetId)),
    });

  const handleToggleFavorite = () =>
    runPhotoAction(
      () => toggleFavoriteMutation.mutateAsync(photo?.id ?? ''),
      '즐겨찾기 변경 실패', '즐겨찾기 상태를 변경할 수 없습니다.', 'Failed to toggle favorite',
    );

  const handleTagClick = (tag: string) =>
    applyTagClickNavigation(tag, { setSearchQuery, setActiveTab, setSelectedPhotoId });

  return {
    selectedPhotoId, setSelectedPhotoId,
    photo: photo || null, loading,
    editing, setEditing, captionEdit, setCaptionEdit, tagsEdit, setTagsEdit,
    saving: updateMetadataMutation.isPending,
    saveError: saveErrorState.error, detailActionError: actionErrorState.error,
    critique, critiqueError, loadingCritique, reindexing, reindexingError: reindexErrorState.error,
    handleSave, handleReveal, handleRequestCritique, handleCancelCritique,
    handleDeleteCritique, dismissCritiqueError, handleReindex,
    dismissReindexError: reindexErrorState.dismiss, dismissSaveError: saveErrorState.dismiss,
    dismissDetailActionError: actionErrorState.dismiss, handleToggleFavorite, handleTagClick,
  };
}
