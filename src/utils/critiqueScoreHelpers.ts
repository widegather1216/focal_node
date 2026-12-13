import type { ParsedScores } from './critiqueMarkdownParser.ts';

export interface CritiqueScoreInputs {
  overallScore?: number | null;
  iaaScore?: number | null;
  iqaScore?: number | null;
  istaScore?: number | null;
  overall_score?: number | null;
  iaa_score?: number | null;
  iqa_score?: number | null;
  ista_score?: number | null;
}

/**
 * Rounds a finite numeric critique score to an integer, returning null for nullish or non-finite inputs.
 */
export function normalizeCritiqueScoreMetric(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.round(value);
}

function pickDefinedScore(
  camelValue: number | null | undefined,
  snakeValue: number | null | undefined
): number | null {
  const rawValue = camelValue !== undefined ? camelValue : snakeValue;
  return normalizeCritiqueScoreMetric(rawValue);
}

/**
 * Resolves normalized 4-metric critique scores (prioritizing explicit camelCase over snake_case),
 * falling back to regex-extracted scoreboard scores when no finite normalized metric is present.
 */
export function resolveCritiqueScores(
  inputs: CritiqueScoreInputs,
  fallbackScores: ParsedScores | null
): ParsedScores | null {
  const overall = pickDefinedScore(inputs.overallScore, inputs.overall_score);
  const iaa = pickDefinedScore(inputs.iaaScore, inputs.iaa_score);
  const iqa = pickDefinedScore(inputs.iqaScore, inputs.iqa_score);
  const ista = pickDefinedScore(inputs.istaScore, inputs.ista_score);
  const hasNormalized = overall !== null || iaa !== null || iqa !== null || ista !== null;
  return hasNormalized ? { overall, iaa, iqa, ista } : fallbackScores;
}

/**
 * Resolves UniPercept English critique text preserving explicit null on camelCase over snake_case.
 */
export function resolveCritiqueEnglishText(
  critiqueEn: string | null | undefined,
  critique_en: string | null | undefined
): string | null {
  const resolved = critiqueEn !== undefined ? critiqueEn : critique_en;
  return resolved ?? null;
}
