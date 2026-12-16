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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, configureApiPortProvider } from '../../src/services/api.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import {
  abortCritiqueControllerForPhoto,
  activeCritiqueAbortControllers,
  activeCritiqueCleanupTimers,
  activeCritiquePhotoPaths,
  clearAllPhotoJobCleanupTimers,
  clearCritiqueError,
  clearPhotoDetailCritiqueCache,
  DEFAULT_CRITIQUE_ERROR_MESSAGE,
  executeCritiqueCancellation,
  executeCritiqueDeletion,
  executeCritiqueRequest,
  setCritiqueError,
} from '../../src/utils/critiqueRequestHelpers.ts';
import {
  pollAndRecoverCritiqueWith,
  recoverInterruptedCritique,
  syncCritiquesOnWakeUp,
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

const { PhotoCritiqueView } = await import('../../src/components/detail/PhotoCritiqueView.tsx');
const { DetailPanel } = await import('../../src/components/DetailPanel.tsx');
const { CritiqueView } = await import('../../src/components/CritiqueView.tsx');
const { usePhotoDetail } = await import('../../src/hooks/usePhotoDetail.ts');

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
    collectText: (node = rootContainer) => collectTextFromNode(node),
    findByAttribute: (attr, val) => findFirst((node) => node.getAttribute?.(attr) === val),
    triggerClick,
    restore: () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    },
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeQueryClient() {
  const cache = new Map();
  const operations = [];
  return {
    cache,
    operations,
    setQueryData(queryKey, updater) {
      const serialized = JSON.stringify(queryKey);
      const prev = cache.get(serialized);
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next !== undefined) {
        cache.set(serialized, next);
      }
      operations.push({ type: 'set', queryKey });
      return next;
    },
    invalidateQueries({ queryKey }) {
      operations.push({ type: 'invalidate', queryKey });
    },
  };
}

function makePhotoDetail(id, critiqueText) {
  return {
    id,
    file_name: `${id}.jpg`,
    file_path: `/photos/${id}.jpg`,
    file_size: 1024,
    mime_type: 'image/jpeg',
    is_favorite: false,
    metadata: {
      width: 4000,
      height: 3000,
      color_space: 'sRGB',
      camera_model: 'Sony A7R V',
      lens_model: 'FE 35mm F1.4 GM',
      f_number: 1.4,
      focal_length: 35,
      focal_length_35mm: 35,
      crop_factor: 1,
      sensor_format: 'Full Frame',
      shutter_speed: '1/250',
      iso: 100,
      capture_date: '2026-12-01T12:00:00',
    },
    ai_analysis: {
      caption: 'Street scene',
      tags: ['street'],
      aesthetic_tags: [],
      is_user_edited: false,
      critique: critiqueText,
      critique_en: critiqueText ? 'English anchor' : null,
      overall_score: critiqueText ? 88 : null,
      iaa_score: critiqueText ? 90 : null,
      iqa_score: critiqueText ? 85 : null,
      ista_score: critiqueText ? 87 : null,
      critique_updated_at: critiqueText ? '2026-12-01T12:05:00' : null,
    },
  };
}

