import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, configureApiPortProvider } from '../../src/services/api.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import {
  CritiqueRecoveryError,
  isTerminalCritiqueStatus,
  normalizeCritiqueProgress,
  pollAndRecoverCritiqueWith,
  recoverInterruptedCritique,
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

const { pollAndRecoverCritique } = await import('../../src/hooks/useCritiqueStatusPolling.ts');
const { GlobalCritiqueToast } = await import('../../src/components/critique/GlobalCritiqueToast.tsx');
const { usePhotoDetail } = await import('../../src/hooks/usePhotoDetail.ts');
const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');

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
      focus: noop,
      blur: noop,
      appendChild(child) {
        if (child.parentNode && child.parentNode !== node) child.parentNode.removeChild(child);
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
        if (child.parentNode && child.parentNode !== node) child.parentNode.removeChild(child);
        child.parentNode = node;
        node.childNodes = node.childNodes.filter((item) => item !== child);
        const idx = before ? node.childNodes.indexOf(before) : -1;
        if (idx >= 0) node.childNodes.splice(idx, 0, child);
        else node.childNodes.push(child);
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
  fakeDocument.body.ownerDocument = fakeDocument;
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
  const findFirst = (predicate, node = rootContainer) => {
    if (predicate(node)) return node;
    for (const child of node.children ?? []) {
      const match = findFirst(predicate, child);
      if (match) return match;
    }
    return null;
  };
  return {
    rootContainer,
    collectText: (node = rootContainer) => collectTextFromNode(node),
    findByAttribute: (attr, val) => findFirst((node) => node.getAttribute?.(attr) === val),
    restore: () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    },
  };
}

test('TC-CRT-19.1: resolveCritiqueToastViewState separates completed, error, cancelled, and processing without fake completion', () => {
  const errorStatus = {
    photo_id: 'photo-1',
    step: 0,
    total_steps: 4,
    message: '오류 발생: CUDA Out of Memory',
    progress: 0,
    status: 'error',
  };
  assert.equal(isTerminalCritiqueStatus(errorStatus), true);
  assert.deepEqual(resolveCritiqueToastViewState(errorStatus), {
    phase: 'error',
    isTerminal: true,
    title: '오류 발생: CUDA Out of Memory',
    progress: 0,
    accentColor: 'var(--status-danger)',
    closeButtonTitle: '닫기',
  });

  // Even if progress === 100 somehow accompanies error, error must take precedence
  assert.equal(
    resolveCritiqueToastViewState({ ...errorStatus, progress: 100 }).phase,
    'error',
  );

  const cancelledStatus = {
    photo_id: 'photo-1',
    step: 0,
    total_steps: 4,
    message: '비평 생성이 사용자에 의해 중단되었습니다.',
    progress: 0,
    status: 'cancelled',
  };
  assert.equal(isTerminalCritiqueStatus(cancelledStatus), true);
  assert.deepEqual(resolveCritiqueToastViewState(cancelledStatus), {
    phase: 'cancelled',
    isTerminal: true,
    title: '비평 생성이 사용자에 의해 중단되었습니다.',
    progress: 0,
    accentColor: 'var(--text-muted)',
    closeButtonTitle: '닫기',
  });

  const completedStatus = {
    photo_id: 'photo-1',
    step: 4,
    total_steps: 4,
    message: '비평 완료',
    progress: 100,
    status: 'completed',
  };
  assert.deepEqual(resolveCritiqueToastViewState(completedStatus), {
    phase: 'completed',
    isTerminal: true,
    title: '비평 생성 완료',
    progress: 100,
    accentColor: 'var(--accent-focal)',
    closeButtonTitle: '닫기',
  });

  const processingView = resolveCritiqueToastViewState({
    photo_id: 'photo-1',
    step: 2,
    total_steps: 4,
    message: '비평 작성 중',
    progress: 50,
    status: 'processing',
  });
  assert.equal(processingView.phase, 'processing');
  assert.equal(processingView.isTerminal, false);
  assert.equal(processingView.title, '비평 작성 중');
  assert.equal(processingView.progress, 50);
  assert.equal(processingView.closeButtonTitle, '비평 중단');

  const initialNullView = resolveCritiqueToastViewState(null);
  assert.equal(initialNullView.phase, 'processing');
  assert.equal(initialNullView.isTerminal, false);
  assert.equal(initialNullView.progress, 5);
});

