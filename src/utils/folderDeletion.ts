import {
  activeCritiquePhotoPaths,
  cleanupCritiqueClientStateForPhotoIds,
} from './critiqueRequestHelpers.ts';

export interface FolderPathEntry {
  path: string;
}

export interface FolderDeletionQueryClient {
  invalidateQueries: (filters: { queryKey: readonly unknown[] }) => Promise<void> | void;
  removeQueries: (filters: { queryKey: readonly unknown[] }) => void;
  getQueriesData?: (filters: { queryKey: readonly unknown[] }) => ReadonlyArray<readonly [unknown, unknown]>;
}

export interface FolderCritiqueJobEntry {
  photoId: string;
  fileName?: string;
  filePath?: string;
  runKey?: number;
}

export interface ClearedPhotoSelectionState {
  selectedPhotoId: null;
  selectedPhotoIds: Set<string>;
  isFullscreenOpen: false;
  fullscreenPhotoId: null;
  critiqueDocumentPhotoId: null;
}

export interface FolderDeletionStoreSlice<TFolder extends FolderPathEntry = FolderPathEntry>
  extends ClearedPhotoSelectionState {
  folders: TFolder[];
  selectedFolder: string | null;
  generatingCritiquePhotoIds?: Set<string>;
  activeCritiqueJob?: FolderCritiqueJobEntry | null;
}

export interface ExecuteFolderRemovalDeps {
  folderPath: string;
  selectedFolder: string | null;
  removeFolder: (path: string) => Promise<string[] | void>;
  queryClient: FolderDeletionQueryClient;
  onSelectFolder: (path: string | null) => void;
  deletedPhotoIds?: readonly string[];
  getActiveCritiqueJob?: () => FolderCritiqueJobEntry | null;
  onCleanupCritiquePhotoIds?: (photoIds: readonly string[]) => void;
}

/**
 * Normalizes a folder path to NFC with trailing slashes trimmed (preserving root "/").
 */
export function normalizeFolderPath(folderPath: string): string {
  const trimmed = folderPath.trim();
  if (!trimmed) {
    return '';
  }
  const normalizedUnicode = trimmed.normalize('NFC');
  if (normalizedUnicode === '/') {
    return '/';
  }
  const withoutTrailingSlashes = normalizedUnicode.replace(/\/+$/, '');
  return withoutTrailingSlashes || '/';
}

/**
 * Returns true when candidatePath equals deletedFolderPath or is nested beneath a directory boundary.
 */
export function isSameOrNestedFolderPath(
  candidatePath: string | null | undefined,
  deletedFolderPath: string | null | undefined,
): boolean {
  if (!candidatePath || !deletedFolderPath) {
    return false;
  }
  const normalizedCandidate = normalizeFolderPath(candidatePath);
  const normalizedDeleted = normalizeFolderPath(deletedFolderPath);
  if (!normalizedCandidate || !normalizedDeleted) {
    return false;
  }
  if (normalizedCandidate === normalizedDeleted) {
    return true;
  }
  const boundedPrefix = normalizedDeleted === '/' ? '/' : `${normalizedDeleted}/`;
  return normalizedCandidate.startsWith(boundedPrefix);
}

/**
 * Resets selectedFolder to null if it matches or sits inside deletedFolderPath.
 */
export function resolveSelectedFolderAfterDeletion(
  selectedFolder: string | null,
  deletedFolderPath: string,
): string | null {
  if (selectedFolder === null) {
    return null;
  }
  return isSameOrNestedFolderPath(selectedFolder, deletedFolderPath) ? null : selectedFolder;
}

/**
 * Removes the deleted folder and any nested subfolders from the folder list.
 */
export function filterFoldersAfterDeletion<TFolder extends FolderPathEntry>(
  folders: readonly TFolder[],
  deletedFolderPath: string,
): TFolder[] {
  return folders.filter((folder) => !isSameOrNestedFolderPath(folder.path, deletedFolderPath));
}

/**
 * Builds the reset payload for all photo-specific Zustand selection/viewer states.
 */
export function buildClearedPhotoSelectionState(): ClearedPhotoSelectionState {
  return {
    selectedPhotoId: null,
    selectedPhotoIds: new Set<string>(),
    isFullscreenOpen: false,
    fullscreenPhotoId: null,
    critiqueDocumentPhotoId: null,
  };
}

/**
 * Extracts parent directory path without trimming root "/".
 */
export function extractParentDirectoryPath(filePath: string): string {
  const normalizedFile = normalizeFolderPath(filePath);
  if (!normalizedFile || normalizedFile === '/') {
    return '';
  }
  const lastSlashIdx = normalizedFile.lastIndexOf('/');
  if (lastSlashIdx < 0) {
    return '';
  }
  return lastSlashIdx === 0 ? '/' : normalizedFile.slice(0, lastSlashIdx);
}

