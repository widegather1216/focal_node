import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  extractCritiqueLiveScoreChips,
  formatCritiqueElapsedTime,
  formatCritiquePhaseMetric,
  formatCritiqueTelemetryLine,
  formatCritiqueToastTelemetrySummary,
  resolveCritiqueToastViewState,
} from '../../src/utils/critiqueStatusHelpers.ts';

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

const { DEFAULT_CRITIQUE_POLL_INTERVAL_MS } = await import(
  '../../src/hooks/useCritiqueStatusPolling.ts'
);
const { CritiqueProgressWidget } = await import(
  '../../src/components/critique/CritiqueProgressWidget.tsx'
);

test('TC-CRT-29.1: useCritiqueStatusPolling uses 400ms default interval while preserving timer, inFlight, visibility, and terminal guards', () => {
  assert.equal(DEFAULT_CRITIQUE_POLL_INTERVAL_MS, 400);

  const pollingSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useCritiqueStatusPolling.ts'),
    'utf8',
  );
  assert.equal(pollingSource.includes('options?.intervalMs ?? DEFAULT_CRITIQUE_POLL_INTERVAL_MS'), true);
  assert.equal(pollingSource.includes('clearScheduledTimer'), true);
  assert.equal(pollingSource.includes('inFlight'), true);
  assert.equal(pollingSource.includes("document.visibilityState === 'hidden'"), true);
  assert.equal(pollingSource.includes('isTerminalCritiqueStatus'), true);

  const toastSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/GlobalCritiqueToast.tsx'),
    'utf8',
  );
  assert.equal(toastSource.includes('data-testid="toast-telemetry-summary"'), true);
  assert.equal(toastSource.includes("toastView.phase === 'processing' && toastView.telemetrySummary"), true);
});

test('TC-CRT-29.2: telemetry formatters handle all 6 sub_phases, finite-number guards, live_scores chips, and toast priority', () => {
  assert.equal(formatCritiqueElapsedTime(0), '00:00');
  assert.equal(formatCritiqueElapsedTime(125.9), '02:05');
  assert.equal(formatCritiqueElapsedTime(-1), null);
  assert.equal(formatCritiqueElapsedTime(Number.NaN), null);
  assert.equal(formatCritiqueElapsedTime(Number.POSITIVE_INFINITY), null);
  assert.equal(formatCritiqueElapsedTime(null), null);

  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 1,
      total_steps: 4,
      message: '적재 중',
      progress: 8,
      status: 'processing',
      sub_phase: 'loading_model',
      loaded_items: 42,
      total_items: 120,
    }),
    '42/120 텐서',
  );
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 1,
      total_steps: 4,
      message: '인코딩',
      progress: 16,
      status: 'processing',
      sub_phase: 'vision_encode',
    }),
    '비전 인코딩',
  );
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 1,
      total_steps: 4,
      message: '채점 중',
      progress: 24,
      status: 'processing',
      sub_phase: 'scoring',
      loaded_items: 2,
      total_items: 3,
    }),
    '2/3 항목',
  );
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 2,
      total_steps: 4,
      message: '프리필',
      progress: 32,
      status: 'processing',
      sub_phase: 'prefill',
      prompt_tokens: 512,
      prompt_tps: 148.24,
    }),
    'Prefill 512 tok (148.2 tok/s)',
  );
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 3,
      total_steps: 4,
      message: '생성 중',
      progress: 70,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 340,
      tokens_per_sec: 42.67,
    }),
    '340 tok · 42.7 tok/s',
  );
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 4,
      total_steps: 4,
      message: '저장 중',
      progress: 98,
      status: 'processing',
      sub_phase: 'saving',
    }),
    '결과 저장',
  );

  // NaN / negative guards prevent leaking broken strings
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 3,
      total_steps: 4,
      message: '오염 값',
      progress: 60,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: Number.NaN,
      tokens_per_sec: -5,
    }),
    null,
  );
  assert.equal(
    formatCritiquePhaseMetric({
      photo_id: 'p1',
      step: 1,
      total_steps: 4,
      message: '음수 텐서',
      progress: 5,
      status: 'processing',
      sub_phase: 'loading_model',
      loaded_items: -1,
      total_items: 0,
    }),
    null,
  );

  assert.equal(
    formatCritiqueTelemetryLine({
      photo_id: 'p1',
      step: 3,
      total_steps: 4,
      message: '작성 중',
      progress: 74,
      status: 'processing',
      sub_phase: 'generating',
      model_name: 'Gemma 4 12B',
      generated_tokens: 210,
      tokens_per_sec: 38.5,
      elapsed_sec: 19,
    }),
    'Gemma 4 12B · 210 tok · 38.5 tok/s · 00:19',
  );

  assert.equal(
    formatCritiqueToastTelemetrySummary({
      photo_id: 'p1',
      step: 3,
      total_steps: 4,
      message: '작성 중',
      progress: 74,
      status: 'processing',
      sub_phase: 'generating',
      generated_tokens: 210,
      tokens_per_sec: 38.5,
      elapsed_sec: 19,
    }),
    '38.5 tok/s · 00:19',
  );
  assert.equal(
    formatCritiqueToastTelemetrySummary({
      photo_id: 'p1',
      step: 1,
      total_steps: 4,
      message: 'VR 채점',
      progress: 24,
      status: 'processing',
      sub_phase: 'scoring',
      loaded_items: 2,
      total_items: 3,
      elapsed_sec: 8,
    }),
    'VR 2/3 · 00:08',
  );

  assert.deepEqual(
    extractCritiqueLiveScoreChips({
      photo_id: 'p1',
      step: 2,
      total_steps: 4,
      message: '지각 앵커',
      progress: 35,
      status: 'processing',
      live_scores: { iaa: 84, iqa: 78.46, ista: Number.NaN, overall: 82 },
    }),
    [
      { key: 'iaa', label: 'IAA', score: 84, formatted: '84' },
      { key: 'iqa', label: 'IQA', score: 78.46, formatted: '78.5' },
    ],
  );

  const errorViewWithTelemetry = resolveCritiqueToastViewState({
    photo_id: 'p1',
    step: 3,
    total_steps: 4,
    message: '실패',
    progress: 100,
    status: 'error',
    tokens_per_sec: 41.2,
    elapsed_sec: 12,
  });
  assert.equal(errorViewWithTelemetry.phase, 'error');
  assert.equal('telemetrySummary' in errorViewWithTelemetry, false);

  const processingViewWithTelemetry = resolveCritiqueToastViewState({
    photo_id: 'p1',
    step: 3,
    total_steps: 4,
    message: '작성 중',
    progress: 62,
    status: 'processing',
    sub_phase: 'generating',
    generated_tokens: 180,
    tokens_per_sec: 41.2,
    elapsed_sec: 12,
  });
  assert.equal(processingViewWithTelemetry.telemetrySummary, '41.2 tok/s · 00:12');
});

