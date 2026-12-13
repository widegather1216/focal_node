import React, { useEffect, useState, useMemo, useSyncExternalStore } from 'react';
import {
  Wand2,
  RefreshCw,
  Trash2,
  FileText,
  Square,
  ArrowUpRight,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { useCritiqueStatusPolling } from '../../hooks/useCritiqueStatusPolling';
import { isCritiquePostPending, subscribeCritiquePostPending } from '../../utils/critiqueRequestHelpers';
import { CritiqueProgressWidget } from '../critique/CritiqueProgressWidget';
import { CritiqueErrorBanner } from '../critique/CritiqueErrorBanner';
import {
  CritiqueContentRenderer,
  extractScoreboard,
  parseMarkdownToBlocks,
  ParsedScores
} from '../critique/CritiqueContentRenderer';
import { resolveCritiqueScores } from '../../utils/critiqueScoreHelpers.ts';
import { ScoreHudStrip } from '../critique/ScoreHudStrip';
import { useAppStore } from '../../store/useAppStore';

interface PhotoCritiqueViewProps {
  photoId?: string;
  critique: string | null;
  critiqueError?: string | null;
  loadingCritique: boolean;
  onRequestCritique: () => void;
  onCancelCritique?: () => void;
  onDeleteCritique?: () => void;
  onDismissCritiqueError?: () => void;
  overallScore?: number | null;
  iaaScore?: number | null;
  iqaScore?: number | null;
  istaScore?: number | null;
  critiqueEn?: string | null;
}

interface ParsedCritiqueOverview {
  scores: ParsedScores | null;
  summary: string | null;
  sectionCount: number;
  remainingText: string;
  hasFallbackBody: boolean;
}

function parseCritiqueOverview(
  critique: string | null,
  overallScore?: number | null,
  iaaScore?: number | null,
  iqaScore?: number | null,
  istaScore?: number | null
): ParsedCritiqueOverview | null {
  if (!critique) return null;
  const { scores: extractedScores, remainingText } = extractScoreboard(critique);
  const scores = resolveCritiqueScores(
    { overallScore, iaaScore, iqaScore, istaScore },
    extractedScores,
  );
  const blocks = parseMarkdownToBlocks(remainingText);
  const summaryBlock = blocks.find((block) => block.type === 'executive_summary');
  const summary = summaryBlock && 'summary' in summaryBlock ? summaryBlock.summary : null;
  const sectionCount = blocks.filter((block) => block.type === 'section').length;
  const hasFallbackBody =
    sectionCount === 0 &&
    remainingText.trim().length > 0 &&
    blocks.some((block) => block.type !== 'executive_summary');
  return { scores, summary, sectionCount, remainingText, hasFallbackBody };
}

interface CritiqueHeaderActionsProps {
  loadingCritique: boolean;
  hasCritique: boolean;
  onRequestCritique: () => void;
  onCancelCritique?: () => void;
  onDeleteCritique?: () => void;
}

const CritiqueHeaderActions: React.FC<CritiqueHeaderActionsProps> = ({
  loadingCritique,
  hasCritique,
  onRequestCritique,
  onCancelCritique,
  onDeleteCritique,
}) => {
  if (loadingCritique) {
    return onCancelCritique ? (
      <button onClick={onCancelCritique} style={styles.cancelBtn} title="진행 중인 비평 생성을 안전하게 중단합니다">
        <Square size={10} fill="var(--status-danger)" />
        중단
      </button>
    ) : null;
  }
  if (!hasCritique) {
    return (
      <button onClick={onRequestCritique} style={styles.generateBtn}>
        <RefreshCw size={11} />
        <span>AI 비평 생성</span>
      </button>
    );
  }
  return (
    <>
      <button
        onClick={onRequestCritique}
        style={styles.reanalyzeBtn}
        onMouseEnter={(event) => (event.currentTarget.style.color = 'var(--accent-focal)')}
        onMouseLeave={(event) => (event.currentTarget.style.color = 'var(--text-muted)')}
        title="AI 비평 다시 분석"
      >
        <RefreshCw size={11} />
        <span>다시 분석</span>
      </button>
      {onDeleteCritique && (
        <button
          onClick={() => { if (confirm('저장된 비평을 삭제하시겠습니까?')) onDeleteCritique(); }}
          style={styles.deleteBtn}
          onMouseEnter={(event) => (event.currentTarget.style.color = 'var(--status-danger)')}
          onMouseLeave={(event) => (event.currentTarget.style.color = 'var(--text-muted)')}
          title="비평 삭제"
        >
          <Trash2 size={12} />
        </button>
      )}
    </>
  );
};

const CritiqueDocumentActionBtn: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    onClick={onClick}
    style={styles.openDocumentBtn}
    onMouseEnter={(event) => {
      event.currentTarget.style.background = 'var(--accent-focal-glow)';
      event.currentTarget.style.borderColor = 'var(--accent-focal)';
    }}
    onMouseLeave={(event) => {
      event.currentTarget.style.background = 'var(--accent-focal-subtle)';
      event.currentTarget.style.borderColor = 'var(--accent-focal-glow)';
    }}
    title="문서 뷰어로 전체 비평 보기"
  >
    <div style={styles.openDocLabel}>
      <FileText size={14} color="var(--accent-focal)" />
      <span style={{ fontSize: '12px', fontWeight: 600 }}>전체 비평 읽기</span>
    </div>
    <ArrowUpRight size={14} color="var(--accent-focal-hover)" />
  </button>
);