test('TC-CRT-19.2: pollAndRecoverCritiqueWith propagates backend error immediately without 52.5s loop and tolerates transient network errors', async () => {
  let pollCount = 0;
  const controller = new AbortController();

  await assert.rejects(
    () =>
      pollAndRecoverCritiqueWith(
        'photo-err',
        controller.signal,
        async () => {
          pollCount += 1;
          return {
            photo_id: 'photo-err',
            step: 0,
            total_steps: 4,
            message: '오류 발생: Out of memory',
            progress: 0,
            status: 'error',
          };
        },
        { maxAttempts: 35, intervalMs: 1 },
      ),
    (err) => err instanceof CritiqueRecoveryError && err.message === '오류 발생: Out of memory',
  );
  assert.equal(pollCount, 1);

  // Empty critique on completed must also fail fast rather than polling 35 times
  let emptyCompletedCount = 0;
  await assert.rejects(
    () =>
      pollAndRecoverCritiqueWith(
        'photo-empty',
        controller.signal,
        async () => {
          emptyCompletedCount += 1;
          return {
            photo_id: 'photo-empty',
            step: 4,
            total_steps: 4,
            message: '비평 완료',
            progress: 100,
            status: 'completed',
            critique: '   ',
          };
        },
        { maxAttempts: 10, intervalMs: 1 },
      ),
    (err) => err instanceof CritiqueRecoveryError,
  );
  assert.equal(emptyCompletedCount, 1);

  // Transient network drop followed by backend error still propagates error immediately once reached
  let transientThenErrCount = 0;
  await assert.rejects(
    () =>
      pollAndRecoverCritiqueWith(
        'photo-net',
        controller.signal,
        async () => {
          transientThenErrCount += 1;
          if (transientThenErrCount === 1) {
            throw new Error('ECONNREFUSED');
          }
          return {
            photo_id: 'photo-net',
            step: 0,
            total_steps: 4,
            message: '오류 발생: Model load failed',
            progress: 0,
            status: 'error',
          };
        },
        { maxAttempts: 10, intervalMs: 1 },
      ),
    (err) => err instanceof CritiqueRecoveryError && err.message === '오류 발생: Model load failed',
  );
  assert.equal(transientThenErrCount, 2);

  // Repeated idle stops early at maxConsecutiveIdle instead of 35 attempts
  let idleCount = 0;
  const idleResult = await pollAndRecoverCritiqueWith(
    'photo-idle',
    controller.signal,
    async () => {
      idleCount += 1;
      return {
        photo_id: 'photo-idle',
        step: 0,
        total_steps: 4,
        message: '준비 중...',
        progress: 0,
        status: 'idle',
      };
    },
    { maxAttempts: 35, intervalMs: 1, maxConsecutiveIdle: 3 },
  );
  assert.deepEqual(idleResult, { status: 'timeout', critique: null });
  assert.equal(idleCount, 3);
});

