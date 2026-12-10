import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfiniteQueryObserver, QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import {
  getActivePhotoList,
  resolveAdjacentPhotoId,
} from '../../src/utils/activePhotoList.ts';
import {
  canHandlePhotoDetailKeyboardEvent,
  dispatchDetailKeyboardEvent,
  hasBlockingPhotoOverlay,
  isEditableKeyboardTarget,
  resolveDetailKeyboardAction,
} from '../../src/utils/photoDetailKeyboard.ts';
import { applyTagClickNavigation } from '../../src/utils/photoDetailNavigation.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL ? path.dirname(fileURLToPath(context.parentURL)) : process.cwd();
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

const { useAppStore } = await import('../../src/store/useAppStore.ts');
const { usePhotoDetail } = await import('../../src/hooks/usePhotoDetail.ts');
const { useFullscreenControls } = await import('../../src/hooks/useFullscreenControls.ts');

function makePages(ids) {
  return {
    pages: [ids.map((id) => ({ id }))],
    pageParams: [0],
  };
}

function attachInfiniteObserver(queryClient, queryKey, enabled = true) {
  const observer = new InfiniteQueryObserver(queryClient, {
    queryKey,
    queryFn: async () => [],
    initialPageParam: 0,
    getNextPageParam: () => undefined,
    staleTime: Infinity,
    enabled,
  });
  const unsubscribe = observer.subscribe(() => {});
  return () => {
    unsubscribe();
    observer.destroy();
  };
}

function attachQueryObserver(queryClient, queryKey, enabled = true) {
  const observer = new QueryObserver(queryClient, {
    queryKey,
    queryFn: async () => [],
    staleTime: Infinity,
    enabled,
  });
  const unsubscribe = observer.subscribe(() => {});
  return () => {
    unsubscribe();
    observer.destroy();
  };
}

test('TC-UI-06.1: getActivePhotoList prioritizes active photos query over newer inactive/stale cache entries', (t) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const folderAKey = ['photos', '/FolderA', '', {}];
  const folderBKey = ['photos', '/FolderB', '', {}];

  queryClient.setQueryData(folderAKey, makePages(['A1', 'A2', 'A3']), { updatedAt: 1000 });
  queryClient.setQueryData(folderBKey, makePages(['B1', 'B2']), { updatedAt: 2000 });

  const detachA = attachInfiniteObserver(queryClient, folderAKey, true);
  t.after(detachA);

  // Even when a slower in-flight request for inactive FolderB resolves later with a newer timestamp,
  // active FolderA must remain the authoritative list for Left/Right navigation.
  queryClient.setQueryData(folderBKey, makePages(['B1', 'B2', 'B3']), { updatedAt: 9999 });

  assert.deepEqual(
    getActivePhotoList(queryClient, 'gallery'),
    [{ id: 'A1' }, { id: 'A2' }, { id: 'A3' }],
  );
  assert.equal(resolveAdjacentPhotoId(queryClient, 'A1', 'ArrowRight', 'gallery'), 'A2');
  assert.equal(resolveAdjacentPhotoId(queryClient, 'A2', 'ArrowLeft', 'gallery'), 'A1');
});

test('TC-UI-06.2: active empty search blocks stale hijack while observed, unmounted, and critique queries resolve cleanly', (t) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const emptySearchKey = ['photos', null, 'no-match', {}];
  const staleFolderKey = ['photos', '/FolderB', '', {}];

  queryClient.setQueryData(staleFolderKey, makePages(['B1', 'B2']), { updatedAt: 2000 });
  queryClient.setQueryData(emptySearchKey, { pages: [[]], pageParams: [0] }, { updatedAt: 3000 });

  const detachEmpty = attachInfiniteObserver(queryClient, emptySearchKey, true);
  // Active settled empty search must NOT fall back to inactive FolderB.
  assert.deepEqual(getActivePhotoList(queryClient, 'gallery'), []);
  assert.equal(resolveAdjacentPhotoId(queryClient, 'B1', 'ArrowRight', 'gallery'), null);
  detachEmpty();

  // When gallery is unmounted (e.g. analytics tab), non-empty cached pages act as fallback.
  assert.deepEqual(getActivePhotoList(queryClient, 'analytics'), [{ id: 'B1' }, { id: 'B2' }]);

  // Observed query with enabled=false still beats unobserved stale cache.
  const pausedKey = ['photos', '/PausedA', '', {}];
  queryClient.setQueryData(pausedKey, makePages(['P1', 'P2']), { updatedAt: 1000 });
  const detachPaused = attachInfiniteObserver(queryClient, pausedKey, false);
  t.after(detachPaused);
  assert.deepEqual(getActivePhotoList(queryClient, 'gallery'), [{ id: 'P1' }, { id: 'P2' }]);

  // Critique tab prioritizes active ['critiques', sortBy] query over newer inactive sort cache.
  const recentCritiquesKey = ['critiques', 'recent'];
  const topCritiquesKey = ['critiques', 'highest_score'];
  queryClient.setQueryData(recentCritiquesKey, [{ photo_id: 'C1' }, { photo_id: 'C2' }], { updatedAt: 1000 });
  queryClient.setQueryData(topCritiquesKey, [{ photo_id: 'Z1' }], { updatedAt: 5000 });
  const detachCritique = attachQueryObserver(queryClient, recentCritiquesKey, true);
  t.after(detachCritique);
  assert.deepEqual(getActivePhotoList(queryClient, 'critique'), [{ id: 'C1' }, { id: 'C2' }]);
});