interface CritiqueAccordionSectionProps {
  critique: string;
  sectionCount: number;
  isExpanded: boolean;
  onToggle: () => void;
  overallScore?: number | null;
  iaaScore?: number | null;
  iqaScore?: number | null;
  istaScore?: number | null;
  critiqueEn?: string | null;
}

const CritiqueAccordionSection: React.FC<CritiqueAccordionSectionProps> = ({
  critique,
  sectionCount,
  isExpanded,
  onToggle,
  overallScore,
  iaaScore,
  iqaScore,
  istaScore,
  critiqueEn,
}) => (
  <div style={styles.accordionWrapper}>
    <button
      onClick={onToggle}
      style={styles.accordionBtn}
      onMouseEnter={(event) => (event.currentTarget.style.color = 'var(--text-secondary)')}
      onMouseLeave={(event) => (event.currentTarget.style.color = 'var(--text-muted)')}
    >
      <span style={styles.accordionBtnLeft}>
        {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        <span>{isExpanded ? '세부 분석 내용 접기' : '세부 분석 내용 펼쳐보기'}</span>
      </span>
      <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
        {sectionCount}개 항목
      </span>
    </button>
    {isExpanded && (
      <div style={styles.expandedSections}>
        <CritiqueContentRenderer
          content={critique}
          mode="compact"
          hideScoreboard
          hideExecutiveSummary
          overallScore={overallScore}
          iaaScore={iaaScore}
          iqaScore={iqaScore}
          istaScore={istaScore}
          critiqueEn={critiqueEn}
        />
      </div>
    )}
  </div>
);

interface CritiqueOverviewBodyProps {
  photoId?: string;
  critique: string;
  parsedCritique: ParsedCritiqueOverview | null;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onOpenDocument: (targetId: string) => void;
  overallScore?: number | null;
  iaaScore?: number | null;
  iqaScore?: number | null;
  istaScore?: number | null;
  critiqueEn?: string | null;
}

const CritiqueOverviewBody: React.FC<CritiqueOverviewBodyProps> = ({
  photoId,
  critique,
  parsedCritique,
  isExpanded,
  onToggleExpand,
  onOpenDocument,
  overallScore,
  iaaScore,
  iqaScore,
  istaScore,
  critiqueEn,
}) => (
  <div style={styles.contentColumn}>
    {parsedCritique?.scores && <ScoreHudStrip scores={parsedCritique.scores} />}
    {parsedCritique?.summary && (
      <div style={styles.summaryWrapper}>
        <p style={styles.summaryText}>"{parsedCritique.summary}"</p>
      </div>
    )}
    <CritiqueDocumentActionBtn onClick={() => photoId && onOpenDocument(photoId)} />
    {parsedCritique && parsedCritique.sectionCount > 0 ? (
      <CritiqueAccordionSection
        critique={critique}
        sectionCount={parsedCritique.sectionCount}
        isExpanded={isExpanded}
        onToggle={onToggleExpand}
        overallScore={overallScore}
        iaaScore={iaaScore}
        iqaScore={iqaScore}
        istaScore={istaScore}
        critiqueEn={critiqueEn}
      />
    ) : parsedCritique && (parsedCritique.hasFallbackBody || Boolean(critiqueEn)) ? (
      <div style={{ marginTop: '4px' }}>
        <CritiqueContentRenderer
          content={critique}
          mode="compact"
          hideScoreboard={Boolean(parsedCritique.scores)}
          hideExecutiveSummary={Boolean(parsedCritique.summary)}
          overallScore={overallScore}
          iaaScore={iaaScore}
          iqaScore={iqaScore}
          istaScore={istaScore}
          critiqueEn={critiqueEn}
        />
      </div>
    ) : null}
  </div>
);

export const PhotoCritiqueView: React.FC<PhotoCritiqueViewProps> = ({
  photoId,
  critique,
  critiqueError = null,
  loadingCritique,
  onRequestCritique,
  onCancelCritique,
  onDeleteCritique,
  onDismissCritiqueError,
  overallScore,
  iaaScore,
  iqaScore,
  istaScore,
  critiqueEn
}) => {
  const openCritiqueDocument = useAppStore((state) => state.openCritiqueDocument);
  const activeCritiqueRunKey = useAppStore((state) =>
    photoId && state.activeCritiqueJob?.photoId === photoId
      ? state.activeCritiqueJob.runKey
      : undefined,
  );
  const [isExpanded, setIsExpanded] = useState(false);
  const isPostPending = useSyncExternalStore(
    subscribeCritiquePostPending,
    () => isCritiquePostPending(photoId),
    () => false,
  );
  const status = useCritiqueStatusPolling(photoId, Boolean(loadingCritique && photoId), {
    runKey: activeCritiqueRunKey,
    isRequestInFlight: Boolean(loadingCritique && isPostPending),
  });

  useEffect(() => {
    setIsExpanded(false);
  }, [photoId]);

  const parsedCritique = useMemo(
    () => parseCritiqueOverview(critique, overallScore, iaaScore, iqaScore, istaScore),
    [critique, overallScore, iaaScore, iqaScore, istaScore]
  );

  return (
    <div style={styles.container}>
      <div style={{ ...styles.headerBar, marginBottom: critique && !loadingCritique ? '12px' : '8px' }}>
        <h4 style={styles.heading}>
          <Wand2 size={14} color="var(--accent-focal)" /> AI 사진 비평
        </h4>
        <div style={styles.actionGroup}>
          <CritiqueHeaderActions
            loadingCritique={loadingCritique}
            hasCritique={Boolean(critique)}
            onRequestCritique={onRequestCritique}
            onCancelCritique={onCancelCritique}
            onDeleteCritique={onDeleteCritique}
          />
        </div>
      </div>
      {loadingCritique && (
        <CritiqueProgressWidget status={status} onCancel={onCancelCritique} />
      )}
      {!loadingCritique && critiqueError && (
        <CritiqueErrorBanner message={critiqueError} onDismiss={onDismissCritiqueError} />
      )}
      {!loadingCritique && critique && (
        <CritiqueOverviewBody
          photoId={photoId}
          critique={critique}
          parsedCritique={parsedCritique}
          isExpanded={isExpanded}
          onToggleExpand={() => setIsExpanded((prev) => !prev)}
          onOpenDocument={openCritiqueDocument}
          overallScore={overallScore}
          iaaScore={iaaScore}
          iqaScore={iqaScore}
          istaScore={istaScore}
          critiqueEn={critiqueEn}
        />
      )}
      {!loadingCritique && !critique && (
        <p style={styles.emptyStateText}>
          'AI 비평 생성'을 누르면 VLM이 구도, 조명, 색감 및 개선점에 대한 전문가 수준의 피드백을 제공합니다.
        </p>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: { marginTop: '20px', background: 'var(--bg-card)', padding: '16px', borderRadius: '8px', border: '1px solid var(--border-subtle)' },
  headerBar: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  heading: { margin: 0, fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.04em', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '6px' },
  actionGroup: { display: 'flex', alignItems: 'center', gap: '8px' },
  cancelBtn: {
    background: 'var(--status-danger-subtle)', border: '1px solid var(--status-danger-border)',
    color: 'var(--status-danger)', cursor: 'pointer', fontSize: '11px', fontWeight: 600,
    padding: '3px 8px', borderRadius: '5px', display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s ease',
  },
  reanalyzeBtn: {
    background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer',
    fontSize: '11.5px', display: 'flex', alignItems: 'center', gap: '4px', padding: '2px 4px', transition: 'color 0.15s ease',
  },
  deleteBtn: { background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px', display: 'flex', alignItems: 'center', transition: 'color 0.15s ease' },
  generateBtn: { background: 'none', border: 'none', color: 'var(--accent-focal)', cursor: 'pointer', fontSize: '12px', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px', padding: 0 },
  contentColumn: { display: 'flex', flexDirection: 'column', gap: '12px' },
  summaryWrapper: { borderLeft: '2px solid var(--accent-focal)', paddingLeft: '10px', margin: '2px 0' },
  summaryText: { margin: 0, fontSize: '12.5px', lineHeight: '1.6', color: 'var(--text-primary)', fontStyle: 'italic', letterSpacing: '-0.01em' },
  openDocumentBtn: {
    width: '100%', background: 'var(--accent-focal-subtle)', border: '1px solid var(--accent-focal-glow)',
    borderRadius: '7px', padding: '9px 12px', display: 'flex', alignItems: 'center',
    justifyContent: 'space-between', cursor: 'pointer', color: 'var(--text-primary)', transition: 'all 0.15s ease',
  },
  openDocLabel: { display: 'flex', alignItems: 'center', gap: '8px' },
  accordionWrapper: { borderTop: '1px solid var(--border-subtle)', paddingTop: '6px' },
  accordionBtn: {
    background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '11px',
    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '4px 2px', width: '100%', transition: 'color 0.15s ease',
  },
  accordionBtnLeft: { display: 'flex', alignItems: 'center', gap: '5px' },
  expandedSections: { marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '10px' },
  emptyStateText: { margin: 0, fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5' },
};