test('TC-CRT-19.3: recoverInterruptedCritique preserves existing critique on cancel/abort and only reports failure on error/timeout', async () => {
  const existingCritique = '기존 저장된 비평 본문입니다.';
  let currentCritique = existingCritique;
  let failureCount = 0;
  const invalidatedIds = [];

  // Case 1: Backend status is 'cancelled' -> must NOT overwrite existing critique with error text
  const controllerCancel = new AbortController();
  await recoverInterruptedCritique(
    {
      photoId: 'photo-1',
      signal: controllerCancel.signal,
      recoverCritique: (id, sig) =>
        pollAndRecoverCritiqueWith(
          id,
          sig,
          async () => ({
            photo_id: id,
            step: 0,
            total_steps: 4,
            message: '비평 생성이 사용자에 의해 중단되었습니다.',
            progress: 0,
            status: 'cancelled',
          }),
          { maxAttempts: 5, intervalMs: 1 },
        ),
      getSelectedPhotoId: () => 'photo-1',
      onRecoveredCritique: (text) => {
        currentCritique = text;
      },
      onRecoveryFailed: () => {
        failureCount += 1;
        currentCritique = '비평을 생성하는 도중 오류가 발생했습니다.';
      },
      invalidateCritiqueQueries: (id) => invalidatedIds.push(id),
    },
    new Error('Network dropped during cancel'),
  );
  assert.equal(failureCount, 0);
  assert.equal(currentCritique, existingCritique);
  assert.deepEqual(invalidatedIds, ['photo-1']);

  // Case 2: Backend status is 'error' -> must call onRecoveryFailed immediately
  const origWarn = console.warn;
  const origError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    await recoverInterruptedCritique(
      {
        photoId: 'photo-1',
        signal: new AbortController().signal,
        recoverCritique: (id, sig) =>
          pollAndRecoverCritiqueWith(
            id,
            sig,
            async () => ({
              photo_id: id,
              step: 0,
              total_steps: 4,
              message: '오류 발생: GPU timeout',
              progress: 0,
              status: 'error',
            }),
            { maxAttempts: 5, intervalMs: 1 },
          ),
        getSelectedPhotoId: () => 'photo-1',
        onRecoveredCritique: (text) => {
          currentCritique = text;
        },
        onRecoveryFailed: () => {
          failureCount += 1;
          currentCritique = '비평을 생성하는 도중 오류가 발생했습니다.';
        },
        invalidateCritiqueQueries: (id) => invalidatedIds.push(id),
      },
      new Error('HTTP 500'),
    );
  } finally {
    console.warn = origWarn;
    console.error = origError;
  }
  assert.equal(failureCount, 1);
  assert.equal(currentCritique, '비평을 생성하는 도중 오류가 발생했습니다.');

  // Case 3: Backend status recovers with completed critique -> updates critique & invalidates
  await recoverInterruptedCritique(
    {
      photoId: 'photo-1',
      signal: new AbortController().signal,
      recoverCritique: (id, sig) =>
        pollAndRecoverCritiqueWith(
          id,
          sig,
          async () => ({
            photo_id: id,
            step: 4,
            total_steps: 4,
            message: '비평 완료',
            progress: 100,
            status: 'completed',
            critique: '복구된 신규 비평',
          }),
          { maxAttempts: 5, intervalMs: 1 },
        ),
      getSelectedPhotoId: () => 'photo-1',
      onRecoveredCritique: (text) => {
        currentCritique = text;
      },
      onRecoveryFailed: () => {
        failureCount += 1;
      },
      invalidateCritiqueQueries: (id) => invalidatedIds.push(id),
    },
    new Error('Sleep disconnect'),
  );
  assert.equal(failureCount, 1);
  assert.equal(currentCritique, '복구된 신규 비평');
});

