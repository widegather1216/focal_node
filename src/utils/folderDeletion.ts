export interface FolderPathEntry {
  path: string;
}

export interface FolderDeletionQueryClient {
  invalidateQueries: (filters: { queryKey: readonly unknown[] }) => Promise<void> | void;
  removeQueries: (filters: { queryKey: readonly unknown[] }) => void;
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
}

export interface ExecuteFolderRemovalDeps {
  folderPath: string;
  selectedFolder: string | null;
  removeFolder: (path: string) => Promise<void>;
  queryClient: FolderDeletionQueryClient;
  onSelectFolder: (path: string | null) => void;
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
 * Computes the synchronous Zustand store update after deleting a folder.
 */
export function applyFolderDeletionToStoreState<TFolder extends FolderPathEntry>(
  state: { folders: readonly TFolder[]; selectedFolder?: string | null },
  deletedFolderPath: string,
): FolderDeletionStoreSlice<TFolder> {
  return {
    folders: filterFoldersAfterDeletion(state.folders, deletedFolderPath),
    selectedFolder: resolveSelectedFolderAfterDeletion(
      state.selectedFolder ?? null,
      deletedFolderPath,
    ),
    ...buildClearedPhotoSelectionState(),
  };
}

/**
 * Resets nested/matching selectedFolder and purges/invalidates related React Query caches.
 */
export function cleanupFolderDeletionStateAndCache(
  deps: Omit<ExecuteFolderRemovalDeps, 'removeFolder'>,
): void {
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
 * Executes folder deletion and cleans up dependent folder selection and React Query caches.
 */
export async function executeFolderRemoval(deps: ExecuteFolderRemovalDeps): Promise<void> {
  await deps.removeFolder(deps.folderPath);
  cleanupFolderDeletionStateAndCache({
    folderPath: deps.folderPath,
    selectedFolder: deps.selectedFolder,
    queryClient: deps.queryClient,
    onSelectFolder: deps.onSelectFolder,
  });
}
