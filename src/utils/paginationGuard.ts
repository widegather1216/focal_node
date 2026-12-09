export type GalleryQueryStatus = 'pending' | 'error' | 'success';

export interface VirtualRowRangeItem {
  readonly index: number;
}

export interface AutoPaginationCheckInput {
  readonly status: GalleryQueryStatus;
  readonly isFetchNextPageError: boolean;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly virtualItems: readonly VirtualRowRangeItem[];
  readonly rowCount: number;
}

export interface GalleryLoaderRowInput {
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly isFetchNextPageError: boolean;
}

export type GalleryLoaderState = 'loading' | 'error' | 'hidden';

/**
 * Prevents auto-pagination infinite retry loops when fetchNextPage fails
 * while sentinel rows remain visible in the virtualizer viewport.
 */
export function shouldAutoFetchNextPage(
  input: AutoPaginationCheckInput,
): boolean {
  if (input.status !== 'success' || input.isFetchNextPageError) {
    return false;
  }
  if (!input.hasNextPage || input.isFetchingNextPage) {
    return false;
  }
  if (input.virtualItems.length === 0) {
    return false;
  }
  const lastVirtualItem = input.virtualItems[input.virtualItems.length - 1];
  return lastVirtualItem.index >= input.rowCount - 1;
}

/**
 * Keeps already-loaded gallery pages mounted on next-page pagination failures
 * and reserves the full-page error screen for initial or empty-result errors.
 */
export function shouldShowFullPageGalleryError(
  status: GalleryQueryStatus,
  isFetchNextPageError: boolean,
  loadedPhotoCount: number,
): boolean {
  if (status !== 'error') {
    return false;
  }
  return !isFetchNextPageError || loadedPhotoCount <= 0;
}

/**
 * Selects the sentinel row state so failed next-page loads surface a manual
 * retry control instead of spinning indefinitely.
 */
export function resolveGalleryLoaderState(
  input: GalleryLoaderRowInput,
): GalleryLoaderState {
  if (!input.hasNextPage) {
    return 'hidden';
  }
  if (input.isFetchingNextPage) {
    return 'loading';
  }
  if (input.isFetchNextPageError) {
    return 'error';
  }
  return 'loading';
}
