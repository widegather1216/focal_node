import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  escapeHtml,
  generatePrintHtml,
} from '../../src/utils/critiquePrintTemplate.ts';
import { extractExecutiveSummary } from '../../src/utils/critiqueMarkdownParser.ts';

test('TC-CRT-22.1: generatePrintHtml renders escaped executive summary in masthead and omits empty summary', () => {
  const photo = {
    id: 'photo-1',
    file_name: 'night_street.arw',
    file_path: '/photos/night_street.arw',
    metadata: {
      camera_model: 'ILCE-7M4',
      lens_model: 'FE 35mm F1.4 GM',
      focal_length: 35,
      f_number: 1.4,
      shutter_speed: '1/125',
      iso: 800,
    },
  };
  const scores = { overall: 88, iaa: 90, iqa: 85, ista: 84 };
  const maliciousSummary = '빛과 그림자의 대비 <script>alert("xss")</script> & 구도가 탁월합니다.';

  const htmlWithSummary = generatePrintHtml(
    photo,
    '<section><h3>미학 진단</h3><p>본문</p></section>',
    'data:image/jpeg;base64,abc',
    '2026년 12월 8일',
    scores,
    maliciousSummary,
  );

  assert.equal(htmlWithSummary.includes('통합 한 줄 총평'), true);
  assert.equal(htmlWithSummary.includes('class="executive-summary"'), true);
  assert.equal(htmlWithSummary.includes(escapeHtml(maliciousSummary)), true);
  assert.equal(htmlWithSummary.includes('<script>alert("xss")</script>'), false);

  const htmlWithoutSummary = generatePrintHtml(
    photo,
    '<p>본문</p>',
    'data:image/jpeg;base64,abc',
    '2026년 12월 8일',
    scores,
    '   ',
  );
  assert.equal(htmlWithoutSummary.includes('class="executive-summary"'), false);
});

test('TC-CRT-22.2: generatePrintHtml restores light-theme background and dark ink for critique-code-block without relying on :has()', () => {
  const html = generatePrintHtml(
    null,
    '<div class="critique-code-block" style="background-color: #09090b;"><pre>ISO 800 / F1.4</pre></div>',
    'data:image/jpeg;base64,abc',
    null,
    null,
    '요약 문구',
  );

  assert.match(
    html,
    /\.focal-pdf-report-container\s+\.critique-body\s+\.critique-code-block\s*\{[^}]*background-color:\s*#f3f4f6\s*!important/s,
  );
  assert.match(
    html,
    /\.focal-pdf-report-container\s+\.critique-body\s+\.critique-code-block\s*\{[^}]*border[^:]*:\s*[^;]*#e5e7eb\s*!important/s,
  );
  assert.match(
    html,
    /\.focal-pdf-report-container\s+\.critique-body\s+\.critique-code-block\s*\{[^}]*color:\s*#111827\s*!important/s,
  );
  assert.match(
    html,
    /\.focal-pdf-report-container\s+\.critique-body\s+pre\s*\{[^}]*color:\s*#111827\s*!important/s,
  );
});

test('TC-CRT-22.3: extractExecutiveSummary extracts executive summary after scoreboard and returns null when absent', () => {
  const fullCritique = [
    '[6-Way 앙상블 비평 스코어보드]',
    '- 최종 종합 평점: 89점 / 100점',
    '- 미학 및 구도 (IAA): 91점',
    '',
    '> **한 줄 총평**: 빗방울이 맺힌 네온 반사가 시선을 사로잡는 스트리트 컷입니다.',
    '',
    '## 1. [시각적 미학 및 EXIF 광학 진단]',
    'F1.4 개방 촬영이 주 피사체를 선명하게 분리합니다.',
  ].join('\n');

  assert.equal(
    extractExecutiveSummary(fullCritique),
    '빗방울이 맺힌 네온 반사가 시선을 사로잡는 스트리트 컷입니다.',
  );
  assert.equal(extractExecutiveSummary('## 1. 일반 본문\n요약 없음'), null);
  assert.equal(extractExecutiveSummary(''), null);
});

test('TC-CRT-22.4: CritiqueBlockItem, CritiqueDocumentModal, useCritiqueDocumentModal, and critiqueExporter wire DEFECT-10 fixes cleanly', () => {
  const blockItemSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/CritiqueBlockItem.tsx'),
    'utf8',
  );
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/CritiqueDocumentModal.tsx'),
    'utf8',
  );
  const hookSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useCritiqueDocumentModal.ts'),
    'utf8',
  );
  const exporterSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/critiqueExporter.ts'),
    'utf8',
  );

  assert.equal(blockItemSource.includes('className="critique-code-block"'), true);
  assert.equal(modalSource.includes('.print-paper .critique-code-block'), true);
  assert.equal(hookSource.includes('mastheadSummary.summary'), true);
  assert.equal(exporterSource.includes('extractExecutiveSummary'), true);
  assert.equal(exporterSource.includes('resolvedSummary'), true);
});

test('TC-CRT-22.5: generatePrintHtml strips inline markdown from summary while preserving HTML escaping', () => {
  const html = generatePrintHtml(
    null,
    '<p>본문</p>',
    'data:image/jpeg;base64,abc',
    null,
    null,
    '"**역광의 대비**가 선명하며 *F1.4* 심도와 <tag> & `ISO 400` 표현이 안정적입니다."',
  );

  assert.equal(
    html.includes('"역광의 대비가 선명하며 F1.4 심도와 &lt;tag&gt; &amp; ISO 400 표현이 안정적입니다."'),
    true,
  );
  assert.equal(html.includes('**역광의 대비**'), false);
  assert.equal(html.includes('*F1.4*'), false);
  assert.equal(html.includes('`ISO 400`'), false);
});