test('TC-CRT-29.3: CritiqueProgressWidget SSR renders loading_model, prefill, generating telemetry and live VR score chips', () => {
  const loadingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      photoId: 'photo-1',
      status: {
        photo_id: 'photo-1',
        step: 1,
        total_steps: 4,
        message: 'UniPercept 14B 가중치 적재 중',
        progress: 9,
        status: 'processing',
        sub_phase: 'loading_model',
        model_name: 'UniPercept 14B',
        loaded_items: 25,
        total_items: 100,
        elapsed_sec: 4,
      },
    }),
  );
  assert.equal(loadingHtml.includes('data-testid="critique-telemetry-row"'), true);
  assert.equal(loadingHtml.includes('UniPercept 14B · 25/100 텐서 · 00:04'), true);
  assert.equal(loadingHtml.includes('data-testid="critique-live-scores"'), false);

  const prefillHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      photoId: 'photo-1',
      status: {
        photo_id: 'photo-1',
        step: 2,
        total_steps: 4,
        message: '지각 앵커 프롬프트 분석 중',
        progress: 31,
        status: 'processing',
        sub_phase: 'prefill',
        model_name: 'UniPercept 14B',
        prompt_tokens: 640,
        elapsed_sec: 11,
      },
    }),
  );
  assert.equal(prefillHtml.includes('UniPercept 14B · Prefill 640 tok · 00:11'), true);

  const generatingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      photoId: 'photo-1',
      status: {
        photo_id: 'photo-1',
        step: 3,
        total_steps: 4,
        message: '[2/3] 구도 및 화질 결함·왜곡 분석 작성 중',
        progress: 76,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        generated_tokens: 520,
        tokens_per_sec: 44.3,
        elapsed_sec: 27,
        live_scores: { iaa: 86, iqa: 79.4, ista: 81.2, overall: 84 },
      },
    }),
  );
  assert.equal(generatingHtml.includes('Gemma 4 12B · 520 tok · 44.3 tok/s · 00:27'), true);
  assert.equal(generatingHtml.includes('data-testid="critique-live-scores"'), true);
  assert.equal(generatingHtml.includes('IAA'), true);
  assert.equal(generatingHtml.includes('86'), true);
  assert.equal(generatingHtml.includes('IQA'), true);
  assert.equal(generatingHtml.includes('79.4'), true);
  assert.equal(generatingHtml.includes('ISTA'), true);
  assert.equal(generatingHtml.includes('81.2'), true);
});