test('TC-CRT-23.1: PhotoCritiqueView, DetailPanel, usePhotoDetail, CritiqueView, and useAppStore execute DEFECT-11 fixes cleanly', async (t) => {
  // 1. PhotoCritiqueView + CritiqueErrorBanner SSR renders alert banner alongside existing critique
  const ssrMarkup = renderToStaticMarkup(
    React.createElement(PhotoCritiqueView, {
      photoId: 'p-ssr-23',
      critique: '기존 비평 본문',
      critiqueError: '비평 생성 실패',
      loadingCritique: false,
      onRequestCritique: () => {},
      onDismissCritiqueError: () => {},
    }),
  );
  assert.equal(ssrMarkup.includes('role="alert"'), true);
  assert.equal(ssrMarkup.includes('비평 생성 실패'), true);
  assert.equal(ssrMarkup.includes('title="오류 닫기"'), true);
  assert.equal(ssrMarkup.includes('전체 비평 읽기'), true);

  const domEnv = createMinimalReactDomEnv();
  const origGetPhotoDetail = api.getPhotoDetail;
  const origGetPhotoCritique = api.getPhotoCritique;
  const origGetCritiqueStatus = api.getCritiqueStatus;
  const origCancelCritique = api.cancelCritique;
  const origGetCritiques = api.getCritiques;
  const origDeleteCritique = api.deleteCritique;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origConfirm = globalThis.confirm;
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
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    clearAllPhotoJobCleanupTimers(activeCritiqueCleanupTimers);
    api.getPhotoDetail = origGetPhotoDetail;
    api.getPhotoCritique = origGetPhotoCritique;
    api.getCritiqueStatus = origGetCritiqueStatus;
    api.cancelCritique = origCancelCritique;
    api.getCritiques = origGetCritiques;
    api.deleteCritique = origDeleteCritique;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    globalThis.confirm = origConfirm;
    console.warn = origWarn;
    console.error = origError;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.setState({
      apiPort: initialState.apiPort,
      selectedPhotoId: initialState.selectedPhotoId,
      activeCritiqueJob: initialState.activeCritiqueJob,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  });

  // 2. DetailPanel wires critiqueError & onDismissCritiqueError into PhotoCritiqueView
  configureApiPortProvider(() => 43210);
  console.warn = () => {};
  console.error = () => {};
  api.getPhotoDetail = async (id) => makePhotoDetail(id, 'Saved critique A');
  api.getPhotoCritique = async () => {
    throw new Error('HTTP 500');
  };
  api.getCritiqueStatus = async (id) => ({
    photo_id: id,
    step: 0,
    total_steps: 4,
    message: '오류 발생: GPU timeout',
    progress: 0,
    status: 'error',
  });

  await React.act(async () => {
    useAppStore.setState({
      apiPort: 43210,
      selectedPhotoId: 'photo-dp-23',
      activeCritiqueJob: null,
      generatingCritiquePhotoIds: new Set(),
    });
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(DetailPanel)),
    );
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

  const reanalyzeBtn = domEnv.findByAttribute('title', 'AI 비평 다시 분석');
  assert.ok(reanalyzeBtn, 'Expected DetailPanel PhotoCritiqueView reanalyze button');
  await React.act(async () => {
    await domEnv.triggerClick(reanalyzeBtn);
  });

  const dpAlert = domEnv.findByAttribute('role', 'alert');
  assert.ok(dpAlert, 'Expected CritiqueErrorBanner inside DetailPanel after failure');
  assert.equal(domEnv.collectText(dpAlert).includes(DEFAULT_CRITIQUE_ERROR_MESSAGE), true);
  assert.equal(domEnv.collectText().includes('전체 비평 읽기'), true);

  const dismissBtn = domEnv.findByAttribute('title', '오류 닫기');
  assert.ok(dismissBtn);
  await React.act(async () => {
    domEnv.triggerClick(dismissBtn);
  });
  assert.equal(domEnv.findByAttribute('role', 'alert'), null);

  // 3. usePhotoDetail isolates AbortController per photoId and useAppStore.cancelActiveCritique aborts only target photo
  const signalsByPhoto = {};
  const deferredByPhoto = {
    'photo-iso-a': createDeferred(),
    'photo-iso-b': createDeferred(),
  };
  const cancelledIds = [];
  api.getPhotoCritique = (id, signal) => {
    signalsByPhoto[id] = signal;
    return deferredByPhoto[id].promise;
  };
  api.cancelCritique = async (id) => {
    cancelledIds.push(id);
    return { photo_id: id, status: 'cancelled', message: 'cancelled' };
  };

  let latestHook = null;
  function HookProbe() {
    latestHook = usePhotoDetail();
    return null;
  }

  await React.act(async () => {
    useAppStore.setState({
      selectedPhotoId: 'photo-iso-a',
      activeCritiqueJob: null,
      generatingCritiquePhotoIds: new Set(),
    });
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(HookProbe)),
    );
  });
  let reqIsoA;
  await React.act(async () => {
    reqIsoA = latestHook.handleRequestCritique();
  });

  await React.act(async () => {
    useAppStore.setState({ selectedPhotoId: 'photo-iso-b' });
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(HookProbe)),
    );
  });
  let reqIsoB;
  await React.act(async () => {
    reqIsoB = latestHook.handleRequestCritique();
  });

  assert.equal(signalsByPhoto['photo-iso-a'].aborted, false);
  assert.equal(signalsByPhoto['photo-iso-b'].aborted, false);

  await React.act(async () => {
    await useAppStore.getState().cancelActiveCritique('photo-iso-a');
  });
  assert.equal(signalsByPhoto['photo-iso-a'].aborted, true);
  assert.equal(signalsByPhoto['photo-iso-b'].aborted, false);
  assert.deepEqual(cancelledIds, ['photo-iso-a']);

  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  deferredByPhoto['photo-iso-a'].reject(abortErr);
  deferredByPhoto['photo-iso-b'].resolve({
    status: 'completed',
    critique: 'Done B',
    critique_updated_at: '2026-12-13T10:00:00Z',
  });
  await React.act(async () => {
    await Promise.all([reqIsoA, reqIsoB]);
  });

  // 4. CritiqueView deletion clears ['photoDetail', id] cache and invalidates ['photos']
  queryClient.setQueryData(['photoDetail', 'photo-cv-del'], makePhotoDetail('photo-cv-del', 'Old critique'));
  const invalidatedKeys = [];
  const origInvalidate = queryClient.invalidateQueries.bind(queryClient);
  queryClient.invalidateQueries = (opts) => {
    invalidatedKeys.push(JSON.stringify(opts?.queryKey));
    return origInvalidate(opts);
  };
  api.getCritiques = async () => [
    {
      photo_id: 'photo-cv-del',
      file_name: 'del.jpg',
      file_path: '/photos/del.jpg',
      critique: 'Old critique',
      critique_updated_at: '2026-12-13T10:00:00Z',
      overall_score: 85,
      iaa_score: 88,
      iqa_score: 82,
      ista_score: 84,
    },
  ];
  api.deleteCritique = async (id) => ({ status: 'ok', photo_id: id });
  globalThis.confirm = () => true;

  await React.act(async () => {
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(CritiqueView)),
    );
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

  const cvDeleteBtn = domEnv.findByAttribute('title', '비평 삭제');
  assert.ok(cvDeleteBtn);
  await React.act(async () => {
    domEnv.triggerClick(cvDeleteBtn);
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

  const updatedDetail = queryClient.getQueryData(['photoDetail', 'photo-cv-del']);
  assert.equal(updatedDetail.ai_analysis.critique, null);
  assert.equal(invalidatedKeys.includes(JSON.stringify(['photos'])), true);

  await React.act(async () => {
    root.unmount();
  });
  configureApiPortProvider(() => useAppStore.getState().apiPort);
  useAppStore.setState({ apiPort: initialState.apiPort });
});

