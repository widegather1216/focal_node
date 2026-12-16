import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { api, configureApiPortProvider } from '../../src/services/api.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import {
  formatCritiqueElapsedTime,
  formatCritiqueToastTelemetrySummary,
  resolveCritiqueToastViewState,
} from '../../src/utils/critiqueStatusHelpers.ts';
import { extractCritiqueLiveScoreChips } from '../../src/utils/critiqueTimelineHelpers.ts';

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

let customRafHandler = null;
let customCancelRafHandler = null;
const pendingIdleRafs = [];
const defaultTestRaf = (cb) => {
  pendingIdleRafs.push(cb);
  return pendingIdleRafs.length;
};
const defaultTestCancelRaf = () => {};
const adoptPendingIdleRafs = () => {
  if (!customRafHandler || pendingIdleRafs.length === 0) return;
  const pending = pendingIdleRafs.splice(0, pendingIdleRafs.length);
  for (const cb of pending) {
    customRafHandler(cb);
  }
};
globalThis.requestAnimationFrame = (cb) =>
  customRafHandler ? customRafHandler(cb) : defaultTestRaf(cb);
globalThis.cancelAnimationFrame = (id) =>
  customCancelRafHandler ? customCancelRafHandler(id) : defaultTestCancelRaf(id);

const { MotionGlobalConfig, frameData } = await import('framer-motion');

const { DEFAULT_CRITIQUE_POLL_INTERVAL_MS, useCritiqueStatusPolling } = await import(
  '../../src/hooks/useCritiqueStatusPolling.ts'
);
const { CritiqueProgressWidget } = await import(
  '../../src/components/critique/CritiqueProgressWidget.tsx'
);
const { PhotoCritiqueView } = await import(
  '../../src/components/detail/PhotoCritiqueView.tsx'
);
const { GlobalCritiqueToast } = await import(
  '../../src/components/critique/GlobalCritiqueToast.tsx'
);
const { CritiqueView } = await import(
  '../../src/components/CritiqueView.tsx'
);
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

test('TC-CRT-29.1: useCritiqueStatusPolling uses 400ms default interval, preserves timer/inFlight/visibility/terminal guards, and GlobalCritiqueToast renders telemetry summary', async (t) => {
  assert.equal(DEFAULT_CRITIQUE_POLL_INTERVAL_MS, 400);

  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const initialStoreState = useAppStore.getState();

  globalThis.requestAnimationFrame = (cb) => origSetTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => origClearTimeout(id);

  const scheduledTimeouts = [];
  let nextTimeoutId = 1;
  globalThis.setTimeout = (fn, delay = 0, ...args) => {
    if (delay < 100) {
      return origSetTimeout(fn, delay, ...args);
    }
    const id = nextTimeoutId++;
    scheduledTimeouts.push({ id, fn, delay, cleared: false });
    return { __mockTimerId: id };
  };
  globalThis.clearTimeout = (handle) => {
    if (handle && typeof handle === 'object' && '__mockTimerId' in handle) {
      const entry = scheduledTimeouts.find((item) => item.id === handle.__mockTimerId);
      if (entry) entry.cleared = true;
      return;
    }
    origClearTimeout(handle);
  };

  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    helpers.clearAllPhotoJobCleanupTimers(helpers.activeCritiqueCleanupTimers);
    api.getCritiqueStatus = origGetCritiqueStatus;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    useAppStore.setState({
      activeCritiqueJob: initialStoreState.activeCritiqueJob,
      selectedPhotoId: initialStoreState.selectedPhotoId,
      generatingCritiquePhotoIds: initialStoreState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  });

  let pollCallCount = 0;
  let resolvePendingPoll = null;
  let nextPollResponse = {
    photo_id: 'photo-29',
    step: 1,
    total_steps: 4,
    message: '점수 산출 중',
    progress: 15,
    status: 'processing',
  };

  api.getCritiqueStatus = async () => {
    pollCallCount += 1;
    if (pollCallCount === 2) {
      return new Promise((resolve) => {
        resolvePendingPoll = resolve;
      });
    }
    return nextPollResponse;
  };

  function PollingProbe({ photoId, enabled }) {
    useCritiqueStatusPolling(photoId, enabled);
    return null;
  }

  // 1. Default interval (no options) schedules 400ms timer after poll #1
  await React.act(async () => {
    root.render(React.createElement(PollingProbe, { photoId: 'photo-29', enabled: true }));
  });
  assert.equal(pollCallCount, 1);
  assert.equal(scheduledTimeouts.length, 1);
  assert.equal(scheduledTimeouts[0].delay, 400);

  // 2. While poll #2 is inFlight, wake-up focus event must NOT fire duplicate concurrent poll
  await React.act(async () => {
    scheduledTimeouts[0].fn();
    await Promise.resolve();
  });
  assert.equal(pollCallCount, 2);
  await React.act(async () => {
    domEnv.dispatchWindowEvent('focus');
    await Promise.resolve();
  });
  assert.equal(pollCallCount, 2);

  // Complete poll #2 -> schedules another 400ms timer
  await React.act(async () => {
    resolvePendingPoll(nextPollResponse);
    await Promise.resolve();
  });
  assert.equal(scheduledTimeouts.length, 2);
  assert.equal(scheduledTimeouts[1].delay, 400);

  // 3. Hidden document ignores visibilitychange/focus; visible document wakes & fetches
  domEnv.document.visibilityState = 'hidden';
  await React.act(async () => {
    domEnv.dispatchDocumentEvent('visibilitychange');
    domEnv.dispatchWindowEvent('focus');
    await Promise.resolve();
  });
  assert.equal(pollCallCount, 2);

  // 4. Visible wake-up receiving terminal status clears timer and stops further polling
  domEnv.document.visibilityState = 'visible';
  nextPollResponse = {
    photo_id: 'photo-29',
    step: 4,
    total_steps: 4,
    message: '비평 완료',
    progress: 100,
    status: 'completed',
  };
  const timeoutCountBeforeTerminal = scheduledTimeouts.length;
  await React.act(async () => {
    domEnv.dispatchDocumentEvent('visibilitychange');
    await Promise.resolve();
  });
  assert.equal(pollCallCount, 3);
  assert.equal(scheduledTimeouts[1].cleared, true);
  assert.equal(scheduledTimeouts.length, timeoutCountBeforeTerminal);

  // 5. GlobalCritiqueToast renders toast-telemetry-summary during processing and hides it on error
  globalThis.setTimeout = origSetTimeout;
  globalThis.clearTimeout = origClearTimeout;

  api.getCritiqueStatus = async (photoId) => ({
    photo_id: photoId,
    step: 3,
    total_steps: 4,
    message: '심층 비평 작성 중',
    progress: 70,
    status: 'processing',
    sub_phase: 'generating',
    generated_tokens: 190,
    tokens_per_sec: 42.5,
    elapsed_sec: 9,
  });
  await React.act(async () => {
    useAppStore.setState({
      selectedPhotoId: null,
      activeCritiqueJob: { photoId: 'photo-toast-29', fileName: 'toast29.jpg', runKey: 1 },
      generatingCritiquePhotoIds: new Set(['photo-toast-29']),
    });
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(GlobalCritiqueToast)),
    );
    await Promise.resolve();
  });
  const summaryNode = domEnv.findByTestId('toast-telemetry-summary');
  assert.ok(summaryNode);
  assert.equal(domEnv.collectText(summaryNode), '42.5 tok/s · 00:09');

  api.getCritiqueStatus = async (photoId) => ({
    photo_id: photoId,
    step: 3,
    total_steps: 4,
    message: '오류 발생: GPU fault',
    progress: 0,
    status: 'error',
    tokens_per_sec: 42.5,
    elapsed_sec: 9,
  });
  await React.act(async () => {
    useAppStore.setState({
      selectedPhotoId: null,
      activeCritiqueJob: { photoId: 'photo-toast-29-err', fileName: 'toast29err.jpg', runKey: 2 },
      generatingCritiquePhotoIds: new Set(),
    });
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(GlobalCritiqueToast, { key: 'err-toast' }),
      ),
    );
    await Promise.resolve();
  });
  assert.equal(domEnv.findByTestId('toast-telemetry-summary'), null);
});