test('TC-CRT-30: legacy payloads, null status, and standalone gemma4 fallback render cleanly without NaN or undefined', () => {
  const nullHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      photoId: 'photo-legacy',
      status: null,
    }),
  );
  assert.equal(nullHtml.includes('AI 모델 추론 진행 중'), true);
  assert.equal(nullHtml.includes('data-testid="critique-telemetry-row"'), false);
  assert.equal(nullHtml.includes('data-testid="critique-live-scores"'), false);
  assert.equal(nullHtml.includes('NaN'), false);
  assert.equal(nullHtml.includes('undefined'), false);

  const legacyStatus = {
    photo_id: 'photo-legacy',
    step: 2,
    total_steps: 4,
    message: '지각 앵커 추출 중',
    progress: 40,
    status: 'processing',
  };
  const legacyHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      photoId: 'photo-legacy',
      status: legacyStatus,
    }),
  );
  assert.equal(legacyHtml.includes('AI 모델 추론 진행 중'), true);
  assert.equal(legacyHtml.includes('(40%)'), true);
  assert.equal(legacyHtml.includes('data-testid="critique-telemetry-row"'), false);
  assert.equal(legacyHtml.includes('data-testid="critique-live-scores"'), false);

  const legacyToastView = resolveCritiqueToastViewState(legacyStatus);
  assert.equal(legacyToastView.phase, 'processing');
  assert.equal('telemetrySummary' in legacyToastView, false);

  const gemmaStandaloneHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      photoId: 'photo-gemma',
      status: {
        photo_id: 'photo-gemma',
        step: 3,
        total_steps: 4,
        message: '[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중',
        progress: 64,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        generated_tokens: 185,
        tokens_per_sec: 46.1,
        elapsed_sec: 7,
        live_scores: null,
      },
    }),
  );
  assert.equal(gemmaStandaloneHtml.includes('Gemma 4 12B · 185 tok · 46.1 tok/s · 00:07'), true);
  assert.equal(gemmaStandaloneHtml.includes('data-testid="critique-live-scores"'), false);
  assert.equal(gemmaStandaloneHtml.includes('NaN'), false);
  assert.equal(gemmaStandaloneHtml.includes('undefined'), false);
});

test('TC-CRT-31.1: executeCritiqueRequest assigns distinct runKey per run and scopes isCritiquePostPending strictly to HTTP POST lifetime', async () => {
  const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');
  assert.equal(typeof helpers.isCritiquePostPending, 'function');

  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const jobHistory = [];
  let pendingDuringRecovery = null;

  const makeDeps = (requestImpl, recoverImpl) => ({
    photoId: 'photo-reanalyze',
    fileName: 'sample.arw',
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-reanalyze',
    requestCritique: requestImpl,
    recoverCritique: recoverImpl,
    recoverInterruptedCritique: async (recoveryDeps, err) => {
      pendingDuringRecovery = helpers.isCritiquePostPending('photo-reanalyze');
      await recoveryDeps.recoverCritique(recoveryDeps.photoId, recoveryDeps.signal);
      if (err) recoveryDeps.onRecoveryFailed();
    },
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: (job) => {
      if (job) jobHistory.push(job);
    },
    getActiveCritiqueJobPhotoId: () => 'photo-reanalyze',
    onSetActiveCritiqueText: () => {},
    onSetError: () => {},
    onClearError: () => {},
    invalidateCritiqueQueries: () => {},
  });

  // Run 1: completes normally
  let resolvePost1;
  const post1 = new Promise((res) => {
    resolvePost1 = res;
  });
  const req1 = helpers.executeCritiqueRequest(
    makeDeps(
      () => post1,
      async () => ({ status: 'aborted', critique: null }),
    ),
  );
  assert.equal(helpers.isCritiquePostPending('photo-reanalyze'), true);
  resolvePost1({ status: 'completed', critique: 'Run 1 critique' });
  await req1;
  assert.equal(helpers.isCritiquePostPending('photo-reanalyze'), false);

  // Run 2 within 3.5s cleanup window -> must receive a strictly new runKey; during catch recovery, postPending must be false
  const req2 = helpers.executeCritiqueRequest(
    makeDeps(
      async () => {
        assert.equal(helpers.isCritiquePostPending('photo-reanalyze'), true);
        throw new Error('Network dropped');
      },
      async () => ({ status: 'timeout', critique: null }),
    ),
  );
  await req2;
  assert.equal(pendingDuringRecovery, false);
  assert.equal(helpers.isCritiquePostPending('photo-reanalyze'), false);
  assert.equal(jobHistory.length, 2);
  assert.equal(typeof jobHistory[0].runKey, 'number');
  assert.equal(typeof jobHistory[1].runKey, 'number');
  assert.notEqual(jobHistory[0].runKey, jobHistory[1].runKey);

  helpers.clearAllPhotoJobCleanupTimers(timersByPhoto);
});