test('TC-CRT-23.2: requesting critique for photo B while photo A is generating preserves A signal and isolates active critique text', async () => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const deferredByPhoto = {
    'photo-a': createDeferred(),
    'photo-b': createDeferred(),
  };
  const signalsByPhoto = {};
  const invalidatedQueries = [];
  let selectedPhotoId = 'photo-a';
  let activeCritiqueText = null;
  let activeJob = null;
  let errorsByPhoto = {};

  const makeDeps = (photoId) => ({
    photoId,
    fileName: `${photoId}.jpg`,
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => selectedPhotoId,
    requestCritique: (id, signal) => {
      signalsByPhoto[id] = signal;
      return deferredByPhoto[id].promise;
    },
    recoverCritique: (id, signal) =>
      pollAndRecoverCritiqueWith(id, signal, async () => ({
        photo_id: id,
        step: 0,
        total_steps: 4,
        message: 'idle',
        progress: 0,
        status: 'idle',
      }), { maxAttempts: 1, intervalMs: 1 }),
    recoverInterruptedCritique,
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: (job) => {
      activeJob = job;
    },
    getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
    onSetActiveCritiqueText: (text) => {
      activeCritiqueText = text;
    },
    onSetError: (id, msg) => {
      errorsByPhoto = setCritiqueError(errorsByPhoto, id, msg);
    },
    onClearError: (id) => {
      errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
    },
    invalidateCritiqueQueries: (id) => invalidatedQueries.push(id),
  });

  const promiseA = executeCritiqueRequest(makeDeps('photo-a'));
  assert.equal(generatingIds.has('photo-a'), true);
  assert.equal(signalsByPhoto['photo-a'].aborted, false);

  // Switch to photo B and start critique B -> photo A must NOT be aborted!
  selectedPhotoId = 'photo-b';
  activeCritiqueText = null;
  const promiseB = executeCritiqueRequest(makeDeps('photo-b'));

  assert.equal(signalsByPhoto['photo-a'].aborted, false);
  assert.equal(signalsByPhoto['photo-b'].aborted, false);
  assert.equal(generatingIds.has('photo-a'), true);
  assert.equal(generatingIds.has('photo-b'), true);

  // Photo A finishes while user is viewing B -> B's active text stays null, A is invalidated
  deferredByPhoto['photo-a'].resolve({
    status: 'completed',
    critique: 'Critique for A',
    critique_updated_at: '2026-12-08T00:00:00Z',
  });
  await promiseA;
  assert.equal(activeCritiqueText, null);
  assert.equal(generatingIds.has('photo-a'), false);
  assert.equal(generatingIds.has('photo-b'), true);
  assert.deepEqual(invalidatedQueries, ['photo-a']);

  // Photo B finishes while user is viewing B
  deferredByPhoto['photo-b'].resolve({
    status: 'completed',
    critique: 'Critique for B',
    critique_updated_at: '2026-12-08T00:00:01Z',
  });
  await promiseB;
  assert.equal(activeCritiqueText, 'Critique for B');
  assert.equal(generatingIds.has('photo-b'), false);
  assert.deepEqual(invalidatedQueries, ['photo-a', 'photo-b']);
  assert.deepEqual(errorsByPhoto, {});

  clearAllPhotoJobCleanupTimers(timersByPhoto);
});

test('TC-CRT-23.3: cancelling photo A aborts only A, blocks duplicate self-abort, and protects retry ownership after toast cancel', async () => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const signalsByPhoto = {};
  const deferredA1 = createDeferred();
  const deferredA2 = createDeferred();
  const deferredB = createDeferred();
  let callCountA = 0;
  let activeJob = null;

  const makeDeps = (photoId, requestImpl) => ({
    photoId,
    fileName: `${photoId}.jpg`,
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => photoId,
    requestCritique: (id, signal) => {
      signalsByPhoto[id] = signal;
      return requestImpl(id, signal);
    },
    recoverCritique: async () => ({ status: 'aborted', critique: null }),
    recoverInterruptedCritique,
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: (job) => {
      activeJob = job;
    },
    getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
    onSetActiveCritiqueText: () => {},
    onSetError: () => {},
    onClearError: () => {},
    invalidateCritiqueQueries: () => {},
  });

  const reqA1 = executeCritiqueRequest(
    makeDeps('photo-a', () => {
      callCountA += 1;
      return deferredA1.promise;
    }),
  );
  // Duplicate click while A is generating must be ignored without aborting A1
  await executeCritiqueRequest(
    makeDeps('photo-a', () => {
      callCountA += 1;
      return deferredA1.promise;
    }),
  );
  assert.equal(callCountA, 1);
  assert.equal(signalsByPhoto['photo-a'].aborted, false);

  const reqB = executeCritiqueRequest(makeDeps('photo-b', () => deferredB.promise));
  assert.equal(activeJob?.photoId, 'photo-b');

  // Cancel A from DetailPanel -> only A is aborted, B keeps running and activeJob stays B
  await executeCritiqueCancellation({
    photoId: 'photo-a',
    controllersByPhoto,
    timersByPhoto,
    isMounted: () => true,
    cancelCritique: async () => ({ photo_id: 'photo-a', status: 'cancelled', message: 'cancelled' }),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
    clearActiveCritiqueJob: () => {
      activeJob = null;
    },
    onClearError: () => {},
    invalidateCritiqueQueries: () => {},
  });
  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  deferredA1.reject(abortErr);
  await reqA1;

  assert.equal(signalsByPhoto['photo-a'].aborted, true);
  assert.equal(signalsByPhoto['photo-b'].aborted, false);
  assert.equal(generatingIds.has('photo-a'), false);
  assert.equal(generatingIds.has('photo-b'), true);
  assert.equal(activeJob?.photoId, 'photo-b');

  // Simulate Toast cancel on B followed immediately by retry B2 before B1 settles
  const b1Signal = signalsByPhoto['photo-b'];
  const abortedB1 = abortCritiqueControllerForPhoto(controllersByPhoto, 'photo-b');
  assert.equal(abortedB1, true);
  assert.equal(b1Signal.aborted, true);
  generatingIds.delete('photo-b');
  activeJob = null;

  const reqB2 = executeCritiqueRequest(makeDeps('photo-b', () => deferredA2.promise));
  assert.equal(generatingIds.has('photo-b'), true);
  assert.equal(activeJob?.photoId, 'photo-b');

  // Late B1 AbortError settling MUST NOT delete B2's generating state or activeJob
  deferredB.reject(abortErr);
  await reqB;
  assert.equal(generatingIds.has('photo-b'), true);
  assert.equal(activeJob?.photoId, 'photo-b');

  deferredA2.resolve({
    status: 'completed',
    critique: 'B2 success',
    critique_updated_at: '2026-12-08T00:00:02Z',
  });
  await reqB2;
  assert.equal(generatingIds.has('photo-b'), false);

  clearAllPhotoJobCleanupTimers(timersByPhoto);
});