test('TC-CRT-29.2: telemetry formatters handle finite-number guards, live_scores chips, and toast priority', () => {
  assert.equal(formatCritiqueElapsedTime(0), '00:00');
  assert.equal(formatCritiqueElapsedTime(125.9), '02:05');
  assert.equal(formatCritiqueElapsedTime(-1), null);
  assert.equal(formatCritiqueElapsedTime(Number.NaN), null);
  assert.equal(formatCritiqueElapsedTime(Number.POSITIVE_INFINITY), null);
  assert.equal(formatCritiqueElapsedTime(null), null);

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
      { key: 'iaa', label: 'IAA', score: 84, formatted: '84', variant: 'neutral' },
      { key: 'iqa', label: 'IQA', score: 78.46, formatted: '78.5', variant: 'neutral' },
      { key: 'overall', label: '종합', score: 82, formatted: '82', variant: 'accent' },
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
      status: {
        photo_id: 'photo-1',
        step: 1,
        total_steps: 3,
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
  assert.equal(loadingHtml.includes('AI 비평 분석 중'), true);
  assert.equal(loadingHtml.includes('data-testid="critique-step-1"'), true);
  assert.equal(loadingHtml.includes('data-step-state="active"'), true);
  assert.equal(loadingHtml.includes('25/100 텐서'), true);
  assert.equal(loadingHtml.includes('가중치 적재'), true);
  assert.equal(loadingHtml.includes('00:04'), true);
  assert.equal(loadingHtml.includes('data-testid="critique-live-scores"'), false);

  const prefillHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-1',
        step: 2,
        total_steps: 3,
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
  assert.equal(prefillHtml.includes('프롬프트 분석 (Prefill 640 tok)'), true);
  assert.equal(prefillHtml.includes('00:11'), true);

  const generatingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-1',
        step: 3,
        total_steps: 3,
        message: '[2/3] 구도 및 화질 결함·왜곡 분석 작성 중',
        progress: 76,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        generated_tokens: 520,
        tokens_per_sec: 44.3,
        elapsed_sec: 27,
        active_section: 2,
        live_scores: { iaa: 86, iqa: 79.4, ista: 81.2, overall: 84 },
      },
    }),
  );
  assert.equal(generatingHtml.includes('44.3 tok/s'), true);
  assert.equal(generatingHtml.includes('00:27'), true);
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
      status: null,
    }),
  );
  assert.equal(nullHtml.includes('AI 모델 추론 진행 중'), true);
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
      status: legacyStatus,
    }),
  );
  assert.equal(legacyHtml.includes('영문 지각 앵커 추출 중'), true);
  assert.equal(legacyHtml.includes('data-testid="critique-progress-percent"'), true);
  assert.equal(legacyHtml.includes('>40%</span>'), true);
  assert.equal(legacyHtml.includes('data-testid="critique-live-scores"'), false);

  const legacyToastView = resolveCritiqueToastViewState(legacyStatus);
  assert.equal(legacyToastView.phase, 'processing');
  assert.equal('telemetrySummary' in legacyToastView, false);

  const gemmaStandaloneHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-gemma',
        step: 3,
        total_steps: 3,
        message: '[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중',
        progress: 64,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        generated_tokens: 185,
        tokens_per_sec: 46.1,
        elapsed_sec: 7,
        skipped_steps: [1, 2],
        live_scores: null,
      },
    }),
  );
  assert.equal(gemmaStandaloneHtml.includes('46.1 tok/s'), true);
  assert.equal(gemmaStandaloneHtml.includes('00:07'), true);
  assert.equal(gemmaStandaloneHtml.includes('생략'), true);
  assert.equal(gemmaStandaloneHtml.includes('data-testid="critique-live-scores"'), false);
  assert.equal(gemmaStandaloneHtml.includes('NaN'), false);
  assert.equal(gemmaStandaloneHtml.includes('undefined'), false);

  for (const [rawProgress, expectedLabel] of [
    [Number.NaN, '5%'],
    [Number.POSITIVE_INFINITY, '5%'],
    [-10, '0%'],
    [42.6, '43%'],
    [42.4, '42%'],
    [150, '100%'],
  ]) {
    const boundedHtml = renderToStaticMarkup(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: 'photo-bounds',
          step: 2,
          total_steps: 4,
          message: '경계값 테스트',
          progress: rawProgress,
          status: 'processing',
        },
      }),
    );
    assert.equal(boundedHtml.includes('data-testid="critique-progress-percent"'), true);
    assert.equal(boundedHtml.includes(`>${expectedLabel}</span>`), true);
    assert.equal(boundedHtml.includes('NaN'), false);
    assert.equal(boundedHtml.includes('Infinity'), false);
  }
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

  // Case 3: Mounted PhotoCritiqueView + GlobalCritiqueToast enforce runKey, isCritiquePostPending, and activeKey scoping
  const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const initialStoreState = useAppStore.getState();
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });

  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  let resolvePost = null;
  let reqPromise = null;
  let currentStatusPayload = {
    photo_id: 'photo-wiring',
    step: 4,
    total_steps: 4,
    message: '이전 비평 완료',
    progress: 100,
    status: 'completed',
    critique: 'STALE',
  };

  try {
    api.getCritiqueStatus = async (photoId) => ({ ...currentStatusPayload, photo_id: photoId });

    const generatingIds = new Set();
    let activeJob = null;
    reqPromise = helpers.executeCritiqueRequest({
      photoId: 'photo-wiring',
      fileName: 'wiring.jpg',
      controllersByPhoto,
      timersByPhoto,
      isGenerating: (id) => generatingIds.has(id),
      isMounted: () => true,
      getSelectedPhotoId: () => useAppStore.getState().selectedPhotoId,
      requestCritique: () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        }),
      recoverCritique: async () => ({ status: 'aborted', critique: null }),
      recoverInterruptedCritique: async () => {},
      addGeneratingPhotoId: (id) => {
        generatingIds.add(id);
        useAppStore.setState({ generatingCritiquePhotoIds: new Set(generatingIds) });
      },
      removeGeneratingPhotoId: (id) => {
        generatingIds.delete(id);
        useAppStore.setState({ generatingCritiquePhotoIds: new Set(generatingIds) });
      },
      setActiveCritiqueJob: (job) => {
        activeJob = job;
        useAppStore.setState({ activeCritiqueJob: job });
      },
      getActiveCritiqueJob: () => activeJob,
      getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
      onSetActiveCritiqueText: () => {},
      onSetError: () => {},
      onClearError: () => {},
      invalidateCritiqueQueries: () => {},
    });

    useAppStore.setState({ selectedPhotoId: 'photo-wiring' });
    await React.act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(PhotoCritiqueView, {
            photoId: 'photo-wiring',
            critique: null,
            loadingCritique: true,
            onRequestCritique: () => {},
          }),
          React.createElement(GlobalCritiqueToast),
        ),
      );
    });

    // While POST is pending, stale 'completed' MUST be ignored -> widget shows fallback '5%'
    const textDuringStale = domEnv.collectText();
    assert.equal(textDuringStale.includes('이전 비평 완료'), false);
    assert.equal(textDuringStale.includes('5%'), true);

    // Close detail panel while POST is still pending -> GlobalCritiqueToast stays in processing ('비평 중단')
    await React.act(async () => {
      useAppStore.setState({ selectedPhotoId: null });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(GlobalCritiqueToast),
        ),
      );
    });
    assert.equal(domEnv.collectText().includes('비평 생성 완료'), false);
    assert.ok(domEnv.findByAttribute('title', '비평 중단'));

    // Switching to another photo with pending poll must NOT flash previous photo's status
    currentStatusPayload = {
      photo_id: 'photo-wiring',
      step: 2,
      total_steps: 3,
      message: '실측 진행 중',
      progress: 44,
      status: 'processing',
      sub_phase: 'generating',
      model_name: 'UniPercept 14B',
      tokens_per_sec: 19.2,
    };
    await React.act(async () => {
      useAppStore.setState({ selectedPhotoId: 'photo-wiring' });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(PhotoCritiqueView, {
            photoId: 'photo-wiring',
            critique: null,
            loadingCritique: true,
            onRequestCritique: () => {},
          }),
        ),
      );
    });
    assert.equal(domEnv.collectText().includes('44%'), true);
    assert.equal(domEnv.collectText().includes('19.2 tok/s'), true);

    api.getCritiqueStatus = () => new Promise(() => {});
    await React.act(async () => {
      useAppStore.setState({ selectedPhotoId: 'photo-other' });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(PhotoCritiqueView, {
            photoId: 'photo-other',
            critique: null,
            loadingCritique: true,
            onRequestCritique: () => {},
          }),
        ),
      );
    });
    assert.equal(domEnv.collectText().includes('44%'), false);
    assert.equal(domEnv.collectText().includes('19.2 tok/s'), false);
    assert.equal(domEnv.collectText().includes('5%'), true);
  } finally {
    await React.act(async () => {
      resolvePost?.({ status: 'completed', critique: 'DONE' });
      await reqPromise;
      root.unmount();
    });
    queryClient.clear();
    api.getCritiqueStatus = origGetCritiqueStatus;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    helpers.clearAllPhotoJobCleanupTimers(timersByPhoto);
    useAppStore.setState({
      activeCritiqueJob: initialStoreState.activeCritiqueJob,
      selectedPhotoId: initialStoreState.selectedPhotoId,
      generatingCritiquePhotoIds: initialStoreState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  }
});

