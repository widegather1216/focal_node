import { useRef, useEffect, useLayoutEffect, useState, useCallback } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';
import { useDebounce } from '../hooks/useDebounce';
import { useToggleFavoriteMutation } from '../hooks/usePhotosQuery';
import { hasActiveSearchFilters } from '../utils/searchFilters';
import {
  DEFAULT_GALLERY_COLUMNS,
  type VirtualizerScrollState,
  bindGalleryContainerResize,
  buildGalleryQueryContextKey,
  observeGalleryElementOffset,
  resetVirtualizerScrollPosition,
  syncVirtualizerOnContainerMount,
} from '../utils/galleryLayout';
import {
  shouldAutoFetchNextPage,
  shouldShowFullPageGalleryError,
} from '../utils/paginationGuard';
import {
  isImmediateSearchQuery,
  resolveEffectiveSearchQuery,
} from '../utils/searchRequest';
import { GalleryLoaderRow } from './gallery/GalleryLoaderRow';
import {
  GalleryEmptyView,
  GalleryErrorView,
  GalleryPendingView,
} from './gallery/GalleryStatusViews';
import { PhotoCard } from './gallery/PhotoCard';

interface PhotoGalleryProps {
  selectedFolder: string | null;
}

export function PhotoGallery({ selectedFolder }: PhotoGalleryProps) {
  const { apiPort, searchQuery, searchFilters, selectedPhotoIds, togglePhotoSelection, setSelectedPhotoId } = useAppStore(
    useShallow((state) => ({
      apiPort: state.apiPort,
      searchQuery: state.searchQuery,
      searchFilters: state.searchFilters,
      selectedPhotoIds: state.selectedPhotoIds,
      togglePhotoSelection: state.togglePhotoSelection,
      setSelectedPhotoId: state.setSelectedPhotoId,
    })),
  );
  const { mutateAsync: toggleFavoriteAsync } = useToggleFavoriteMutation();
  const scrollElementRef = useRef<HTMLDivElement | null>(null);
  const virtualizerRef = useRef<VirtualizerScrollState | null>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(null);
  const [columnCount, setColumnCount] = useState(DEFAULT_GALLERY_COLUMNS);
  
  const debouncedSearchQuery = useDebounce(searchQuery, 500, isImmediateSearchQuery);
  const effectiveSearchQuery = resolveEffectiveSearchQuery(
    searchQuery,
    debouncedSearchQuery,
  );
  const queryContextKey = buildGalleryQueryContextKey(
    selectedFolder,
    effectiveSearchQuery,
    searchFilters,
  );
  const prevQueryContextKeyRef = useRef<string>(queryContextKey);

  const handleScrollContainerRef = useCallback((containerElement: HTMLDivElement | null) => {
    scrollElementRef.current = containerElement;
    syncVirtualizerOnContainerMount(virtualizerRef.current, containerElement);
    setScrollContainer(containerElement);
  }, []);

  // Re-bind ResizeObserver whenever the scroll container mounts or remounts after pending/empty states.
  useEffect(
    () => bindGalleryContainerResize(scrollContainer, setColumnCount),
    [scrollContainer],
  );

  const {
    data: photoPagesData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    refetch,
    status,
  } = useInfiniteQuery({
    queryKey: ['photos', selectedFolder, effectiveSearchQuery, searchFilters],
    queryFn: async ({ pageParam = 0, signal }) => {
      if (!apiPort) return [];
      const hasFilters = hasActiveSearchFilters(searchFilters);
      const hasQuery = Boolean(effectiveSearchQuery && effectiveSearchQuery.trim() !== '');
      if (hasQuery || hasFilters) {
        return api.searchPhotos(
          effectiveSearchQuery,
          searchFilters,
          50,
          (pageParam as number) * 50,
          selectedFolder,
          signal,
        );
      }
      return api.fetchPhotos(50, (pageParam as number) * 50, selectedFolder, signal);
    },
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.length < 50) return undefined;
      return allPages.length;
    },
    initialPageParam: 0,
    enabled: !!apiPort,
  });

  const allPhotos = photoPagesData ? photoPagesData.pages.flatMap((page) => page) : [];
  const rowCount = Math.ceil(allPhotos.length / columnCount);

  const virtualizer = useVirtualizer({
    count: hasNextPage ? rowCount + 1 : rowCount,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => 220,
    overscan: 3,
    observeElementOffset: observeGalleryElementOffset,
  });
  virtualizerRef.current = virtualizer;

  // Reset residual scrollOffset before getVirtualItems() so the initial commit after a query switch renders row 0.
  if (prevQueryContextKeyRef.current !== queryContextKey) {
    resetVirtualizerScrollPosition(virtualizer, null);
  }

  useLayoutEffect(() => {
    if (prevQueryContextKeyRef.current === queryContextKey) {
      return;
    }
    prevQueryContextKeyRef.current = queryContextKey;
    resetVirtualizerScrollPosition(virtualizerRef.current, scrollElementRef.current);
  }, [queryContextKey]);

  const virtualItems = virtualizer.getVirtualItems();

  useEffect(() => {
    if (
      !shouldAutoFetchNextPage({
        status,
        isFetchNextPageError,
        hasNextPage: Boolean(hasNextPage),
        isFetchingNextPage,
        virtualItems,
        rowCount,
      })
    ) {
      return;
    }
    void fetchNextPage();
  }, [
    virtualItems,
    rowCount,
    status,
    isFetchNextPageError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  ]);

  const handleRetryNextPage = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  const handleRetryInitialLoad = useCallback(() => {
    void refetch();
  }, [refetch]);

  const handleToggleFavorite = useCallback(async (photoId: string, event: React.MouseEvent) => {
    event.stopPropagation();
    try {
      await toggleFavoriteAsync(photoId);
    } catch (toggleError: unknown) {
      console.error("Failed to toggle favorite:", toggleError);
    }
  }, [toggleFavoriteAsync]);

  if (status === 'pending') {
    return <GalleryPendingView effectiveSearchQuery={effectiveSearchQuery} />;
  }

  if (shouldShowFullPageGalleryError(status, isFetchNextPageError, allPhotos.length)) {
    return <GalleryErrorView onRetry={handleRetryInitialLoad} />;
  }

  if (allPhotos.length === 0 && !hasNextPage) {
    return <GalleryEmptyView />;
  }

  return (
    <div 
      ref={handleScrollContainerRef}
      style={{
        flex: 1,
        overflow: 'auto',
        backgroundColor: 'var(--bg-canvas)',
        padding: '10px',
        height: '100%',
        boxSizing: 'border-box'
      }}
    >
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: '100%',
          position: 'relative',
        }}
      >
        {virtualItems.map(virtualRow => {
          const isLoaderRow = virtualRow.index > rowCount - 1;
          const fromIndex = virtualRow.index * columnCount;
          const toIndex = Math.min(fromIndex + columnCount, allPhotos.length);
          const rowPhotos = allPhotos.slice(fromIndex, toIndex);

          return (
            <div
              key={virtualRow.key}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
                display: 'flex',
                gap: '8px',
                paddingBottom: '8px',
                boxSizing: 'border-box'
              }}
            >
              {isLoaderRow ? (
                <GalleryLoaderRow
                  hasNextPage={Boolean(hasNextPage)}
                  isFetchingNextPage={isFetchingNextPage}
                  isFetchNextPageError={isFetchNextPageError}
                  onRetryNextPage={handleRetryNextPage}
                />
              ) : (
                rowPhotos.map((photo) => (
                  <PhotoCard
                    key={photo.id}
                    photo={photo}
                    isSelected={selectedPhotoIds.has(photo.id)}
                    onSelectPhoto={setSelectedPhotoId}
                    onToggleSelection={togglePhotoSelection}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))
              )}
              {rowPhotos.length < columnCount && Array.from({ length: columnCount - rowPhotos.length }).map((_, i) => (
                <div key={`empty-${i}`} style={{ flex: 1, minWidth: 0 }} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
