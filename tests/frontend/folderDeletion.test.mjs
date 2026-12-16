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
import {
  applyFolderDeletionToStoreState,
  buildClearedPhotoSelectionState,
  executeFolderRemoval,
  filterFoldersAfterDeletion,
  isSameOrNestedFolderPath,
  normalizeFolderPath,
  resolveSelectedFolderAfterDeletion,
} from '../../src/utils/folderDeletion.ts';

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

const { FolderList } = await import('../../src/components/sidebar/FolderList.tsx');
const { useAppStore } = await import('../../src/store/useAppStore.ts');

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
    findAllByAttribute: (attr, val) => findAll((node) => node.getAttribute?.(attr) === val),
    triggerClick,
    restore: () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    },
  };
}

function createFakeQueryClient() {
  const operations = [];
  const cache = new Map();
  cache.set(JSON.stringify(['photoDetail', 'photo-1']), { id: 'photo-1' });
  cache.set(JSON.stringify(['photoDetail', 'photo-2']), { id: 'photo-2' });
  cache.set(JSON.stringify(['critiques', 'newest']), [{ id: 'photo-1' }]);
  cache.set(JSON.stringify(['photos', '/a']), [{ id: 'photo-1' }]);

  return {
    operations,
    cache,
    removeQueries({ queryKey }) {
      operations.push({ type: 'remove', queryKey });
      for (const serializedKey of Array.from(cache.keys())) {
        const parsed = JSON.parse(serializedKey);
        if (parsed[0] === queryKey[0]) {
          cache.delete(serializedKey);
        }
      }
    },
    invalidateQueries({ queryKey }) {
      operations.push({ type: 'invalidate', queryKey });
    },
  };
}