function createMinimalReactDomEnv() {
  const prevActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevHtmlEl = globalThis.HTMLElement;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const noop = () => {};
  const winListeners = new Map();
  const docListeners = new Map();
  const addListener = (store, type, fn) => {
    if (!store.has(type)) store.set(type, new Set());
    store.get(type).add(fn);
  };
  const removeListener = (store, type, fn) => {
    store.get(type)?.delete(fn);
  };
  const dispatchFrom = (store, type) => {
    for (const fn of store.get(type) ?? []) fn({ type });
  };
  class FakeIFrame {}
  class FakeHTMLElement {}
  const fakeGetComputedStyle = () => ({ getPropertyValue: () => '' });
  const fakeWindow = {
    addEventListener: (type, fn) => addListener(winListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(winListeners, type, fn),
    HTMLIFrameElement: FakeIFrame,
    getComputedStyle: fakeGetComputedStyle,
  };
  let fakeDocument;
  const makeNode = (tag) => {
    const attributes = new Map();
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      style: {},
      attributes,
      children: [],
      childNodes: [],
      parentNode: null,
      ownerDocument: null,
      offsetWidth: 200,
      offsetHeight: 80,
      getBoundingClientRect: () => ({
        top: 0,
        left: 0,
        right: 200,
        bottom: 80,
        width: 200,
        height: 80,
        x: 0,
        y: 0,
      }),
      focus: noop,
      blur: noop,
      appendChild(child) {
        if (child.parentNode && child.parentNode !== node) {
          child.parentNode.removeChild(child);
        }
        child.parentNode = node;
        node.childNodes = node.childNodes.filter((item) => item !== child);
        node.childNodes.push(child);
        if (child.nodeType === 1) {
          node.children = node.children.filter((item) => item !== child);
          node.children.push(child);
        }
        return child;
      },
      removeChild(child) {
        child.parentNode = null;
        node.childNodes = node.childNodes.filter((item) => item !== child);
        node.children = node.children.filter((item) => item !== child);
        return child;
      },
      insertBefore(child, before) {
        if (child.parentNode && child.parentNode !== node) {
          child.parentNode.removeChild(child);
        }
        child.parentNode = node;
        node.childNodes = node.childNodes.filter((item) => item !== child);
        const idx = before ? node.childNodes.indexOf(before) : -1;
        if (idx >= 0) {
          node.childNodes.splice(idx, 0, child);
        } else {
          node.childNodes.push(child);
        }
        if (child.nodeType === 1) {
          node.children = node.children.filter((item) => item !== child);
          node.children.push(child);
        }
        return child;
      },
      addEventListener: noop,
      removeEventListener: noop,
      setAttribute(name, value) {
        attributes.set(name, String(value));
      },
      removeAttribute(name) {
        attributes.delete(name);
      },
      getAttribute(name) {
        return attributes.get(name) ?? null;
      },
    };
    return node;
  };
  fakeDocument = {
    nodeType: 9,
    visibilityState: 'visible',
    defaultView: fakeWindow,
    activeElement: null,
    body: makeNode('BODY'),
    addEventListener: (type, fn) => addListener(docListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(docListeners, type, fn),
    createElement: (tag) => {
      const node = makeNode(tag);
      node.ownerDocument = fakeDocument;
      return node;
    },
    createElementNS: (_ns, tag) => {
      const node = makeNode(tag);
      node.ownerDocument = fakeDocument;
      return node;
    },
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), nodeValue: String(text) }),
    createComment: (text) => ({ nodeType: 8, textContent: String(text) }),
  };
  fakeDocument.body.ownerDocument = fakeDocument;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.document = fakeDocument;
  globalThis.window = fakeWindow;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.getComputedStyle = fakeGetComputedStyle;
  const rootContainer = makeNode('DIV');
  rootContainer.ownerDocument = fakeDocument;
  rootContainer.HTMLIFrameElement = FakeIFrame;
  const collectTextFromNode = (node) => {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue ?? node.textContent ?? '';
    if (!node.childNodes || node.childNodes.length === 0) {
      return typeof node.textContent === 'string' ? node.textContent : '';
    }
    return node.childNodes.map(collectTextFromNode).join('');
  };
  const findFirst = (predicate, node = rootContainer) => {
    if (predicate(node)) return node;
    for (const child of node.children ?? []) {
      const match = findFirst(predicate, child);
      if (match) return match;
    }
    return null;
  };
  const findAll = (predicate, node = rootContainer, acc = []) => {
    if (predicate(node)) acc.push(node);
    for (const child of node.children ?? []) {
      findAll(predicate, child, acc);
    }
    return acc;
  };
  const triggerClick = (node) => {
    const propsKey = Object.keys(node).find((key) => key.startsWith('__reactProps$'));
    const handler = propsKey ? node[propsKey]?.onClick : null;
    if (typeof handler !== 'function') {
      throw new Error(`No React onClick handler found on <${node.tagName}>`);
    }
    return handler({
      stopPropagation() {},
      preventDefault() {},
      currentTarget: node,
      target: node,
    });
  };
  return {
    rootContainer,
    document: fakeDocument,
    collectText: (node = rootContainer) => collectTextFromNode(node),
    findByAttribute: (attr, val) => findFirst((node) => node.getAttribute?.(attr) === val),
    findByTestId: (testId) => findFirst((node) => node.getAttribute?.('data-testid') === testId),
    findAllByTestId: (testId) => findAll((node) => node.getAttribute?.('data-testid') === testId),
    dispatchWindowEvent: (type) => dispatchFrom(winListeners, type),
    dispatchDocumentEvent: (type) => dispatchFrom(docListeners, type),
    triggerClick,
    restore: () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.HTMLElement = prevHtmlEl;
      globalThis.getComputedStyle = prevGetComputedStyle;
    },
  };
}

test('REFACTOR-09.2: useCritiqueStatusPolling clears stale statusEntry when disabled or photoId becomes empty, and PhotoCritiqueView passes activeCritiqueJob.runKey', async (t) => {
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const initialStoreState = useAppStore.getState();
  const root = createRoot(domEnv.rootContainer);

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    api.getCritiqueStatus = origGetCritiqueStatus;
    useAppStore.setState({ activeCritiqueJob: initialStoreState.activeCritiqueJob });
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    domEnv.restore();
  });

  let resolveSecondPoll;
  let pollCall = 0;
  api.getCritiqueStatus = async (photoId) => {
    pollCall += 1;
    if (pollCall === 1) {
      return {
        photo_id: photoId,
        step: 4,
        total_steps: 4,
        message: '비평 완료',
        progress: 100,
        status: 'completed',
        live_scores: { iaa: 91, iqa: 86, ista: 89, overall: 89 },
      };
    }
    return new Promise((resolve) => {
      resolveSecondPoll = resolve;
    });
  };

  let latestStatus = null;
  function PollingProbe({ photoId, enabled, options }) {
    latestStatus = useCritiqueStatusPolling(photoId, enabled, options);
    return null;
  }

  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-reanalyze',
        enabled: true,
        options: { intervalMs: 5000 },
      }),
    );
  });

  assert.equal(latestStatus?.progress, 100);
  assert.equal(latestStatus?.live_scores?.iaa, 91);

  // Disable polling (run 1 finishes), then re-enable (run 2 starts without runKey change)
  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-reanalyze',
        enabled: false,
        options: { intervalMs: 5000 },
      }),
    );
  });
  assert.equal(latestStatus, null);

  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-reanalyze',
        enabled: true,
        options: { intervalMs: 5000 },
      }),
    );
  });

  // Before run 2 poll resolves, stale 100% / live_scores from run 1 MUST NOT flash!
  assert.equal(latestStatus, null);

  resolveSecondPoll?.({
    photo_id: 'photo-reanalyze',
    step: 1,
    total_steps: 4,
    message: '재분석 시작',
    progress: 10,
    status: 'processing',
  });
  await React.act(async () => {
    await Promise.resolve();
  });
  assert.equal(latestStatus?.progress, 10);

  // Verify PhotoCritiqueView scopes activeCritiqueJob.runKey by photoId in live DOM renders
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  try {
    api.getCritiqueStatus = async (photoId) => {
      if (pollCall === 2) {
        pollCall += 1;
        return {
          photo_id: photoId,
          step: 3,
          total_steps: 3,
          message: '1회차 완료',
          progress: 100,
          status: 'completed',
          elapsed_sec: 21,
        };
      }
      return new Promise(() => {});
    };
    pollCall = 2;
    await React.act(async () => {
      useAppStore.setState({
        activeCritiqueJob: { photoId: 'photo-reanalyze-view', fileName: 'a.jpg', runKey: 42 },
      });
      root.render(
        React.createElement(PhotoCritiqueView, {
          photoId: 'photo-reanalyze-view',
          critique: null,
          loadingCritique: true,
          onRequestCritique: () => {},
        }),
      );
      await Promise.resolve();
    });
    assert.equal(domEnv.collectText().includes('100%'), true);
    assert.equal(domEnv.collectText().includes('00:21'), true);

    // An unrelated activeCritiqueJob must NOT leak its runKey onto another photo, and a new runKey
    // on the same photo must clear the previous cached 100% status while run 2 is still pending.
    await React.act(async () => {
      useAppStore.setState({
        activeCritiqueJob: { photoId: 'photo-other-view', fileName: 'other.jpg', runKey: 99 },
      });
      root.render(
        React.createElement(PhotoCritiqueView, {
          photoId: 'photo-reanalyze-view',
          critique: null,
          loadingCritique: true,
          onRequestCritique: () => {},
        }),
      );
      await Promise.resolve();
    });
    assert.equal(domEnv.collectText().includes('100%'), false);
    assert.equal(domEnv.collectText().includes('00:21'), false);

    await React.act(async () => {
      useAppStore.setState({
        activeCritiqueJob: { photoId: 'photo-reanalyze-view', fileName: 'a.jpg', runKey: 43 },
      });
      root.render(
        React.createElement(PhotoCritiqueView, {
          photoId: 'photo-reanalyze-view',
          critique: null,
          loadingCritique: true,
          onRequestCritique: () => {},
        }),
      );
      await Promise.resolve();
    });
    assert.equal(domEnv.collectText().includes('100%'), false);
    assert.equal(domEnv.collectText().includes('00:21'), false);
    assert.equal(domEnv.collectText().includes('5%'), true);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
  }
});

