export interface ParsedScores {
  overall: number | null;
  iaa: number | null;
  iqa: number | null;
  ista: number | null;
}

export type SectionThemeType = 'aesthetic' | 'defect' | 'advice' | 'camera' | 'structure' | 'general';

export type MarkdownBlock =
  | { type: 'executive_summary'; summary: string }
  | { type: 'section'; level: number; numberPrefix?: string; title: string; themeType: SectionThemeType; children: MarkdownBlock[] }
  | { type: 'paragraph'; text: string }
  | { type: 'bullet_list'; items: string[] }
  | { type: 'ordered_list'; items: string[] }
  | { type: 'blockquote'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'code_block'; language: string; code: string }
  | { type: 'divider' };

const THEME_RULES: ReadonlyArray<{ type: SectionThemeType; keywords: string[] }> = [
  { type: 'defect', keywords: ['결함', '왜곡', '실책', '보완', '취약', '🔍', '⚠️'] },
  { type: 'advice', keywords: ['조언', '가이드라인', '솔루션', '재촬영', '개선', '💡', '🚀'] },
  { type: 'aesthetic', keywords: ['미학', 'iaa', '장점', '개성', '🎨', '🌟'] },
  { type: 'structure', keywords: ['구조', '질감', 'ista', '재질', '텍스처'] },
  { type: 'camera', keywords: ['화질', '광학', 'iqa', 'exif', '장비', '카메라', '습관', '📷'] },
];

const SCOREBOARD_BLOCK_REGEX =
  /\[(?:📊[ \t]*)?6-Way[ \t]*앙상블[ \t]*비평[ \t]*스코어보드\][ \t]*(?:\r?\n[ \t]*(?:\r?\n(?=[ \t]*[-*•][ \t]*\*{0,2}(?:최종|미학|화질|구조|질감|IAA|IQA|ISTA)))?)?((?:[ \t]*[-*•][ \t]*[^\n]*(?:\r?\n|$))*)/i;
const FALLBACK_BADGE_REGEX =
  /\*{0,2}\[품질\/미학[ \t]*점수:[* \t]*([0-9]+(?:\.[0-9]+)?)[* \t]*점(?:[^\n\]]*\])?\*{0,2}/i;

const METRIC_LINE_PATTERNS: ReadonlyArray<{ key: keyof ParsedScores; pattern: RegExp }> = [
  { key: 'overall', pattern: /^[-*•][ \t]*\*{0,2}최종[ \t]*종합[ \t]*평점[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)/i },
  { key: 'iaa', pattern: /^[-*•][ \t]*\*{0,2}(?:미학|IAA)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)/i },
  { key: 'iqa', pattern: /^[-*•][ \t]*\*{0,2}(?:화질|IQA)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)/i },
  { key: 'ista', pattern: /^[-*•][ \t]*\*{0,2}(?:구조|질감|ISTA)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)/i },
];

