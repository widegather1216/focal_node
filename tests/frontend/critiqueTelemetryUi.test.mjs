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

const { DEFAULT_CRITIQUE_POLL_INTERVAL_MS, useCritiqueStatusPolling } = await import(
  '../../src/hooks/useCritiqueStatusPolling.ts'
);
const { CritiqueProgressWidget } = await import(
  '../../src/components/critique/CritiqueProgressWidget.tsx'
);
const { PhotoCritiqueView } = await import(
  '../../src/components/detail/PhotoCritiqueView.tsx'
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

function createMinimalReactDomEnv() {
  const prevActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const noop = () => {};
  class FakeIFrame {}
  const fakeWindow = {
    addEventListener: noop,
    removeEventListener: noop,
    HTMLIFrameElement: FakeIFrame,
  };
  let fakeDocument;
  const makeNode = (tag) => {
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      style: {},
      children: [],
      childNodes: [],
      parentNode: null,
      ownerDocument: null,
      appendChild(child) {
        child.parentNode = node;
        node.childNodes.push(child);
        if (child.nodeType === 1) node.children.push(child);
        return child;
      },
      removeChild(child) {
        child.parentNode = null;
        node.childNodes = node.childNodes.filter((item) => item !== child);
        node.children = node.children.filter((item) => item !== child);
        return child;
      },
      insertBefore(child, before) {
        child.parentNode = node;
        const idx = before ? node.childNodes.indexOf(before) : -1;
        if (idx >= 0) {
          node.childNodes.splice(idx, 0, child);
        } else {
          node.childNodes.push(child);
        }
        if (child.nodeType === 1 && !node.children.includes(child)) {
          node.children.push(child);
        }
        return child;
      },
      addEventListener: noop,
      removeEventListener: noop,
      setAttribute: noop,
      removeAttribute: noop,
      getAttribute: () => null,
    };
    return node;
  };
  fakeDocument = {
    nodeType: 9,
    visibilityState: 'visible',
    defaultView: fakeWindow,
    activeElement: null,
    addEventListener: noop,
    removeEventListener: noop,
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
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.document = fakeDocument;
  globalThis.window = fakeWindow;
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
  return {
    rootContainer,
    collectText: (node = rootContainer) => collectTextFromNode(node),
    restore: () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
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

  // Verify PhotoCritiqueView wires activeCritiqueJob.runKey scoped by photoId
  useAppStore.setState({
    activeCritiqueJob: { photoId: 'photo-reanalyze', fileName: 'a.jpg', runKey: 42 },
  });
  const viewMarkup = renderToStaticMarkup(
    React.createElement(PhotoCritiqueView, {
      photoId: 'photo-reanalyze',
      critique: null,
      loadingCritique: true,
      onRequestCritique: () => {},
    }),
  );
  assert.equal(viewMarkup.includes('AI 사진 비평'), true);

  const viewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/detail/PhotoCritiqueView.tsx'),
    'utf8',
  );
  assert.equal(viewSource.includes('runKey:'), true);
  assert.equal(viewSource.includes('activeCritiqueJob?.photoId === photoId'), true);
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

  // Verify activeKey / pollerKeyRef guard exists in useCritiqueStatusPolling
  const pollingSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useCritiqueStatusPolling.ts'),
    'utf8',
  );
  assert.equal(pollingSource.includes('pollerKeyRef.current === activeKey'), true);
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
  const queryClient = new QueryClient();

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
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

  // Verify AnimatePresence wraps conditional rendering internally (not short-circuited by `if (!activeCritiqueJob) return null;`)
  const toastSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/GlobalCritiqueToast.tsx'),
    'utf8',
  );
  const animateIdx = toastSource.indexOf('<AnimatePresence>');
  const earlyReturnIdx = toastSource.indexOf('if (!activeCritiqueJob) return null;');
  assert.equal(animateIdx !== -1, true);
  assert.equal(earlyReturnIdx === -1 || earlyReturnIdx > animateIdx, true);
  assert.equal(toastSource.includes('!isDetailOpen'), true);

  // Verify CritiqueView renders CritiqueErrorBanner for deletion errors outside the scroll body
  const critiqueViewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CritiqueView.tsx'),
    'utf8',
  );
  assert.equal(critiqueViewSource.includes('CritiqueErrorBanner'), true);
  assert.equal(critiqueViewSource.includes('deleteError'), true);
});
