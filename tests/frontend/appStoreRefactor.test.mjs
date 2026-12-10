import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, configureApiPortProvider } from '../../src/services/api.ts';
import { useAppStore } from '../../src/store/useAppStore.ts';
import { activeCritiqueAbortControllers } from '../../src/utils/critiqueRequestHelpers.ts';

function collectTsFiles(dirPath) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(fullPath);
    }
  }
  return files;
}

test('REFACTOR-04.1: api.ts has no circular import of useAppStore and receives port via configureApiPortProvider', () => {
  const apiSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/api.ts'),
    'utf8',
  );
  assert.equal(/useAppStore/.test(apiSource), false);
  assert.equal(apiSource.includes('configureApiPortProvider'), true);

  const initialPort = useAppStore.getState().apiPort;
  try {
    useAppStore.getState().setApiPort(null);
    assert.throws(
      () => api.getPhotoThumbnailUrl('photo-1'),
      /Backend port not initialized yet/,
    );

    useAppStore.getState().setApiPort(45678);
    assert.equal(
      api.getPhotoThumbnailUrl('photo-1'),
      'http://127.0.0.1:45678/api/photos/photo-1/thumbnail',
    );

    configureApiPortProvider(() => 51234);
    assert.equal(
      api.getPhotoOriginalUrl('photo-2'),
      'http://127.0.0.1:51234/api/photos/photo-2/original',
    );
  } finally {
    configureApiPortProvider(() => useAppStore.getState().apiPort);
    useAppStore.getState().setApiPort(initialPort);
  }
});

test('REFACTOR-04.2: store slices stay well below 300 lines, dead code is removed, and src/ uses selector-scoped useAppStore subscriptions', () => {
  const storeFiles = [
    'src/store/useAppStore.ts',
    'src/store/slices/types.ts',
    'src/store/slices/systemSlice.ts',
    'src/store/slices/indexingSlice.ts',
    'src/store/slices/searchSlice.ts',
    'src/store/slices/selectionSlice.ts',
    'src/store/slices/critiqueSlice.ts',
    'src/store/slices/folderSlice.ts',
  ];

  for (const relativeFile of storeFiles) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relativeFile), 'utf8');
    const lineCount = content.trimEnd().split('\n').length;
    assert.equal(lineCount <= 200, true, `${relativeFile} exceeded 200 lines (${lineCount})`);
    assert.equal(/\bany\b/.test(content), false, `${relativeFile} contains 'any'`);
  }

  const storeState = useAppStore.getState();
  assert.equal('isSearching' in storeState, false);
  assert.equal('setIsSearching' in storeState, false);
  assert.equal('setFolders' in storeState, false);

  const srcFiles = collectTsFiles(path.resolve(process.cwd(), 'src'));
  for (const filePath of srcFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      /\buseAppStore\(\s*\)/.test(content),
      false,
      `${path.relative(process.cwd(), filePath)} still calls selectorless useAppStore()`,
    );
    assert.equal(
      /\b(isSearching|setIsSearching|setFolders)\b/.test(content),
      false,
      `${path.relative(process.cwd(), filePath)} still references removed dead code`,
    );
  }
});

