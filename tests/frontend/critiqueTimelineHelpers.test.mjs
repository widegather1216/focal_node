import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL
        ? path.dirname(fileURLToPath(context.parentURL))
        : process.cwd();
      for (const ext of ['.tsx', '.ts']) {
        const candidate = path.resolve(parentDir, specifier + ext);
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.tsx') || url.endsWith('.ts')) {
      const filePath = fileURLToPath(url);
      const source = fs.readFileSync(filePath, 'utf8');
      const { outputText } = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const statusHelpers = await import('../../src/utils/critiqueStatusHelpers.ts');
const {
  CRITIQUE_TIMELINE_TOTAL_STEPS,
  CRITIQUE_TIMELINE_STEPS,
  CRITIQUE_SECTION_LABELS,
  extractCritiqueLiveScoreChips,
  formatCritiqueEtaLabel,
  formatCritiqueTokenBudget,
  formatCritiqueStepDuration,
  resolveCritiqueLoadingRatio,
  normalizeCritiqueTimelineStep,
  normalizeCritiqueSkippedSteps,
  resolveCritiqueActiveSectionIndex,
  resolveCritiqueTimelineStepState,
  resolveCritiqueStep3Detail,
  buildCritiqueTimelineViewModel,
} = await import('../../src/utils/critiqueTimelineHelpers.ts');

test('ADR-07 Step 3.1: timeline constants and normalization helpers sanitize invalid inputs', () => {
  assert.equal(CRITIQUE_TIMELINE_TOTAL_STEPS, 3);
  assert.deepEqual(
    CRITIQUE_TIMELINE_STEPS.map((item) => [item.step, item.label]),
    [
      [1, '시각 채점'],
      [2, '지각 앵커'],
      [3, '심층 비평'],
    ]
  );
  assert.deepEqual(CRITIQUE_SECTION_LABELS, [
    '한 줄 총평',
    '미학 · EXIF 광학 진단',
    '구도 · 화질 결함 분석',
    '재촬영 · 보정 솔루션',
  ]);

  assert.equal(normalizeCritiqueTimelineStep(undefined), 1);
  assert.equal(normalizeCritiqueTimelineStep(null), 1);
  assert.equal(normalizeCritiqueTimelineStep(Number.NaN), 1);
  assert.equal(normalizeCritiqueTimelineStep(Number.POSITIVE_INFINITY), 1);
  assert.equal(normalizeCritiqueTimelineStep('2'), 1);
  assert.equal(normalizeCritiqueTimelineStep(true), 1);
  assert.equal(normalizeCritiqueTimelineStep(0), 1);
  assert.equal(normalizeCritiqueTimelineStep(1), 1);
  assert.equal(normalizeCritiqueTimelineStep(2), 2);
  assert.equal(normalizeCritiqueTimelineStep(3), 3);
  assert.equal(normalizeCritiqueTimelineStep(4), 3);

  assert.deepEqual([...normalizeCritiqueSkippedSteps(null)], []);
  assert.deepEqual([...normalizeCritiqueSkippedSteps('1,2')], []);
  assert.deepEqual(
    [...normalizeCritiqueSkippedSteps([0, 1, '2', true, Number.NaN, 1.5, 2, 4, -1, 1])],
    [1, 2]
  );
});

test('ADR-07 Step 3.2: Step 1 active sub-phases, live score inline chips, and Step 2/3 state transitions', () => {
  const step1Loading = buildCritiqueTimelineViewModel({
    photo_id: 'p1',
    step: 1,
    total_steps: 3,
    message: 'UniPercept 적재 중',
    progress: 11,
    status: 'processing',
    sub_phase: 'loading_model',
    model_name: 'UniPercept 14B',
    loaded_items: 25,
    total_items: 100,
    elapsed_sec: 4,
  });
  assert.equal(step1Loading.progress, 11);
  assert.equal(step1Loading.elapsedLabel, '00:04');
  assert.equal(step1Loading.activeStep, 1);
  assert.equal(step1Loading.steps[0].state, 'active');
  assert.equal(step1Loading.steps[0].headerMeta, '25/100 텐서');
  assert.equal(step1Loading.steps[0].modelLabel, 'UniPercept 14B');
  assert.equal(step1Loading.steps[0].expandedSubLabel, 'UniPercept 14B');
  assert.equal(step1Loading.steps[0].loadingRatio, 0.25);
  assert.equal(step1Loading.steps[0].isWaiting, true);
  assert.equal(step1Loading.steps[0].detailText, '가중치 적재');
  assert.equal(step1Loading.steps[0].showLiveScores, false);
  assert.equal(step1Loading.steps[1].state, 'pending');
  assert.equal(step1Loading.steps[2].state, 'pending');

  const step1Encode = buildCritiqueTimelineViewModel({
    photo_id: 'p1',
    step: 1,
    total_steps: 3,
    message: '비전 특징 인코딩',
    progress: 16,
    status: 'processing',
    sub_phase: 'vision_encode',
    model_name: 'UniPercept 14B',
  });
  assert.equal(step1Encode.steps[0].detailText, '이미지 특징 인코딩');
  assert.equal(step1Encode.steps[0].headerMeta, '비전 인코딩');
  assert.equal(step1Encode.steps[0].isWaiting, true);

  const step1Scoring = buildCritiqueTimelineViewModel({
    photo_id: 'p1',
    step: 1,
    total_steps: 3,
    message: '3-Way 채점',
    progress: 24,
    status: 'processing',
    sub_phase: 'scoring',
    model_name: 'UniPercept 14B',
    loaded_items: 2,
    total_items: 3,
    live_scores: { iaa: 86.4, iqa: 79 },
  });
  assert.equal(step1Scoring.steps[0].detailText, '3-Way 점수 채점');
  assert.equal(step1Scoring.steps[0].headerMeta, '2/3 항목');
  assert.equal(step1Scoring.steps[0].isWaiting, false);
  assert.equal(step1Scoring.steps[0].showLiveScores, true);
  assert.deepEqual(
    step1Scoring.liveScoreChips.map((chip) => `${chip.label}:${chip.formatted}:${chip.variant}`),
    ['IAA:86.4:neutral', 'IQA:79:neutral']
  );

  const step2Generating = buildCritiqueTimelineViewModel({
    photo_id: 'p1',
    step: 2,
    total_steps: 3,
    message: '영문 지각 앵커 생성 중',
    progress: 42,
    status: 'processing',
    sub_phase: 'generating',
    model_name: 'UniPercept 14B',
    generated_tokens: 96,
    expected_tokens: 220,
    tokens_per_sec: 18.5,
    elapsed_sec: 12,
    live_scores: { iaa: 86, iqa: 79, ista: 82, overall: 83.4 },
  });
  assert.equal(step2Generating.steps[0].state, 'done');
  assert.equal(step2Generating.steps[0].collapsedBadge, null);
  assert.equal(step2Generating.steps[0].showLiveScores, true);
  assert.equal(step2Generating.steps[1].state, 'active');
  assert.equal(step2Generating.steps[1].headerMeta, '18.5 tok/s');
  assert.equal(step2Generating.steps[1].expandedSubLabel, 'UniPercept 14B');
  assert.equal(step2Generating.steps[1].tokenBudgetLabel, '96 / ~220 tok');
  assert.equal(step2Generating.steps[1].detailText, '영문 지각 앵커 추출 (96 / ~220 tok)');
  assert.equal(step2Generating.steps[2].state, 'pending');

  const step2Prefill = buildCritiqueTimelineViewModel({
    photo_id: 'p1',
    step: 2,
    total_steps: 3,
    message: 'Prefill',
    progress: 31,
    status: 'processing',
    sub_phase: 'prefill',
    model_name: 'UniPercept 14B',
    prompt_tokens: 410,
  });
  assert.equal(step2Prefill.steps[1].detailText, '프롬프트 분석 (Prefill 410 tok)');
  assert.equal(step2Prefill.steps[1].isWaiting, true);

  const step2DoneStep3Active = buildCritiqueTimelineViewModel({
    photo_id: 'p1',
    step: 3,
    total_steps: 3,
    message: '[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중',
    progress: 68,
    status: 'processing',
    sub_phase: 'generating',
    model_name: 'Gemma 4 12B',
    generated_tokens: 340,
    expected_tokens: 1400,
    tokens_per_sec: 44.3,
    active_section: 1,
    elapsed_sec: 21,
  });
  assert.equal(step2DoneStep3Active.steps[0].state, 'done');
  assert.equal(step2DoneStep3Active.steps[0].collapsedBadge, '완료');
  assert.equal(step2DoneStep3Active.steps[1].state, 'done');
  assert.equal(step2DoneStep3Active.steps[1].collapsedBadge, '완료');
  assert.equal(step2DoneStep3Active.steps[2].state, 'active');
  assert.equal(step2DoneStep3Active.steps[2].headerMeta, '44.3 tok/s');
  assert.equal(step2DoneStep3Active.steps[2].expandedSubLabel, 'Gemma 4 12B · 340 / ~1,400 tok');
  assert.equal(step2DoneStep3Active.steps[2].detailText, null);
});

test('ADR-07 Step 3.3: Gemma-only fallback skipped_steps=[1, 2] prevents false done states even at completion', () => {
  const skippedSet = normalizeCritiqueSkippedSteps([1, 2]);
  assert.equal(resolveCritiqueTimelineStepState(1, 3, skippedSet, false), 'skipped');
  assert.equal(resolveCritiqueTimelineStepState(1, 3, skippedSet, true), 'skipped');
  assert.equal(resolveCritiqueTimelineStepState(2, 3, skippedSet, true), 'skipped');
  assert.equal(resolveCritiqueTimelineStepState(3, 3, skippedSet, false), 'active');
  assert.equal(resolveCritiqueTimelineStepState(3, 3, skippedSet, true), 'done');

  const gemmaActive = buildCritiqueTimelineViewModel({
    photo_id: 'p2',
    step: 3,
    total_steps: 3,
    message: 'Gemma 4 단독 비평',
    progress: 62,
    status: 'processing',
    sub_phase: 'generating',
    model_name: 'Gemma 4 12B',
    active_section: 0,
    generated_tokens: 45,
    skipped_steps: [1, 2],
    live_scores: { iaa: 70 },
  });
  assert.equal(gemmaActive.steps[0].state, 'skipped');
  assert.equal(gemmaActive.steps[0].collapsedBadge, '생략');
  assert.equal(gemmaActive.steps[0].showLiveScores, false);
  assert.equal(gemmaActive.steps[1].state, 'skipped');
  assert.equal(gemmaActive.steps[1].collapsedBadge, '생략');
  assert.equal(gemmaActive.steps[2].state, 'active');

  const gemmaCompleted = buildCritiqueTimelineViewModel({
    photo_id: 'p2',
    step: 3,
    total_steps: 3,
    message: '비평 완료',
    progress: 100,
    status: 'completed',
    skipped_steps: [1, 2],
  });
  assert.equal(gemmaCompleted.steps[0].state, 'skipped');
  assert.equal(gemmaCompleted.steps[0].collapsedBadge, '생략');
  assert.equal(gemmaCompleted.steps[1].state, 'skipped');
  assert.equal(gemmaCompleted.steps[1].collapsedBadge, '생략');
  assert.equal(gemmaCompleted.steps[2].state, 'done');
  assert.equal(gemmaCompleted.steps[2].collapsedBadge, '완료');
});

test('ADR-07 Step 3.4: resolveCritiqueStep3Detail covers preparing, 4-section checklist, legacy keywords, and saving 98%', () => {
  const coldLoad = resolveCritiqueStep3Detail({
    photo_id: 'p3',
    step: 3,
    total_steps: 3,
    message: '적재 중',
    progress: 52,
    status: 'processing',
    sub_phase: 'loading_model',
    model_name: '',
    active_section: 2,
  });
  assert.deepEqual(coldLoad, {
    mode: 'preparing',
    statusText: 'Gemma 4 12B 메모리 적재 중',
    cacheHint: null,
    sections: [],
  });

  const prefillWithTokens = resolveCritiqueStep3Detail({
    photo_id: 'p3',
    step: 3,
    total_steps: 3,
    message: 'Prefill',
    progress: 54,
    status: 'processing',
    sub_phase: 'prefill',
    prompt_tokens: 768,
    active_section: 1,
    model_cache_hit: true,
  });
  assert.deepEqual(prefillWithTokens, {
    mode: 'preparing',
    statusText: '프롬프트 분석 중 · Prefill 768 tok',
    cacheHint: '메모리 캐시 유지',
    sections: [],
  });

  const prefillNoTokens = resolveCritiqueStep3Detail({
    photo_id: 'p3',
    step: 3,
    total_steps: 3,
    message: 'Prefill',
    progress: 54,
    status: 'processing',
    sub_phase: 'prefill',
  });
  assert.equal(prefillNoTokens.statusText, '프롬프트 분석 중');
  assert.equal(prefillNoTokens.cacheHint, null);

  const noSectionYet = resolveCritiqueStep3Detail({
    photo_id: 'p3',
    step: 3,
    total_steps: 3,
    message: '비평 작성 준비 중',
    progress: 55,
    status: 'processing',
    sub_phase: 'generating',
    active_section: null,
  });
  assert.deepEqual(noSectionYet, {
    mode: 'preparing',
    statusText: '비평 작성 준비 중',
    cacheHint: null,
    sections: [],
  });

  const checklistSection2 = resolveCritiqueStep3Detail({
    photo_id: 'p3',
    step: 3,
    total_steps: 3,
    message: '[2/3] 구도 및 화질 결함·왜곡 분석 작성 중',
    progress: 78,
    status: 'processing',
    sub_phase: 'generating',
    active_section: 2,
    generated_tokens: 615,
  });
  assert.equal(checklistSection2.mode, 'checklist');
  assert.equal(checklistSection2.statusText, '구도 · 화질 결함 분석');
  assert.equal(checklistSection2.cacheHint, null);
  assert.deepEqual(checklistSection2.sections, [
    { index: 0, label: '한 줄 총평', state: 'done' },
    { index: 1, label: '미학 · EXIF 광학 진단', state: 'done' },
    { index: 2, label: '구도 · 화질 결함 분석', state: 'active' },
    { index: 3, label: '재촬영 · 보정 솔루션', state: 'pending' },
  ]);

  // Legacy message fallback when active_section is null/undefined
  const legacyCases = [
    ['한 줄 총평 정리 중', 0],
    ['## 1. 시각적 미학 진단', 1],
    ['[1/3] 미학 분석', 1],
    ['EXIF 광학 특성', 1],
    ['## 2. 화질 분석', 2],
    ['[2/3] 구도 및 화질 분석', 2],
    ['렌즈 왜곡 및 결함 점검', 2],
    ['[3/3] 실전 조언', 3],
    ['## 3. 현장 팁', 3],
    ['현장 재촬영 가이드', 3],
    ['라이트룸 보정 솔루션', 3],
  ];
  for (const [legacyMessage, expectedIndex] of legacyCases) {
    assert.equal(
      resolveCritiqueActiveSectionIndex({
        photo_id: 'p3',
        step: 3,
        total_steps: 3,
        message: legacyMessage,
        progress: 70,
        status: 'processing',
        active_section: null,
      }),
      expectedIndex
    );
  }

  // Non-generating sub_phases (including polishing & unknown) suppress active section resolution
  for (const blockedSubPhase of ['loading_model', 'vision_encode', 'scoring', 'prefill', 'polishing', 'saving', 'unknown_phase']) {
    assert.equal(
      resolveCritiqueActiveSectionIndex({
        photo_id: 'p3',
        step: 3,
        total_steps: 3,
        message: '[2/3] 구도 및 화질 결함 분석',
        progress: 70,
        status: 'processing',
        sub_phase: blockedSubPhase,
        active_section: 2,
      }),
      null
    );
  }

  const savingState = resolveCritiqueStep3Detail({
    photo_id: 'p3',
    step: 3,
    total_steps: 3,
    message: '결과 저장 중...',
    progress: 98,
    status: 'processing',
    sub_phase: 'saving',
  });
  assert.equal(savingState.mode, 'saving');
  assert.equal(savingState.statusText, '결과 저장 중...');
  assert.equal(savingState.cacheHint, null);
  assert.deepEqual(savingState.sections, [
    { index: 0, label: '한 줄 총평', state: 'done' },
    { index: 1, label: '미학 · EXIF 광학 진단', state: 'done' },
    { index: 2, label: '구도 · 화질 결함 분석', state: 'done' },
    { index: 3, label: '재촬영 · 보정 솔루션', state: 'done' },
  ]);
});

test('ADR-07 Step 3.5: null status, non-finite fields, and legacy step 4 safely clamp with zero NaN or undefined strings', () => {
  const nullVm = buildCritiqueTimelineViewModel(null);
  assert.equal(nullVm.progress, 5);
  assert.equal(nullVm.elapsedLabel, null);
  assert.equal(nullVm.activeStep, 1);
  assert.equal(nullVm.steps[0].state, 'active');
  assert.equal(nullVm.steps[0].detailText, 'AI 모델 추론 진행 중');
  assert.equal(nullVm.steps[1].state, 'pending');
  assert.equal(nullVm.steps[2].state, 'pending');
  const nullJson = JSON.stringify(nullVm);
  assert.equal(nullJson.includes('NaN'), false);
  assert.equal(nullJson.includes('undefined'), false);

  const legacyStep4Vm = buildCritiqueTimelineViewModel({
    photo_id: 'legacy-4',
    step: 4,
    total_steps: 4,
    message: '저장 중...',
    progress: Number.NaN,
    elapsed_sec: Number.NEGATIVE_INFINITY,
    status: 'processing',
    sub_phase: 'saving',
    generated_tokens: Number.NaN,
    tokens_per_sec: Number.POSITIVE_INFINITY,
    live_scores: { iaa: Number.NaN, iqa: null },
  });
  assert.equal(legacyStep4Vm.progress, 5);
  assert.equal(legacyStep4Vm.elapsedLabel, null);
  assert.equal(legacyStep4Vm.activeStep, 3);
  assert.deepEqual(legacyStep4Vm.liveScoreChips, []);
  assert.equal(legacyStep4Vm.steps[2].state, 'active');
  assert.equal(legacyStep4Vm.steps[2].step3Detail?.mode, 'saving');
  const legacyJson = JSON.stringify(legacyStep4Vm);
  assert.equal(legacyJson.includes('NaN'), false);
  assert.equal(legacyJson.includes('undefined'), false);

  const clampedHighVm = buildCritiqueTimelineViewModel({
    photo_id: 'clamp-high',
    step: 99,
    total_steps: 3,
    message: '저장 중',
    progress: 145,
    status: 'error',
  });
  assert.equal(clampedHighVm.progress, 100);
  assert.equal(clampedHighVm.activeStep, 3);
  assert.equal(clampedHighVm.steps[2].state, 'active');
});

test('TC-CRT-43 & REFACTOR-16: SRP split removes dead formatters from critiqueStatusHelpers and computes ETA, token budget, chips, loadingRatio, and step_durations', () => {
  // REFACTOR-16: dead 0-caller formatters & extracted timeline exports removed from critiqueStatusHelpers
  assert.equal('formatCritiquePhaseMetric' in statusHelpers, false);
  assert.equal('formatCritiqueTelemetryLine' in statusHelpers, false);
  assert.equal('buildCritiqueTimelineViewModel' in statusHelpers, false);
  assert.equal('extractCritiqueLiveScoreChips' in statusHelpers, false);
  assert.equal(typeof statusHelpers.resolveCritiqueToastViewState, 'function');
  assert.equal(typeof statusHelpers.formatCritiqueToastTelemetrySummary, 'function');

  // formatCritiqueEtaLabel
  assert.equal(
    formatCritiqueEtaLabel({
      photo_id: 'eta1',
      step: 3,
      total_steps: 3,
      message: '생성 중',
      progress: 70,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 615,
      expected_tokens: 1400,
      tokens_per_sec: 44.3,
    }),
    '~18초 남음'
  );
  assert.equal(
    formatCritiqueEtaLabel({
      photo_id: 'eta2',
      step: 3,
      total_steps: 3,
      message: '생성 중',
      progress: 58,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 20,
      expected_tokens: 1400,
      tokens_per_sec: 17.25,
    }),
    '~1분 20초 남음'
  );
  assert.equal(
    formatCritiqueEtaLabel({
      photo_id: 'eta3',
      step: 3,
      total_steps: 3,
      message: '마무리',
      progress: 94,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 1420,
      expected_tokens: 1400,
      tokens_per_sec: 40,
    }),
    '마무리 중'
  );
  assert.equal(
    formatCritiqueEtaLabel({
      photo_id: 'eta4',
      step: 3,
      total_steps: 3,
      message: '마무리',
      progress: 94,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 1398,
      expected_tokens: 1400,
      tokens_per_sec: 40,
    }),
    '마무리 중'
  );
  assert.equal(
    formatCritiqueEtaLabel({
      photo_id: 'eta5',
      step: 3,
      total_steps: 3,
      message: '초기',
      progress: 56,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 9,
      expected_tokens: 1400,
      tokens_per_sec: 40,
    }),
    null
  );
  for (const waitingPhase of ['loading_model', 'vision_encode', 'prefill', 'polishing', 'saving']) {
    assert.equal(
      formatCritiqueEtaLabel({
        photo_id: 'eta-wait',
        step: 3,
        total_steps: 3,
        message: '대기',
        progress: 55,
        status: 'processing',
        sub_phase: waitingPhase,
        generated_tokens: 300,
        expected_tokens: 1400,
        tokens_per_sec: 40,
      }),
      null
    );
  }

  // formatCritiqueTokenBudget
  assert.equal(formatCritiqueTokenBudget(615, 1400), '615 / ~1,400 tok');
  assert.equal(formatCritiqueTokenBudget(96, 220), '96 / ~220 tok');
  assert.equal(formatCritiqueTokenBudget(615, null), '615 tok');
  assert.equal(formatCritiqueTokenBudget(615, 0), '615 tok');
  assert.equal(formatCritiqueTokenBudget(0, 1400), null);
  assert.equal(formatCritiqueTokenBudget(-5, 1400), null);

  // extractCritiqueLiveScoreChips (3 neutral + 1 accent '종합')
  assert.deepEqual(
    extractCritiqueLiveScoreChips({
      photo_id: 'chips',
      step: 1,
      total_steps: 3,
      message: '채점 완료',
      progress: 28,
      status: 'processing',
      live_scores: { iaa: 88, iqa: 82.46, ista: 79, overall: 86.2 },
    }),
    [
      { key: 'iaa', label: 'IAA', score: 88, formatted: '88', variant: 'neutral' },
      { key: 'iqa', label: 'IQA', score: 82.46, formatted: '82.5', variant: 'neutral' },
      { key: 'ista', label: 'ISTA', score: 79, formatted: '79', variant: 'neutral' },
      { key: 'overall', label: '종합', score: 86.2, formatted: '86.2', variant: 'accent' },
    ]
  );

  // resolveCritiqueLoadingRatio & formatCritiqueStepDuration
  assert.equal(
    resolveCritiqueLoadingRatio({
      photo_id: 'load',
      step: 1,
      total_steps: 3,
      message: '적재',
      progress: 10,
      status: 'processing',
      sub_phase: 'loading_model',
      loaded_items: 45,
      total_items: 100,
    }),
    0.45
  );
  assert.equal(
    resolveCritiqueLoadingRatio({
      photo_id: 'load-clamp',
      step: 1,
      total_steps: 3,
      message: '적재',
      progress: 15,
      status: 'processing',
      sub_phase: 'loading_model',
      loaded_items: 150,
      total_items: 100,
    }),
    1
  );
  assert.equal(
    resolveCritiqueLoadingRatio({
      photo_id: 'load-other',
      step: 1,
      total_steps: 3,
      message: '채점',
      progress: 20,
      status: 'processing',
      sub_phase: 'scoring',
      loaded_items: 2,
      total_items: 3,
    }),
    null
  );
  assert.equal(formatCritiqueStepDuration(0), '0.0s');
  assert.equal(formatCritiqueStepDuration(11.24), '11.2s');
  assert.equal(formatCritiqueStepDuration(59.96), '1m 00s');
  assert.equal(formatCritiqueStepDuration(65.2), '1m 05s');
});

test('TC-CRT-43, REFACTOR-15 & REFACTOR-17: Step 3 4 modes, polishing, cache hit, duration badges, and negative boundary guards', () => {
  // REFACTOR-17: resolveCritiqueActiveSectionIndex(null) & invalid active_section do NOT fall back to message keywords
  assert.equal(resolveCritiqueActiveSectionIndex(null), null);
  for (const invalidSection of [-1, 4, 1.5, Number.NaN, '1']) {
    assert.equal(
      resolveCritiqueActiveSectionIndex({
        photo_id: 'bad-sec',
        step: 3,
        total_steps: 3,
        message: '[2/3] 구도 및 화질 결함 분석 작성 중',
        progress: 70,
        status: 'processing',
        sub_phase: 'generating',
        active_section: invalidSection,
      }),
      null
    );
  }

  // REFACTOR-15: polishing mode (85-96%) & activeIdx===null message fallback
  const polishingDetail = resolveCritiqueStep3Detail({
    photo_id: 'polish',
    step: 3,
    total_steps: 3,
    message: '리포트 문서 양식 다듬는 중...',
    progress: 88,
    status: 'processing',
    sub_phase: 'polishing',
    active_section: 2,
    model_cache_hit: true,
  });
  assert.equal(polishingDetail.mode, 'polishing');
  assert.equal(polishingDetail.statusText, '문서 양식 정돈 중...');
  assert.equal(polishingDetail.cacheHint, null);
  assert.deepEqual(
    polishingDetail.sections.map((s) => s.state),
    ['done', 'done', 'done', 'done']
  );

  const legacyPolishingMsgFallback = resolveCritiqueStep3Detail({
    photo_id: 'polish-msg',
    step: 3,
    total_steps: 3,
    message: '리포트 문서 양식 다듬는 중...',
    progress: 85,
    status: 'processing',
    active_section: null,
    model_cache_hit: true,
  });
  assert.equal(legacyPolishingMsgFallback.mode, 'preparing');
  assert.equal(legacyPolishingMsgFallback.statusText, '리포트 문서 양식 다듬는 중...');
  assert.equal(legacyPolishingMsgFallback.cacheHint, '메모리 캐시 유지');

  // REFACTOR-17: Step 2 prefill without prompt_tokens
  const step2PrefillNoTokens = buildCritiqueTimelineViewModel({
    photo_id: 's2-prefill-none',
    step: 2,
    total_steps: 3,
    message: 'Prefill',
    progress: 31,
    status: 'processing',
    sub_phase: 'prefill',
    model_name: 'UniPercept 14B',
  });
  assert.equal(step2PrefillNoTokens.steps[1].detailText, '프롬프트 분석 중');
  assert.equal(step2PrefillNoTokens.steps[1].expandedSubLabel, 'UniPercept 14B');

  // Build view model with step_durations, skipped_steps ignoring stray durations, and polishing token budget
  const step3PolishVm = buildCritiqueTimelineViewModel({
    photo_id: 'vm-polish',
    step: 3,
    total_steps: 3,
    message: '리포트 문서 양식 다듬는 중...',
    progress: 90,
    status: 'processing',
    sub_phase: 'polishing',
    model_name: 'Gemma 4 12B',
    generated_tokens: 180,
    expected_tokens: 1400,
    tokens_per_sec: 46.1,
    elapsed_sec: 25,
    skipped_steps: [1],
    step_durations: { '1': 9.9, '2': 6.8 },
    live_scores: { iaa: 88, iqa: 82, ista: 79, overall: 86 },
  });
  assert.equal(step3PolishVm.etaLabel, null);
  assert.equal(step3PolishVm.steps[0].state, 'skipped');
  assert.equal(step3PolishVm.steps[0].collapsedBadge, '생략');
  assert.equal(step3PolishVm.steps[0].durationLabel, null);
  assert.equal(step3PolishVm.steps[1].state, 'done');
  assert.equal(step3PolishVm.steps[1].durationLabel, '6.8s');
  assert.equal(step3PolishVm.steps[1].collapsedBadge, '6.8s');
  assert.equal(step3PolishVm.steps[2].expandedSubLabel, 'Gemma 4 12B · 180 tok');
  assert.equal(step3PolishVm.steps[2].step3Detail?.mode, 'polishing');

  // Step 1 done with chips + durationLabel -> badge displays durationLabel
  const step1DoneWithDuration = buildCritiqueTimelineViewModel({
    photo_id: 'vm-s1-done',
    step: 2,
    total_steps: 3,
    message: '앵커 생성',
    progress: 35,
    status: 'processing',
    sub_phase: 'generating',
    step_durations: { '1': 11.2 },
    live_scores: { iaa: 88, iqa: 82, ista: 79, overall: 86 },
  });
  assert.equal(step1DoneWithDuration.steps[0].durationLabel, '11.2s');
  assert.equal(step1DoneWithDuration.steps[0].collapsedBadge, '11.2s');

  // TC-CRT-46: non-finite / negative / missing ADR-08 fields never leak NaN/Infinity/undefined
  const badVm = buildCritiqueTimelineViewModel({
    photo_id: 'bad-adr08',
    step: 3,
    total_steps: 3,
    message: '생성 중',
    progress: 65,
    status: 'processing',
    sub_phase: 'generating',
    generated_tokens: Number.NaN,
    expected_tokens: Number.POSITIVE_INFINITY,
    tokens_per_sec: -10,
    loaded_items: Number.NaN,
    total_items: 0,
    step_durations: { '1': -2, '2': Number.NaN },
    live_scores: { iaa: 80, overall: Number.NaN },
    model_cache_hit: null,
  });
  assert.equal(badVm.etaLabel, null);
  assert.equal(badVm.steps[0].durationLabel, null);
  assert.equal(badVm.steps[0].collapsedBadge, null);
  assert.equal(badVm.steps[1].durationLabel, null);
  assert.equal(badVm.steps[1].collapsedBadge, '완료');
  assert.equal(badVm.steps[2].tokenBudgetLabel, null);
  assert.deepEqual(
    badVm.liveScoreChips.map((c) => c.key),
    ['iaa']
  );
  const badJson = JSON.stringify(badVm);
  assert.equal(badJson.includes('NaN'), false);
  assert.equal(badJson.includes('Infinity'), false);
  assert.equal(badJson.includes('undefined'), false);
});