test('TC-CRT-23.4: critique errors stay isolated from critique body, survive photo switch, and clear on retry/wake-up', async () => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const existingCritiqueA = 'Existing valid critique A';
  let activeCritiqueText = existingCritiqueA;
  let selectedPhotoId = 'photo-a';
  let errorsByPhoto = {};
  let activeJob = null;

  const origWarn = console.warn;
  const origError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    const reqA = executeCritiqueRequest({
      photoId: 'photo-a',
      controllersByPhoto,
      timersByPhoto,
      isGenerating: (id) => generatingIds.has(id),
      isMounted: () => true,
      getSelectedPhotoId: () => selectedPhotoId,
      requestCritique: async () => {
        throw new Error('HTTP 500');
      },
      recoverCritique: (id, signal) =>
        pollAndRecoverCritiqueWith(
          id,
          signal,
          async () => ({
            photo_id: id,
            step: 0,
            total_steps: 4,
            message: '오류 발생: GPU timeout',
            progress: 0,
            status: 'error',
          }),
          { maxAttempts: 2, intervalMs: 1 },
        ),
      recoverInterruptedCritique,
      addGeneratingPhotoId: (id) => generatingIds.add(id),
      removeGeneratingPhotoId: (id) => generatingIds.delete(id),
      setActiveCritiqueJob: (job) => {
        activeJob = job;
      },
      getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
      onSetActiveCritiqueText: (text) => {
        activeCritiqueText = text;
      },
      onSetError: (id, msg) => {
        errorsByPhoto = setCritiqueError(errorsByPhoto, id, msg);
      },
      onClearError: (id) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
      },
      invalidateCritiqueQueries: () => {},
    });

    // User switches to photo B before photo A fails
    selectedPhotoId = 'photo-b';
    activeCritiqueText = null;
    await reqA;

    // B shows no error, and A records its error without overwriting A's critique text
    assert.equal(errorsByPhoto['photo-b'], undefined);
    assert.equal(errorsByPhoto['photo-a'], DEFAULT_CRITIQUE_ERROR_MESSAGE);
    assert.equal(activeCritiqueText, null);

    // Wake-up sync clears error on completed photo A even when another photo was selected
    await syncCritiquesOnWakeUp({
      activeJobPhotoId: null,
      generatingPhotoIds: [],
      selectedPhotoId: 'photo-b',
      getCritiqueStatus: async (id) => ({
        photo_id: id,
        step: 4,
        total_steps: 4,
        message: '완료',
        progress: 100,
        status: id === 'photo-a' ? 'completed' : 'idle',
        critique: id === 'photo-a' ? 'Recovered A' : null,
      }),
      isMounted: () => true,
      getSelectedPhotoId: () => selectedPhotoId,
      onCompleted: (id, text, isSelected) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
        if (isSelected) activeCritiqueText = text;
      },
      invalidateCritiqueQueries: () => {},
    });
    // photo-a was not in candidateIds because selected was photo-b, so simulate returning to A and waking up
    selectedPhotoId = 'photo-a';
    await syncCritiquesOnWakeUp({
      activeJobPhotoId: null,
      generatingPhotoIds: [],
      selectedPhotoId: 'photo-a',
      getCritiqueStatus: async (id) => ({
        photo_id: id,
        step: 4,
        total_steps: 4,
        message: '완료',
        progress: 100,
        status: 'completed',
        critique: 'Recovered A',
      }),
      isMounted: () => true,
      getSelectedPhotoId: () => selectedPhotoId,
      onCompleted: (id, text, isSelected) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
        if (isSelected) activeCritiqueText = text;
      },
      invalidateCritiqueQueries: () => {},
    });
    assert.equal(errorsByPhoto['photo-a'], undefined);
    assert.equal(activeCritiqueText, 'Recovered A');
  } finally {
    console.warn = origWarn;
    console.error = origError;
    clearAllPhotoJobCleanupTimers(timersByPhoto);
  }
});

