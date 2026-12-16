import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractExecutiveSummary,
  extractScoreboard,
  parseMarkdownToBlocks,
  sanitizeExecutiveSummary,
} from '../../src/utils/critiqueMarkdownParser.ts';

test('TC-CRT-18.1: extractScoreboard preserves plain fallback critique and intro paragraphs without greedy EOF matching', () => {
  const fallbackCritique = [
    '[6-Way 앙상블 비평 스코어보드]',
    '- 최종 종합 평점: 85점 / 100점',
    '- 미학 및 구도 (IAA): 88점',
    '- 화질 및 선명도 (IQA): 82점',
    '- 구조 및 질감 (ISTA): 84점',
    '',
    '이 사진은 자연스러운 역광과 안정적인 구도가 돋보이는 폴백 비평 본문입니다.',
  ].join('\n');

  const extractedFallback = extractScoreboard(fallbackCritique);
  assert.deepEqual(extractedFallback.scores, {
    overall: 85,
    iaa: 88,
    iqa: 82,
    ista: 84,
  });
  assert.equal(
    extractedFallback.remainingText,
    '이 사진은 자연스러운 역광과 안정적인 구도가 돋보이는 폴백 비평 본문입니다.',
  );

  const introAndHeadingCritique = [
    '[6-Way 앙상블 비평 스코어보드]',
    '- 최종 종합 평점: 85점 / 100점',
    '- 미학 및 구도 (IAA): 88점',
    '- 화질 및 선명도 (IQA): 82점',
    '- 구조 및 질감 (ISTA): 84점',
    '',
    '도입 문단이 섹션 헤더 앞에 위치합니다.',
    '',
    '## 1. [시각적 미학 및 EXIF 광학 진단]',
    '- 황금 분할 구도',
  ].join('\n');

  const extractedIntro = extractScoreboard(introAndHeadingCritique);
  assert.equal(extractedIntro.remainingText.includes('도입 문단이 섹션 헤더 앞에 위치합니다.'), true);
  assert.equal(extractedIntro.remainingText.includes('## 1. [시각적 미학 및 EXIF 광학 진단]'), true);

  const tightProseCritique = [
    '[6-Way 앙상블 비평 스코어보드]',
    '- 최종 종합 평점: 80점 / 100점',
    '- 미학 및 구도 (IAA): N/A',
    '화질 및 선명도: 99점 수준으로 보입니다.',
  ].join('\n');

  const extractedTight = extractScoreboard(tightProseCritique);
  assert.equal(extractedTight.scores?.overall, 80);
  assert.equal(extractedTight.scores?.iaa, null);
  assert.equal(extractedTight.scores?.iqa, null);
  assert.equal(extractedTight.remainingText, '화질 및 선명도: 99점 수준으로 보입니다.');
});

test('TC-CRT-18.2: extractScoreboard prevents cross-line score theft and parses bold, decimal, and fallback badge scores', () => {
  const crossLineText = [
    '[6-Way 앙상블 비평 스코어보드]',
    '- 최종 종합 평점: 88점 / 100점',
    '- 미학 및 구도 (IAA): N/A',
    '- 화질 및 선명도 (IQA): 90.0점',
    '- 구조 및 질감 (ISTA): 84.5점',
    '',
    '본문입니다.',
  ].join('\n');

  const crossLineResult = extractScoreboard(crossLineText);
  assert.deepEqual(crossLineResult.scores, {
    overall: 88,
    iaa: null,
    iqa: 90,
    ista: 84.5,
  });

  const boldDecimalText = [
    '[📊 6-Way 앙상블 비평 스코어보드]',
    '- **최종 종합 평점**: **86**점 / 100점',
    '- **미학 및 구도 (IAA):** **85.9**점',
    '- **화질 및 선명도 (IQA)**: **82점**',
    '- 구조 및 질감 (ISTA): 84.2점',
    '',
    '세부 비평',
  ].join('\n');

  const boldDecimalResult = extractScoreboard(boldDecimalText);
  assert.deepEqual(boldDecimalResult.scores, {
    overall: 86,
    iaa: 85.9,
    iqa: 82,
    ista: 84.2,
  });
  assert.equal(boldDecimalResult.remainingText, '세부 비평');

  const fallbackBadge = '[품질/미학 점수: 85.5점 / 100점]\n\n폴백 본문입니다.';
  const fallbackResult = extractScoreboard(fallbackBadge);
  assert.deepEqual(fallbackResult.scores, {
    overall: 85.5,
    iaa: null,
    iqa: null,
    ista: null,
  });
  assert.equal(fallbackResult.remainingText, '폴백 본문입니다.');

  const boldFallbackBadge = '**[품질/미학 점수: **85.5**점 / 100점]**\n\n폴백 본문입니다.';
  const boldFallbackResult = extractScoreboard(boldFallbackBadge);
  assert.deepEqual(boldFallbackResult.scores, {
    overall: 85.5,
    iaa: null,
    iqa: null,
    ista: null,
  });
  assert.equal(boldFallbackResult.remainingText, '폴백 본문입니다.');

  const blankHeaderAndKeywordIsolation = [
    '[6-Way 앙상블 비평 스코어보드]',
    '',
    '- 최종 종합 평점 (미학/화질/구조): 85점 / 100점',
    '- 미학 및 구도 (IAA): 89.5점',
    '',
    '본문입니다.',
  ].join('\n');
  const isolatedResult = extractScoreboard(blankHeaderAndKeywordIsolation);
  assert.deepEqual(isolatedResult.scores, {
    overall: 85,
    iaa: 89.5,
    iqa: null,
    ista: null,
  });
  assert.equal(isolatedResult.remainingText, '본문입니다.');

  const allNullScoreboard = '[6-Way 앙상블 비평 스코어보드]\n- 최종 종합 평점: N/A\n\n본문입니다.';
  const allNullResult = extractScoreboard(allNullScoreboard);
  assert.equal(allNullResult.scores, null);
  assert.equal(allNullResult.remainingText, '본문입니다.');
});

