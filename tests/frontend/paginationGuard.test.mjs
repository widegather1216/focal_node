import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { QueryClient, InfiniteQueryObserver } from '@tanstack/query-core';
import { Virtualizer, elementScroll } from '@tanstack/virtual-core';
import {
  resolveGalleryLoaderState,
  shouldAutoFetchNextPage,
  shouldShowFullPageGalleryError,
} from '../../src/utils/paginationGuard.ts';

function createPhotosPage(pageIndex, count = 50) {
  return Array.from({ length: count }, (_, itemOffset) => ({
    id: `photo-${pageIndex}-${itemOffset}`,
    file_name: `photo-${pageIndex}-${itemOffset}.jpg`,
    file_path: `/photos/photo-${pageIndex}-${itemOffset}.jpg`,
    is_favorite: false,
  }));
}

function createVirtualScrollHarness(initialRowCount) {
  const scrollContainer = {
    scrollTop: 0,
    clientHeight: 600,
    scrollHeight: initialRowCount * 220,
    scrollTo: () => {},
  };

  let currentRowCount = initialRowCount;
  const virtualizer = new Virtualizer({
    count: currentRowCount,
    getScrollElement: () => scrollContainer,
    estimateSize: () => 220,
    overscan: 3,
    observeElementOffset: (_instance, callback) => {
      callback(scrollContainer.scrollTop, false);
      return () => {};
    },
    observeElementRect: (_instance, callback) => {
      callback({ width: 920, height: scrollContainer.clientHeight });
      return () => {};
    },
    scrollToFn: elementScroll,
    onChange: () => {},
  });

  const cleanup = virtualizer._didMount();
  virtualizer._willUpdate();

  return {
    virtualizer,
    updateRowCount(nextCount) {
      currentRowCount = nextCount;
      scrollContainer.scrollHeight = nextCount * 220;
      virtualizer.setOptions({
        ...virtualizer.options,
        count: nextCount,
      });
      virtualizer._willUpdate();
    },
    scrollToOffset(nextTop) {
      scrollContainer.scrollTop = nextTop;
      virtualizer.scrollOffset = nextTop;
      virtualizer._willUpdate();
    },
    cleanup,
  };
}

test('TC-SRC-20.1: reproduces infinite fetchNextPage loop without guard and stops at 1 failed next-page request with shouldAutoFetchNextPage', async () => {
  const runScenario = async (useGuard) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const requestedPages = [];

    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: ['photos', 'defect-13', useGuard],
      initialPageParam: 0,
      getNextPageParam: (lastPage, allPages) => (
        lastPage.length < 50 ? undefined : allPages.length
      ),
      queryFn: async ({ pageParam = 0 }) => {
        const pageIndex = Number(pageParam);
        requestedPages.push(pageIndex);
        if (pageIndex >= 1) {
          throw new Error('Simulated page 1 backend error');
        }
        return createPhotosPage(pageIndex, 50);
      },
    });

    const columnCount = 4;
    const initialRowCount = Math.ceil(50 / columnCount);
    const harness = createVirtualScrollHarness(initialRowCount + 1);
    const unsubscribe = observer.subscribe(() => {});

    try {
      // Initial page 0 load
      await observer.fetchOptimistic(observer.options);
      let currentResult = observer.getCurrentResult();
      assert.equal(currentResult.status, 'success');
      assert.equal(currentResult.hasNextPage, true);

      // Scroll to bottom so sentinel row is visible
      const totalRows = Math.ceil(currentResult.data.pages.flat().length / columnCount);
      harness.updateRowCount(totalRows + 1);
      harness.scrollToOffset(totalRows * 220 - 500);

      // Simulate React render + pagination useEffect loop (capped at 6 iterations to catch infinite loop)
      const maxEffectCycles = 6;
      for (let cycle = 0; cycle < maxEffectCycles; cycle += 1) {
        currentResult = observer.getCurrentResult();
        const virtualItems = harness.virtualizer.getVirtualItems();
        const rowCount = Math.ceil(currentResult.data.pages.flat().length / columnCount);
        const lastVirtualItem = virtualItems[virtualItems.length - 1];

        const shouldFetch = useGuard
          ? shouldAutoFetchNextPage({
              status: currentResult.status,
              isFetchNextPageError: currentResult.isFetchNextPageError,
              hasNextPage: currentResult.hasNextPage,
              isFetchingNextPage: currentResult.isFetchingNextPage,
              virtualItems,
              rowCount,
            })
          : Boolean(
              lastVirtualItem &&
                lastVirtualItem.index >= rowCount - 1 &&
                currentResult.hasNextPage &&
                !currentResult.isFetchingNextPage,
            );

        if (!shouldFetch) {
          break;
        }

        await currentResult.fetchNextPage().catch(() => {});
      }

      const finalResult = observer.getCurrentResult();
      return {
        requestedPages,
        status: finalResult.status,
        hasNextPage: finalResult.hasNextPage,
        isFetchNextPageError: finalResult.isFetchNextPageError,
      };
    } finally {
      unsubscribe();
      harness.cleanup();
      queryClient.clear();
    }
  };

  // Unguarded baseline reproduces DEFECT-13 (spins up to the 6-cycle cap)
  const unguardedOutcome = await runScenario(false);
  assert.equal(unguardedOutcome.requestedPages.length, 7);
  assert.equal(unguardedOutcome.status, 'error');
  assert.equal(unguardedOutcome.hasNextPage, true);
  assert.equal(unguardedOutcome.isFetchNextPageError, true);

  // Guarded behavior triggers page 1 once and halts when fetchNextPage fails
  const guardedOutcome = await runScenario(true);
  assert.deepEqual(guardedOutcome.requestedPages, [0, 1]);
  assert.equal(guardedOutcome.status, 'error');
  assert.equal(guardedOutcome.hasNextPage, true);
  assert.equal(guardedOutcome.isFetchNextPageError, true);
});