test('TC-CRT-23.5: clearPhotoDetailCritiqueCache & executeCritiqueDeletion clear cached photoDetail critique synchronously and invalidate queries', async () => {
  const queryClient = createFakeQueryClient();
  const cachedA = makePhotoDetail('photo-a', 'Old critique A');
  queryClient.cache.set(JSON.stringify(['photoDetail', 'photo-a']), cachedA);

  let errorsByPhoto = setCritiqueError({}, 'photo-a', DEFAULT_CRITIQUE_ERROR_MESSAGE);
  let activeCritiqueText = 'Old critique A';

  await executeCritiqueDeletion({
    photoId: 'photo-a',
    queryClient,
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-a',
    deleteCritique: async () => ({ status: 'ok', photo_id: 'photo-a' }),
    onClearError: (id) => {
      errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
    },
    onClearActiveCritiqueText: () => {
      activeCritiqueText = null;
    },
  });

  assert.equal(activeCritiqueText, null);
  assert.equal(errorsByPhoto['photo-a'], undefined);

  const patchedA = queryClient.cache.get(JSON.stringify(['photoDetail', 'photo-a']));
  assert.equal(patchedA.ai_analysis.critique, null);
  assert.equal(patchedA.ai_analysis.critique_en, null);
  assert.equal(patchedA.ai_analysis.overall_score, null);
  assert.equal(patchedA.ai_analysis.iaa_score, null);
  assert.equal(patchedA.ai_analysis.iqa_score, null);
  assert.equal(patchedA.ai_analysis.ista_score, null);
  assert.equal(patchedA.ai_analysis.critique_updated_at, null);
  assert.equal(patchedA.ai_analysis.caption, 'Street scene');

  // Uncached photoDetail remains uncached when clearPhotoDetailCritiqueCache runs from CritiqueView
  clearPhotoDetailCritiqueCache(queryClient, 'photo-uncached');
  assert.equal(queryClient.cache.has(JSON.stringify(['photoDetail', 'photo-uncached'])), false);

  const invalidatedKeys = queryClient.operations
    .filter((op) => op.type === 'invalidate')
    .map((op) => JSON.stringify(op.queryKey));
  assert.equal(invalidatedKeys.includes(JSON.stringify(['critiques'])), true);
  assert.equal(invalidatedKeys.includes(JSON.stringify(['photoDetail', 'photo-a'])), true);
  assert.equal(invalidatedKeys.includes(JSON.stringify(['photoDetail', 'photo-uncached'])), true);
});

