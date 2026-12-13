import React, { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertCircle, ChevronRight, Loader2, Sparkles, X, XCircle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import { CritiqueStatus } from '../../types/critique';
import { useCritiqueStatusPolling } from '../../hooks/useCritiqueStatusPolling';
import {
  activeCritiqueCleanupTimers,
  clearPhotoJobCleanupTimer,
  isCritiquePostPending,
  isOwnedCritiqueJob,
  scheduleOwnedPhotoJobCleanupTimer,
  subscribeCritiquePostPending,
} from '../../utils/critiqueRequestHelpers';
import { CritiqueToastPhase, CritiqueToastViewState, resolveCritiqueToastViewState } from '../../utils/critiqueStatusHelpers';

interface CritiqueToastCardProps {
  photoId: string;
  fileName?: string;
  toastView: CritiqueToastViewState;
  onSelectPhoto: (photoId: string) => void;
  onCloseOrCancel: (event: React.MouseEvent) => void;
}

function CritiqueToastIcon({ phase }: { phase: CritiqueToastPhase }) {
  if (phase === 'completed') return <Sparkles size={13} color="var(--accent-focal)" />;
  if (phase === 'error') return <AlertCircle size={13} color="var(--status-danger)" />;
  if (phase === 'cancelled') return <XCircle size={13} color="var(--text-muted)" />;
  return <Loader2 size={13} color="var(--accent-focal)" className="spin" />;
}

const CritiqueToastCard: React.FC<CritiqueToastCardProps> = ({
  photoId,
  fileName,
  toastView,
  onSelectPhoto,
  onCloseOrCancel,
}) => (
  <motion.div
    initial={{ opacity: 0, y: 20, scale: 0.95 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={{ opacity: 0, y: 15, scale: 0.95 }}
    transition={{ type: 'spring', damping: 25, stiffness: 300 }}
    onClick={() => onSelectPhoto(photoId)}
    style={toastCardStyle}
  >
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '8px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
        <div style={toastIconBoxStyle}>
          <CritiqueToastIcon phase={toastView.phase} />
        </div>
        <span
          title={toastView.title}
          style={{
            fontSize: '12px',
            fontWeight: 600,
            color: toastView.phase === 'error' ? 'var(--status-danger-text)' : 'var(--text-primary)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flex: 1,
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
          onClick={onCloseOrCancel}
          style={{
            background: 'none',
            border: 'none',
            color: toastView.isTerminal ? 'var(--text-muted)' : 'var(--status-danger-light)',
            cursor: 'pointer',
            padding: '2px',
            display: 'flex',
            alignItems: 'center',
            borderRadius: '4px',
            flexShrink: 0,
          }}
          title={toastView.closeButtonTitle}
        >
          <X size={14} />
        </button>
      </div>
    </div>

    <div style={{
      fontSize: '11px',
      color: 'var(--text-muted)',
      marginBottom: toastView.phase === 'processing' && toastView.telemetrySummary ? '4px' : '8px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
    }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, color: 'var(--text-secondary)' }}>
        {fileName || '사진 AI 비평 중'}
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

    <div style={{ height: '4px', backgroundColor: 'var(--bg-track)', borderRadius: '2px', overflow: 'hidden' }}>
      <motion.div
        initial={{ width: '0%' }}
        animate={{ width: `${toastView.progress}%` }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        style={{ height: '100%', backgroundColor: toastView.accentColor, borderRadius: '2px' }}
      />
    </div>
  </motion.div>
);

const toastCardStyle: React.CSSProperties = {
  position: 'fixed',
  left: '14px',
  bottom: '16px',
  zIndex: 100,
  width: '260px',
  backgroundColor: 'var(--bg-surface)',
  border: '1px solid var(--border-subtle)',
  borderRadius: '10px',
  padding: '12px 14px',
  boxShadow: 'var(--shadow-overlay)',
  backdropFilter: 'blur(16px)',
  color: 'var(--text-primary)',
  cursor: 'pointer',
  overflow: 'hidden',
  boxSizing: 'border-box',
  userSelect: 'none',
};

const toastIconBoxStyle: React.CSSProperties = {
  width: '24px',
  height: '24px',
  borderRadius: '6px',
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--border-subtle)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};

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
  const ownedCleanupRef = useRef<{ photoId: string; runKey: number | null } | null>(null);
  const activeJobPhotoId = activeCritiqueJob?.photoId ?? null;
  const activeJobRunKey = activeCritiqueJob?.runKey ?? null;
  const isDetailOpen = Boolean(activeJobPhotoId && selectedPhotoId === activeJobPhotoId);
  const isVisible = Boolean(activeCritiqueJob && !isDetailOpen);
  const isActivePostPending = useSyncExternalStore(
    subscribeCritiquePostPending,
    () => isCritiquePostPending(activeJobPhotoId),
    () => false,
  );

  const clearOwnedCleanupTimer = useCallback(() => {
    const owned = ownedCleanupRef.current;
    if (!owned) return;
    ownedCleanupRef.current = null;
    clearPhotoJobCleanupTimer(activeCritiqueCleanupTimers, owned.photoId);
  }, []);

  useEffect(() => {
    const owned = ownedCleanupRef.current;
    if (owned && (owned.photoId !== activeJobPhotoId || owned.runKey !== activeJobRunKey)) {
      clearOwnedCleanupTimer();
    }
    return () => {
      clearOwnedCleanupTimer();
    };
  }, [activeJobPhotoId, activeJobRunKey, clearOwnedCleanupTimer]);

  const handleTerminalStatus = useCallback(
    (terminalStatus: CritiqueStatus) => {
      if (!activeJobPhotoId) return;
      if (terminalStatus.status === 'completed') {
        queryClient.invalidateQueries({ queryKey: ['critiques'] });
        queryClient.invalidateQueries({ queryKey: ['photoDetail', activeJobPhotoId] });
      }
      const scheduledByToast = scheduleOwnedPhotoJobCleanupTimer(
        activeCritiqueCleanupTimers,
        activeJobPhotoId,
        activeJobRunKey,
        () => {
          ownedCleanupRef.current = null;
          const latestState = useAppStore.getState();
          if (
            isOwnedCritiqueJob(latestState.activeCritiqueJob, activeJobPhotoId, activeJobRunKey) &&
            !latestState.generatingCritiquePhotoIds.has(activeJobPhotoId)
          ) {
            setActiveCritiqueJob(null);
          }
        },
      );
      if (scheduledByToast) {
        ownedCleanupRef.current = { photoId: activeJobPhotoId, runKey: activeJobRunKey };
      }
    },
    [activeJobPhotoId, activeJobRunKey, queryClient, setActiveCritiqueJob],
  );

  const status = useCritiqueStatusPolling(
    activeJobPhotoId,
    Boolean(activeJobPhotoId && !isDetailOpen),
    {
      onTerminal: handleTerminalStatus,
      runKey: activeJobRunKey,
      isRequestInFlight: isActiveJobGenerating && isActivePostPending,
    },
  );

  const toastView = resolveCritiqueToastViewState(status);

  const handleCloseOrCancel = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (activeJobPhotoId) {
      ownedCleanupRef.current = null;
      clearPhotoJobCleanupTimer(activeCritiqueCleanupTimers, activeJobPhotoId);
    }
    if (!toastView.isTerminal && activeCritiqueJob?.photoId) {
      await cancelActiveCritique(activeCritiqueJob.photoId);
      return;
    }
    setActiveCritiqueJob(null);
  };

  return (
    <AnimatePresence>
      {isVisible && activeCritiqueJob && (
        <CritiqueToastCard
          key={`${activeCritiqueJob.photoId}:${activeJobRunKey ?? 'default'}`}
          photoId={activeCritiqueJob.photoId}
          fileName={activeCritiqueJob.fileName}
          toastView={toastView}
          onSelectPhoto={setSelectedPhotoId}
          onCloseOrCancel={handleCloseOrCancel}
        />
      )}
    </AnimatePresence>
  );
};
