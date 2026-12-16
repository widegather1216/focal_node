import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, Search, FileText } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { api } from '../services/api';
import { CritiqueItem, CritiqueSummaryResponse } from '../types/critique';
import { useAppStore } from '../store/useAppStore';
import { CritiqueSummaryCard } from './critique/CritiqueSummaryCard';
import { CritiqueCard } from './critique/CritiqueCard';
import { CritiqueErrorBanner } from './critique/CritiqueErrorBanner';
import { CritiqueHeader, CritiqueSortBy } from './critique/CritiqueHeader';
import { LoadingSpinner } from './common/LoadingSpinner';
import {
  cleanupCritiqueClientStateForPhotoIds,
  clearPhotoDetailCritiqueCache,
  DEFAULT_CRITIQUE_DELETE_ERROR_MESSAGE,
} from '../utils/critiqueRequestHelpers';
import { formatPhotoErrorMessage } from '../utils/photoMetadataEdit';

export const CritiqueView: React.FC = () => {
  const queryClient = useQueryClient();
  const {
    apiPort,
    setSelectedPhotoId,
    setActiveTab,
    openFullscreen,
    removeGeneratingCritiquePhotoId,
    setActiveCritiqueJob,
  } = useAppStore(
    useShallow((state) => ({
      apiPort: state.apiPort,
      setSelectedPhotoId: state.setSelectedPhotoId,
      setActiveTab: state.setActiveTab,
      openFullscreen: state.openFullscreen,
      removeGeneratingCritiquePhotoId: state.removeGeneratingCritiquePhotoId,
      setActiveCritiqueJob: state.setActiveCritiqueJob,
    })),
  );
  
  const [sortBy, setSortBy] = useState<CritiqueSortBy>('recent');
  const [filterQuery, setFilterQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Summary & Delete Error State
  const [summaryData, setSummaryData] = useState<CritiqueSummaryResponse | null>(null);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [isSummaryExpanded, setIsSummaryExpanded] = useState(true);
  const isMountedRef = useRef(true);
  const copyIdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copySummaryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyIdTimerRef.current !== null) {
        clearTimeout(copyIdTimerRef.current);
        copyIdTimerRef.current = null;
      }
      if (copySummaryTimerRef.current !== null) {
        clearTimeout(copySummaryTimerRef.current);
        copySummaryTimerRef.current = null;
      }
    };
  }, []);

  const { data: critiques = [], isLoading } = useQuery<CritiqueItem[]>({
    queryKey: ['critiques', sortBy],
    queryFn: () => api.getCritiques(sortBy),
    enabled: !!apiPort,
  });

  const deleteMutation = useMutation({
    mutationFn: (photoId: string) => api.deleteCritique(photoId),
    onMutate: () => setDeleteError(null),
    onSuccess: (_result, photoId) => {
      setDeleteError(null);
      cleanupCritiqueClientStateForPhotoIds([photoId], {
        removeGeneratingPhotoId: removeGeneratingCritiquePhotoId,
        getActiveCritiqueJob: () => useAppStore.getState().activeCritiqueJob,
        clearActiveCritiqueJob: () => setActiveCritiqueJob(null),
      });
      clearPhotoDetailCritiqueCache(queryClient, photoId);
      queryClient.invalidateQueries({ queryKey: ['photos'] });
    },
    onError: (caughtError: unknown) => {
      console.error('Failed to delete critique:', caughtError);
      setDeleteError(
        formatPhotoErrorMessage(
          '비평 삭제 실패',
          DEFAULT_CRITIQUE_DELETE_ERROR_MESSAGE,
          caughtError,
        ),
      );
    },
  });

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (caughtError: unknown) {
      console.error('Failed to copy critique text:', caughtError);
      return;
    }
    if (!isMountedRef.current) return;
    if (copyIdTimerRef.current !== null) {
      clearTimeout(copyIdTimerRef.current);
    }
    setCopiedId(id);
    copyIdTimerRef.current = setTimeout(() => {
      copyIdTimerRef.current = null;
      if (isMountedRef.current) {
        setCopiedId(null);
      }
    }, 2000);
  };

  const handleGenerateSummary = async () => {
    if (critiques.length === 0 || isGeneratingSummary) return;
    setIsGeneratingSummary(true);
    setSummaryError(null);
    setIsSummaryExpanded(true);
    try {
      const summaryResponse = await api.getCritiqueSummary();
      setSummaryData(summaryResponse);
    } catch (error: unknown) {
      console.error("Failed to generate critique summary:", error);
      const errorMessage =
        error instanceof Error
          ? error.message
          : "종합 요약을 생성하는 도중 오류가 발생했습니다.";
      setSummaryError(errorMessage);
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  const handleCopySummary = async () => {
    if (!summaryData?.summary) return;
    try {
      await navigator.clipboard.writeText(summaryData.summary);
    } catch (caughtError: unknown) {
      console.error('Failed to copy critique summary:', caughtError);
      return;
    }
    if (!isMountedRef.current) return;
    if (copySummaryTimerRef.current !== null) {
      clearTimeout(copySummaryTimerRef.current);
    }
    setCopiedSummary(true);
    copySummaryTimerRef.current = setTimeout(() => {
      copySummaryTimerRef.current = null;
      if (isMountedRef.current) {
        setCopiedSummary(false);
      }
    }, 2000);
  };

  const filteredCritiques = useMemo(() => {
    if (!filterQuery.trim()) return critiques;
    const normalizedQuery = filterQuery.toLowerCase();
    return critiques.filter((item) => (
      item.file_name.toLowerCase().includes(normalizedQuery) ||
      item.critique.toLowerCase().includes(normalizedQuery) ||
      (item.camera_model && item.camera_model.toLowerCase().includes(normalizedQuery)) ||
      (item.lens_model && item.lens_model.toLowerCase().includes(normalizedQuery))
    ));
  }, [critiques, filterQuery]);

  if (isLoading) {
    return <LoadingSpinner fullScreen message="AI 비평 목록을 불러오는 중..." />;
  }

  return (
    <div style={{
      flex: 1,
      height: '100vh',
      backgroundColor: 'var(--bg-canvas)',
      color: 'var(--text-primary)',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      boxSizing: 'border-box'
    }}>
      {/* Header */}
      <CritiqueHeader
        critiqueCount={critiques.length}
        sortBy={sortBy}
        onSortByChange={setSortBy}
        filterQuery={filterQuery}
        onFilterQueryChange={setFilterQuery}
        onGenerateSummary={handleGenerateSummary}
        isGeneratingSummary={isGeneratingSummary}
      />

      {deleteError && (
        <div style={{ padding: '12px 28px 0 28px', flexShrink: 0 }}>
          <CritiqueErrorBanner message={deleteError} onDismiss={() => setDeleteError(null)} />
        </div>
      )}

      {/* Main Content Area */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: '24px 28px',
        boxSizing: 'border-box'
      }}>
        {/* Aggregated Critique Summary Card Section */}
        <AnimatePresence>
          {(isGeneratingSummary || summaryData || summaryError) && (
            <CritiqueSummaryCard
              key="critique-summary-card"
              isGeneratingSummary={isGeneratingSummary}
              summaryData={summaryData}
              summaryError={summaryError}
              copiedSummary={copiedSummary}
              isSummaryExpanded={isSummaryExpanded}
              totalCritiques={critiques.length}
              onCopySummary={handleCopySummary}
              onGenerateSummary={handleGenerateSummary}
              onToggleExpand={() => setIsSummaryExpanded(!isSummaryExpanded)}
              onCloseSummary={() => {
                setSummaryData(null);
                setSummaryError(null);
              }}
            />
          )}
        </AnimatePresence>

        {/* Critiques Grid or Empty States */}
        {critiques.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            style={{
              height: '100%',
              minHeight: '380px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              padding: '30px',
              userSelect: 'none'
            }}
          >
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '16px'
            }}>
              <Sparkles size={24} color="var(--accent-focal)" />
            </div>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)', margin: '0 0 6px 0' }}>
              아직 작성된 AI 비평이 없습니다
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', maxWidth: '400px', margin: '0 0 20px 0', lineHeight: 1.5 }}>
              갤러리에서 원하는 사진을 선택한 후 우측 상세 패널에서 AI 사진 비평을 요청해 보세요.
            </p>
            <motion.button
              type="button"
              whileHover={{ scale: 1.02, backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-active)' }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setActiveTab('gallery')}
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-subtle)',
                padding: '8px 16px',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <FileText size={14} color="var(--text-secondary)" /> 갤러리로 이동하기
            </motion.button>
          </motion.div>
        ) : filteredCritiques.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
            <Search size={28} style={{ marginBottom: '10px', opacity: 0.5 }} />
            <p style={{ fontSize: '14px', margin: 0 }}>'{filterQuery}' 검색 결과와 일치하는 비평이 없습니다.</p>
          </div>
        ) : (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(400px, 1fr))',
            gap: '16px',
            maxWidth: '1600px',
            margin: '0 auto'
          }}>
            <AnimatePresence>
              {filteredCritiques.map((item, index) => (
                <CritiqueCard
                  key={item.photo_id}
                  item={item}
                  index={index}
                  copiedId={copiedId}
                  onSelectPhoto={setSelectedPhotoId}
                  onOpenFullscreen={openFullscreen}
                  onCopy={handleCopy}
                  onDelete={(id) => deleteMutation.mutate(id)}
                />
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
};