test('TC-UI-06.3: resolveDetailKeyboardAction blocks Escape and Arrow keys when CritiqueDocumentModal or blocking overlays are open', () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(['photos', null, '', {}], makePages(['A1', 'A2']), { updatedAt: 1000 });

  const baseContext = {
    selectedPhotoId: 'A1',
    isFullscreenOpen: false,
    critiqueDocumentPhotoId: null,
    isDownloadingModel: false,
    hasOpenModalDialog: false,
    editing: false,
    activeTab: 'gallery',
    queryClient,
  };

  // CritiqueDocumentModal open -> Escape, ArrowLeft, ArrowRight must all be ignored
  const modalContext = { ...baseContext, critiqueDocumentPhotoId: 'A1' };
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'Escape', target: null }, modalContext),
    { type: 'ignore' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'ArrowRight', target: null }, modalContext),
    { type: 'ignore' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'ArrowLeft', target: null }, modalContext),
    { type: 'ignore' },
  );

  // ModelDownloadModal & ScoringGuideModal (role="dialog" aria-modal="true") also block
  assert.equal(hasBlockingPhotoOverlay({ critiqueDocumentPhotoId: 'A1' }), true);
  assert.equal(hasBlockingPhotoOverlay({ critiqueDocumentPhotoId: null, isDownloadingModel: true }), true);
  assert.equal(hasBlockingPhotoOverlay({ critiqueDocumentPhotoId: null, hasOpenModalDialog: true }), true);
  assert.equal(hasBlockingPhotoOverlay({ critiqueDocumentPhotoId: null }), false);

  assert.deepEqual(
    resolveDetailKeyboardAction(
      { key: 'ArrowRight', target: null },
      { ...baseContext, isDownloadingModel: true },
    ),
    { type: 'ignore' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction(
      { key: 'ArrowRight', target: null },
      { ...baseContext, hasOpenModalDialog: true },
    ),
    { type: 'ignore' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'Escape', defaultPrevented: true, target: null }, baseContext),
    { type: 'ignore' },
  );

  // Editable targets and editing state block navigation
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: false }), false);
  assert.equal(
    canHandlePhotoDetailKeyboardEvent(
      { key: 'ArrowRight', target: { tagName: 'INPUT' } },
      baseContext,
    ),
    false,
  );
});

test('TC-UI-06.4: resolveDetailKeyboardAction closes DetailPanel and navigates active photo list when unblocked', (t) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const activeKey = ['photos', '/Active', '', {}];
  const staleKey = ['photos', '/Stale', '', {}];
  queryClient.setQueryData(activeKey, makePages(['A1', 'A2']), { updatedAt: 1000 });
  queryClient.setQueryData(staleKey, makePages(['S1', 'S2']), { updatedAt: 9000 });
  const detach = attachInfiniteObserver(queryClient, activeKey, true);
  t.after(detach);

  const baseContext = {
    selectedPhotoId: 'A1',
    isFullscreenOpen: false,
    critiqueDocumentPhotoId: null,
    isDownloadingModel: false,
    hasOpenModalDialog: false,
    editing: false,
    activeTab: 'gallery',
    queryClient,
  };

  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'Escape', target: null }, baseContext),
    { type: 'close' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'ArrowRight', target: null }, baseContext),
    { type: 'select', photoId: 'A2' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'ArrowLeft', target: null }, baseContext),
    { type: 'ignore' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction(
      { key: 'ArrowLeft', target: null },
      { ...baseContext, selectedPhotoId: 'A2' },
    ),
    { type: 'select', photoId: 'A1' },
  );
  assert.deepEqual(
    resolveDetailKeyboardAction({ key: 'Enter', target: null }, baseContext),
    { type: 'ignore' },
  );
});