test('REFACTOR-09.3: useCritiqueStatusPolling guards notifyRequestSettled across photoId A->B switch and enables settlement for new photo B', async (t) => {
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const root = createRoot(domEnv.rootContainer);
  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    api.getCritiqueStatus = origGetCritiqueStatus;
    domEnv.restore();
  });

  const pollCountsByPhoto = { 'photo-A': 0, 'photo-B': 0, 'photo-C': 0 };
  api.getCritiqueStatus = async (photoId) => {
    pollCountsByPhoto[photoId] = (pollCountsByPhoto[photoId] ?? 0) + 1;
    if (photoId === 'photo-A') {
      return {
        photo_id: photoId,
        step: 4,
        total_steps: 4,
        message: '구 완료',
        progress: 100,
        status: 'completed',
      };
    }
    if (photoId === 'photo-C' && pollCountsByPhoto[photoId] === 1) {
      return {
        photo_id: photoId,
        step: 0,
        total_steps: 4,
        message: '준비 중...',
        progress: 0,
        status: 'idle',
      };
    }
    return {
      photo_id: photoId,
      step: 1,
      total_steps: 4,
      message: '진행 중',
      progress: 15,
      status: 'processing',
    };
  };

  function PollingProbe({ photoId, enabled, options }) {
    useCritiqueStatusPolling(photoId, enabled, options);
    return null;
  }

  // 1. Photo A in flight -> switch to Photo B with isRequestInFlight=false in the same render
  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-A',
        enabled: true,
        options: { intervalMs: 5000, runKey: 1, isRequestInFlight: true },
      }),
    );
  });
  assert.equal(pollCountsByPhoto['photo-A'], 1);

  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-B',
        enabled: true,
        options: { intervalMs: 5000, runKey: 2, isRequestInFlight: false },
      }),
    );
  });

  assert.equal(pollCountsByPhoto['photo-A'], 1);
  assert.equal(pollCountsByPhoto['photo-B'], 1);

  // 2. Switch Photo B (inFlight=false) -> Photo C (inFlight=true) -> Photo C (inFlight=false)
  // Settlement on Photo C MUST still notify C's poller!
  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-C',
        enabled: true,
        options: { intervalMs: 5000, runKey: 3, isRequestInFlight: true },
      }),
    );
  });
  assert.equal(pollCountsByPhoto['photo-C'], 1);

  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-C',
        enabled: true,
        options: { intervalMs: 5000, runKey: 3, isRequestInFlight: false },
      }),
    );
  });
  assert.equal(pollCountsByPhoto['photo-C'], 2);

  // 3. Same photoId with runKey change (3 -> 4) + inFlight true -> false in the same render:
  // pollerKeyRef.current !== activeKey must block notifyRequestSettled on the superseded poller.
  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-C',
        enabled: true,
        options: { intervalMs: 5000, runKey: 4, isRequestInFlight: true },
      }),
    );
  });
  assert.equal(pollCountsByPhoto['photo-C'], 3);

  await React.act(async () => {
    root.render(
      React.createElement(PollingProbe, {
        photoId: 'photo-C',
        enabled: true,
        options: { intervalMs: 5000, runKey: 5, isRequestInFlight: false },
      }),
    );
  });
  // Only runKey 5's initial poll runs (4), NOT an extra notifyRequestSettled poll on runKey 4!
  assert.equal(pollCountsByPhoto['photo-C'], 4);
});

test('REFACTOR-10.1: api.getCritiqueStatus encodes photoId, forwards AbortSignal, and useCritiqueStatusPolling aborts in-flight fetch on stop', async (t) => {
  const origFetch = globalThis.fetch;
  const origGetCritiqueStatus = api.getCritiqueStatus;
  configureApiPortProvider(() => 43210);
  t.after(() => {
    globalThis.fetch = origFetch;
    api.getCritiqueStatus = origGetCritiqueStatus;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
  });

  const fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return {
      ok: true,
      json: async () => ({
        photo_id: 'photo/a?b#c',
        step: 1,
        total_steps: 4,
        message: '진행 중',
        progress: 20,
        status: 'processing',
      }),
    };
  };

  const controller = new AbortController();
  await api.getCritiqueStatus('photo/a?b#c', controller.signal);
  assert.equal(fetchCalls.length, 1);
  assert.equal(
    fetchCalls[0].url,
    'http://127.0.0.1:43210/api/chat/critique/status/photo%2Fa%3Fb%23c',
  );
  assert.equal(fetchCalls[0].init?.signal, controller.signal);

  // Verify useCritiqueStatusPolling aborts in-flight status request when disabled/unmounted
  const domEnv = createMinimalReactDomEnv();
  const root = createRoot(domEnv.rootContainer);
  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    domEnv.restore();
  });

  let capturedPollingSignal = null;
  api.getCritiqueStatus = async (_photoId, signal) => {
    capturedPollingSignal = signal ?? null;
    return new Promise(() => {});
  };

  function PollingProbe({ enabled }) {
    useCritiqueStatusPolling('photo-abort', enabled, { intervalMs: 5000, runKey: 10 });
    return null;
  }

  await React.act(async () => {
    root.render(React.createElement(PollingProbe, { enabled: true }));
  });
  assert.equal(capturedPollingSignal instanceof AbortSignal, true);
  assert.equal(capturedPollingSignal.aborted, false);

  await React.act(async () => {
    root.render(React.createElement(PollingProbe, { enabled: false }));
  });
  assert.equal(capturedPollingSignal.aborted, true);
});

test('REFACTOR-10.2: GlobalCritiqueToast gates polling when DetailPanel is open, preserves cached progress without 5% flash, and keeps AnimatePresence mounted', async (t) => {
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { GlobalCritiqueToast } = await import('../../src/components/critique/GlobalCritiqueToast.tsx');
  const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');

  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const initialState = useAppStore.getState();
  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    api.getCritiqueStatus = origGetCritiqueStatus;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    helpers.clearAllPhotoJobCleanupTimers(helpers.activeCritiqueCleanupTimers);
    useAppStore.setState({
      activeCritiqueJob: initialState.activeCritiqueJob,
      selectedPhotoId: initialState.selectedPhotoId,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  });

  let toastPollCount = 0;
  api.getCritiqueStatus = async (photoId) => {
    toastPollCount += 1;
    return {
      photo_id: photoId,
      step: 4,
      total_steps: 4,
      message: '비평 완료',
      progress: 100,
      status: 'completed',
    };
  };

  function Harness({ selectedPhotoId, activeJob }) {
    return React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(PhotoCritiqueView, {
        photoId: selectedPhotoId ?? undefined,
        critique: null,
        loadingCritique: Boolean(selectedPhotoId && activeJob?.photoId === selectedPhotoId),
        onRequestCritique: () => {},
      }),
      React.createElement(GlobalCritiqueToast),
    );
  }

  // Case 1: DetailPanel for photo-toast is OPEN -> GlobalCritiqueToast must NOT duplicate poll!
  useAppStore.setState({
    selectedPhotoId: 'photo-toast',
    activeCritiqueJob: { photoId: 'photo-toast', fileName: 'toast.jpg', runKey: 99 },
    generatingCritiquePhotoIds: new Set(['photo-toast']),
  });

  await React.act(async () => {
    root.render(
      React.createElement(Harness, {
        selectedPhotoId: 'photo-toast',
        activeJob: { photoId: 'photo-toast', fileName: 'toast.jpg', runKey: 99 },
      }),
    );
  });

  // Only PhotoCritiqueView should have polled once, NOT GlobalCritiqueToast (would be 2 otherwise)
  assert.equal(toastPollCount, 1);

  // Case 2: DetailPanel closes after completion -> GlobalCritiqueToast renders immediately with 100% completed (not 5% processing!)
  await React.act(async () => {
    useAppStore.setState({
      selectedPhotoId: null,
      generatingCritiquePhotoIds: new Set(),
    });
    root.render(
      React.createElement(Harness, {
        selectedPhotoId: null,
        activeJob: { photoId: 'photo-toast', fileName: 'toast.jpg', runKey: 99 },
      }),
    );
  });

  // Still only 1 poll (cached terminal status reused, no duplicate poll or 5% flash)
  assert.equal(toastPollCount, 1);
  const renderedToastText = domEnv.collectText();
  assert.equal(renderedToastText.includes('비평 생성 완료'), true);
  assert.equal(renderedToastText.includes('100%'), true);
  assert.equal(renderedToastText.includes('비평 생성 진행 중'), false);

  // Verify AnimatePresence wraps conditional rendering internally: transitioning activeCritiqueJob -> null
  // keeps CritiqueToastCard mounted while exit frames are pending, rather than short-circuiting immediately.
  const queuedRafs = [];
  globalThis.requestAnimationFrame = (cb) => {
    queuedRafs.push(cb);
    return queuedRafs.length;
  };
  await React.act(async () => {
    useAppStore.setState({ activeCritiqueJob: null });
    root.render(
      React.createElement(Harness, {
        selectedPhotoId: null,
        activeJob: null,
      }),
    );
  });
  assert.equal(domEnv.collectText().includes('비평 생성 완료'), true);
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);

  // Verify CritiqueView renders CritiqueErrorBanner outside scroll body when deletion fails
  const origGetCritiques = api.getCritiques;
  const origDeleteCritique = api.deleteCritique;
  const origConfirm = globalThis.confirm;
  const origConsoleError = console.error;
  configureApiPortProvider(() => 43210);
  try {
    api.getCritiques = async () => [
      {
        photo_id: 'photo-cv-err',
        file_name: 'cv_err.jpg',
        file_path: '/photos/cv_err.jpg',
        critique: '기존 비평 본문',
        critique_updated_at: '2026-12-13T10:00:00Z',
        overall_score: 88,
        iaa_score: 90,
        iqa_score: 85,
        ista_score: 87,
      },
    ];
    api.deleteCritique = async () => {
      throw new Error('DB locked');
    };
    globalThis.confirm = () => true;
    console.error = () => {};

    await React.act(async () => {
      useAppStore.setState({ apiPort: 43210 });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(CritiqueView),
        ),
      );
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const deleteBtn = domEnv.findByAttribute('title', '비평 삭제');
    assert.ok(deleteBtn, 'Expected CritiqueView delete button to render');
    await React.act(async () => {
      domEnv.triggerClick(deleteBtn);
    });
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const alertBanner = domEnv.findByAttribute('role', 'alert');
    assert.ok(alertBanner, 'Expected CritiqueErrorBanner role="alert" on deletion failure');
    assert.equal(domEnv.collectText(alertBanner).includes('비평 삭제 실패: DB locked'), true);
  } finally {
    await React.act(async () => {
      root.unmount();
    });
    api.getCritiques = origGetCritiques;
    api.deleteCritique = origDeleteCritique;
    globalThis.confirm = origConfirm;
    console.error = origConsoleError;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.setState({ apiPort: initialState.apiPort });
  }
});