test('REFACTOR-10.4: finalizeCritiqueRequest and scheduleOwnedPhotoJobCleanupTimer enforce runKey ownership and unify 4000ms cleanup without timer race', async () => {
  const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');
  assert.equal(helpers.CRITIQUE_JOB_CLEANUP_DELAY_MS, 4000);
  assert.equal(typeof helpers.isOwnedCritiqueJob, 'function');
  assert.equal(typeof helpers.scheduleOwnedPhotoJobCleanupTimer, 'function');

  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  let activeJob = null;

  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduledTimers = [];
  let nextTimerId = 1;
  globalThis.setTimeout = (fn, delay) => {
    const id = nextTimerId++;
    scheduledTimers.push({ id, fn, delay, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduledTimers.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  try {
    const makeDeps = (requestImpl) => ({
      photoId: 'photo-race',
      fileName: 'race.jpg',
      controllersByPhoto,
      timersByPhoto,
      isGenerating: (id) => generatingIds.has(id),
      isMounted: () => true,
      getSelectedPhotoId: () => 'photo-race',
      requestCritique: requestImpl,
      recoverCritique: async () => ({ status: 'aborted', critique: null }),
      recoverInterruptedCritique,
      addGeneratingPhotoId: (id) => generatingIds.add(id),
      removeGeneratingPhotoId: (id) => generatingIds.delete(id),
      setActiveCritiqueJob: (job) => {
        activeJob = job;
      },
      getActiveCritiqueJob: () => activeJob,
      getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
      onSetActiveCritiqueText: () => {},
      onSetError: () => {},
      onClearError: () => {},
      invalidateCritiqueQueries: () => {},
    });

    // Run 1 finishes and schedules a 4000ms cleanup timer bound to runKey 1
    await executeCritiqueRequest(
      makeDeps(async () => ({ status: 'completed', critique: 'Run 1' })),
    );
    const run1Key = activeJob?.runKey;
    assert.equal(typeof run1Key, 'number');
    assert.equal(scheduledTimers.length, 1);
    assert.equal(scheduledTimers[0].delay, 4000);

    // Duplicate scheduling for the same (photoId, runKey) must NOT reset the active 4000ms timer
    const didScheduleDuplicate = helpers.scheduleOwnedPhotoJobCleanupTimer(
      timersByPhoto,
      'photo-race',
      run1Key,
      () => {
        activeJob = null;
      },
    );
    assert.equal(didScheduleDuplicate, false);
    assert.equal(scheduledTimers.length, 1);

    // Simulate a new retry (Run 2) starting with a new runKey
    const run1TimerFn = scheduledTimers[0].fn;
    const req2Deferred = createDeferred();
    const req2Promise = executeCritiqueRequest(makeDeps(() => req2Deferred.promise));
    const run2Key = activeJob?.runKey;
    assert.notEqual(run2Key, run1Key);
    assert.equal(scheduledTimers[0].cleared, true);

    // Even if Run 1's stale callback fires after Run 2 finishes or while Run 2 is active,
    // runKey ownership verification MUST prevent clearing Run 2's activeJob.
    generatingIds.delete('photo-race');
    run1TimerFn();
    assert.equal(activeJob?.runKey, run2Key);

    generatingIds.add('photo-race');
    req2Deferred.resolve({ status: 'completed', critique: 'Run 2' });
    await req2Promise;

    const run2Timer = scheduledTimers[scheduledTimers.length - 1];
    assert.equal(run2Timer.delay, 4000);
    assert.equal(activeJob?.runKey, run2Key);
    run2Timer.fn();
    assert.equal(activeJob, null);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    clearAllPhotoJobCleanupTimers(timersByPhoto);
  }
});

test('REFACTOR-10.5: executeCritiqueDeletion propagates deletion errors via onSetError without clearing critique or cache', async () => {
  const queryClient = createFakeQueryClient();
  const cachedA = makePhotoDetail('photo-del', 'Existing critique');
  queryClient.cache.set(JSON.stringify(['photoDetail', 'photo-del']), cachedA);

  let errorsByPhoto = {};
  let activeCritiqueText = 'Existing critique';

  const origError = console.error;
  console.error = () => {};
  try {
    const succeeded = await executeCritiqueDeletion({
      photoId: 'photo-del',
      queryClient,
      isMounted: () => true,
      getSelectedPhotoId: () => 'photo-del',
      deleteCritique: async () => {
        throw new Error('SQLite busy');
      },
      onSetError: (id, message) => {
        errorsByPhoto = setCritiqueError(errorsByPhoto, id, message);
      },
      onClearError: (id) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
      },
      onClearActiveCritiqueText: () => {
        activeCritiqueText = null;
      },
    });

    assert.equal(succeeded, false);
    assert.equal(errorsByPhoto['photo-del'], '비평 삭제 실패: SQLite busy');
    assert.equal(activeCritiqueText, 'Existing critique');
    assert.equal(
      queryClient.cache.get(JSON.stringify(['photoDetail', 'photo-del'])).ai_analysis.critique,
      'Existing critique',
    );
    assert.equal(queryClient.operations.length, 0);

    // Unmounted hook must not invoke onSetError
    let unmountedErrorCalls = 0;
    await executeCritiqueDeletion({
      photoId: 'photo-del',
      queryClient,
      isMounted: () => false,
      getSelectedPhotoId: () => 'photo-del',
      deleteCritique: async () => {
        throw 'unknown failure';
      },
      onSetError: () => {
        unmountedErrorCalls += 1;
      },
      onClearError: () => {},
      onClearActiveCritiqueText: () => {},
    });
    assert.equal(unmountedErrorCalls, 0);
  } finally {
    console.error = origError;
  }
});

test('TC-CRT-48.1: CritiqueView deleteMutation & executeCritiqueDeletion abort active controller, clear timer, and clean generating/toast state without hurting other photos', async (t) => {
  const { activeCritiqueAbortControllers } = await import('../../src/utils/critiqueRequestHelpers.ts');
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiques = api.getCritiques;
  const origDeleteCritique = api.deleteCritique;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origConfirm = globalThis.confirm;
  const origError = console.error;
  const initialState = useAppStore.getState();

  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });

  const controllerTarget = new AbortController();
  const controllerOther = new AbortController();
  let timerFired = false;

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    clearAllPhotoJobCleanupTimers(activeCritiqueCleanupTimers);
    activeCritiqueAbortControllers.delete('photo-del-active');
    activeCritiqueAbortControllers.delete('photo-other-active');
    api.getCritiques = origGetCritiques;
    api.deleteCritique = origDeleteCritique;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    globalThis.confirm = origConfirm;
    console.error = origError;
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.setState({
      apiPort: initialState.apiPort,
      selectedPhotoId: initialState.selectedPhotoId,
      activeCritiqueJob: initialState.activeCritiqueJob,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
    });
    domEnv.restore();
  });

  configureApiPortProvider(() => 43211);
  console.error = () => {};
  activeCritiqueAbortControllers.set('photo-del-active', controllerTarget);
  activeCritiqueAbortControllers.set('photo-other-active', controllerOther);
  activeCritiqueCleanupTimers.set(
    'photo-del-active',
    setTimeout(() => {
      timerFired = true;
    }, 5000),
  );

  useAppStore.setState({
    apiPort: 43211,
    generatingCritiquePhotoIds: new Set(['photo-del-active', 'photo-other-active']),
    activeCritiqueJob: { photoId: 'photo-del-active', fileName: 'active.jpg', runKey: 77 },
  });

  api.getCritiques = async () => [
    {
      photo_id: 'photo-del-active',
      file_name: 'active.jpg',
      file_path: '/photos/a/active.jpg',
      critique: 'Old critique while regenerating',
      critique_updated_at: '2026-12-15T10:00:00Z',
      overall_score: 82,
      iaa_score: 84,
      iqa_score: 80,
      ista_score: 81,
    },
  ];
  api.deleteCritique = async (id) => ({ status: 'ok', photo_id: id });
  globalThis.confirm = () => true;

  await React.act(async () => {
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(CritiqueView)),
    );
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

  const deleteBtn = domEnv.findByAttribute('title', '비평 삭제');
  assert.ok(deleteBtn);
  await React.act(async () => {
    domEnv.triggerClick(deleteBtn);
  });
  await React.act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

  assert.equal(controllerTarget.signal.aborted, true, 'CritiqueView delete must abort active controller');
  assert.equal(activeCritiqueAbortControllers.has('photo-del-active'), false);
  assert.equal(activeCritiqueCleanupTimers.has('photo-del-active'), false);
  assert.equal(timerFired, false);
  assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('photo-del-active'), false);
  assert.equal(useAppStore.getState().activeCritiqueJob, null);

  // Unrelated photo remains completely untouched
  assert.equal(controllerOther.signal.aborted, false);
  assert.equal(activeCritiqueAbortControllers.has('photo-other-active'), true);
  assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('photo-other-active'), true);

  // Also test executeCritiqueDeletion with optional store/controller cleanup wiring
  const detailController = new AbortController();
  const controllersMap = new Map([['photo-detail-del', detailController]]);
  const timersMap = new Map();
  let detailGenerating = new Set(['photo-detail-del', 'photo-keep']);
  let detailActiveJob = { photoId: 'photo-detail-del', fileName: 'd.jpg', runKey: 88 };

  const ok = await executeCritiqueDeletion({
    photoId: 'photo-detail-del',
    queryClient: createFakeQueryClient(),
    controllersByPhoto: controllersMap,
    timersByPhoto: timersMap,
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-detail-del',
    deleteCritique: async () => ({ status: 'ok', photo_id: 'photo-detail-del' }),
    onClearError: () => {},
    onClearActiveCritiqueText: () => {},
    removeGeneratingPhotoId: (id) => {
      detailGenerating.delete(id);
    },
    getActiveCritiqueJob: () => detailActiveJob,
    clearActiveCritiqueJob: () => {
      detailActiveJob = null;
    },
  });
  assert.equal(ok, true);
  assert.equal(detailController.signal.aborted, true);
  assert.equal(controllersMap.has('photo-detail-del'), false);
  assert.equal(detailGenerating.has('photo-detail-del'), false);
  assert.equal(detailGenerating.has('photo-keep'), true);
  assert.equal(detailActiveJob, null);
});