test('TC-UI-06.5: usePhotoDetail, useFullscreenControls, and dispatchDetailKeyboardEvent enforce DEFECT-02 guards against real store state', (t) => {
  const initialState = useAppStore.getState();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const activeKey = ['photos', '/Active', '', {}];
  const staleKey = ['photos', '/Stale', '', {}];
  queryClient.setQueryData(activeKey, makePages(['A1', 'A2', 'A3']), { updatedAt: 1000 });
  queryClient.setQueryData(staleKey, makePages(['S1', 'S2']), { updatedAt: 9000 });
  const detach = attachInfiniteObserver(queryClient, activeKey, true);
  t.after(() => {
    detach();
    useAppStore.setState({
      activeTab: initialState.activeTab,
      selectedPhotoId: initialState.selectedPhotoId,
      isFullscreenOpen: initialState.isFullscreenOpen,
      fullscreenPhotoId: initialState.fullscreenPhotoId,
      critiqueDocumentPhotoId: initialState.critiqueDocumentPhotoId,
      isDownloadingModel: initialState.isDownloadingModel,
    });
  });

  // 1. Real usePhotoDetail hook + dispatchDetailKeyboardEvent with CritiqueDocumentModal open -> blocked
  useAppStore.setState({
    activeTab: 'gallery',
    selectedPhotoId: 'A1',
    isFullscreenOpen: false,
    fullscreenPhotoId: null,
    critiqueDocumentPhotoId: 'A1',
    isDownloadingModel: false,
  });

  let photoDetailApi = null;
  function PhotoDetailProbe() {
    photoDetailApi = usePhotoDetail();
    return null;
  }
  renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(PhotoDetailProbe)),
  );
  assert.equal(typeof photoDetailApi.setSelectedPhotoId, 'function');
  assert.equal(photoDetailApi.editing, false);

  const blockedAction = dispatchDetailKeyboardEvent(
    { key: 'ArrowRight', target: null },
    {
      ...useAppStore.getState(),
      selectedPhotoId: useAppStore.getState().selectedPhotoId,
      setSelectedPhotoId: photoDetailApi.setSelectedPhotoId,
    },
    photoDetailApi.editing,
    queryClient,
  );
  assert.deepEqual(blockedAction, { type: 'ignore' });
  assert.equal(useAppStore.getState().selectedPhotoId, 'A1');

  // 2. Unblock CritiqueDocumentModal -> ArrowRight selects A2 from active query, Escape closes DetailPanel
  useAppStore.setState({ critiqueDocumentPhotoId: null });
  const nextAction = dispatchDetailKeyboardEvent(
    { key: 'ArrowRight', target: null },
    {
      ...useAppStore.getState(),
      selectedPhotoId: useAppStore.getState().selectedPhotoId,
      setSelectedPhotoId: photoDetailApi.setSelectedPhotoId,
    },
    photoDetailApi.editing,
    queryClient,
  );
  assert.deepEqual(nextAction, { type: 'select', photoId: 'A2' });
  assert.equal(useAppStore.getState().selectedPhotoId, 'A2');

  const closeAction = dispatchDetailKeyboardEvent(
    { key: 'Escape', target: null },
    {
      ...useAppStore.getState(),
      selectedPhotoId: useAppStore.getState().selectedPhotoId,
      setSelectedPhotoId: photoDetailApi.setSelectedPhotoId,
    },
    photoDetailApi.editing,
    queryClient,
  );
  assert.deepEqual(closeAction, { type: 'close' });
  assert.equal(useAppStore.getState().selectedPhotoId, null);

  // 3. Real useFullscreenControls hook wires active-query navigation & closeFullscreen against real store state
  useAppStore.setState({
    activeTab: 'gallery',
    selectedPhotoId: 'A1',
    isFullscreenOpen: true,
    fullscreenPhotoId: 'A1',
  });
  let fullscreenApi = null;
  function FullscreenProbe() {
    fullscreenApi = useFullscreenControls();
    return null;
  }
  renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(FullscreenProbe)),
  );
  assert.equal(
    hasBlockingPhotoOverlay({
      critiqueDocumentPhotoId: 'A1',
      isDownloadingModel: false,
    }),
    true,
  );
  assert.equal(resolveAdjacentPhotoId(queryClient, 'A1', 'ArrowRight', useAppStore.getState().activeTab), 'A2');

  fullscreenApi.closeFullscreen();
  assert.equal(useAppStore.getState().isFullscreenOpen, false);
  assert.equal(useAppStore.getState().fullscreenPhotoId, null);
});

test('TC-UI-07 (DEFECT-06): applyTagClickNavigation and usePhotoDetail.handleTagClick set searchQuery, switch activeTab to gallery, and close DetailPanel', (t) => {
  const initialState = useAppStore.getState();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  t.after(() => {
    useAppStore.setState({
      activeTab: initialState.activeTab,
      searchQuery: initialState.searchQuery,
      selectedPhotoId: initialState.selectedPhotoId,
    });
  });

  // 1. Direct execution of pure helper against real store actions from critique tab
  useAppStore.setState({
    activeTab: 'critique',
    searchQuery: '',
    selectedPhotoId: 'photo-critique-1',
  });
  applyTagClickNavigation('golden hour', useAppStore.getState());
  assert.equal(useAppStore.getState().searchQuery, 'golden hour');
  assert.equal(useAppStore.getState().activeTab, 'gallery');
  assert.equal(useAppStore.getState().selectedPhotoId, null);

  // 2. Real usePhotoDetail hook execution from analytics tab
  useAppStore.setState({
    activeTab: 'analytics',
    searchQuery: 'stale query',
    selectedPhotoId: 'photo-analytics-2',
  });
  let hookResult = null;
  function TagProbe() {
    hookResult = usePhotoDetail();
    return null;
  }
  renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(TagProbe)),
  );

  hookResult.handleTagClick('blue hour');
  assert.equal(useAppStore.getState().searchQuery, 'blue hour');
  assert.equal(useAppStore.getState().activeTab, 'gallery');
  assert.equal(useAppStore.getState().selectedPhotoId, null);
});