function extractMetricFromLines(pattern: RegExp, lines: string[]): number | null {
  for (const line of lines) {
    const metricMatch = line.trim().match(pattern);
    if (metricMatch) {
      const parsed = parseFloat(metricMatch[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

export function extractScoreboard(text: string): { scores: ParsedScores | null; remainingText: string } {
  const match = text.match(SCOREBOARD_BLOCK_REGEX);

  if (!match) {
    const fallbackMatch = text.match(FALLBACK_BADGE_REGEX);
    if (!fallbackMatch) return { scores: null, remainingText: text };
    const overallScore = parseFloat(fallbackMatch[1]);
    return {
      scores: Number.isFinite(overallScore)
        ? { overall: overallScore, iaa: null, iqa: null, ista: null }
        : null,
      remainingText: text.replace(fallbackMatch[0], '').trim(),
    };
  }

  const bulletLines = match[1].split(/\r?\n/);
  const scores: ParsedScores = { overall: null, iaa: null, iqa: null, ista: null };
  for (const entry of METRIC_LINE_PATTERNS) {
    scores[entry.key] = extractMetricFromLines(entry.pattern, bulletLines);
  }
  const hasAnyScore = Object.values(scores).some((value) => value !== null);

  return {
    scores: hasAnyScore ? scores : null,
    remainingText: text.replace(match[0], '').trim(),
  };
}

export function determineThemeType(text: string): SectionThemeType {
  const lower = text.toLowerCase();
  const matched = THEME_RULES.find((rule) =>
    rule.keywords.some((kw) => lower.includes(kw) || text.includes(kw))
  );
  return matched ? matched.type : 'general';
}

const SUMMARY_OUTER_QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
];

export function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*{2,}/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function sanitizeExecutiveSummary(text: string): string {
  const cleaned = stripInlineMarkdown(text);
  if (cleaned.length < 2) return cleaned;
  for (const [openQuote, closeQuote] of SUMMARY_OUTER_QUOTE_PAIRS) {
    if (cleaned.startsWith(openQuote) && cleaned.endsWith(closeQuote)) {
      return cleaned.slice(openQuote.length, cleaned.length - closeQuote.length).trim();
    }
  }
  return cleaned;
}

function tryConsumeExecutiveSummary(lines: string[], startIndex: number): { summary: string; nextIndex: number } | null {
  const trimmed = lines[startIndex].trim();
  const match = trimmed.match(
    /^>\s*(?:[💡🌟]\s*)?(?:\*\*)?(?:한\s*줄\s*총평|포트폴리오\s*종합\s*총평|종합\s*총평|총평)\s*:?\s*(?:\*\*)?[\s:]*(.*)/i
  );
  if (!match) return null;

  let summaryText = match[1].trim();
  let cursor = startIndex;
  while (cursor + 1 < lines.length && lines[cursor + 1].trim().startsWith('>')) {
    cursor++;
    summaryText += ' ' + lines[cursor].trim().replace(/^>\s*/, '');
  }
  return { summary: sanitizeExecutiveSummary(summaryText), nextIndex: cursor + 1 };
}

function tryParseHeadingBlock(trimmed: string): Extract<MarkdownBlock, { type: 'section' }> | null {
  if (trimmed.startsWith('```')) return null;
  const headingMatch = trimmed.match(/^(#{1,4})[ \t]+(?:(\d+)\.[ \t]*)?([^\n]+?):?$/) || trimmed.match(/^(\d+)\.[ \t]+([^\n]+?):$/);
  if (!headingMatch) return null;

  const isHash = headingMatch[1].startsWith('#');
  const level = isHash ? headingMatch[1].length : 2;
  const numberPrefix = isHash ? (headingMatch[2] ? `${headingMatch[2]}.` : undefined) : `${headingMatch[1]}.`;
  let title = (isHash ? headingMatch[3] : headingMatch[2]).trim();
  if (title.startsWith('**') && title.endsWith('**')) title = title.slice(2, -2).trim();
  if (title.startsWith('[') && title.endsWith(']')) title = title.slice(1, -1).trim();

  return { type: 'section', level, numberPrefix, title, themeType: determineThemeType(title), children: [] };
}

function consumeCodeBlock(lines: string[], startIndex: number): { block: MarkdownBlock; nextIndex: number } {
  const language = lines[startIndex].trim().slice(3).trim();
  const codeLines: string[] = [];
  let cursor = startIndex + 1;
  while (cursor < lines.length && !lines[cursor].trim().startsWith('```')) {
    codeLines.push(lines[cursor]);
    cursor++;
  }
  return { block: { type: 'code_block', language, code: codeLines.join('\n') }, nextIndex: cursor + 1 };
}

function consumeTableBlock(lines: string[], startIndex: number): { block: MarkdownBlock; nextIndex: number } | null {
  const firstTrimmed = lines[startIndex].trim();
  if (!firstTrimmed.startsWith('|') || !firstTrimmed.endsWith('|')) return null;
  const tableLines: string[] = [firstTrimmed];
  let cursor = startIndex;
  while (cursor + 1 < lines.length && lines[cursor + 1].trim().startsWith('|') && lines[cursor + 1].trim().endsWith('|')) {
    cursor++;
    tableLines.push(lines[cursor].trim());
  }
  if (tableLines.length < 2) return null;
  const headers = tableLines[0].slice(1, -1).split('|').map((cell) => cell.trim());
  const rows = tableLines.slice(2).map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim()));
  return { block: { type: 'table', headers, rows }, nextIndex: cursor + 1 };
}

function consumeListBlock(lines: string[], startIndex: number, isOrdered: boolean): { block: MarkdownBlock; nextIndex: number } {
  const stripPrefix = (line: string) =>
    isOrdered ? line.replace(/^\d+\.\s+/, '') : line.replace(/^[-*•]\s+/, '');
  const matchesLine = (trimmedLine: string) =>
    isOrdered ? /^\d+\.\s+/.test(trimmedLine) && !trimmedLine.endsWith(':') : /^[-*•]\s+/.test(trimmedLine);

  const items: string[] = [stripPrefix(lines[startIndex].trim())];
  let cursor = startIndex;
  while (cursor + 1 < lines.length && matchesLine(lines[cursor + 1].trim())) {
    cursor++;
    items.push(stripPrefix(lines[cursor].trim()));
  }
  return { block: { type: isOrdered ? 'ordered_list' : 'bullet_list', items }, nextIndex: cursor + 1 };
}

function isParagraphBreak(trimmedLine: string): boolean {
  return (
    !trimmedLine ||
    trimmedLine.startsWith('#') ||
    trimmedLine.startsWith('>') ||
    trimmedLine.startsWith('```') ||
    trimmedLine.startsWith('|') ||
    /^[-*•]\s+/.test(trimmedLine) ||
    /^\d+\.\s+/.test(trimmedLine) ||
    /^(\*{3,}|-{3,}|_{3,})$/.test(trimmedLine)
  );
}

function consumeParagraphOrQuote(lines: string[], startIndex: number): { block: MarkdownBlock; nextIndex: number } {
  const firstTrimmed = lines[startIndex].trim();
  if (firstTrimmed.startsWith('>')) {
    const quoteLines: string[] = [firstTrimmed.replace(/^>\s*/, '')];
    let cursor = startIndex;
    while (cursor + 1 < lines.length && lines[cursor + 1].trim().startsWith('>')) {
      cursor++;
      quoteLines.push(lines[cursor].trim().replace(/^>\s*/, ''));
    }
    return { block: { type: 'blockquote', text: quoteLines.join(' ') }, nextIndex: cursor + 1 };
  }

  const paraLines: string[] = [firstTrimmed];
  let cursor = startIndex;
  while (cursor + 1 < lines.length && !isParagraphBreak(lines[cursor + 1].trim())) {
    cursor++;
    paraLines.push(lines[cursor].trim());
  }
  return { block: { type: 'paragraph', text: paraLines.join(' ') }, nextIndex: cursor + 1 };
}

export function parseMarkdownToBlocks(text: string): MarkdownBlock[] {
  const lines = text.split('\n');
  const rootBlocks: MarkdownBlock[] = [];
  let currentSection: Extract<MarkdownBlock, { type: 'section' }> | null = null;

  const pushBlock = (block: MarkdownBlock) => {
    if (block.type === 'section') {
      if (currentSection) rootBlocks.push(currentSection);
      currentSection = block;
    } else if (currentSection) {
      currentSection.children.push(block);
    } else {
      rootBlocks.push(block);
    }
  };

  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) { i++; continue; }

    const summaryMatch = tryConsumeExecutiveSummary(lines, i);
    if (summaryMatch) { rootBlocks.push({ type: 'executive_summary', summary: summaryMatch.summary }); i = summaryMatch.nextIndex; continue; }

    const heading = tryParseHeadingBlock(trimmed);
    if (heading) { pushBlock(heading); i++; continue; }

    if (trimmed.startsWith('```')) { const parsed = consumeCodeBlock(lines, i); pushBlock(parsed.block); i = parsed.nextIndex; continue; }
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(trimmed)) { pushBlock({ type: 'divider' }); i++; continue; }

    const tableMatch = consumeTableBlock(lines, i);
    if (tableMatch) { pushBlock(tableMatch.block); i = tableMatch.nextIndex; continue; }

    if (/^[-*•]\s+/.test(trimmed)) { const parsed = consumeListBlock(lines, i, false); pushBlock(parsed.block); i = parsed.nextIndex; continue; }
    if (/^\d+\.\s+/.test(trimmed) && !trimmed.endsWith(':')) { const parsed = consumeListBlock(lines, i, true); pushBlock(parsed.block); i = parsed.nextIndex; continue; }

    const paraOrQuote = consumeParagraphOrQuote(lines, i);
    pushBlock(paraOrQuote.block);
    i = paraOrQuote.nextIndex;
  }

  if (currentSection) rootBlocks.push(currentSection);
  return rootBlocks;
}

export function extractExecutiveSummary(text: string): string | null {
  if (!text) return null;
  const { remainingText } = extractScoreboard(text);
  const blocks = parseMarkdownToBlocks(remainingText);
  const summaryBlock = blocks.find((block) => block.type === 'executive_summary');
  return summaryBlock && summaryBlock.type === 'executive_summary' ? summaryBlock.summary : null;
}