test('TC-CRT-23.5 (REFACTOR-18): cancelling active critique clears activeCritiquePhotoPaths even when finalizeCritiqueRequest returns early, without clobbering subsequent or global runs', async (t) => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  let activeJob = null;

  t.after(() => {
    clearAllPhotoJobCleanupTimers(timersByPhoto);
    activeCritiquePhotoPaths.delete('photo-cancel-path');
    activeCritiquePhotoPaths.delete('photo-retry-path');
    activeCritiquePhotoPaths.delete('photo-isolated-path');
    activeCritiqueAbortControllers.delete('photo-isolated-path');
  });

  const makeDeps = (photoId, filePath, requestCritique) => ({
    photoId,
    fileName: `${photoId}.jpg`,
    filePath,
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => photoId,
    requestCritique,
    recoverCritique: async () => ({ status: 'cancelled' }),
    recoverInterruptedCritique: async () => {},
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: (job) => {
      activeJob = job;
    },
    getActiveCritiqueJob: () => activeJob,
    onSetActiveCritiqueText: () => {},
    onSetError: () => {},
    onClearError: () => {},
    invalidateCritiqueQueries: () => {},
  });

  // 1. Cancel via abortCritiqueControllerForPhoto before request settles -> finalizeCritiqueRequest sees !ownsRequest
  const deferred1 = createDeferred();
  const req1 = executeCritiqueRequest(
    makeDeps('photo-cancel-path', '/photos/a/cancel.jpg', () => deferred1.promise),
  );
  assert.equal(activeCritiquePhotoPaths.get('photo-cancel-path'), '/photos/a/cancel.jpg');

  const aborted = abortCritiqueControllerForPhoto(controllersByPhoto, 'photo-cancel-path');
  assert.equal(aborted, true);
  assert.equal(activeCritiquePhotoPaths.has('photo-cancel-path'), false);

  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  deferred1.reject(abortErr);
  await req1;
  assert.equal(activeCritiquePhotoPaths.has('photo-cancel-path'), false);

  // 2. Cancel followed immediately by retry before run 1 settles -> late finalizeCritiqueRequest does not clobber run 2
  const deferred2a = createDeferred();
  const deferred2b = createDeferred();
  const req2a = executeCritiqueRequest(
    makeDeps('photo-retry-path', '/photos/a/v1.jpg', () => deferred2a.promise),
  );
  assert.equal(activeCritiquePhotoPaths.get('photo-retry-path'), '/photos/a/v1.jpg');

  await executeCritiqueCancellation({
    photoId: 'photo-retry-path',
    controllersByPhoto,
    timersByPhoto,
    isMounted: () => true,
    cancelCritique: async () => ({ status: 'cancelled', photo_id: 'photo-retry-path', message: 'cancelled' }),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    getActiveCritiqueJob: () => activeJob,
    clearActiveCritiqueJob: () => {
      activeJob = null;
    },
  });
  assert.equal(activeCritiquePhotoPaths.has('photo-retry-path'), false);

  const req2b = executeCritiqueRequest(
    makeDeps('photo-retry-path', '/photos/a/v2.jpg', () => deferred2b.promise),
  );
  assert.equal(activeCritiquePhotoPaths.get('photo-retry-path'), '/photos/a/v2.jpg');

  deferred2a.reject(abortErr);
  await req2a;
  assert.equal(activeCritiquePhotoPaths.get('photo-retry-path'), '/photos/a/v2.jpg');

  deferred2b.resolve({ status: 'completed', critique: 'done' });
  await req2b;
  assert.equal(activeCritiquePhotoPaths.has('photo-retry-path'), false);

  // 3. Aborting an isolated map controller does not clobber an active global controller's path
  const globalDeferred = createDeferred();
  const globalReq = executeCritiqueRequest({
    ...makeDeps('photo-isolated-path', '/photos/global/shot.jpg', () => globalDeferred.promise),
    controllersByPhoto: activeCritiqueAbortControllers,
  });
  const localIsolatedMap = new Map([['photo-isolated-path', new AbortController()]]);
  assert.equal(abortCritiqueControllerForPhoto(localIsolatedMap, 'photo-isolated-path'), true);
  assert.equal(activeCritiquePhotoPaths.get('photo-isolated-path'), '/photos/global/shot.jpg');

  globalDeferred.resolve({ status: 'completed', critique: 'done' });
  await globalReq;
  assert.equal(activeCritiquePhotoPaths.has('photo-isolated-path'), false);
});