/**
 * Returns true when filePath resides inside deletedFolderPath or its nested directories.
 */
export function isPhotoFilePathInFolder(
  filePath: string | null | undefined,
  deletedFolderPath: string | null | undefined,
): boolean {
  if (!filePath || !deletedFolderPath) {
    return false;
  }
  const parentDir = extractParentDirectoryPath(filePath);
  return isSameOrNestedFolderPath(parentDir, deletedFolderPath);
}

function collectMatchingItemsFromArray(
  items: readonly unknown[],
  idField: 'id' | 'photo_id',
  deletedFolderPath: string,
  matchedIds: Set<string>,
): void {
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const candidateId = record[idField];
    const candidatePath = record.file_path;
    if (
      typeof candidateId === 'string' &&
      typeof candidatePath === 'string' &&
      isPhotoFilePathInFolder(candidatePath, deletedFolderPath)
    ) {
      matchedIds.add(candidateId);
    }
  }
}

function collectMatchingPhotosCacheData(
  cachedData: unknown,
  deletedFolderPath: string,
  matchedIds: Set<string>,
): void {
  if (Array.isArray(cachedData)) {
    collectMatchingItemsFromArray(cachedData, 'id', deletedFolderPath, matchedIds);
    return;
  }
  if (typeof cachedData === 'object' && cachedData !== null && 'pages' in cachedData) {
    const pages = (cachedData as { pages?: unknown }).pages;
    if (!Array.isArray(pages)) return;
    for (const page of pages) {
      if (Array.isArray(page)) {
        collectMatchingItemsFromArray(page, 'id', deletedFolderPath, matchedIds);
      }
    }
  }
}

/**
 * Scans cached photoDetail, InfiniteData photos, and critiques queries before cache removal.
 */
export function collectMatchingPhotoIdsFromQueryClient(
  queryClient: FolderDeletionQueryClient,
  deletedFolderPath: string,
): string[] {
  if (typeof queryClient.getQueriesData !== 'function') {
    return [];
  }
  const matchedIds = new Set<string>();
  for (const [, detail] of queryClient.getQueriesData({ queryKey: ['photoDetail'] })) {
    if (typeof detail === 'object' && detail !== null) {
      collectMatchingItemsFromArray([detail], 'id', deletedFolderPath, matchedIds);
    }
  }
  for (const [, photosData] of queryClient.getQueriesData({ queryKey: ['photos'] })) {
    collectMatchingPhotosCacheData(photosData, deletedFolderPath, matchedIds);
  }
  for (const [, critiquesData] of queryClient.getQueriesData({ queryKey: ['critiques'] })) {
    if (Array.isArray(critiquesData)) {
      collectMatchingItemsFromArray(critiquesData, 'photo_id', deletedFolderPath, matchedIds);
    }
  }
  return Array.from(matchedIds);
}

/**
 * Resolves photo IDs belonging to deletedFolderPath from backend IDs, Query caches, and tracked paths.
 */
export function collectMatchingActiveCritiquePhotoIds(
  deletedFolderPath: string,
  options?: {
    deletedPhotoIds?: Iterable<string>;
    extraPhotoIds?: Iterable<string>;
    activeCritiqueJob?: FolderCritiqueJobEntry | null;
    trackedPhotoPaths?: ReadonlyMap<string, string>;
  },
): string[] {
  const matchedIds = new Set<string>();
  for (const id of options?.deletedPhotoIds ?? []) {
    if (id) matchedIds.add(id);
  }
  for (const id of options?.extraPhotoIds ?? []) {
    if (id) matchedIds.add(id);
  }
  const trackedPaths = options?.trackedPhotoPaths ?? activeCritiquePhotoPaths;
  for (const [photoId, filePath] of trackedPaths.entries()) {
    if (isPhotoFilePathInFolder(filePath, deletedFolderPath)) {
      matchedIds.add(photoId);
    }
  }
  const job = options?.activeCritiqueJob;
  if (job?.photoId && isPhotoFilePathInFolder(job.filePath, deletedFolderPath)) {
    matchedIds.add(job.photoId);
  }
  return Array.from(matchedIds);
}