test('TC-CRT-19.4: GlobalCritiqueToast, pollAndRecoverCritique, and usePhotoDetail wire DEFECT-07 helpers in real execution', async (t) => {
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origGetPhotoDetail = api.getPhotoDetail;
  const origGetPhotoCritique = api.getPhotoCritique;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origWarn = console.warn;
  const origError = console.error;
  const initialState = useAppStore.getState();

  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });

  t.after(async () => {
    await queryClient.cancelQueries();
    await React.act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    queryClient.clear();
    helpers.clearAllPhotoJobCleanupTimers(helpers.activeCritiqueCleanupTimers);
    api.getCritiqueStatus = origGetCritiqueStatus;
    api.getPhotoDetail = origGetPhotoDetail;
    api.getPhotoCritique = origGetPhotoCritique;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    console.warn = origWarn;
    console.error = origError;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.setState({
      activeCritiqueJob: initialState.activeCritiqueJob,
      selectedPhotoId: initialState.selectedPhotoId,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
      apiPort: initialState.apiPort,
    });
    domEnv.restore();
  });

  // 1. GlobalCritiqueToast renders 'error', 'cancelled', and 'processing' states via resolveCritiqueToastViewState
  const cases = [
    {
      runKey: 101,
      payload: { photo_id: 'p-toast-19', step: 0, total_steps: 4, message: '오류 발생: CUDA Out of Memory', progress: 0, status: 'error' },
      expectedText: '오류 발생: CUDA Out of Memory',
      expectedTitle: '닫기',
      forbiddenText: '비평 생성 완료',
    },
    {
      runKey: 102,
      payload: { photo_id: 'p-toast-19', step: 0, total_steps: 4, message: '비평 생성이 사용자에 의해 중단되었습니다.', progress: 0, status: 'cancelled' },
      expectedText: '비평 생성이 사용자에 의해 중단되었습니다.',
      expectedTitle: '닫기',
      forbiddenText: '비평 생성 완료',
    },
    {
      runKey: 103,
      payload: { photo_id: 'p-toast-19', step: 2, total_steps: 4, message: '비평 작성 중', progress: 50, status: 'processing' },
      expectedText: '비평 작성 중',
      expectedTitle: '비평 중단',
      forbiddenText: '비평 생성 완료',
    },
  ];

  for (const item of cases) {
    api.getCritiqueStatus = async () => item.payload;
    await React.act(async () => {
      useAppStore.setState({
        selectedPhotoId: null,
        activeCritiqueJob: { photoId: 'p-toast-19', fileName: 'toast19.jpg', runKey: item.runKey },
        generatingCritiquePhotoIds: item.payload.status === 'processing' ? new Set(['p-toast-19']) : new Set(),
      });
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(GlobalCritiqueToast, { key: `toast-${item.runKey}` }),
        ),
      );
      await Promise.resolve();
    });
    const renderedText = domEnv.collectText();
    assert.equal(renderedText.includes(item.expectedText), true);
    assert.equal(renderedText.includes(item.forbiddenText), false);
    assert.ok(domEnv.findByAttribute('title', item.expectedTitle));
  }

  // 2. pollAndRecoverCritique propagates backend error immediately without hardcoded '비평 생성 오류'
  let hookRecoveryCalls = 0;
  api.getCritiqueStatus = async (photoId) => {
    hookRecoveryCalls += 1;
    return {
      photo_id: photoId,
      step: 0,
      total_steps: 4,
      message: '오류 발생: OOM',
      progress: 0,
      status: 'error',
    };
  };
  await assert.rejects(
    () => pollAndRecoverCritique('p-hook-err', new AbortController().signal),
    (err) => err instanceof CritiqueRecoveryError && err.message === '오류 발생: OOM',
  );
  assert.equal(hookRecoveryCalls, 1);

  // 3. usePhotoDetail wires recoverInterruptedCritique cleanly on 'cancelled' vs 'error'
  configureApiPortProvider(() => 43210);
  console.warn = () => {};
  console.error = () => {};

  api.getPhotoDetail = async (id) => ({
    id,
    file_name: 'recover19.jpg',
    file_path: '/photos/recover19.jpg',
    file_size: 1024,
    mime_type: 'image/jpeg',
    is_favorite: false,
    metadata: null,
    ai_analysis: {
      caption: 'Existing caption',
      tags: ['street'],
      aesthetic_tags: [],
      is_user_edited: false,
      critique: '기존 저장된 비평 본문입니다.',
      critique_en: null,
      overall_score: 85,
      iaa_score: 86,
      iqa_score: 84,
      ista_score: 85,
      critique_updated_at: '2026-12-13T10:00:00Z',
    },
  });

  let latestDetail = null;
  function DetailProbe() {
    latestDetail = usePhotoDetail();
    return null;
  }

  await React.act(async () => {
    useAppStore.setState({
      apiPort: 43210,
      selectedPhotoId: 'photo-19-recover',
      activeCritiqueJob: null,
      generatingCritiquePhotoIds: new Set(),
    });
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(DetailProbe)),
    );
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(latestDetail?.critique, '기존 저장된 비평 본문입니다.');

  // Backend cancelled during network drop -> preserves existing critique, no error set
  api.getPhotoCritique = async () => {
    throw new Error('Network dropped');
  };
  api.getCritiqueStatus = async (id) => ({
    photo_id: id,
    step: 0,
    total_steps: 4,
    message: '비평 생성이 사용자에 의해 중단되었습니다.',
    progress: 0,
    status: 'cancelled',
  });
  await React.act(async () => {
    await latestDetail.handleRequestCritique();
  });
  assert.equal(latestDetail.critique, '기존 저장된 비평 본문입니다.');
  assert.equal(latestDetail.critiqueError, null);

  // Backend error during network drop -> preserves existing critique and sets critiqueError
  api.getCritiqueStatus = async (id) => ({
    photo_id: id,
    step: 0,
    total_steps: 4,
    message: '오류 발생: GPU timeout',
    progress: 0,
    status: 'error',
  });
  await React.act(async () => {
    await latestDetail.handleRequestCritique();
  });
  assert.equal(latestDetail.critique, '기존 저장된 비평 본문입니다.');
  assert.equal(latestDetail.critiqueError, '비평을 생성하는 도중 오류가 발생했습니다.');

  await React.act(async () => {
    root.unmount();
  });
});