test('TC-CRT-39: CritiqueProgressWidget renders 3-step vertical timeline accordion with inline chips, Step 3 preparing/checklist/saving modes, and no 4th step', () => {
  // 1. Step 1 done (inline IAA/IQA/ISTA chips) + Step 2 active expanded + Step 3 pending
  const step2Html = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-39',
        step: 2,
        total_steps: 3,
        message: '영문 지각 앵커 생성 중',
        progress: 42,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'UniPercept 14B',
        generated_tokens: 96,
        tokens_per_sec: 18.5,
        elapsed_sec: 12,
        live_scores: { iaa: 86, iqa: 79, ista: 82 },
      },
    }),
  );
  assert.equal(step2Html.includes('AI 비평 분석 중'), true);
  assert.equal(step2Html.includes('42%'), true);
  assert.equal(step2Html.includes('00:12'), true);
  assert.equal(step2Html.includes('1. 시각 채점'), true);
  assert.equal(step2Html.includes('2. 지각 앵커'), true);
  assert.equal(step2Html.includes('3. 심층 비평'), true);
  assert.equal(step2Html.includes('평론 완성'), false);
  assert.equal(step2Html.includes('data-testid="critique-step-1" data-step-state="done"'), true);
  assert.equal(step2Html.includes('data-testid="critique-step-2" data-step-state="active"'), true);
  assert.equal(step2Html.includes('data-testid="critique-step-3" data-step-state="pending"'), true);
  assert.equal(step2Html.includes('data-testid="critique-live-scores"'), true);
  assert.equal(step2Html.includes('18.5 tok/s'), true);
  assert.equal(step2Html.includes('영문 지각 앵커 추출 (96 tok)'), true);
  assert.equal(step2Html.includes('data-testid="critique-step-1-detail"'), false);

  // 2. Step 3 preparing modes: loading_model -> prefill -> generating(active_section=null)
  const step3ColdLoadHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-39',
        step: 3,
        total_steps: 3,
        message: 'Gemma 4 12B 메모리 적재 중',
        progress: 52,
        status: 'processing',
        sub_phase: 'loading_model',
        model_name: 'Gemma 4 12B',
        elapsed_sec: 15,
      },
    }),
  );
  assert.equal(step3ColdLoadHtml.includes('data-testid="critique-step3-preparing"'), true);
  assert.equal(step3ColdLoadHtml.includes('Gemma 4 12B 메모리 적재 중'), true);
  assert.equal(step3ColdLoadHtml.includes('data-testid="critique-step3-checklist"'), false);

  const step3PrefillHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-39',
        step: 3,
        total_steps: 3,
        message: '프롬프트 분석 중',
        progress: 54,
        status: 'processing',
        sub_phase: 'prefill',
        model_name: 'Gemma 4 12B',
        prompt_tokens: 768,
        prompt_tps: 120.4,
      },
    }),
  );
  assert.equal(step3PrefillHtml.includes('120.4 tok/s'), true);
  assert.equal(step3PrefillHtml.includes('프롬프트 분석 중 · Prefill 768 tok'), true);
  assert.equal(step3PrefillHtml.includes('data-testid="critique-step3-checklist"'), false);

  const step3WarmReadyHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-39',
        step: 3,
        total_steps: 3,
        message: '비평 작성 준비 중',
        progress: 55,
        status: 'processing',
        sub_phase: 'generating',
        active_section: null,
      },
    }),
  );
  assert.equal(step3WarmReadyHtml.includes('비평 작성 준비 중'), true);
  assert.equal(step3WarmReadyHtml.includes('data-testid="critique-step3-checklist"'), false);

  // 3. Step 3 4-section checklist (active_section=2) without label truncation
  const step3ChecklistHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-39',
        step: 3,
        total_steps: 3,
        message: '[2/3] 구도 및 화질 결함·왜곡 분석 작성 중',
        progress: 78,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        generated_tokens: 615,
        tokens_per_sec: 44.3,
        active_section: 2,
        elapsed_sec: 22,
      },
    }),
  );
  assert.equal(step3ChecklistHtml.includes('data-testid="critique-step3-checklist"'), true);
  assert.equal(step3ChecklistHtml.includes('data-testid="critique-section-0" data-section-state="done"'), true);
  assert.equal(step3ChecklistHtml.includes('data-testid="critique-section-1" data-section-state="done"'), true);
  assert.equal(step3ChecklistHtml.includes('data-testid="critique-section-2" data-section-state="active"'), true);
  assert.equal(step3ChecklistHtml.includes('data-testid="critique-section-3" data-section-state="pending"'), true);
  assert.equal(step3ChecklistHtml.includes('한 줄 총평'), true);
  assert.equal(step3ChecklistHtml.includes('미학 · EXIF 광학 진단'), true);
  assert.equal(step3ChecklistHtml.includes('구도 · 화질 결함 분석'), true);
  assert.equal(step3ChecklistHtml.includes('재촬영 · 보정 솔루션'), true);
  const checklistStart = step3ChecklistHtml.indexOf('data-testid="critique-step3-checklist"');
  const checklistSlice = step3ChecklistHtml.slice(checklistStart);
  assert.equal(checklistSlice.includes('text-overflow:ellipsis'), false);

  // 4. Step 3 saving (98%): all 4 sections marked done + '결과 저장 중...'
  const step3SavingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-39',
        step: 3,
        total_steps: 3,
        message: '결과 저장 중...',
        progress: 98,
        status: 'processing',
        sub_phase: 'saving',
        elapsed_sec: 29,
      },
    }),
  );
  assert.equal(step3SavingHtml.includes('98%'), true);
  assert.equal(step3SavingHtml.includes('00:29'), true);
  assert.equal(step3SavingHtml.includes('data-testid="critique-step3-saving"'), true);
  assert.equal(step3SavingHtml.includes('결과 저장 중...'), true);
  assert.equal(step3SavingHtml.includes('평론 완성'), false);
  for (const idx of [0, 1, 2, 3]) {
    assert.equal(
      step3SavingHtml.includes(`data-testid="critique-section-${idx}" data-section-state="done"`),
      true,
    );
  }
});

