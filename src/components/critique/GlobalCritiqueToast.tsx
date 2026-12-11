import React, { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertCircle, ChevronRight, Loader2, Sparkles, X, XCircle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import { CritiqueStatus } from '../../types/critique';
import { useCritiqueStatusPolling } from '../../hooks/useCritiqueStatusPolling';
import { isCritiquePostPending, subscribeCritiquePostPending } from '../../utils/critiqueRequestHelpers';
import { resolveCritiqueToastViewState } from '../../utils/critiqueStatusHelpers';

export const GlobalCritiqueToast: React.FC = () => {
  const queryClient = useQueryClient();
  const {
    activeCritiqueJob,
    setActiveCritiqueJob,
    cancelActiveCritique,
    selectedPhotoId,
    setSelectedPhotoId,
    isActiveJobGenerating,
  } = useAppStore(
    useShallow((state) => ({
      activeCritiqueJob: state.activeCritiqueJob,
      setActiveCritiqueJob: state.setActiveCritiqueJob,
      cancelActiveCritique: state.cancelActiveCritique,
      selectedPhotoId: state.selectedPhotoId,
      setSelectedPhotoId: state.setSelectedPhotoId,
      isActiveJobGenerating: state.activeCritiqueJob?.photoId
        ? state.generatingCritiquePhotoIds.has(state.activeCritiqueJob.photoId)
        : false,
    })),
  );
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeJobPhotoId = activeCritiqueJob?.photoId ?? null;
  const activeJobRunKey = activeCritiqueJob?.runKey ?? null;
  const isActivePostPending = useSyncExternalStore(
    subscribeCritiquePostPending,
    () => isCritiquePostPending(activeJobPhotoId),
    () => false,
  );

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearDismissTimer();
    return clearDismissTimer;
  }, [activeJobPhotoId, activeJobRunKey, clearDismissTimer]);

  const handleTerminalStatus = useCallback(
    (terminalStatus: CritiqueStatus) => {
      if (!activeJobPhotoId) return;
      if (terminalStatus.status === 'completed') {
        queryClient.invalidateQueries({ queryKey: ['critiques'] });
        queryClient.invalidateQueries({ queryKey: ['photoDetail', activeJobPhotoId] });
      }
      clearDismissTimer();
      dismissTimerRef.current = setTimeout(() => {
        const latestState = useAppStore.getState();
        if (
          latestState.activeCritiqueJob?.photoId === activeJobPhotoId &&
          (latestState.activeCritiqueJob?.runKey ?? null) === activeJobRunKey &&
          !latestState.generatingCritiquePhotoIds.has(activeJobPhotoId)
        ) {
          setActiveCritiqueJob(null);
        }
      }, 4000);
    },
    [activeJobPhotoId, activeJobRunKey, clearDismissTimer, queryClient, setActiveCritiqueJob]
  );

  const status = useCritiqueStatusPolling(activeJobPhotoId, Boolean(activeJobPhotoId), {
    onTerminal: handleTerminalStatus,
    runKey: activeJobRunKey,
    isRequestInFlight: isActiveJobGenerating && isActivePostPending,
  });

  // Show floating toast only when job exists AND DetailPanel for that photo is closed
  const isDetailOpen = selectedPhotoId === activeCritiqueJob?.photoId;
  const isVisible = Boolean(activeCritiqueJob && !isDetailOpen);

  if (!activeCritiqueJob) return null;

  const toastView = resolveCritiqueToastViewState(status);

  const handleCloseOrCancel = async (e: React.MouseEvent) => {
    e.stopPropagation();
    clearDismissTimer();
    if (!toastView.isTerminal && activeCritiqueJob?.photoId) {
      await cancelActiveCritique(activeCritiqueJob.photoId);
    } else {
      setActiveCritiqueJob(null);
    }
  };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 15, scale: 0.95 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          onClick={() => setSelectedPhotoId(activeCritiqueJob.photoId)}
          style={{
            position: 'fixed',
            left: '14px',
            bottom: '16px',
            zIndex: 100,
            width: '260px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '12px 14px',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.65)',
            backdropFilter: 'blur(16px)',
            color: 'var(--text-primary)',
            cursor: 'pointer',
            overflow: 'hidden',
            boxSizing: 'border-box',
            userSelect: 'none'
          }}
        >
          {/* Header Row */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
              <div style={{
                width: '24px',
                height: '24px',
                borderRadius: '6px',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}>
                {toastView.phase === 'completed' ? (
                  <Sparkles size={13} color="var(--accent-focal)" />
                ) : toastView.phase === 'error' ? (
                  <AlertCircle size={13} color="#ef4444" />
                ) : toastView.phase === 'cancelled' ? (
                  <XCircle size={13} color="var(--text-muted)" />
                ) : (
                  <Loader2 size={13} color="var(--accent-focal)" className="spin" />
                )}
              </div>
              <span
                title={toastView.title}
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: toastView.phase === 'error' ? '#fca5a5' : 'var(--text-primary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  flex: 1
                }}
              >
                {toastView.title}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
              <span className="font-mono" style={{ fontSize: '11px', color: toastView.accentColor, fontWeight: 700, whiteSpace: 'nowrap' }}>
                {toastView.progress}%
              </span>
              <button
                onClick={handleCloseOrCancel}
                style={{
                  background: 'none',
                  border: 'none',
                  color: toastView.isTerminal ? 'var(--text-muted)' : '#f87171',
                  cursor: 'pointer',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                  borderRadius: '4px',
                  flexShrink: 0
                }}
                title={toastView.closeButtonTitle}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* File Name & Subtext */}
          <div style={{
            fontSize: '11px',
            color: 'var(--text-muted)',
            marginBottom: toastView.phase === 'processing' && toastView.telemetrySummary ? '4px' : '8px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px'
          }}>
            <span style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              flex: 1,
              color: 'var(--text-secondary)'
            }}>
              {activeCritiqueJob.fileName || '사진 AI 비평 중'}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '2px', color: 'var(--accent-focal)', fontSize: '10px', fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>
              상세보기 <ChevronRight size={11} style={{ flexShrink: 0 }} />
            </span>
          </div>

          {toastView.phase === 'processing' && toastView.telemetrySummary && (
            <div
              className="font-mono"
              data-testid="toast-telemetry-summary"
              title={toastView.telemetrySummary}
              style={{
                fontSize: '10.5px',
                color: 'var(--text-muted)',
                marginBottom: '6px',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {toastView.telemetrySummary}
            </div>
          )}

          {/* Animated Progress Bar */}
          <div style={{
            height: '4px',
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            borderRadius: '2px',
            overflow: 'hidden'
          }}>
            <motion.div
              initial={{ width: '0%' }}
              animate={{ width: `${toastView.progress}%` }}
              transition={{ duration: 0.4, ease: 'easeOut' }}
              style={{
                height: '100%',
                backgroundColor: toastView.accentColor,
                borderRadius: '2px'
              }}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
