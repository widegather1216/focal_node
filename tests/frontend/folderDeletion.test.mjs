import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyFolderDeletionToStoreState,
  buildClearedPhotoSelectionState,
  executeFolderRemoval,
  filterFoldersAfterDeletion,
  isSameOrNestedFolderPath,
  normalizeFolderPath,
  resolveSelectedFolderAfterDeletion,
} from '../../src/utils/folderDeletion.ts';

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

test('TC-IDX-29.1: FolderList and useAppStore wire DEFECT-23 folder deletion cleanup and keep FolderList <= 300 lines', () => {
  const folderListSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/sidebar/FolderList.tsx'),
    'utf8',
  );
  const folderSliceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/store/slices/folderSlice.ts'),
    'utf8',
  );

  assert.equal(folderListSource.includes('executeFolderRemoval'), true);
  assert.equal(folderSliceSource.includes('applyFolderDeletionToStoreState'), true);
  assert.equal(folderListSource.split('\n').length <= 300, true);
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