test('TC-CRT-40: Gemma-only fallback marks steps 1 and 2 skipped, PhotoCritiqueView keeps single cancel button, and GlobalCritiqueToast preserves 260px layout', async () => {
  // 1. Standalone Gemma fallback marks Step 1 & 2 skipped even if live_scores leaked or completed
  const gemmaFallbackHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-40',
        step: 3,
        total_steps: 3,
        message: 'Gemma 4 단독 비평 작성 중',
        progress: 64,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        active_section: 1,
        generated_tokens: 210,
        tokens_per_sec: 45.2,
        skipped_steps: [1, 2],
        live_scores: { iaa: 70 },
      },
    }),
  );
  assert.equal(gemmaFallbackHtml.includes('data-testid="critique-step-1" data-step-state="skipped"'), true);
  assert.equal(gemmaFallbackHtml.includes('data-testid="critique-step-2" data-step-state="skipped"'), true);
  assert.equal(gemmaFallbackHtml.includes('data-testid="critique-step-3" data-step-state="active"'), true);
  assert.equal(gemmaFallbackHtml.includes('data-testid="critique-step-1-badge"'), true);
  assert.equal(gemmaFallbackHtml.includes('data-testid="critique-step-2-badge"'), true);
  assert.equal((gemmaFallbackHtml.match(/생략/g) || []).length, 2);
  assert.equal(gemmaFallbackHtml.includes('완료'), false);
  assert.equal(gemmaFallbackHtml.includes('data-testid="critique-live-scores"'), false);

  // Optional standalone onCancel renders cancel button only when provided
  const withCancelHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: null,
      onCancel: () => {},
    }),
  );
  assert.equal((withCancelHtml.match(/<button\b/g) || []).length, 1);
  assert.equal(withCancelHtml.includes('title="비평 생성 중단"'), true);

  const withoutCancelHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: null,
    }),
  );
  assert.equal(withoutCancelHtml.includes('<button'), false);
  assert.equal(withoutCancelHtml.includes('중단'), false);

  // 2. PhotoCritiqueView renders exactly 1 cancel ('중단') button and GlobalCritiqueToast keeps 260px layout
  const domEnv = createMinimalReactDomEnv();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const initialState = useAppStore.getState();
  const root = createRoot(domEnv.rootContainer);

  try {
    globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
    api.getCritiqueStatus = async (photoId) => ({
      photo_id: photoId,
      step: 3,
      total_steps: 3,
      message: '[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중',
      progress: 64,
      status: 'processing',
      sub_phase: 'generating',
      model_name: 'Gemma 4 12B',
      generated_tokens: 185,
      tokens_per_sec: 46.1,
      elapsed_sec: 7,
      active_section: 1,
      skipped_steps: [1, 2],
    });

    await React.act(async () => {
      useAppStore.setState({ selectedPhotoId: 'photo-single-cancel' });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(PhotoCritiqueView, {
            photoId: 'photo-single-cancel',
            critique: null,
            loadingCritique: true,
            onRequestCritique: () => {},
            onCancelCritique: () => {},
          }),
        ),
      );
      await Promise.resolve();
    });

    const renderedViewText = domEnv.collectText();
    assert.equal((renderedViewText.match(/중단/g) || []).length, 1);
    assert.equal(renderedViewText.includes('평론 완성'), false);
    assert.equal(renderedViewText.includes('생략'), true);
    assert.equal(renderedViewText.includes('미학 · EXIF 광학 진단'), true);

    await React.act(async () => {
      useAppStore.setState({
        selectedPhotoId: null,
        activeCritiqueJob: { photoId: 'photo-toast-40', fileName: 'sunset.ARW', runKey: 91 },
        generatingCritiquePhotoIds: new Set(['photo-toast-40']),
      });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(GlobalCritiqueToast),
        ),
      );
      await Promise.resolve();
    });

    const toastTitleSpan = domEnv.findByAttribute(
      'title',
      '[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중',
    );
    assert.ok(toastTitleSpan, 'Expected GlobalCritiqueToast to render preserved single-line title');
    assert.equal(domEnv.findByTestId('toast-section-badge'), null);
    assert.equal(
      domEnv.collectText(domEnv.findByTestId('toast-telemetry-summary')),
      '46.1 tok/s · 00:07',
    );
    const toastRoot = domEnv.rootContainer.children[0];
    assert.equal(toastRoot?.style?.width, '260px');
  } finally {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    api.getCritiqueStatus = origGetCritiqueStatus;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    useAppStore.setState({
      selectedPhotoId: initialState.selectedPhotoId,
      activeCritiqueJob: initialState.activeCritiqueJob,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  }
});

test('TC-CRT-41: CritiqueProgressWidget safely falls back for null status, non-finite fields, missing ADR-07 fields, and legacy step 4', () => {
  const nullHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, { status: null }),
  );
  assert.equal(nullHtml.includes('data-testid="critique-step-1" data-step-state="active"'), true);
  assert.equal(nullHtml.includes('AI 모델 추론 진행 중'), true);
  assert.equal(nullHtml.includes('>5%</span>'), true);
  assert.equal(nullHtml.includes('NaN'), false);
  assert.equal(nullHtml.includes('undefined'), false);

  const nonFiniteHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-nan',
        step: Number.NaN,
        total_steps: 3,
        message: '손상 입력',
        progress: Number.POSITIVE_INFINITY,
        elapsed_sec: Number.NEGATIVE_INFINITY,
        status: 'processing',
        sub_phase: 'generating',
        generated_tokens: Number.NaN,
        tokens_per_sec: Number.POSITIVE_INFINITY,
        live_scores: { iaa: Number.NaN, iqa: null },
      },
    }),
  );
  assert.equal(nonFiniteHtml.includes('>5%</span>'), true);
  assert.equal(nonFiniteHtml.includes('data-testid="critique-elapsed-time"'), false);
  assert.equal(nonFiniteHtml.includes('data-testid="critique-live-scores"'), false);
  assert.equal(nonFiniteHtml.includes('NaN'), false);
  assert.equal(nonFiniteHtml.includes('Infinity'), false);
  assert.equal(nonFiniteHtml.includes('undefined'), false);

  // Legacy response missing active_section / skipped_steps falls back via message keyword
  const legacyKeywordHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-legacy-kw',
        step: 3,
        total_steps: 4,
        message: '[2/3] 구도 및 화질 결함 분석 작성 중',
        progress: 75,
        status: 'processing',
      },
    }),
  );
  assert.equal(legacyKeywordHtml.includes('data-testid="critique-step-1" data-step-state="done"'), true);
  assert.equal(legacyKeywordHtml.includes('data-testid="critique-step-2" data-step-state="done"'), true);
  assert.equal(legacyKeywordHtml.includes('data-testid="critique-step-3" data-step-state="active"'), true);
  assert.equal(legacyKeywordHtml.includes('data-testid="critique-section-2" data-section-state="active"'), true);
  assert.equal(legacyKeywordHtml.includes('NaN'), false);
  assert.equal(legacyKeywordHtml.includes('undefined'), false);

  // Legacy step=4 clamps safely to Step 3 saving mode without exposing '평론 완성'
  const legacyStep4Html = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-legacy-4',
        step: 4,
        total_steps: 4,
        message: '저장 중...',
        progress: 98,
        status: 'processing',
        sub_phase: 'saving',
      },
    }),
  );
  assert.equal(legacyStep4Html.includes('data-testid="critique-step-3" data-step-state="active"'), true);
  assert.equal(legacyStep4Html.includes('data-testid="critique-step3-saving"'), true);
  assert.equal(legacyStep4Html.includes('결과 저장 중...'), true);
  assert.equal(legacyStep4Html.includes('평론 완성'), false);
  assert.equal(legacyStep4Html.includes('NaN'), false);
  assert.equal(legacyStep4Html.includes('undefined'), false);
});