test('TC-SRC-20.2: shouldAutoFetchNextPage enforces status === success, !isFetchNextPageError, and boundary indices', () => {
  const sentinelVisibleItems = [{ index: 11 }, { index: 12 }, { index: 13 }];

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'success',
      isFetchNextPageError: false,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    true,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'error',
      isFetchNextPageError: true,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'error',
      isFetchNextPageError: false,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'success',
      isFetchNextPageError: true,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'pending',
      isFetchNextPageError: false,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'success',
      isFetchNextPageError: false,
      hasNextPage: true,
      isFetchingNextPage: true,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'success',
      isFetchNextPageError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      virtualItems: sentinelVisibleItems,
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'success',
      isFetchNextPageError: false,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: [],
      rowCount: 13,
    }),
    false,
  );

  assert.equal(
    shouldAutoFetchNextPage({
      status: 'success',
      isFetchNextPageError: false,
      hasNextPage: true,
      isFetchingNextPage: false,
      virtualItems: [{ index: 0 }, { index: 5 }],
      rowCount: 13,
    }),
    false,
  );
});

test('TC-SRC-20.3: shouldShowFullPageGalleryError and resolveGalleryLoaderState preserve loaded photos and offer retry on next-page errors', () => {
  // Initial load failure (no photos loaded) -> full-page error
  assert.equal(shouldShowFullPageGalleryError('error', false, 0), true);
  assert.equal(shouldShowFullPageGalleryError('error', true, 0), true);
  // Next-page failure with already-loaded photos -> keep gallery mounted
  assert.equal(shouldShowFullPageGalleryError('error', true, 50), false);
  // Non-error statuses -> never show full-page error
  assert.equal(shouldShowFullPageGalleryError('success', false, 0), false);
  assert.equal(shouldShowFullPageGalleryError('pending', false, 0), false);

  assert.equal(
    resolveGalleryLoaderState({
      hasNextPage: true,
      isFetchingNextPage: false,
      isFetchNextPageError: true,
    }),
    'error',
  );
  assert.equal(
    resolveGalleryLoaderState({
      hasNextPage: true,
      isFetchingNextPage: true,
      isFetchNextPageError: true,
    }),
    'loading',
  );
  assert.equal(
    resolveGalleryLoaderState({
      hasNextPage: true,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
    }),
    'loading',
  );
  assert.equal(
    resolveGalleryLoaderState({
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
    }),
    'hidden',
  );
});

test('TC-SRC-20.4: PhotoGallery extracts isFetchNextPageError and guards auto-pagination and error UI', () => {
  const gallerySourcePath = path.resolve(process.cwd(), 'src/components/PhotoGallery.tsx');
  const gallerySource = fs.readFileSync(gallerySourcePath, 'utf8');

  assert.equal(gallerySource.includes('isFetchNextPageError'), true);
  assert.equal(gallerySource.includes('shouldAutoFetchNextPage('), true);
  assert.equal(gallerySource.includes('shouldShowFullPageGalleryError('), true);
  assert.equal(gallerySource.includes('<GalleryLoaderRow'), true);
  assert.equal(gallerySource.includes('<GalleryErrorView'), true);
  assert.equal(
    /shouldAutoFetchNextPage\(\{[\s\S]*?status[\s\S]*?isFetchNextPageError[\s\S]*?\}\)/.test(gallerySource),
    true,
  );
});