test('REFACTOR-09.1: normalizeCritiqueProgress and resolveCritiqueToastViewState clamp non-finite, negative, and >100 progress values to 0..100 integers', () => {
  assert.equal(normalizeCritiqueProgress(Number.NaN), 0);
  assert.equal(normalizeCritiqueProgress(Number.NaN, 5), 5);
  assert.equal(normalizeCritiqueProgress(Number.POSITIVE_INFINITY, 5), 5);
  assert.equal(normalizeCritiqueProgress(Number.NEGATIVE_INFINITY, 5), 5);
  assert.equal(normalizeCritiqueProgress(-5), 0);
  assert.equal(normalizeCritiqueProgress(150), 100);
  assert.equal(normalizeCritiqueProgress(42.6), 43);

  const baseProcessing = {
    photo_id: 'photo-bounds',
    step: 2,
    total_steps: 4,
    message: '진행 중',
    status: 'processing',
  };

  for (const rawProgress of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5, 150, 42.6]) {
    const view = resolveCritiqueToastViewState({ ...baseProcessing, progress: rawProgress });
    assert.equal(view.phase, 'processing');
    assert.equal(Number.isInteger(view.progress), true);
    assert.equal(view.progress >= 0 && view.progress <= 100, true);
  }

  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: Number.NaN }).progress, 5);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: Number.POSITIVE_INFINITY }).progress, 5);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: -5 }).progress, 5);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: 150 }).progress, 100);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: 42.6 }).progress, 43);

  assert.equal(
    resolveCritiqueToastViewState({ ...baseProcessing, status: 'completed', progress: 150 }).progress,
    100,
  );
  assert.equal(
    resolveCritiqueToastViewState({ ...baseProcessing, status: 'completed', progress: Number.POSITIVE_INFINITY }).progress,
    100,
  );
});