test('TC-IDX-29.1: mounted FolderList delete button triggers executeFolderRemoval, cleans useAppStore state, and invalidates QueryClient caches', async (t) => {
  const {
    activeCritiqueAbortControllers,
    activeCritiqueCleanupTimers,
    clearAllPhotoJobCleanupTimers,
  } = await import('../../src/utils/critiqueRequestHelpers.ts');
  const domEnv = createMinimalReactDomEnv();
  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const initialState = useAppStore.getState();
  const origFetch = globalThis.fetch;
  const origConfirm = globalThis.confirm;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  const removedQueries = [];
  const invalidatedQueries = [];
  const origRemoveQueries = queryClient.removeQueries.bind(queryClient);
  const origInvalidateQueries = queryClient.invalidateQueries.bind(queryClient);
  queryClient.removeQueries = (filters) => {
    removedQueries.push(filters.queryKey);
    return origRemoveQueries(filters);
  };
  queryClient.invalidateQueries = (filters) => {
    invalidatedQueries.push(filters.queryKey);
    return origInvalidateQueries(filters);
  };

  const ctrlA = new AbortController();
  const ctrlB = new AbortController();

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    clearAllPhotoJobCleanupTimers(activeCritiqueCleanupTimers);
    activeCritiqueAbortControllers.delete('p-folder-a');
    activeCritiqueAbortControllers.delete('p-folder-b');
    globalThis.fetch = origFetch;
    globalThis.confirm = origConfirm;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    useAppStore.setState({
      apiPort: initialState.apiPort,
      folders: initialState.folders,
      selectedFolder: initialState.selectedFolder,
      selectedPhotoId: initialState.selectedPhotoId,
      selectedPhotoIds: initialState.selectedPhotoIds,
      isFullscreenOpen: initialState.isFullscreenOpen,
      fullscreenPhotoId: initialState.fullscreenPhotoId,
      critiqueDocumentPhotoId: initialState.critiqueDocumentPhotoId,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
      activeCritiqueJob: initialState.activeCritiqueJob,
    });
    domEnv.restore();
  });

  activeCritiqueAbortControllers.set('p-folder-a', ctrlA);
  activeCritiqueAbortControllers.set('p-folder-b', ctrlB);
  queryClient.setQueryData(['photoDetail', 'p-folder-a'], { id: 'p-folder-a', file_path: '/photos/a/shot.jpg' });

  useAppStore.setState({
    apiPort: 49997,
    folders: [
      { path: '/photos/a', created_at: '2026-12-01' },
      { path: '/photos/b', created_at: '2026-12-02' },
    ],
    selectedFolder: '/photos/a',
    generatingCritiquePhotoIds: new Set(['p-folder-a', 'p-folder-b']),
    activeCritiqueJob: {
      photoId: 'p-folder-a',
      fileName: 'shot.jpg',
      filePath: '/photos/a/shot.jpg',
      runKey: 301,
    },
  });

  const deleteCalls = [];
  globalThis.confirm = () => true;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === 'DELETE' && url.includes('/api/folders')) {
      deleteCalls.push(url);
      return new Response(
        JSON.stringify({ message: 'removed', deleted_photo_ids: ['p-folder-a'] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/api/folders')) {
      return new Response(
        JSON.stringify([{ path: '/photos/b', created_at: '2026-12-02' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  function FolderListHarness() {
    const folders = useAppStore((s) => s.folders);
    const selectedFolder = useAppStore((s) => s.selectedFolder);
    const apiPort = useAppStore((s) => s.apiPort);
    const setSelectedFolder = useAppStore((s) => s.setSelectedFolder);
    const setActiveTab = useAppStore((s) => s.setActiveTab);
    const removeFolder = useAppStore((s) => s.removeFolder);
    return React.createElement(FolderList, {
      folders,
      selectedFolder,
      apiPort,
      onSelectFolder: setSelectedFolder,
      setActiveTab,
      removeFolder,
    });
  }

  await React.act(async () => {
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(FolderListHarness),
      ),
    );
  });

  const deleteButtons = domEnv.findAllByAttribute('title', '폴더 제외');
  assert.equal(deleteButtons.length, 2);

  await React.act(async () => {
    await domEnv.triggerClick(deleteButtons[0]);
  });

  assert.equal(deleteCalls.length, 1);
  assert.equal(ctrlA.signal.aborted, true);
  assert.equal(ctrlB.signal.aborted, false);
  const storeAfter = useAppStore.getState();
  assert.deepEqual(
    storeAfter.folders.map((folder) => folder.path),
    ['/photos/b'],
  );
  assert.equal(storeAfter.selectedFolder, null);
  assert.equal(storeAfter.generatingCritiquePhotoIds.has('p-folder-a'), false);
  assert.equal(storeAfter.generatingCritiquePhotoIds.has('p-folder-b'), true);
  assert.equal(storeAfter.activeCritiqueJob, null);
  assert.equal(queryClient.getQueryData(['photoDetail', 'p-folder-a']), undefined);
  assert.deepEqual(removedQueries, [['photoDetail']]);
  assert.deepEqual(
    invalidatedQueries.map((key) => key[0]).sort(),
    ['analyticsStats', 'critiques', 'photos'],
  );
});

test('TC-IDX-29.2: isSameOrNestedFolderPath enforces directory boundaries, NFC normalization, and trailing slash normalization', () => {
  assert.equal(normalizeFolderPath('/a///'), '/a');
  assert.equal(normalizeFolderPath('/'), '/');
  assert.equal(normalizeFolderPath('   '), '');

  assert.equal(isSameOrNestedFolderPath('/a', '/a'), true);
  assert.equal(isSameOrNestedFolderPath('/a/', '/a'), true);
  assert.equal(isSameOrNestedFolderPath('/a', '/a/'), true);
  assert.equal(isSameOrNestedFolderPath('/a/b', '/a'), true);
  assert.equal(isSameOrNestedFolderPath('/a/b/c/', '/a/'), true);

  // Sibling prefix traps must NOT match
  assert.equal(isSameOrNestedFolderPath('/a2', '/a'), false);
  assert.equal(isSameOrNestedFolderPath('/a2/b', '/a'), false);
  assert.equal(isSameOrNestedFolderPath('/a/bc', '/a/b'), false);
  assert.equal(isSameOrNestedFolderPath('/a', '/a/b'), false);

  // macOS NFD vs NFC equivalence
  const nfcFolder = '/Users/kim/사진';
  const nfdNested = `/Users/kim/${'사진'.normalize('NFD')}/여행`;
  assert.equal(isSameOrNestedFolderPath(nfdNested, nfcFolder), true);

  // Null / empty safety
  assert.equal(isSameOrNestedFolderPath(null, '/a'), false);
  assert.equal(isSameOrNestedFolderPath('/a', null), false);
  assert.equal(isSameOrNestedFolderPath('', '/a'), false);
});

test('TC-IDX-29.3: resolveSelectedFolderAfterDeletion and applyFolderDeletionToStoreState clean Zustand selections and nested folders', () => {
  assert.equal(resolveSelectedFolderAfterDeletion(null, '/a'), null);
  assert.equal(resolveSelectedFolderAfterDeletion('/a', '/a'), null);
  assert.equal(resolveSelectedFolderAfterDeletion('/a/b', '/a'), null);
  assert.equal(resolveSelectedFolderAfterDeletion('/a2', '/a'), '/a2');
  assert.equal(resolveSelectedFolderAfterDeletion('/other', '/a'), '/other');

  const cleared = buildClearedPhotoSelectionState();
  assert.equal(cleared.selectedPhotoId, null);
  assert.equal(cleared.selectedPhotoIds.size, 0);
  assert.equal(cleared.isFullscreenOpen, false);
  assert.equal(cleared.fullscreenPhotoId, null);
  assert.equal(cleared.critiqueDocumentPhotoId, null);

  const initialFolders = [
    { path: '/a', created_at: '2026-12-01' },
    { path: '/a/b', created_at: '2026-12-02' },
    { path: '/a2', created_at: '2026-12-03' },
    { path: '/b', created_at: '2026-12-04' },
  ];
  const nextSlice = applyFolderDeletionToStoreState({ folders: initialFolders }, '/a');
  assert.deepEqual(
    nextSlice.folders.map((folder) => folder.path),
    ['/a2', '/b'],
  );
  assert.equal(nextSlice.selectedPhotoId, null);
  assert.equal(nextSlice.selectedPhotoIds.size, 0);
  assert.equal(nextSlice.isFullscreenOpen, false);
  assert.equal(nextSlice.fullscreenPhotoId, null);
  assert.equal(nextSlice.critiqueDocumentPhotoId, null);

  assert.deepEqual(
    filterFoldersAfterDeletion(initialFolders, '/a/b').map((folder) => folder.path),
    ['/a', '/a2', '/b'],
  );
});

test('TC-IDX-29.4: executeFolderRemoval resets nested selectedFolder, purges photoDetail, and invalidates photos/analyticsStats/critiques', async () => {
  const queryClient = createFakeQueryClient();
  let selectedFolder = '/a/b';
  const selectCalls = [];

  await executeFolderRemoval({
    folderPath: '/a',
    selectedFolder,
    removeFolder: async () => {},
    queryClient,
    onSelectFolder: (nextFolder) => {
      selectedFolder = nextFolder;
      selectCalls.push(nextFolder);
    },
  });

  assert.equal(selectedFolder, null);
  assert.deepEqual(selectCalls, [null]);
  assert.equal(queryClient.cache.has(JSON.stringify(['photoDetail', 'photo-1'])), false);
  assert.equal(queryClient.cache.has(JSON.stringify(['photoDetail', 'photo-2'])), false);

  assert.deepEqual(
    queryClient.operations.find((op) => op.type === 'remove'),
    { type: 'remove', queryKey: ['photoDetail'] },
  );
  const invalidatedKeys = queryClient.operations
    .filter((op) => op.type === 'invalidate')
    .map((op) => op.queryKey[0])
    .sort();
  assert.deepEqual(invalidatedKeys, ['analyticsStats', 'critiques', 'photos']);
});

test('TC-IDX-29.5: executeFolderRemoval preserves sibling selectedFolder (/a2) and leaves state/cache untouched on error', async () => {
  const queryClient = createFakeQueryClient();
  let selectedFolder = '/a2';
  const selectCalls = [];

  await executeFolderRemoval({
    folderPath: '/a',
    selectedFolder,
    removeFolder: async () => {},
    queryClient,
    onSelectFolder: (nextFolder) => {
      selectedFolder = nextFolder;
      selectCalls.push(nextFolder);
    },
  });

  assert.equal(selectedFolder, '/a2');
  assert.deepEqual(selectCalls, []);

  // Error path must not clear selectedFolder or invalidate/remove caches
  const errorQueryClient = createFakeQueryClient();
  let errorSelectedFolder = '/a/b';
  let errorSelectCalled = false;

  await assert.rejects(
    executeFolderRemoval({
      folderPath: '/a',
      selectedFolder: errorSelectedFolder,
      removeFolder: async () => {
        throw new Error('Conflict');
      },
      queryClient: errorQueryClient,
      onSelectFolder: () => {
        errorSelectCalled = true;
      },
    }),
    /Conflict/,
  );

  assert.equal(errorSelectCalled, false);
  assert.equal(errorSelectedFolder, '/a/b');
  assert.equal(errorQueryClient.operations.length, 0);
  assert.equal(errorQueryClient.cache.has(JSON.stringify(['photoDetail', 'photo-1'])), true);
});

test('TC-CRT-48.2: folder deletion cleans active critique controllers/generating/toast for deleted folder while preserving other folders', async () => {
  const {
    activeCritiqueAbortControllers,
    activeCritiqueCleanupTimers,
    clearAllPhotoJobCleanupTimers,
  } = await import('../../src/utils/critiqueRequestHelpers.ts');
  const { useAppStore } = await import('../../src/store/useAppStore.ts');

  const initialState = useAppStore.getState();
  const originalFetch = globalThis.fetch;
  const ctrlFolderA = new AbortController();
  const ctrlFolderB = new AbortController();
  const ctrlCacheNfd = new AbortController();

  try {
    // 1. Store removeFolder cleans deleted_photo_ids and keeps other folder's active critique intact
    activeCritiqueAbortControllers.set('p-folder-a', ctrlFolderA);
    activeCritiqueAbortControllers.set('p-folder-b', ctrlFolderB);
    activeCritiqueCleanupTimers.set('p-folder-a', setTimeout(() => {}, 5000));

    useAppStore.setState({
      apiPort: 49996,
      folders: [
        { path: '/photos/a', created_at: '2026-12-01' },
        { path: '/photos/a2', created_at: '2026-12-02' },
      ],
      selectedFolder: '/photos/a',
      generatingCritiquePhotoIds: new Set(['p-folder-a', 'p-folder-b']),
      activeCritiqueJob: {
        photoId: 'p-folder-a',
        fileName: 'a.jpg',
        filePath: '/photos/a/a.jpg',
        runKey: 101,
      },
    });

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url.includes('/api/folders')) {
        return new Response(
          JSON.stringify({ message: 'removed', deleted_photo_ids: ['p-folder-a'] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/folders')) {
        return new Response(
          JSON.stringify([{ path: '/photos/a2', created_at: '2026-12-02' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    await useAppStore.getState().removeFolder('/photos/a');

    assert.equal(ctrlFolderA.signal.aborted, true, 'Deleted folder critique AbortController must abort');
    assert.equal(activeCritiqueAbortControllers.has('p-folder-a'), false);
    assert.equal(activeCritiqueCleanupTimers.has('p-folder-a'), false);
    assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('p-folder-a'), false);
    assert.equal(useAppStore.getState().activeCritiqueJob, null);

    // Sibling /photos/a2 critique MUST be preserved
    assert.equal(ctrlFolderB.signal.aborted, false, 'Sibling folder critique must NOT be aborted');
    assert.equal(activeCritiqueAbortControllers.has('p-folder-b'), true);
    assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('p-folder-b'), true);

    // 2. executeFolderRemoval inspects InfiniteData ['photos'], ['critiques'], and NFD/NFC paths even when removeFolder returns void
    activeCritiqueAbortControllers.set('p-nfd-a', ctrlCacheNfd);
    let siblingJob = {
      photoId: 'p-folder-b',
      fileName: 'b.jpg',
      filePath: '/photos/a2/b.jpg',
      runKey: 202,
    };
    const removedStoreIds = [];
    const nfcFolder = '/Users/kim/사진';
    const nfdFilePath = `/Users/kim/${'사진'.normalize('NFD')}/여행/shot.jpg`;

    const queryClientWithData = {
      ...createFakeQueryClient(),
      getQueriesData({ queryKey }) {
        if (queryKey[0] === 'photos') {
          return [
            [
              ['photos', 'all'],
              {
                pages: [
                  [
                    { id: 'p-nfd-a', file_path: nfdFilePath },
                    { id: 'p-folder-b', file_path: '/photos/a2/b.jpg' },
                  ],
                ],
                pageParams: [0],
              },
            ],
          ];
        }
        if (queryKey[0] === 'critiques') {
          return [[['critiques', 'recent'], [{ photo_id: 'p-nfd-a', file_path: nfdFilePath }]]];
        }
        return [];
      },
    };

    await executeFolderRemoval({
      folderPath: nfcFolder,
      selectedFolder: nfcFolder,
      removeFolder: async () => {},
      queryClient: queryClientWithData,
      onSelectFolder: () => {},
      getActiveCritiqueJob: () => siblingJob,
      onCleanupCritiquePhotoIds: (ids) => {
        removedStoreIds.push(...ids);
        if (siblingJob && ids.includes(siblingJob.photoId)) {
          siblingJob = null;
        }
      },
    });

    assert.equal(ctrlCacheNfd.signal.aborted, true, 'QueryClient NFD photo must abort');
    assert.equal(activeCritiqueAbortControllers.has('p-nfd-a'), false);
    assert.deepEqual(removedStoreIds, ['p-nfd-a']);
    assert.equal(ctrlFolderB.signal.aborted, false);
    assert.equal(siblingJob?.photoId, 'p-folder-b', 'Other folder activeCritiqueJob must be preserved');
  } finally {
    globalThis.fetch = originalFetch;
    clearAllPhotoJobCleanupTimers(activeCritiqueCleanupTimers);
    activeCritiqueAbortControllers.delete('p-folder-a');
    activeCritiqueAbortControllers.delete('p-folder-b');
    activeCritiqueAbortControllers.delete('p-nfd-a');
    useAppStore.setState({
      apiPort: initialState.apiPort,
      folders: initialState.folders,
      selectedFolder: initialState.selectedFolder,
      selectedPhotoId: initialState.selectedPhotoId,
      selectedPhotoIds: initialState.selectedPhotoIds,
      isFullscreenOpen: initialState.isFullscreenOpen,
      fullscreenPhotoId: initialState.fullscreenPhotoId,
      critiqueDocumentPhotoId: initialState.critiqueDocumentPhotoId,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
      activeCritiqueJob: initialState.activeCritiqueJob,
    });
  }
});

test('REFACTOR-21.1: applyFolderDeletionToStoreState accepts injected trackedPhotoPaths and FolderList delegates via props with type="button" and --status-danger-* tokens', async (t) => {
  const { activeCritiquePhotoPaths } = await import('../../src/utils/critiqueRequestHelpers.ts');
  const folderListSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/sidebar/FolderList.tsx'),
    'utf8',
  );
  assert.equal(/\buseAppStore\b/.test(folderListSource), false, 'FolderList must not depend on useAppStore directly');
  assert.equal(/rgba\(225,\s*29,\s*72/.test(folderListSource), false);
  assert.equal(/#fda4af/i.test(folderListSource), false);

  // 1. Pure trackedPhotoPaths injection isolates applyFolderDeletionToStoreState from global activeCritiquePhotoPaths
  activeCritiquePhotoPaths.set('global-only-photo', '/photos/a/global.jpg');
  t.after(() => {
    activeCritiquePhotoPaths.delete('global-only-photo');
  });

  const injectedMap = new Map([
    ['injected-a', '/photos/a/shot.jpg'],
    ['injected-b', '/photos/b/keep.jpg'],
  ]);
  const storeSlice = applyFolderDeletionToStoreState(
    {
      folders: [{ path: '/photos/a' }, { path: '/photos/b' }],
      selectedFolder: '/photos/a',
      generatingCritiquePhotoIds: new Set(['injected-a', 'injected-b', 'global-only-photo']),
      activeCritiqueJob: { photoId: 'injected-a', filePath: '/photos/a/shot.jpg', runKey: 1 },
    },
    '/photos/a',
    { trackedPhotoPaths: injectedMap },
  );
  assert.equal(storeSlice.generatingCritiquePhotoIds?.has('injected-a'), false);
  assert.equal(storeSlice.generatingCritiquePhotoIds?.has('injected-b'), true);
  assert.equal(storeSlice.generatingCritiquePhotoIds?.has('global-only-photo'), true);
  assert.equal(storeSlice.activeCritiqueJob, null);

  // 2. Mounted FolderList renders --status-danger-* banner, type="button" delete buttons, and invokes injected props
  const domEnv = createMinimalReactDomEnv();
  const root = createRoot(domEnv.rootContainer);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const initialState = useAppStore.getState();
  const origConfirm = globalThis.confirm;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.confirm = () => true;

  t.after(async () => {
    await React.act(async () => {
      root.unmount();
    });
    queryClient.clear();
    globalThis.confirm = origConfirm;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    useAppStore.setState({
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
      activeCritiqueJob: initialState.activeCritiqueJob,
    });
    domEnv.restore();
  });

  useAppStore.setState({
    generatingCritiquePhotoIds: new Set(['store-untouched']),
    activeCritiqueJob: { photoId: 'store-untouched', fileName: 'untouched.jpg', runKey: 9 },
  });

  let getJobCalls = 0;
  const cleanedPropIds = [];
  const injectedJob = {
    photoId: 'prop-photo-1',
    fileName: 'prop.jpg',
    filePath: '/photos/prop/prop.jpg',
    runKey: 55,
  };

  await React.act(async () => {
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(FolderList, {
          folders: [{ path: '/photos/prop' }],
          folderError: '폴더 로드 오류',
          selectedFolder: '/photos/prop',
          apiPort: 49991,
          onSelectFolder: () => {},
          setActiveTab: () => {},
          removeFolder: async () => ['prop-photo-1'],
          onRetryFetchFolders: () => {},
          getActiveCritiqueJob: () => {
            getJobCalls += 1;
            return injectedJob;
          },
          onCleanupCritiquePhotoIds: (ids) => {
            cleanedPropIds.push(...ids);
          },
        }),
      ),
    );
  });

  const alertBanner = domEnv.findAllByAttribute('role', 'alert')[0];
  assert.ok(alertBanner, 'Expected folderError alert banner');
  assert.equal(alertBanner.style.backgroundColor, 'var(--status-danger-subtle)');
  assert.equal(alertBanner.style.border, '1px solid var(--status-danger-border)');
  assert.equal(alertBanner.style.color, 'var(--status-danger-text)');

  const deleteBtns = domEnv.findAllByAttribute('title', '폴더 제외');
  assert.equal(deleteBtns.length, 1);
  assert.equal(deleteBtns[0].getAttribute('type'), 'button');

  await React.act(async () => {
    await domEnv.triggerClick(deleteBtns[0]);
  });

  assert.equal(getJobCalls, 1);
  assert.deepEqual(cleanedPropIds, ['prop-photo-1']);
  assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('store-untouched'), true);
  assert.equal(useAppStore.getState().activeCritiqueJob?.photoId, 'store-untouched');
});