test('TC-SRC-20.5: manual fetchNextPage retry resumes auto-pagination after recovery and stays halted if retry fails', async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let shouldFailPageOne = true;
  const requestedPages = [];

  const observer = new InfiniteQueryObserver(queryClient, {
    queryKey: ['photos', 'defect-13-recovery'],
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (
      lastPage.length < 50 ? undefined : allPages.length
    ),
    queryFn: async ({ pageParam = 0 }) => {
      const pageIndex = Number(pageParam);
      requestedPages.push(pageIndex);
      if (pageIndex === 1 && shouldFailPageOne) {
        throw new Error('Transient network error');
      }
      if (pageIndex === 2) {
        return createPhotosPage(pageIndex, 10);
      }
      return createPhotosPage(pageIndex, 50);
    },
  });

  const columnCount = 4;
  const harness = createVirtualScrollHarness(Math.ceil(50 / columnCount) + 1);
  const unsubscribe = observer.subscribe(() => {});

  try {
    await observer.fetchOptimistic(observer.options);
    let currentResult = observer.getCurrentResult();
    let rowCount = Math.ceil(currentResult.data.pages.flat().length / columnCount);
    harness.updateRowCount(rowCount + 1);
    harness.scrollToOffset(rowCount * 220 - 500);

    // First auto-fetch for page 1 fails
    assert.equal(
      shouldAutoFetchNextPage({
        status: currentResult.status,
        isFetchNextPageError: currentResult.isFetchNextPageError,
        hasNextPage: currentResult.hasNextPage,
        isFetchingNextPage: currentResult.isFetchingNextPage,
        virtualItems: harness.virtualizer.getVirtualItems(),
        rowCount,
      }),
      true,
    );
    await currentResult.fetchNextPage().catch(() => {});

    currentResult = observer.getCurrentResult();
    assert.equal(currentResult.status, 'error');
    assert.equal(currentResult.isFetchNextPageError, true);
    assert.equal(
      shouldShowFullPageGalleryError(
        currentResult.status,
        currentResult.isFetchNextPageError,
        currentResult.data.pages.flat().length,
      ),
      false,
    );
    assert.equal(
      shouldAutoFetchNextPage({
        status: currentResult.status,
        isFetchNextPageError: currentResult.isFetchNextPageError,
        hasNextPage: currentResult.hasNextPage,
        isFetchingNextPage: currentResult.isFetchingNextPage,
        virtualItems: harness.virtualizer.getVirtualItems(),
        rowCount,
      }),
      false,
    );

    // First manual retry still fails -> remains halted
    await currentResult.fetchNextPage().catch(() => {});
    currentResult = observer.getCurrentResult();
    assert.equal(currentResult.isFetchNextPageError, true);
    assert.equal(
      shouldAutoFetchNextPage({
        status: currentResult.status,
        isFetchNextPageError: currentResult.isFetchNextPageError,
        hasNextPage: currentResult.hasNextPage,
        isFetchingNextPage: currentResult.isFetchingNextPage,
        virtualItems: harness.virtualizer.getVirtualItems(),
        rowCount,
      }),
      false,
    );

    // Second manual retry succeeds -> resumes auto-pagination for page 2
    shouldFailPageOne = false;
    await currentResult.fetchNextPage();
    currentResult = observer.getCurrentResult();
    assert.equal(currentResult.status, 'success');
    assert.equal(currentResult.isFetchNextPageError, false);
    assert.equal(currentResult.hasNextPage, true);

    rowCount = Math.ceil(currentResult.data.pages.flat().length / columnCount);
    harness.updateRowCount(rowCount + 1);
    harness.scrollToOffset(rowCount * 220 - 500);
    assert.equal(
      shouldAutoFetchNextPage({
        status: currentResult.status,
        isFetchNextPageError: currentResult.isFetchNextPageError,
        hasNextPage: currentResult.hasNextPage,
        isFetchingNextPage: currentResult.isFetchingNextPage,
        virtualItems: harness.virtualizer.getVirtualItems(),
        rowCount,
      }),
      true,
    );

    await currentResult.fetchNextPage();
    currentResult = observer.getCurrentResult();
    assert.equal(currentResult.hasNextPage, false);
    assert.deepEqual(requestedPages, [0, 1, 1, 1, 2]);
  } finally {
    unsubscribe();
    harness.cleanup();
    queryClient.clear();
  }
});