test('TC-CRT-49.1: DEFECT-20 pollAndRecoverCritiqueWith rejects stale completed DB fallbacks and triggers onRecoveryFailed', async () => {
  const origWarn = console.warn;
  const origError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    // Case 1: baselineUpdatedAt matches SQLite naive UTC timestamp even within clock-skew window
    const nowMs = Date.now();
    const recentBaselineIso = new Date(nowMs - 1000).toISOString();
    const naiveSameInstant = recentBaselineIso.replace('Z', '');
    let stalePolls = 0;
    const staleResult = await pollAndRecoverCritiqueWith(
      'photo-stale-same',
      new AbortController().signal,
      async () => {
        stalePolls += 1;
        return {
          photo_id: 'photo-stale-same',
          step: 3,
          total_steps: 3,
          message: '비평 완료',
          progress: 100,
          status: 'completed',
          critique: 'OLD_STALE_CRITIQUE_FROM_LAST_WEEK',
          critique_updated_at: naiveSameInstant,
        };
      },
      {
        maxAttempts: 10,
        intervalMs: 1,
        maxConsecutiveIdle: 3,
        baselineUpdatedAt: recentBaselineIso,
        requestStartedAtMs: nowMs,
      },
    );
    assert.deepEqual(staleResult, { status: 'timeout', critique: null });
    assert.equal(stalePolls, 3);

    // Case 2: baselineUpdatedAt exists, but completed response omits critique_updated_at -> rejected as stale
    let missingTsPolls = 0;
    let recoveredCount = 0;
    let failedCount = 0;
    await recoverInterruptedCritique(
      {
        photoId: 'photo-missing-ts',
        signal: new AbortController().signal,
        baselineUpdatedAt: '2026-12-08T10:00:00Z',
        requestStartedAtMs: nowMs,
        recoverCritique: (id, sig, opts) =>
          pollAndRecoverCritiqueWith(
            id,
            sig,
            async () => {
              missingTsPolls += 1;
              return {
                photo_id: id,
                step: 3,
                total_steps: 3,
                message: '비평 완료',
                progress: 100,
                status: 'completed',
                critique: 'OLD_CRITIQUE_WITHOUT_TIMESTAMP',
              };
            },
            { maxAttempts: 5, intervalMs: 1, maxConsecutiveIdle: 2, ...opts },
          ),
        getSelectedPhotoId: () => 'photo-missing-ts',
        onRecoveredCritique: () => {
          recoveredCount += 1;
        },
        onRecoveryFailed: () => {
          failedCount += 1;
        },
        invalidateCritiqueQueries: () => {},
      },
      new Error('POST failed before start_run'),
    );
    assert.equal(missingTsPolls, 2);
    assert.equal(recoveredCount, 0);
    assert.equal(failedCount, 1);

    // Case 3: No baselineUpdatedAt cached, but critique_updated_at predates requestStartedAtMs -> rejected as stale
    const oldTsResult = await pollAndRecoverCritiqueWith(
      'photo-old-ts',
      new AbortController().signal,
      async () => ({
        photo_id: 'photo-old-ts',
        step: 3,
        total_steps: 3,
        message: '비평 완료',
        progress: 100,
        status: 'completed',
        critique: 'LAST_WEEK_CRITIQUE',
        critique_updated_at: '2026-12-01T00:00:00',
      }),
      {
        maxAttempts: 5,
        intervalMs: 1,
        maxConsecutiveIdle: 2,
        baselineUpdatedAt: null,
        requestStartedAtMs: nowMs,
      },
    );
    assert.deepEqual(oldTsResult, { status: 'timeout', critique: null });

    // Case 4: Stale poll followed by real backend processing -> fresh timestamp (within minor clock skew) recovers!
    let mixedPolls = 0;
    const freshIso = new Date(nowMs - 2000).toISOString();
    const mixedResult = await pollAndRecoverCritiqueWith(
      'photo-mixed-recover',
      new AbortController().signal,
      async () => {
        mixedPolls += 1;
        if (mixedPolls === 1) {
          return {
            photo_id: 'photo-mixed-recover',
            step: 3,
            total_steps: 3,
            message: '비평 완료',
            progress: 100,
            status: 'completed',
            critique: 'OLD_STALE_CRITIQUE',
            critique_updated_at: '2026-12-01T00:00:00Z',
          };
        }
        if (mixedPolls === 2) {
          return {
            photo_id: 'photo-mixed-recover',
            step: 2,
            total_steps: 3,
            message: '지각 앵커 추출 중',
            progress: 40,
            status: 'processing',
          };
        }
        return {
          photo_id: 'photo-mixed-recover',
          step: 3,
          total_steps: 3,
          message: '비평 완료',
          progress: 100,
          status: 'completed',
          critique: 'FRESH_RECOVERED_CRITIQUE',
          critique_updated_at: freshIso,
        };
      },
      {
        maxAttempts: 5,
        intervalMs: 1,
        maxConsecutiveIdle: 2,
        baselineUpdatedAt: '2026-12-01T00:00:00Z',
        requestStartedAtMs: nowMs,
      },
    );
    assert.deepEqual(mixedResult, { status: 'completed', critique: 'FRESH_RECOVERED_CRITIQUE' });
    assert.equal(mixedPolls, 3);

    // Case 5: First-time critique (no baselineUpdatedAt) recovers cleanly both with fresh timestamp and omitted timestamp
    const firstTimeNoTs = await pollAndRecoverCritiqueWith(
      'photo-first-no-ts',
      new AbortController().signal,
      async () => ({
        photo_id: 'photo-first-no-ts',
        step: 3,
        total_steps: 3,
        message: '비평 완료',
        progress: 100,
        status: 'completed',
        critique: 'FIRST_TIME_CRITIQUE_NO_TS',
      }),
      {
        maxAttempts: 3,
        intervalMs: 1,
        baselineUpdatedAt: null,
        requestStartedAtMs: nowMs,
      },
    );
    assert.deepEqual(firstTimeNoTs, { status: 'completed', critique: 'FIRST_TIME_CRITIQUE_NO_TS' });
  } finally {
    console.warn = origWarn;
    console.error = origError;
  }
});