test('REFACTOR-21.2: CritiqueView guards clipboard rejection, cancels prior timers on rapid copy, clears timers on unmount, and sets type="button" on empty CTA', async (t) => {
  const domEnv = createMinimalReactDomEnv();
  const origGetCritiques = api.getCritiques;
  const origGetCritiqueSummary = api.getCritiqueSummary;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origError = console.error;
  const origClipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  const initialState = useAppStore.getState();

  globalThis.requestAnimationFrame = (cb) => origSetTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => origClearTimeout(id);

  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });

  const errorLogs = [];
  console.error = (...args) => errorLogs.push(args);

  const scheduledResetTimers = new Set();
  const clearedResetTimers = [];
  let nextFakeTimerId = 9000;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 2000) {
      const fakeId = nextFakeTimerId++;
      scheduledResetTimers.add(fakeId);
      return fakeId;
    }
    return origSetTimeout(fn, delay, ...args);
  };
  globalThis.clearTimeout = (id) => {
    if (scheduledResetTimers.has(id)) {
      scheduledResetTimers.delete(id);
      clearedResetTimers.push(id);
      return;
    }
    origClearTimeout(id);
  };

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    api.getCritiques = origGetCritiques;
    api.getCritiqueSummary = origGetCritiqueSummary;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    console.error = origError;
    if (origClipboardDescriptor) {
      Object.defineProperty(globalThis.navigator, 'clipboard', origClipboardDescriptor);
    } else {
      delete globalThis.navigator.clipboard;
    }
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.setState({ apiPort: initialState.apiPort });
    domEnv.restore();
  });

  configureApiPortProvider(() => 43222);
  useAppStore.setState({ apiPort: 43222 });

  // 1. Empty state CTA button has explicit type="button"
  api.getCritiques = async () => [];
  await React.act(async () => {
    root.render(
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(CritiqueView)),
    );
  });
  await React.act(async () => {
    await new Promise((r) => origSetTimeout(r, 20));
  });

  const findAllButtons = (node = domEnv.rootContainer, acc = []) => {
    if (node.tagName === 'BUTTON') acc.push(node);
    for (const child of node.children ?? []) findAllButtons(child, acc);
    return acc;
  };
  const ctaBtn = findAllButtons().find((btn) => domEnv.collectText(btn).includes('갤러리로 이동하기'));
  assert.ok(ctaBtn, `Expected empty-state CTA button, text=${domEnv.collectText()}`);
  assert.equal(ctaBtn.getAttribute('type'), 'button');

  // 2. Non-empty state + summary: clipboard rejection does NOT set copied state
  const emptyQueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  t.after(() => emptyQueryClient.clear());
  api.getCritiques = async () => [
    {
      photo_id: 'copy-p1',
      file_name: 'copy1.jpg',
      file_path: '/photos/copy1.jpg',
      critique: 'Copy test critique body',
      critique_updated_at: '2026-12-16T00:00:00Z',
      overall_score: 85,
      iaa_score: 86,
      iqa_score: 84,
      ista_score: 85,
    },
  ];
  api.getCritiqueSummary = async () => ({
    summary: 'Summary body for copy test',
    total_critiques_analyzed: 1,
  });

  await React.act(async () => {
    root.render(
      React.createElement(QueryClientProvider, { key: 'non-empty', client: emptyQueryClient }, React.createElement(CritiqueView)),
    );
  });
  await React.act(async () => {
    await new Promise((r) => origSetTimeout(r, 20));
  });

  const summaryTrigger = findAllButtons().find((btn) => domEnv.collectText(btn).includes('종합 포트폴리오 요약'));
  assert.ok(summaryTrigger, `Expected summary trigger button, text=${domEnv.collectText()}`);
  await React.act(async () => {
    await domEnv.triggerClick(summaryTrigger);
  });
  await React.act(async () => {
    await new Promise((r) => origSetTimeout(r, 20));
  });

  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async () => {
        throw new Error('Clipboard permission denied');
      },
    },
  });

  const copyCardBtn = domEnv.findByAttribute('title', '비평 텍스트 복사');
  const copySummaryBtn = findAllButtons().find((btn) => domEnv.collectText(btn).includes('요약 복사'));
  assert.ok(copyCardBtn);
  assert.ok(copySummaryBtn);

  await React.act(async () => {
    await domEnv.triggerClick(copyCardBtn);
    await domEnv.triggerClick(copySummaryBtn);
  });

  assert.equal(errorLogs.length, 2, 'Clipboard failures must be logged via console.error');
  assert.equal(copyCardBtn.style.background, 'transparent', 'copiedId must remain null on rejection');
  assert.equal(domEnv.collectText(copySummaryBtn).includes('복사됨'), false, 'copiedSummary must remain false on rejection');
  assert.equal(scheduledResetTimers.size, 0, 'No reset timer may be scheduled on clipboard failure');

  // 3. Successful rapid clicks cancel previous timer, and unmount cleans both active timers
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async () => {},
    },
  });

  await React.act(async () => {
    await domEnv.triggerClick(copyCardBtn);
  });
  assert.equal(scheduledResetTimers.size, 1);
  assert.equal(copyCardBtn.style.background, 'var(--accent-focal-subtle)');

  await React.act(async () => {
    await domEnv.triggerClick(copyCardBtn);
  });
  assert.equal(clearedResetTimers.length, 1, 'Second rapid copy must cancel prior copyId timer');
  assert.equal(scheduledResetTimers.size, 1);

  await React.act(async () => {
    await domEnv.triggerClick(copySummaryBtn);
  });
  assert.equal(scheduledResetTimers.size, 2, 'Both copyId and copySummary timers are active');
  assert.equal(domEnv.collectText(copySummaryBtn).includes('복사됨'), true);

  await React.act(async () => {
    root.unmount();
  });
  assert.equal(scheduledResetTimers.size, 0, 'Unmount must clear both active copy timers');
  assert.equal(clearedResetTimers.length, 3);
});
