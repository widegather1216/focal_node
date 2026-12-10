import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useQueryClient } from '@tanstack/react-query';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';
import { PhotoDetail } from '../types/photo';
import { pollAndRecoverCritique } from './useCritiqueStatusPolling';
import { recoverInterruptedCritique, syncCritiquesOnWakeUp } from '../utils/critiqueStatusHelpers';
import { usePhotoDetailQuery, useUpdatePhotoMetadataMutation } from './usePhotoDetailQuery';
import { useToggleFavoriteMutation } from './usePhotosQuery';
import { hasDomModalDialogOpen, type KeyboardTargetLike, resolveDetailKeyboardAction } from '../utils/photoDetailKeyboard';
import {
  activeCritiqueAbortControllers,
  clearAllPhotoJobCleanupTimers,
  clearCritiqueError,
  executeCritiqueCancellation,
  executeCritiqueDeletion,
  executeCritiqueRequest,
  setCritiqueError,
} from '../utils/critiqueRequestHelpers';
import {
  addReindexingPhotoId,
  clearPhotoReindexError,
  executePhotoReindex,
  removeReindexingPhotoId,
  setPhotoReindexError,
  shouldSyncPhotoEditFields,
} from '../utils/photoReindex';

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
  const [critiqueErrors, setCritiqueErrors] = useState<Record<string, string>>({});
  const loadingCritique = Boolean(selectedPhotoId && generatingCritiquePhotoIds.has(selectedPhotoId));
  const critiqueError = selectedPhotoId ? (critiqueErrors[selectedPhotoId] ?? null) : null;
  const [reindexingPhotoIds, setReindexingPhotoIds] = useState<Set<string>>(() => new Set());
  const [reindexingErrors, setReindexingErrors] = useState<Record<string, string>>({});
  const reindexing = Boolean(selectedPhotoId && reindexingPhotoIds.has(selectedPhotoId));
  const reindexingError = selectedPhotoId ? (reindexingErrors[selectedPhotoId] ?? null) : null;

  const isMountedRef = useRef(true);
  const inFlightReindexIdsRef = useRef<Set<string>>(new Set());
  const reindexRequestSeqRef = useRef<Map<string, number>>(new Map());
  const lastSyncedPhotoIdRef = useRef<string | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const critiqueAbortControllersRef = useRef<Map<string, AbortController>>(activeCritiqueAbortControllers);
  const clearJobTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    // Re-arm on mount because React.StrictMode invokes cleanup once between initial checks.
    isMountedRef.current = true;
    const timersMap = clearJobTimersRef.current;
    return () => {
      isMountedRef.current = false;
      clearAllPhotoJobCleanupTimers(timersMap);
    };
  }, []);

  useEffect(() => {
    editingRef.current = false;
    setEditing(false);
  }, [selectedPhotoId]);

  useEffect(() => {
    if (!photo) {
      lastSyncedPhotoIdRef.current = null;
      editingRef.current = false;
      setEditing(false);
      setCritique(null);
      return;
    }

    const shouldSyncEdits = shouldSyncPhotoEditFields(
      photo.id,
      lastSyncedPhotoIdRef.current,
      editingRef.current,
    );
    if (lastSyncedPhotoIdRef.current !== photo.id) {
      editingRef.current = false;
      setEditing(false);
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
      const action = resolveDetailKeyboardAction(
        { key: event.key, defaultPrevented: event.defaultPrevented, target: event.target as KeyboardTargetLike | null },
        {
          selectedPhotoId,
          isFullscreenOpen,
          critiqueDocumentPhotoId,
          isDownloadingModel,
          hasOpenModalDialog: hasDomModalDialogOpen(),
          editing,
          activeTab,
          queryClient,
        },
      );
      if (action.type === 'close') setSelectedPhotoId(null);
      if (action.type === 'select') setSelectedPhotoId(action.photoId);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedPhotoId, setSelectedPhotoId, editing, queryClient]);

  const getSelectedId = () => useAppStore.getState().selectedPhotoId;
  const isHookMounted = () => isMountedRef.current;
  const invalidateCritiqueQueries = (targetId: string) => {
    queryClient.invalidateQueries({ queryKey: ['critiques'] });
    queryClient.invalidateQueries({ queryKey: ['photoDetail', targetId] });
  };
  const setErrorForPhoto = (targetId: string, errorMessage: string) =>
    setCritiqueErrors((prev) => setCritiqueError(prev, targetId, errorMessage));
  const clearErrorForPhoto = (targetId: string) =>
    setCritiqueErrors((prev) => clearCritiqueError(prev, targetId));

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
          clearErrorForPhoto(targetId);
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
  }, [queryClient]);

  const handleSave = async () => {
    if (!selectedPhotoId) return;
    try {
      await updateMetadataMutation.mutateAsync({ photoId: selectedPhotoId, caption: captionEdit, tags: tagsEdit });
      setEditing(false);
    } catch (error: unknown) {
      console.error("Failed to save metadata:", error);
    }
  };

  const handleReveal = async () => {
    if (!photo) return;
    try {
      await invoke('reveal_in_finder', { path: photo.file_path });
    } catch (error: unknown) {
      console.error("Failed to reveal in finder", error);
    }
  };

  const handleRequestCritique = () =>
    executeCritiqueRequest({
      photoId: getSelectedId(),
      fileName: photo?.file_name,
      controllersByPhoto: critiqueAbortControllersRef.current,
      timersByPhoto: clearJobTimersRef.current,
      isGenerating: (targetId) => useAppStore.getState().generatingCritiquePhotoIds.has(targetId),
      isMounted: isHookMounted,
      getSelectedPhotoId: getSelectedId,
      requestCritique: (targetId, signal) => api.getPhotoCritique(targetId, signal),
      recoverCritique: pollAndRecoverCritique,
      recoverInterruptedCritique,
      addGeneratingPhotoId: addGeneratingCritiquePhotoId,
      removeGeneratingPhotoId: removeGeneratingCritiquePhotoId,
      setActiveCritiqueJob: (job) => useAppStore.getState().setActiveCritiqueJob(job),
      getActiveCritiqueJobPhotoId: () => useAppStore.getState().activeCritiqueJob?.photoId ?? null,
      onSetActiveCritiqueText: setCritique,
      onSetError: setErrorForPhoto,
      onClearError: clearErrorForPhoto,
      invalidateCritiqueQueries,
    });

  const handleCancelCritique = () =>
    executeCritiqueCancellation({
      photoId: getSelectedId(),
      controllersByPhoto: critiqueAbortControllersRef.current,
      timersByPhoto: clearJobTimersRef.current,
      isMounted: isHookMounted,
      cancelCritique: (targetId) => api.cancelCritique(targetId),
      removeGeneratingPhotoId: removeGeneratingCritiquePhotoId,
      getActiveCritiqueJobPhotoId: () => useAppStore.getState().activeCritiqueJob?.photoId ?? null,
      clearActiveCritiqueJob: () => useAppStore.getState().setActiveCritiqueJob(null),
      onClearError: clearErrorForPhoto,
      invalidateCritiqueQueries,
    });

  const handleDeleteCritique = () =>
    executeCritiqueDeletion({
      photoId: getSelectedId(),
      queryClient,
      isMounted: isHookMounted,
      getSelectedPhotoId: getSelectedId,
      deleteCritique: (targetId) => api.deleteCritique(targetId),
      onClearError: clearErrorForPhoto,
      onClearActiveCritiqueText: () => setCritique(null),
    });

  const dismissCritiqueError = () => {
    const activeId = getSelectedId();
    if (activeId) clearErrorForPhoto(activeId);
  };

  const dismissReindexError = () => {
    const activeId = getSelectedId();
    if (activeId) setReindexingErrors((prev) => clearPhotoReindexError(prev, activeId));
  };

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
        setReindexingErrors((prev) => clearPhotoReindexError(prev, targetId));
      },
      onSuccessActive: (updatedPhoto) => {
        editingRef.current = false;
        setEditing(false);
        setCaptionEdit(updatedPhoto.ai_analysis?.caption || '');
        setTagsEdit(updatedPhoto.ai_analysis?.tags ? [...updatedPhoto.ai_analysis.tags] : []);
        setCritique(updatedPhoto.ai_analysis?.critique || null);
      },
      onError: (targetId, errorMessage) => setReindexingErrors((prev) => setPhotoReindexError(prev, targetId, errorMessage)),
      onFinish: (targetId) => setReindexingPhotoIds((prev) => removeReindexingPhotoId(prev, targetId)),
    });

  const handleToggleFavorite = async () => {
    if (!photo) return;
    try {
      await toggleFavoriteMutation.mutateAsync(photo.id);
    } catch (error: unknown) {
      console.error("Failed to toggle favorite:", error);
    }
  };

  const handleTagClick = (tag: string) => {
    setSearchQuery(tag);
    setActiveTab('gallery');
    setSelectedPhotoId(null);
  };

  return {
    selectedPhotoId, setSelectedPhotoId,
    photo: photo || null, loading,
    editing, setEditing,
    captionEdit, setCaptionEdit,
    tagsEdit, setTagsEdit,
    saving: updateMetadataMutation.isPending,
    critique, critiqueError, loadingCritique, reindexing, reindexingError,
    handleSave, handleReveal, handleRequestCritique, handleCancelCritique,
    handleDeleteCritique, dismissCritiqueError, handleReindex, dismissReindexError,
    handleToggleFavorite, handleTagClick
  };
}
