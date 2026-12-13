import React from 'react';
import { 
  extractScoreboard, 
  parseMarkdownToBlocks, 
} from '../../utils/critiqueParser';
import { resolveCritiqueEnglishText, resolveCritiqueScores } from '../../utils/critiqueScoreHelpers.ts';
import { CritiqueScoreboardCard } from './CritiqueScoreboardCard';
import { OriginalEnglishCritiqueCard } from './OriginalEnglishCritiqueCard';
import { CritiqueBlockItem } from './CritiqueBlockItem';

// Re-export parser utilities and types for backwards compatibility
export { 
  extractScoreboard, 
  parseMarkdownToBlocks, 
  determineThemeType, 
  renderInlineMarkdown 
} from '../../utils/critiqueParser';
export type { ParsedScores, MarkdownBlock } from '../../utils/critiqueParser';
export { CritiqueScoreboardCard } from './CritiqueScoreboardCard';
export { ExecutiveSummaryCard } from './ExecutiveSummaryCard';
export { OriginalEnglishCritiqueCard } from './OriginalEnglishCritiqueCard';
export { CritiqueBlockItem } from './CritiqueBlockItem';

export interface CritiqueContentRendererProps {
  content: string;
  mode?: 'compact' | 'document';
  hideScoreboard?: boolean;
  hideExecutiveSummary?: boolean;
  overallScore?: number | null;
  iaaScore?: number | null;
  iqaScore?: number | null;
  istaScore?: number | null;
  critiqueEn?: string | null;
  // Aliases for snake_case compatibility
  overall_score?: number | null;
  iaa_score?: number | null;
  iqa_score?: number | null;
  ista_score?: number | null;
  critique_en?: string | null;
}

/**
 * Universal Markdown Report Renderer for Critique and AI Documents.
 */
export const CritiqueContentRenderer: React.FC<CritiqueContentRendererProps> = ({
  content,
  mode = 'document',
  hideScoreboard = false,
  hideExecutiveSummary = false,
  overallScore,
  iaaScore,
  iqaScore,
  istaScore,
  critiqueEn,
  overall_score,
  iaa_score,
  iqa_score,
  ista_score,
  critique_en,
}) => {
  if (!content) return null;

  const isCompact = mode === 'compact';
  const { scores: extractedScores, remainingText } = extractScoreboard(content);
  const scores = resolveCritiqueScores(
    { overallScore, iaaScore, iqaScore, istaScore, overall_score, iaa_score, iqa_score, ista_score },
    extractedScores,
  );
  const effCritiqueEn = resolveCritiqueEnglishText(critiqueEn, critique_en);
  const parsedBlocks = parseMarkdownToBlocks(remainingText);
  const blocks = hideExecutiveSummary
    ? parsedBlocks.filter((block) => block.type !== 'executive_summary')
    : parsedBlocks;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: isCompact ? '12px' : '18px' }}>
      {!hideScoreboard && scores && <CritiqueScoreboardCard scores={scores} isCompact={isCompact} />}
      {blocks.map((block, idx) => (
        <CritiqueBlockItem key={idx} block={block} index={idx} isCompact={isCompact} />
      ))}
      {effCritiqueEn && (
        <OriginalEnglishCritiqueCard critiqueEn={effCritiqueEn} isCompact={isCompact} />
      )}
    </div>
  );
};