test('TC-CRT-49.2: DEFECT-20 executeCritiqueRequest and usePhotoDetail block stale DB fallback false success and recover fresh completions', async (t) => {
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origGetPhotoDetail = api.getPhotoDetail;
  const origGetPhotoCritique = api.getPhotoCritique;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origWarn = console.warn;
  const origError = console.error;
  const initialState = useAppStore.getState();

  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  console.warn = () => {};
  console.error = () => {};

  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });

  t.after(async () => {
    await queryClient.cancelQueries();
    await React.act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    queryClient.clear();
    helpers.clearAllPhotoJobCleanupTimers(helpers.activeCritiqueCleanupTimers);
    api.getCritiqueStatus = origGetCritiqueStatus;
    api.getPhotoDetail = origGetPhotoDetail;
    api.getPhotoCritique = origGetPhotoCritique;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    console.warn = origWarn;
    console.error = origError;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.setState({
      activeCritiqueJob: initialState.activeCritiqueJob,
      selectedPhotoId: initialState.selectedPhotoId,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
      apiPort: initialState.apiPort,
    });
    domEnv.restore();
  });

  // 1. Direct executeCritiqueRequest with fast polling verifies baselineUpdatedAt + requestStartedAtMs propagation
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  let activeText = '기존 비평입니다.';
  let recordedError = null;

  await helpers.executeCritiqueRequest({
    photoId: 'photo-req-stale',
    baselineUpdatedAt: '2026-12-10T08:00:00Z',
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-req-stale',
    requestCritique: async () => {
      throw new Error('Backend restarted before start_run');
    },
    recoverCritique: (id, sig, opts) =>
      pollAndRecoverCritiqueWith(
        id,
        sig,
        async () => ({
          photo_id: id,
          step: 3,
          total_steps: 3,
          message: '비평 완료',
          progress: 100,
          status: 'completed',
          critique: 'OLD_STALE_CRITIQUE_FROM_LAST_WEEK',
          critique_updated_at: '2026-12-10T08:00:00',
        }),
        { maxAttempts: 5, intervalMs: 1, maxConsecutiveIdle: 2, ...opts },
      ),
    recoverInterruptedCritique,
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: () => {},
    getActiveCritiqueJobPhotoId: () => 'photo-req-stale',
    onSetActiveCritiqueText: (text) => {
      activeText = text;
    },
    onSetError: (_id, msg) => {
      recordedError = msg;
    },
    onClearError: () => {
      recordedError = null;
    },
    invalidateCritiqueQueries: () => {},
  });
  assert.equal(activeText, '기존 비평입니다.');
  assert.equal(recordedError, helpers.DEFAULT_CRITIQUE_ERROR_MESSAGE);
  helpers.clearAllPhotoJobCleanupTimers(timersByPhoto);

  // 2. Real usePhotoDetail integration: existing critique re-analysis failure + DB fallback must surface error
  configureApiPortProvider(() => 43210);
  const existingUpdatedAt = '2026-12-13T10:00:00Z';
  let currentPhotoCritique = '기존 저장된 비평 본문입니다.';
  let currentPhotoUpdatedAt = existingUpdatedAt;

  api.getPhotoDetail = async (id) => ({
    id,
    file_name: 'reanalyze20.jpg',
    file_path: '/photos/reanalyze20.jpg',
    file_size: 2048,
    mime_type: 'image/jpeg',
    is_favorite: false,
    metadata: null,
    ai_analysis: {
      caption: 'Caption',
      tags: ['portrait'],
      aesthetic_tags: [],
      is_user_edited: false,
      critique: currentPhotoCritique,
      critique_en: null,
      overall_score: 88,
      iaa_score: 90,
      iqa_score: 85,
      ista_score: 86,
      critique_updated_at: currentPhotoUpdatedAt,
    },
  });

  let latestDetail = null;
  function DetailProbe20() {
    latestDetail = usePhotoDetail();
    return null;
  }

  await React.act(async () => {
    useAppStore.setState({
      apiPort: 43210,
      selectedPhotoId: 'photo-20-reanalyze',
      activeCritiqueJob: null,
      generatingCritiquePhotoIds: new Set(),
    });
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(DetailProbe20)),
    );
  });
  await React.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  assert.equal(latestDetail?.critique, '기존 저장된 비평 본문입니다.');

  // Speed up recovery polling via setTimeout patch scoped to 1500ms recovery interval?
  // Instead, use a short wait: 3 stale polls * 1500ms = 3000ms (2 intervals between 3 attempts).
  api.getPhotoCritique = async () => {
    throw new Error('500 Internal Server Error before start_run');
  };
  api.getCritiqueStatus = async (id) => ({
    photo_id: id,
    step: 3,
    total_steps: 3,
    message: '비평 완료',
    progress: 100,
    status: 'completed',
    critique: 'OLD_STALE_CRITIQUE_FROM_LAST_WEEK',
    critique_updated_at: '2026-12-13T10:00:00',
  });

  await React.act(async () => {
    await latestDetail.handleRequestCritique();
  });
  assert.equal(latestDetail.critique, '기존 저장된 비평 본문입니다.');
  assert.equal(latestDetail.critiqueError, helpers.DEFAULT_CRITIQUE_ERROR_MESSAGE);

  // 3. Re-analysis recovers properly when backend actually completes with a fresh critique_updated_at
  const freshCompletedAt = new Date(Date.now() + 1000).toISOString();
  currentPhotoCritique = '새로운 AI 비평 본문입니다.';
  currentPhotoUpdatedAt = freshCompletedAt;
  api.getCritiqueStatus = async (id) => ({
    photo_id: id,
    step: 3,
    total_steps: 3,
    message: '비평 완료',
    progress: 100,
    status: 'completed',
    critique: '새로운 AI 비평 본문입니다.',
    critique_updated_at: freshCompletedAt,
  });

  await React.act(async () => {
    await latestDetail.handleRequestCritique();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  assert.equal(latestDetail.critique, '새로운 AI 비평 본문입니다.');
  assert.equal(latestDetail.critiqueError, null);
});