test('TC-CRT-44: CritiqueProgressWidget renders 1px rail, uniform 16px icons, recessed surface, 2px accent/shimmer/mini-bar, tabular-nums meta, chips hierarchy, ETA, and polishing mode', () => {
  const step1LoadingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-44',
        step: 1,
        total_steps: 3,
        message: 'UniPercept 적재 중',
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
  assert.equal(step1LoadingHtml.includes('var(--shadow-nav)'), false);
  assert.equal(step1LoadingHtml.includes('margin-bottom:14px'), false);
  assert.equal(step1LoadingHtml.includes('data-testid="critique-rail-1"'), true);
  assert.equal(step1LoadingHtml.includes('data-testid="critique-rail-2"'), true);
  for (const stepNum of [1, 2, 3]) {
    assert.equal(step1LoadingHtml.includes(`data-testid="critique-step-${stepNum}-icon"`), true);
  }
  assert.equal(step1LoadingHtml.includes('class="critique-wait-shimmer"'), true);
  assert.equal(step1LoadingHtml.includes('data-testid="critique-step-1-card" data-waiting="true"'), true);
  assert.equal(step1LoadingHtml.includes('border-left:2px solid var(--accent-focal)'), true);
  assert.equal(step1LoadingHtml.includes('data-testid="critique-step-1-loading-bar" data-loading-ratio="0.250"'), true);
  assert.equal(step1LoadingHtml.includes('data-testid="critique-step-1-sublabel"'), true);
  assert.equal(step1LoadingHtml.includes('UniPercept 14B'), true);
  assert.equal(step1LoadingHtml.includes('data-testid="critique-step-1-meta"'), true);
  assert.equal(step1LoadingHtml.includes('25/100 텐서'), true);
  assert.equal(step1LoadingHtml.includes('font-variant-numeric:tabular-nums'), true);

  const step2GeneratingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-44',
        step: 2,
        total_steps: 3,
        message: '영문 지각 앵커 추출 중',
        progress: 42,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'UniPercept 14B',
        generated_tokens: 96,
        expected_tokens: 220,
        tokens_per_sec: 18.5,
        elapsed_sec: 14,
        step_durations: { '1': 11.2 },
        live_scores: { iaa: 86, iqa: 79, ista: 82, overall: 84 },
      },
    }),
  );
  assert.equal(step2GeneratingHtml.includes('data-testid="critique-rail-1" data-rail-state="done"'), true);
  assert.equal(step2GeneratingHtml.includes('data-testid="critique-step-1-badge"'), true);
  assert.equal(step2GeneratingHtml.includes('>11.2s</span>'), true);
  assert.equal((step2GeneratingHtml.match(/data-chip-variant="neutral"/g) || []).length, 3);
  assert.equal((step2GeneratingHtml.match(/data-chip-variant="accent"/g) || []).length, 1);
  assert.equal(step2GeneratingHtml.includes('종합'), true);
  assert.equal(step2GeneratingHtml.includes('data-testid="critique-eta-label"'), true);
  assert.equal(step2GeneratingHtml.includes('영문 지각 앵커 추출 (96 / ~220 tok)'), true);
  assert.equal(step2GeneratingHtml.includes('data-testid="critique-step-2-card" data-waiting="false"'), true);

  const step3PrefillCacheHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-44',
        step: 3,
        total_steps: 3,
        message: '프롬프트 분석 중',
        progress: 54,
        status: 'processing',
        sub_phase: 'prefill',
        model_name: 'Gemma 4 12B',
        prompt_tokens: 768,
        prompt_tps: 120.4,
        model_cache_hit: true,
      },
    }),
  );
  assert.equal(step3PrefillCacheHtml.includes('data-testid="critique-step3-cache-hint"'), true);
  assert.equal(step3PrefillCacheHtml.includes('메모리 캐시 유지'), true);
  assert.equal(step3PrefillCacheHtml.includes('class="critique-wait-shimmer"'), true);
  assert.equal(step3PrefillCacheHtml.includes('data-testid="critique-eta-label"'), false);

  const step3GeneratingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-44',
        step: 3,
        total_steps: 3,
        message: '[2/3] 구도 및 화질 결함·왜곡 분석 작성 중',
        progress: 76,
        status: 'processing',
        sub_phase: 'generating',
        model_name: 'Gemma 4 12B',
        generated_tokens: 615,
        expected_tokens: 1400,
        tokens_per_sec: 44.3,
        elapsed_sec: 25,
        active_section: 2,
        step_durations: { '1': 11.2, '2': 6.8 },
      },
    }),
  );
  assert.equal(step3GeneratingHtml.includes('data-testid="critique-eta-label"'), true);
  assert.equal(step3GeneratingHtml.includes('~18초 남음'), true);
  assert.equal(step3GeneratingHtml.includes('data-testid="critique-step-2-badge"'), true);
  assert.equal(step3GeneratingHtml.includes('>6.8s</span>'), true);
  assert.equal(step3GeneratingHtml.includes('data-testid="critique-step-3-sublabel"'), true);
  assert.equal(step3GeneratingHtml.includes('Gemma 4 12B · 615 / ~1,400 tok'), true);
  assert.equal(step3GeneratingHtml.includes('data-testid="critique-step-3-meta"'), true);
  assert.equal(step3GeneratingHtml.includes('44.3 tok/s'), true);
  assert.equal(step3GeneratingHtml.includes('white-space:nowrap'), true);

  const step3PolishingHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-44',
        step: 3,
        total_steps: 3,
        message: '리포트 문서 양식 다듬는 중...',
        progress: 88,
        status: 'processing',
        sub_phase: 'polishing',
        model_name: 'Gemma 4 12B',
        generated_tokens: 180,
        expected_tokens: 1400,
        tokens_per_sec: 44.3,
        elapsed_sec: 28,
      },
    }),
  );
  for (const idx of [0, 1, 2, 3]) {
    assert.equal(step3PolishingHtml.includes(`data-testid="critique-section-${idx}" data-section-state="done"`), true);
  }
  assert.equal(step3PolishingHtml.includes('data-testid="critique-step3-polishing"'), true);
  assert.equal(step3PolishingHtml.includes('문서 양식 정돈 중...'), true);
  assert.equal(step3PolishingHtml.includes('data-testid="critique-eta-label"'), false);
  assert.equal(step3PolishingHtml.includes('비평 작성 준비 중'), false);

  const appCssPath = path.resolve(process.cwd(), 'src/App.css');
  const appCssSource = fs.readFileSync(appCssPath, 'utf8');
  assert.equal(appCssSource.includes('@keyframes critique-wait-shimmer'), true);
  assert.equal(appCssSource.includes('.critique-wait-shimmer'), true);
});

