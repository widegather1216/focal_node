import { QueryClient } from '@tanstack/react-query';

export type WorkspaceTab = 'gallery' | 'analytics' | 'critique';

export interface ActivePhotoEntry {
  id: string;
}

type CachedQuery = ReturnType<ReturnType<QueryClient['getQueryCache']>['findAll']>[number];

function hasPhotoId(candidate: unknown): candidate is { id: string } {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'id' in candidate &&
    typeof (candidate as { id: unknown }).id === 'string'
  );
}

function hasCritiquePhotoId(candidate: unknown): candidate is { photo_id: string } {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'photo_id' in candidate &&
    typeof (candidate as { photo_id: unknown }).photo_id === 'string'
  );
}

function extractPhotosFromQueryData(cachedValue: unknown): ActivePhotoEntry[] {
  if (typeof cachedValue === 'object' && cachedValue !== null && 'pages' in cachedValue) {
    const pages = (cachedValue as { pages: unknown }).pages;
    if (!Array.isArray(pages)) {
      return [];
    }
    return pages
      .flatMap((page) => (Array.isArray(page) ? page : []))
      .filter(hasPhotoId)
      .map((photo) => ({ id: photo.id }));
  }

  if (Array.isArray(cachedValue)) {
    return cachedValue.filter(hasPhotoId).map((photo) => ({ id: photo.id }));
  }

  return [];
}

function extractCritiquesFromQueryData(cachedValue: unknown): ActivePhotoEntry[] {
  if (!Array.isArray(cachedValue)) {
    return [];
  }
  return cachedValue
    .filter(hasCritiquePhotoId)
    .map((item) => ({ id: item.photo_id }));
}

function selectBestQueryEntries(
  queries: readonly CachedQuery[],
  extractEntries: (cachedValue: unknown) => ActivePhotoEntry[],
): ActivePhotoEntry[] {
  let latestEntries: ActivePhotoEntry[] = [];
  let latestUpdatedAt = -1;

  for (const query of queries) {
    const entries = extractEntries(query.state.data);
    if (entries.length === 0) continue;
    const updatedAt = query.state.dataUpdatedAt ?? 0;
    if (updatedAt > latestUpdatedAt) {
      latestUpdatedAt = updatedAt;
      latestEntries = entries;
    }
  }

  return latestEntries;
}

function hasSettledQueryPayload(queries: readonly CachedQuery[]): boolean {
  return queries.some((query) => query.state.data !== undefined);
}

function getPrioritizedQueryEntries(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  extractEntries: (cachedValue: unknown) => ActivePhotoEntry[],
): ActivePhotoEntry[] {
  const queryCache = queryClient.getQueryCache();
  const activeQueries = queryCache
    .findAll({ queryKey, type: 'active' })
    .filter((query) => query.isActive());

  const activeEntries = selectBestQueryEntries(activeQueries, extractEntries);
  if (activeEntries.length > 0 || hasSettledQueryPayload(activeQueries)) {
    return activeEntries;
  }

  const allQueries = queryCache.findAll({ queryKey });
  const observedQueries = allQueries.filter((query) => query.getObserversCount() > 0);
  const observedEntries = selectBestQueryEntries(observedQueries, extractEntries);
  if (observedEntries.length > 0 || hasSettledQueryPayload(observedQueries)) {
    return observedEntries;
  }

  return selectBestQueryEntries(allQueries, extractEntries);
}

/**
 * Resolves the active ordered photo ID list from React Query cache
 * matching the current workspace tab (critique archive vs. photo gallery).
 */
export function getActivePhotoList(
  queryClient: QueryClient,
  activeTab: WorkspaceTab = 'gallery',
): ActivePhotoEntry[] {
  if (activeTab === 'critique') {
    const critiqueEntries = getPrioritizedQueryEntries(
      queryClient,
      ['critiques'],
      extractCritiquesFromQueryData,
    );
    if (critiqueEntries.length > 0) {
      return critiqueEntries;
    }
  }

  return getPrioritizedQueryEntries(
    queryClient,
    ['photos'],
    extractPhotosFromQueryData,
  );
}

/**
 * Resolves the previous or next photo ID relative to selectedPhotoId within the active photo list.
 */
export function resolveAdjacentPhotoId(
  queryClient: QueryClient,
  selectedPhotoId: string,
  direction: 'ArrowLeft' | 'ArrowRight',
  activeTab: WorkspaceTab = 'gallery',
): string | null {
  const activePhotos = getActivePhotoList(queryClient, activeTab);
  if (activePhotos.length === 0) return null;
  const currentIndex = activePhotos.findIndex((item) => item.id === selectedPhotoId);
  if (direction === 'ArrowLeft' && currentIndex > 0) {
    return activePhotos[currentIndex - 1].id;
  }
  if (direction === 'ArrowRight' && currentIndex !== -1 && currentIndex < activePhotos.length - 1) {
    return activePhotos[currentIndex + 1].id;
  }
  return null;
}