test('REFACTOR-04.3: removeFolder resets nested/matching selectedFolder and clears photo selections directly in store state', async () => {
  const originalFetch = globalThis.fetch;
  const initialState = useAppStore.getState();
  try {
    useAppStore.setState({
      apiPort: 49999,
      folders: [
        { path: '/photos/trip', created_at: '2026-12-01' },
        { path: '/photos/trip/day1', created_at: '2026-12-01' },
        { path: '/photos/trip2', created_at: '2026-12-02' },
      ],
      selectedFolder: '/photos/trip/day1',
      selectedPhotoId: 'p1',
      selectedPhotoIds: new Set(['p1', 'p2']),
      isFullscreenOpen: true,
      fullscreenPhotoId: 'p1',
      critiqueDocumentPhotoId: 'p1',
    });

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url.includes('/api/folders')) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/folders')) {
        return new Response(
          JSON.stringify([{ path: '/photos/trip2', created_at: '2026-12-02' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    await useAppStore.getState().removeFolder('/photos/trip');

    const afterNestedDelete = useAppStore.getState();
    assert.equal(afterNestedDelete.selectedFolder, null);
    assert.equal(afterNestedDelete.selectedPhotoId, null);
    assert.equal(afterNestedDelete.selectedPhotoIds.size, 0);
    assert.equal(afterNestedDelete.isFullscreenOpen, false);
    assert.equal(afterNestedDelete.fullscreenPhotoId, null);
    assert.equal(afterNestedDelete.critiqueDocumentPhotoId, null);
    assert.deepEqual(
      afterNestedDelete.folders.map((folder) => folder.path),
      ['/photos/trip2'],
    );

    // Sibling folder selection (/photos/trip2) must survive when deleting /photos/trip
    useAppStore.setState({
      folders: [
        { path: '/photos/trip', created_at: '2026-12-01' },
        { path: '/photos/trip2', created_at: '2026-12-02' },
      ],
      selectedFolder: '/photos/trip2',
    });
    await useAppStore.getState().removeFolder('/photos/trip');
    assert.equal(useAppStore.getState().selectedFolder, '/photos/trip2');
  } finally {
    globalThis.fetch = originalFetch;
    useAppStore.setState({
      apiPort: initialState.apiPort,
      folders: initialState.folders,
      folderError: initialState.folderError,
      selectedFolder: initialState.selectedFolder,
      selectedPhotoId: initialState.selectedPhotoId,
      selectedPhotoIds: initialState.selectedPhotoIds,
      isFullscreenOpen: initialState.isFullscreenOpen,
      fullscreenPhotoId: initialState.fullscreenPhotoId,
      critiqueDocumentPhotoId: initialState.critiqueDocumentPhotoId,
    });
  }
});

test('REFACTOR-04.4: fetchFolders records folderError on failure and clears it on success or clearFolderError', async () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const initialState = useAppStore.getState();
  console.error = () => {};
  try {
    useAppStore.setState({ apiPort: 49998, folders: [], folderError: null });

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ detail: 'Database unreachable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });

    await useAppStore.getState().fetchFolders();
    assert.equal(useAppStore.getState().folderError, 'Database unreachable');

    useAppStore.getState().clearFolderError();
    assert.equal(useAppStore.getState().folderError, null);

    // Trigger error again and verify subsequent success clears folderError
    await useAppStore.getState().fetchFolders();
    assert.equal(useAppStore.getState().folderError, 'Database unreachable');

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify([{ path: '/photos/ok', created_at: '2026-12-10' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    await useAppStore.getState().fetchFolders();
    assert.equal(useAppStore.getState().folderError, null);
    assert.deepEqual(
      useAppStore.getState().folders.map((folder) => folder.path),
      ['/photos/ok'],
    );
  } finally {
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    useAppStore.setState({
      apiPort: initialState.apiPort,
      folders: initialState.folders,
      folderError: initialState.folderError,
    });
  }
});

test('REFACTOR-04.5: cancelActiveCritique delegates through unified executeCritiqueCancellation path', async () => {
  const originalFetch = globalThis.fetch;
  const initialState = useAppStore.getState();
  const controller = new AbortController();
  let cancelRequestUrl = null;

  try {
    activeCritiqueAbortControllers.set('photo-cancel', controller);
    useAppStore.setState({
      apiPort: 49997,
      generatingCritiquePhotoIds: new Set(['photo-cancel', 'photo-other']),
      activeCritiqueJob: { photoId: 'photo-cancel', fileName: 'sample.arw' },
    });

    globalThis.fetch = async (input) => {
      cancelRequestUrl = String(input);
      return new Response(
        JSON.stringify({ photo_id: 'photo-cancel', status: 'cancelled' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    await useAppStore.getState().cancelActiveCritique('photo-cancel');

    assert.equal(controller.signal.aborted, true);
    assert.equal(activeCritiqueAbortControllers.has('photo-cancel'), false);
    assert.equal(
      cancelRequestUrl,
      'http://127.0.0.1:49997/api/chat/critique/cancel/photo-cancel',
    );
    assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('photo-cancel'), false);
    assert.equal(useAppStore.getState().generatingCritiquePhotoIds.has('photo-other'), true);
    assert.equal(useAppStore.getState().activeCritiqueJob, null);
  } finally {
    activeCritiqueAbortControllers.delete('photo-cancel');
    globalThis.fetch = originalFetch;
    useAppStore.setState({
      apiPort: initialState.apiPort,
      generatingCritiquePhotoIds: initialState.generatingCritiquePhotoIds,
      activeCritiqueJob: initialState.activeCritiqueJob,
    });
  }
});