test('TC-CRT-18.3: parseMarkdownToBlocks parses headings containing colons as sections while preserving ordered lists', () => {
  const markdown = [
    '## 1. 빛의 방향: 역광 분석',
    '- 피사체 윤곽의 림라이트',
    '',
    '### EXIF 분석: F1.4 심도',
    '1. 노출: ISO 100으로 설정하세요',
    '2. 조리개: F2.8 권장',
    '',
    '## 2. [결함: 색수차 및 하이라이트 클리핑]',
    '개선 제안입니다.',
  ].join('\n');

  const blocks = parseMarkdownToBlocks(markdown);
  const sections = blocks.filter((b) => b.type === 'section');
  assert.equal(sections.length, 3);

  assert.equal(sections[0].numberPrefix, '1.');
  assert.equal(sections[0].title, '빛의 방향: 역광 분석');
  assert.equal(sections[0].children[0].type, 'bullet_list');

  assert.equal(sections[1].level, 3);
  assert.equal(sections[1].title, 'EXIF 분석: F1.4 심도');
  assert.equal(sections[1].children[0].type, 'ordered_list');

  assert.equal(sections[2].numberPrefix, '2.');
  assert.equal(sections[2].title, '결함: 색수차 및 하이라이트 클리핑');
  assert.equal(sections[2].themeType, 'defect');

  const nonHeadingBlocks = parseMarkdownToBlocks('#해시태그\n\n2024.12.08:\n일반 문단');
  assert.equal(nonHeadingBlocks.some((block) => block.type === 'section'), false);
});

test('TC-CRT-18.4: PhotoCritiqueView renders fallback body when sectionCount is 0 and remainingText is non-empty', () => {
  const viewPath = path.resolve(process.cwd(), 'src/components/detail/PhotoCritiqueView.tsx');
  const sourceText = fs.readFileSync(viewPath, 'utf8');

  assert.equal(sourceText.includes('remainingText.trim().length > 0'), true);
  assert.equal(sourceText.includes('hasFallbackBody'), true);
  assert.equal(sourceText.includes("block.type !== 'executive_summary'"), true);
  assert.equal(sourceText.includes('hideScoreboard={Boolean(parsedCritique.scores)}'), true);
  assert.equal(sourceText.includes('hideExecutiveSummary={Boolean(parsedCritique.summary)}'), true);
});

test('TC-CRT-18.5: parseMarkdownToBlocks and extractExecutiveSummary strip stray markdown and outer quotes while preserving underscores', () => {
  const markdownWithBoldSummary = [
    '> **한 줄 총평:** "**자연광의 대비**가 돋보이나 *주변부* `ISO 1600` 노이즈가 남아 있는 IMG_1234_RAW.ARW 컷입니다.**"',
    '',
    '## 1. [시각적 미학 및 EXIF 광학 진단]',
    '- 본문의 **황금 분할** 강조는 유지되어야 합니다.',
  ].join('\n');

  const blocks = parseMarkdownToBlocks(markdownWithBoldSummary);
  assert.equal(blocks[0].type, 'executive_summary');
  if (blocks[0].type === 'executive_summary') {
    assert.equal(
      blocks[0].summary,
      '자연광의 대비가 돋보이나 주변부 ISO 1600 노이즈가 남아 있는 IMG_1234_RAW.ARW 컷입니다.',
    );
  }
  const section = blocks[1];
  assert.equal(section.type, 'section');
  if (section.type === 'section' && section.children[0].type === 'bullet_list') {
    assert.equal(section.children[0].items[0].includes('**황금 분할**'), true);
  }

  const multilineSummary = [
    '> **한 줄 총평**: “**빛의 방향성**은 안정적이지만',
    '> **노출 하이라이트**가 일부 날아간 점이 아쉽습니다.”',
  ].join('\n');
  assert.equal(
    extractExecutiveSummary(multilineSummary),
    '빛의 방향성은 안정적이지만 노출 하이라이트가 일부 날아간 점이 아쉽습니다.',
  );

  assert.equal(sanitizeExecutiveSummary('"**강렬한** *구도* `F1.4` IMG_001_V2"'), '강렬한 구도 F1.4 IMG_001_V2');
});
