import React from 'react';
import { motion } from 'framer-motion';
import { Award, RefreshCw, Copy, Check, ChevronDown, ChevronUp, X, Loader2, AlertCircle } from 'lucide-react';
import { CritiqueSummaryResponse } from '../../types/critique';
import { CritiqueContentRenderer } from './CritiqueContentRenderer';

interface CritiqueSummaryCardProps {
  isGeneratingSummary: boolean;
  summaryData: CritiqueSummaryResponse | null;
  summaryError: string | null;
  copiedSummary: boolean;
  isSummaryExpanded: boolean;
  totalCritiques: number;
  onCopySummary: () => void;
  onGenerateSummary: () => void;
  onToggleExpand: () => void;
  onCloseSummary: () => void;
}

/**
 * Portfolio-level critique summary banner. Callers inside `<AnimatePresence>` must
 * mount this conditionally with a stable `key` so exit animations can run.
 */
export const CritiqueSummaryCard: React.FC<CritiqueSummaryCardProps> = ({
  isGeneratingSummary,
  summaryData,
  summaryError,
  copiedSummary,
  isSummaryExpanded,
  totalCritiques,
  onCopySummary,
  onGenerateSummary,
  onToggleExpand,
  onCloseSummary
}) => {
  if (!isGeneratingSummary && !summaryData && !summaryError) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -15, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -15, scale: 0.98 }}
      transition={{ duration: 0.3 }}
      style={{
        maxWidth: '1600px',
        margin: '0 auto 28px auto',
        background: 'linear-gradient(135deg, rgba(225, 29, 72, 0.07) 0%, rgba(24, 24, 27, 0.95) 100%)',
        border: '1px solid rgba(225, 29, 72, 0.25)',
        borderRadius: '16px',
        overflow: 'hidden',
        boxShadow: '0 8px 32px rgba(225, 29, 72, 0.1)',
        position: 'relative'
      }}
    >
      {/* Header */}
      <div style={{
        padding: '16px 20px',
        borderBottom: isSummaryExpanded ? '1px solid rgba(225, 29, 72, 0.15)' : 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: 'rgba(24, 24, 27, 0.5)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Award size={20} color="var(--accent-focal)" />
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#fff' }}>
            AI 포트폴리오 비평 종합 리포트
          </h3>
          {summaryData && (
            <span style={{
              background: 'var(--accent-focal-subtle)',
              color: 'var(--accent-focal-hover)',
              border: '1px solid rgba(225, 29, 72, 0.25)',
              fontSize: '11px',
              padding: '2px 8px',
              borderRadius: '10px',
              fontWeight: 500
            }}>
              {summaryData.total_critiques_analyzed}개 비평 종합 분석
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {summaryData && (
            <>
              <button
                onClick={onCopySummary}
                style={{
                  background: copiedSummary ? 'var(--accent-focal-subtle)' : 'rgba(255, 255, 255, 0.06)',
                  border: `1px solid ${copiedSummary ? 'rgba(225, 29, 72, 0.3)' : 'rgba(255, 255, 255, 0.1)'}`,
                  color: copiedSummary ? 'var(--accent-focal-hover)' : '#e4e4e7',
                  padding: '5px 10px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                {copiedSummary ? <Check size={13} /> : <Copy size={13} />}
                {copiedSummary ? '복사됨' : '요약 복사'}
              </button>
              <button
                onClick={onGenerateSummary}
                disabled={isGeneratingSummary}
                style={{
                  background: 'rgba(255, 255, 255, 0.06)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  color: '#e4e4e7',
                  padding: '5px 10px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                <RefreshCw size={13} className={isGeneratingSummary ? 'spin' : ''} />
                다시 요약
              </button>
            </>
          )}

          <button
            onClick={onToggleExpand}
            style={{
              background: 'none',
              border: 'none',
              color: '#a1a1aa',
              cursor: 'pointer',
              padding: '4px',
              display: 'flex',
              alignItems: 'center'
            }}
          >
            {isSummaryExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>

          <button
            onClick={onCloseSummary}
            style={{
              background: 'none',
              border: 'none',
              color: '#71717a',
              cursor: 'pointer',
              padding: '4px',
              display: 'flex',
              alignItems: 'center'
            }}
            title="요약 닫기"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Body */}
      {isSummaryExpanded && (
        <div style={{ padding: '20px 24px' }}>
          {isGeneratingSummary && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', color: 'var(--accent-focal)', padding: '12px 0' }}>
              <Loader2 size={18} className="spin" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: '13px', fontWeight: 500, wordBreak: 'keep-all', lineHeight: 1.6, color: 'var(--text-primary)' }}>
                AI 모델이 <strong className="font-mono" style={{ color: 'var(--accent-focal)' }}>{totalCritiques}</strong>개의 사진 비평 데이터와 EXIF 정보를 종합하여 포트폴리오를 총체적으로 분석하고 있습니다...
              </span>
            </div>
          )}

          {summaryError && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#ef4444', fontSize: '13px' }}>
              <AlertCircle size={16} />
              <span>{summaryError}</span>
            </div>
          )}

          {!isGeneratingSummary && summaryData && (
            <div style={{
              maxHeight: '500px',
              overflowY: 'auto',
              paddingRight: '8px'
            }}>
              <CritiqueContentRenderer content={summaryData.summary} mode="document" />
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
};