test('TC-CRT-45: REFACTOR-16/17/18 AnimatePresence exit lifecycle on mounted step 1->2->3 transitions, accessibility attrs, and single cancel click', async (t) => {
  const standaloneHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-45-ssr',
        step: 2,
        total_steps: 3,
        message: '앵커 생성',
        progress: 37,
        status: 'processing',
      },
      onCancel: () => {},
    }),
  );
  assert.equal(standaloneHtml.includes('role="progressbar"'), true);
  assert.equal(standaloneHtml.includes('aria-valuemin="0"'), true);
  assert.equal(standaloneHtml.includes('aria-valuemax="100"'), true);
  assert.equal(standaloneHtml.includes('aria-valuenow="37"'), true);
  assert.equal(standaloneHtml.includes('<button type="button"'), true);

  const domEnv = createMinimalReactDomEnv();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origGetCritiques = api.getCritiques;
  const origGetCritiqueSummary = api.getCritiqueSummary;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origManualTiming = MotionGlobalConfig.useManualTiming;
  const initialState = useAppStore.getState();
  const root = createRoot(domEnv.rootContainer);

  t.after(async () => {
    MotionGlobalConfig.useManualTiming = origManualTiming;
    customRafHandler = null;
    customCancelRafHandler = null;
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    api.getCritiqueStatus = origGetCritiqueStatus;
    api.getCritiques = origGetCritiques;
    api.getCritiqueSummary = origGetCritiqueSummary;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    useAppStore.setState({
      apiPort: initialState.apiPort,
      selectedPhotoId: initialState.selectedPhotoId,
      activeCritiqueJob: initialState.activeCritiqueJob,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  });

  const queuedRafs = [];
  MotionGlobalConfig.useManualTiming = true;
  frameData.timestamp = 1000;
  frameData.delta = 16;
  customRafHandler = (cb) => {
    const id = queuedRafs.length + 1;
    queuedRafs.push({ id, cb, cancelled: false });
    return id;
  };
  customCancelRafHandler = (id) => {
    const entry = queuedRafs.find((item) => item.id === id);
    if (entry) entry.cancelled = true;
  };
  adoptPendingIdleRafs();
  const drainControlledRafFrames = async (count, stepMs = 50) => {
    for (let frame = 0; frame < count && queuedRafs.length > 0; frame += 1) {
      frameData.timestamp += stepMs;
      frameData.delta = stepMs;
      const pending = queuedRafs.splice(0, queuedRafs.length);
      await React.act(async () => {
        for (const entry of pending) {
          if (!entry.cancelled) entry.cb(frameData.timestamp);
        }
        await Promise.resolve();
      });
    }
  };

  // 1. Standalone mounted cancel button click fires once
  let standaloneCancelCount = 0;
  await React.act(async () => {
    root.render(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: 'photo-45-mount',
          step: 1,
          total_steps: 3,
          message: '적재 중',
          progress: 12,
          status: 'processing',
          sub_phase: 'loading_model',
          loaded_items: 12,
          total_items: 100,
        },
        onCancel: () => {
          standaloneCancelCount += 1;
        },
      }),
    );
  });
  const standaloneCancelBtn = domEnv.findByAttribute('title', '비평 생성 중단');
  assert.ok(standaloneCancelBtn);
  assert.equal(standaloneCancelBtn.getAttribute('type'), 'button');
  await React.act(async () => {
    domEnv.triggerClick(standaloneCancelBtn);
  });
  assert.equal(standaloneCancelCount, 1);

  // 2. Mounted Step 1 -> Step 2 -> Step 3 (generating -> polishing -> saving) transitions
  // Verify rAF-driven AnimatePresence exit lifecycle on Step 1 -> Step 2 without duplicate live-score nodes
  const progressBar = domEnv.findByAttribute('role', 'progressbar');
  assert.equal(progressBar?.getAttribute('aria-valuenow'), '12');
  assert.equal(domEnv.findByTestId('critique-step-1')?.getAttribute('data-step-state'), 'active');
  assert.ok(domEnv.findByTestId('critique-step-1-loading-bar'));
  assert.ok(domEnv.findByTestId('critique-step-1-detail'));

  await React.act(async () => {
    root.render(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: 'photo-45-mount',
          step: 2,
          total_steps: 3,
          message: '앵커 생성',
          progress: 40,
          status: 'processing',
          sub_phase: 'generating',
          model_name: 'UniPercept 14B',
          generated_tokens: 96,
          expected_tokens: 220,
          tokens_per_sec: 19.4,
          step_durations: { '1': 11.2 },
          live_scores: { iaa: 86, iqa: 80, ista: 82, overall: 84 },
        },
      }),
    );
  });
  assert.equal(domEnv.findByAttribute('role', 'progressbar')?.getAttribute('aria-valuenow'), '40');
  assert.equal(domEnv.findByTestId('critique-step-1')?.getAttribute('data-step-state'), 'done');
  assert.equal(domEnv.findByTestId('critique-step-2')?.getAttribute('data-step-state'), 'active');
  assert.equal(domEnv.collectText(domEnv.findByTestId('critique-step-1-badge')), '11.2s');
  // AnimatePresence stays mounted across active -> done transition so Step 1 expanded body remains in DOM while exiting
  const exitingStep1Detail = domEnv.findByTestId('critique-step-1-detail');
  assert.ok(exitingStep1Detail, 'Expected Step 1 expanded detail to stay mounted while exit rAFs are pending');
  assert.ok(domEnv.findByTestId('critique-step-1-loading-bar'), 'Expected Step 1 mini-bar to remain in DOM during exit');
  assert.equal(exitingStep1Detail.parentNode?.parentNode?.style?.overflow, 'hidden');
  assert.equal(domEnv.findAllByTestId('critique-live-scores').length <= 1, true);
  assert.equal(queuedRafs.length > 0, true, 'Expected framer-motion to queue exit animation rAF');

  // Advance rAF frames past the 0.2s exit transition and verify Step 1 expanded DOM unmounts cleanly
  await drainControlledRafFrames(8, 50);
  assert.equal(domEnv.findByTestId('critique-step-1-detail'), null, 'Expected Step 1 expanded detail to unmount after exit completes');
  assert.equal(domEnv.findByTestId('critique-step-1-loading-bar'), null, 'Expected Step 1 mini-bar to unmount after exit completes');
  assert.equal(domEnv.findAllByTestId('critique-live-scores').length, 1);

  await React.act(async () => {
    root.render(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: 'photo-45-mount',
          step: 3,
          total_steps: 3,
          message: '[1/3] 미학 진단',
          progress: 72,
          status: 'processing',
          sub_phase: 'generating',
          model_name: 'Gemma 4 12B',
          generated_tokens: 520,
          expected_tokens: 1400,
          tokens_per_sec: 44.1,
          active_section: 1,
          step_durations: { '1': 11.2, '2': 6.8 },
        },
      }),
    );
  });
  assert.equal(domEnv.findByTestId('critique-step-2')?.getAttribute('data-step-state'), 'done');
  assert.equal(domEnv.findByTestId('critique-step-3')?.getAttribute('data-step-state'), 'active');
  assert.equal(domEnv.collectText(domEnv.findByTestId('critique-step-2-badge')), '6.8s');
  assert.equal(domEnv.findByTestId('critique-section-0')?.getAttribute('data-section-state'), 'done');
  assert.equal(domEnv.findByTestId('critique-section-1')?.getAttribute('data-section-state'), 'active');

  await React.act(async () => {
    root.render(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: 'photo-45-mount',
          step: 3,
          total_steps: 3,
          message: '리포트 문서 양식 다듬는 중...',
          progress: 90,
          status: 'processing',
          sub_phase: 'polishing',
          model_name: 'Gemma 4 12B',
          generated_tokens: 180,
          tokens_per_sec: 44.1,
        },
      }),
    );
  });
  assert.ok(domEnv.findByTestId('critique-step3-polishing'));
  assert.equal(domEnv.findByTestId('critique-section-3')?.getAttribute('data-section-state'), 'done');

  await React.act(async () => {
    root.render(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: 'photo-45-mount',
          step: 3,
          total_steps: 3,
          message: '결과 저장 중...',
          progress: 98,
          status: 'processing',
          sub_phase: 'saving',
        },
      }),
    );
  });
  assert.equal(domEnv.findByAttribute('role', 'progressbar')?.getAttribute('aria-valuenow'), '98');
  assert.ok(domEnv.findByTestId('critique-step3-saving'));

  // 3. Mounted PhotoCritiqueView keeps single cancel button and invokes onCancelCritique once; GlobalCritiqueToast stays 260px
  let viewCancelCount = 0;
  api.getCritiqueStatus = async (photoId) => ({
    photo_id: photoId,
    step: 3,
    total_steps: 3,
    message: '[1/3] 미학 진단',
    progress: 68,
    status: 'processing',
    sub_phase: 'generating',
    model_name: 'Gemma 4 12B',
    active_section: 1,
    generated_tokens: 300,
    expected_tokens: 1400,
    tokens_per_sec: 44.0,
  });
  await React.act(async () => {
    useAppStore.setState({ selectedPhotoId: 'photo-45-view' });
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(PhotoCritiqueView, {
          photoId: 'photo-45-view',
          critique: null,
          loadingCritique: true,
          onRequestCritique: () => {},
          onCancelCritique: () => {
            viewCancelCount += 1;
          },
        }),
      ),
    );
    await Promise.resolve();
  });
  assert.equal((domEnv.collectText().match(/중단/g) || []).length, 1);
  const viewCancelBtn = domEnv.findByAttribute('title', '진행 중인 비평 생성을 안전하게 중단합니다');
  assert.ok(viewCancelBtn);
  await React.act(async () => {
    domEnv.triggerClick(viewCancelBtn);
  });
  assert.equal(viewCancelCount, 1);

  await React.act(async () => {
    useAppStore.setState({
      selectedPhotoId: null,
      activeCritiqueJob: { photoId: 'photo-45-toast', fileName: 'toast45.ARW', runKey: 45 },
      generatingCritiquePhotoIds: new Set(['photo-45-toast']),
    });
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(GlobalCritiqueToast),
      ),
    );
    await Promise.resolve();
  });
  assert.equal(domEnv.rootContainer.children[0]?.style?.width, '260px');

  // 4. CritiqueView mounts CritiqueSummaryCard conditionally with key inside AnimatePresence so close runs exit lifecycle
  configureApiPortProvider(() => 43219);
  api.getCritiques = async () => [
    {
      photo_id: 'photo-45-cv',
      file_name: 'cv45.jpg',
      file_path: '/photos/cv45.jpg',
      critique: '빛과 구도가 안정적입니다.',
      critique_updated_at: '2026-12-15T10:00:00Z',
      overall_score: 85,
      iaa_score: 86,
      iqa_score: 84,
      ista_score: 84,
    },
  ];
  api.getCritiqueSummary = async () => ({
    summary: '포트폴리오 전반의 노출 균형이 우수합니다.',
    total_critiques_analyzed: 1,
  });
  await React.act(async () => {
    useAppStore.setState({ apiPort: 43219, selectedPhotoId: null });
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(CritiqueView),
      ),
    );
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  const summaryTrigger = (() => {
    const stack = [domEnv.rootContainer];
    while (stack.length > 0) {
      const node = stack.shift();
      if (node.tagName === 'BUTTON' && domEnv.collectText(node).includes('종합 포트폴리오 요약')) {
        return node;
      }
      for (const child of node.children ?? []) stack.push(child);
    }
    return null;
  })();
  assert.ok(summaryTrigger, 'Expected CritiqueView summary trigger button');
  await React.act(async () => {
    await domEnv.triggerClick(summaryTrigger);
  });
  assert.equal(domEnv.collectText().includes('AI 포트폴리오 비평 종합 리포트'), true);

  const closeSummaryBtn = domEnv.findByAttribute('title', '요약 닫기');
  assert.ok(closeSummaryBtn);
  await React.act(async () => {
    domEnv.triggerClick(closeSummaryBtn);
  });
  // Before exit rAFs complete, CritiqueSummaryCard remains mounted inside AnimatePresence
  assert.equal(domEnv.collectText().includes('AI 포트폴리오 비평 종합 리포트'), true);
  await drainControlledRafFrames(10, 50);
  assert.equal(domEnv.collectText().includes('AI 포트폴리오 비평 종합 리포트'), false);
});

test('TC-CRT-46: negative and non-finite ADR-08 telemetry fields and blocking sub-phases omit ETA and degrade cleanly without NaN or undefined', () => {
  const degradedHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-46-bad',
        step: 3,
        total_steps: 3,
        message: '심층 비평 작성 중',
        progress: 70,
        status: 'processing',
        sub_phase: 'generating',
        generated_tokens: Number.NaN,
        expected_tokens: Number.POSITIVE_INFINITY,
        tokens_per_sec: -12,
        loaded_items: Number.NaN,
        total_items: 0,
        step_durations: { '1': -5, '2': Number.NaN },
        live_scores: { iaa: 85, iqa: 80, ista: 82, overall: Number.NaN },
        model_cache_hit: null,
      },
    }),
  );
  assert.equal(degradedHtml.includes('data-testid="critique-eta-label"'), false);
  assert.equal(degradedHtml.includes('data-testid="critique-step-1-loading-bar"'), false);
  assert.equal(degradedHtml.includes('data-testid="critique-step3-cache-hint"'), false);
  assert.equal(degradedHtml.includes('종합'), false);
  assert.equal(degradedHtml.includes('data-testid="critique-step-2-badge"'), true);
  assert.equal(degradedHtml.includes('>완료</span>'), true);
  assert.equal(degradedHtml.includes('NaN'), false);
  assert.equal(degradedHtml.includes('Infinity'), false);
  assert.equal(degradedHtml.includes('undefined'), false);

  const step1BadRatioHtml = renderToStaticMarkup(
    React.createElement(CritiqueProgressWidget, {
      status: {
        photo_id: 'photo-46-ratio',
        step: 1,
        total_steps: 3,
        message: '적재 중',
        progress: 10,
        status: 'processing',
        sub_phase: 'loading_model',
        loaded_items: Number.NaN,
        total_items: 0,
      },
    }),
  );
  assert.equal(step1BadRatioHtml.includes('data-testid="critique-step-1-loading-bar"'), false);
  assert.equal(step1BadRatioHtml.includes('NaN'), false);

  for (const waitingSubPhase of ['loading_model', 'vision_encode', 'prefill', 'polishing', 'saving']) {
    const stepNumber = waitingSubPhase === 'loading_model' || waitingSubPhase === 'vision_encode' ? 1 : 3;
    const html = renderToStaticMarkup(
      React.createElement(CritiqueProgressWidget, {
        status: {
          photo_id: `photo-46-${waitingSubPhase}`,
          step: stepNumber,
          total_steps: 3,
          message: '대기 중',
          progress: 55,
          status: 'processing',
          sub_phase: waitingSubPhase,
          generated_tokens: 450,
          expected_tokens: 1400,
          tokens_per_sec: 44.0,
        },
      }),
    );
    assert.equal(html.includes('data-testid="critique-eta-label"'), false);
    assert.equal(html.includes('NaN'), false);
    assert.equal(html.includes('undefined'), false);
  }
});