test('TC-CRT-31.2: createCritiqueStatusPoller ignores pre-POST stale terminals, enforces Window A causal barrier, and wires UI guards', async () => {
  const pollingMod = await import('../../src/hooks/useCritiqueStatusPolling.ts');
  assert.equal(typeof pollingMod.createCritiqueStatusPoller, 'function');

  // Case 1: Pre-POST stale completed -> processing -> real completed
  const statusesSeen = [];
  const terminalSeen = [];
  let inFlightPost = true;
  const responsesCase1 = [
    { photo_id: 'p1', step: 4, total_steps: 4, message: '비평 완료', progress: 100, status: 'completed', critique: 'OLD' },
    { photo_id: 'p1', step: 1, total_steps: 4, message: '점수 산출 중', progress: 5, status: 'processing' },
    { photo_id: 'p1', step: 4, total_steps: 4, message: '비평 완료', progress: 100, status: 'completed', critique: 'NEW' },
  ];
  let idx1 = 0;

  await new Promise((resolve) => {
    const poller = pollingMod.createCritiqueStatusPoller({
      photoId: 'p1',
      intervalMs: 5,
      fetchStatus: async () => responsesCase1[idx1++] ?? responsesCase1[responsesCase1.length - 1],
      isRequestInFlight: () => inFlightPost,
      onStatus: (nextStatus) => {
        statusesSeen.push(nextStatus);
        // After Poll #1 is deferred, status must still be null so toast close button stays '비평 중단'
        assert.equal(resolveCritiqueToastViewState(nextStatus).isTerminal, nextStatus.status === 'completed');
      },
      onTerminal: (term) => {
        terminalSeen.push(term);
        poller.stop();
        resolve();
      },
    });
    poller.start();
  });

  assert.equal(statusesSeen.length, 2);
  assert.equal(statusesSeen[0].status, 'processing');
  assert.equal(statusesSeen[1].critique, 'NEW');
  assert.equal(terminalSeen.length, 1);
  assert.equal(terminalSeen[0].critique, 'NEW');

  // Case 2 (Window A causal barrier): Poll #1 dispatched while POST in flight, POST fails before Poll #1 resolves with stale completed
  let resolvePoll1;
  let pollCallCount = 0;
  let inFlightCase2 = true;
  const case2Statuses = [];
  const case2Terminals = [];

  const poller2 = pollingMod.createCritiqueStatusPoller({
    photoId: 'p2',
    intervalMs: 50,
    fetchStatus: async () => {
      pollCallCount += 1;
      if (pollCallCount === 1) {
        return new Promise((res) => {
          resolvePoll1 = res;
        });
      }
      return { photo_id: 'p2', step: 0, total_steps: 4, message: '오류 발생: 500', progress: 0, status: 'error' };
    },
    isRequestInFlight: () => inFlightCase2,
    onStatus: (nextStatus) => case2Statuses.push(nextStatus),
    onTerminal: (term) => case2Terminals.push(term),
  });

  const doneCase2 = new Promise((resolve) => {
    const origCheck = setInterval(() => {
      if (case2Terminals.length > 0) {
        clearInterval(origCheck);
        resolve();
      }
    }, 5);
  });

  poller2.start();
  await new Promise((r) => setTimeout(r, 10));
  // POST settles (fails) BEFORE delayed Poll #1 resolves
  inFlightCase2 = false;
  poller2.notifyRequestSettled();
  // Delayed Poll #1 resolves with stale Run 0 'completed' -> must be discarded!
  resolvePoll1({ photo_id: 'p2', step: 4, total_steps: 4, message: '비평 완료', progress: 100, status: 'completed', critique: 'STALE' });
  await doneCase2;
  poller2.stop();

  assert.equal(pollCallCount, 2);
  assert.equal(case2Statuses.length, 1);
  assert.equal(case2Statuses[0].status, 'error');
  assert.equal(case2Terminals[0].status, 'error');

  // Case 3: Component wiring checks for runKey, isCritiquePostPending, and render-time key scoping
  const toastSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/GlobalCritiqueToast.tsx'),
    'utf8',
  );
  const viewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/detail/PhotoCritiqueView.tsx'),
    'utf8',
  );
  const pollingSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useCritiqueStatusPolling.ts'),
    'utf8',
  );
  assert.equal(toastSource.includes('runKey: activeJobRunKey'), true);
  assert.equal(toastSource.includes('isRequestInFlight'), true);
  assert.equal(viewSource.includes('isRequestInFlight'), true);
  assert.equal(pollingSource.includes('createCritiqueStatusPoller'), true);
  assert.equal(pollingSource.includes('statusEntry?.key === activeKey'), true);
});