function resolveCritiqueSliceAfterFolderDeletion(
  state: {
    generatingCritiquePhotoIds?: Set<string>;
    activeCritiqueJob?: FolderCritiqueJobEntry | null;
  },
  deletedFolderPath: string,
  options?: {
    deletedPhotoIds?: Iterable<string>;
    trackedPhotoPaths?: ReadonlyMap<string, string>;
  },
): Pick<FolderDeletionStoreSlice, 'generatingCritiquePhotoIds' | 'activeCritiqueJob'> {
  if (state.generatingCritiquePhotoIds === undefined && state.activeCritiqueJob === undefined) {
    return {};
  }
  const matchedIds = new Set(
    collectMatchingActiveCritiquePhotoIds(deletedFolderPath, {
      deletedPhotoIds: options?.deletedPhotoIds,
      activeCritiqueJob: state.activeCritiqueJob ?? null,
      trackedPhotoPaths: options?.trackedPhotoPaths,
    }),
  );
  const critiquePatch: Pick<FolderDeletionStoreSlice, 'generatingCritiquePhotoIds' | 'activeCritiqueJob'> = {};
  if (state.generatingCritiquePhotoIds !== undefined) {
    const nextGenerating = new Set(state.generatingCritiquePhotoIds);
    matchedIds.forEach((photoId) => nextGenerating.delete(photoId));
    critiquePatch.generatingCritiquePhotoIds = nextGenerating;
  }
  if (state.activeCritiqueJob !== undefined) {
    const activeJob = state.activeCritiqueJob;
    critiquePatch.activeCritiqueJob =
      activeJob && matchedIds.has(activeJob.photoId) ? null : activeJob;
  }
  return critiquePatch;
}

/**
 * Computes the synchronous Zustand store update after deleting a folder.
 */
export function applyFolderDeletionToStoreState<TFolder extends FolderPathEntry>(
  state: {
    folders: readonly TFolder[];
    selectedFolder?: string | null;
    generatingCritiquePhotoIds?: Set<string>;
    activeCritiqueJob?: FolderCritiqueJobEntry | null;
  },
  deletedFolderPath: string,
  options?: {
    deletedPhotoIds?: Iterable<string>;
    trackedPhotoPaths?: ReadonlyMap<string, string>;
  },
): FolderDeletionStoreSlice<TFolder> {
  return {
    folders: filterFoldersAfterDeletion(state.folders, deletedFolderPath),
    selectedFolder: resolveSelectedFolderAfterDeletion(
      state.selectedFolder ?? null,
      deletedFolderPath,
    ),
    ...buildClearedPhotoSelectionState(),
    ...resolveCritiqueSliceAfterFolderDeletion(state, deletedFolderPath, options),
  };
}

/**
 * Resets nested/matching selectedFolder, cleans deleted-folder critique state, and invalidates caches.
 */
export function cleanupFolderDeletionStateAndCache(
  deps: Omit<ExecuteFolderRemovalDeps, 'removeFolder'>,
): void {
  const cachedPhotoIds = collectMatchingPhotoIdsFromQueryClient(deps.queryClient, deps.folderPath);
  const affectedPhotoIds = collectMatchingActiveCritiquePhotoIds(deps.folderPath, {
    deletedPhotoIds: deps.deletedPhotoIds,
    extraPhotoIds: cachedPhotoIds,
    activeCritiqueJob: deps.getActiveCritiqueJob?.() ?? null,
  });
  if (affectedPhotoIds.length > 0) {
    cleanupCritiqueClientStateForPhotoIds(affectedPhotoIds);
    deps.onCleanupCritiquePhotoIds?.(affectedPhotoIds);
  }

  const nextSelectedFolder = resolveSelectedFolderAfterDeletion(
    deps.selectedFolder,
    deps.folderPath,
  );
  if (nextSelectedFolder !== deps.selectedFolder) {
    deps.onSelectFolder(nextSelectedFolder);
  }
  deps.queryClient.removeQueries({ queryKey: ['photoDetail'] });
  deps.queryClient.invalidateQueries({ queryKey: ['photos'] });
  deps.queryClient.invalidateQueries({ queryKey: ['analyticsStats'] });
  deps.queryClient.invalidateQueries({ queryKey: ['critiques'] });
}

/**
 * Executes folder deletion and cleans up dependent folder selection, critiques, and React Query caches.
 */
export async function executeFolderRemoval(deps: ExecuteFolderRemovalDeps): Promise<void> {
  const removalResult = await deps.removeFolder(deps.folderPath);
  const deletedPhotoIds = Array.isArray(removalResult) ? removalResult : deps.deletedPhotoIds;
  cleanupFolderDeletionStateAndCache({
    folderPath: deps.folderPath,
    selectedFolder: deps.selectedFolder,
    queryClient: deps.queryClient,
    onSelectFolder: deps.onSelectFolder,
    deletedPhotoIds,
    getActiveCritiqueJob: deps.getActiveCritiqueJob,
    onCleanupCritiquePhotoIds: deps.onCleanupCritiquePhotoIds,
  });
}
