import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { extractResponseErrorMessage } from '../../src/utils/apiError.ts';
import {
  fetchPhotosRequest,
  isImmediateSearchQuery,
  postJsonRequest,
  resolveEffectiveSearchQuery,
  searchPhotosRequest,
} from '../../src/utils/searchRequest.ts';

function createAbortAwareFetchStub(capturedCalls) {
  return (url, init) => {
    capturedCalls.push({ url, init });
    const signal = init?.signal;

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }

      const onAbort = () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      if (!signal) {
        resolve(new Response(JSON.stringify([]), { status: 200 }));
      }
    });
  };
}

test('TC-SRC-17.1: fetchPhotosRequest, postJsonRequest, and searchPhotosRequest forward signal and preserve legacy calls without signal', async () => {
  const capturedCalls = [];
  const fetchStub = async (url, init) => {
    capturedCalls.push({ url, init, argCount: init === undefined ? 1 : 2 });
    return new Response(JSON.stringify([{ id: 'p1', file_name: 'a.jpg', file_path: '/a.jpg', is_favorite: false }]), {
      status: 200,
    });
  };

  await fetchPhotosRequest({
    baseUrl: 'http://127.0.0.1:8123',
    limit: 50,
    offset: 0,
    folder: '/Trip/Seoul',
    fetchImpl: fetchStub,
  });
  assert.equal(capturedCalls[0].url, 'http://127.0.0.1:8123/api/photos?limit=50&offset=0&parent_dir=%2FTrip%2FSeoul');
  assert.equal(capturedCalls[0].argCount, 1);

  const controller = new AbortController();
  await fetchPhotosRequest({
    baseUrl: 'http://127.0.0.1:8123',
    limit: 50,
    offset: 50,
    folder: null,
    signal: controller.signal,
    fetchImpl: fetchStub,
  });
  assert.equal(capturedCalls[1].init.signal, controller.signal);

  await searchPhotosRequest({
    baseUrl: 'http://127.0.0.1:8123',
    query: 'sunset',
    filters: { is_favorite: true },
    limit: 50,
    offset: 0,
    folder: '/Trip',
    signal: controller.signal,
    fetchImpl: fetchStub,
  });
  assert.equal(capturedCalls[2].url, 'http://127.0.0.1:8123/api/search');
  assert.equal(capturedCalls[2].init.signal, controller.signal);

  await searchPhotosRequest({
    baseUrl: 'http://127.0.0.1:8123',
    query: 'similar:photo-99',
    filters: undefined,
    limit: 20,
    offset: 0,
    signal: controller.signal,
    fetchImpl: fetchStub,
  });
  assert.equal(capturedCalls[3].url, 'http://127.0.0.1:8123/api/search/similar');
  assert.equal(capturedCalls[3].init.signal, controller.signal);

  await postJsonRequest({
    baseUrl: 'http://127.0.0.1:8123',
    endpoint: '/api/search',
    payload: { query: 'legacy', limit: 10, offset: 0 },
    errorContext: 'Failed',
    fetchImpl: fetchStub,
  });
  assert.equal('signal' in capturedCalls[4].init, false);
});

test('TC-SRC-17.2: aborting AbortController rejects in-flight fetch/search requests with AbortError and preserves AbortError in extractResponseErrorMessage', async () => {
  const capturedCalls = [];
  const fetchStub = createAbortAwareFetchStub(capturedCalls);

  const searchController = new AbortController();
  const pendingSearch = searchPhotosRequest({
    baseUrl: 'http://127.0.0.1:8123',
    query: 'rainy night',
    filters: undefined,
    limit: 50,
    offset: 0,
    signal: searchController.signal,
    fetchImpl: fetchStub,
  });
  searchController.abort();
  await assert.rejects(pendingSearch, (error) => error?.name === 'AbortError');

  const fetchController = new AbortController();
  const pendingFetch = fetchPhotosRequest({
    baseUrl: 'http://127.0.0.1:8123',
    limit: 50,
    offset: 0,
    folder: null,
    signal: fetchController.signal,
    fetchImpl: fetchStub,
  });
  fetchController.abort();
  await assert.rejects(pendingFetch, (error) => error?.name === 'AbortError');

  const abortingErrorResponse = {
    statusText: 'Internal Server Error',
    json: async () => {
      throw new DOMException('Body read aborted', 'AbortError');
    },
  };
  await assert.rejects(
    extractResponseErrorMessage(abortingErrorResponse, 'Failed to search photos'),
    (error) => error?.name === 'AbortError',
  );
});

test('TC-SRC-17.3: TanStack QueryClient cancelQueries aborts queryFn signal and prevents stale fetch completion', async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const observedSignals = [];
  const startedRequests = [];

  const controlledFetch = (url, init) => {
    observedSignals.push(init?.signal ?? null);
    const bodyText = String(init?.body ?? '');
    if (bodyText.includes('"query":"first"')) {
      return new Promise((_, reject) => {
        startedRequests.push('first');
        init.signal.addEventListener(
          'abort',
          () => reject(new DOMException('Query cancelled', 'AbortError')),
          { once: true },
        );
      });
    }
    startedRequests.push('second');
    return Promise.resolve(
      new Response(JSON.stringify([{ id: 'second-1', file_name: 's.jpg', file_path: '/s.jpg', is_favorite: false }]), {
        status: 200,
      }),
    );
  };

  try {
    const firstQueryKey = ['photos', null, 'first', {}];
    const firstPromise = queryClient.fetchInfiniteQuery({
      queryKey: firstQueryKey,
      initialPageParam: 0,
      queryFn: ({ pageParam = 0, signal }) =>
        searchPhotosRequest({
          baseUrl: 'http://127.0.0.1:8123',
          query: 'first',
          filters: {},
          limit: 50,
          offset: Number(pageParam) * 50,
          folder: null,
          signal,
          fetchImpl: controlledFetch,
        }),
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(startedRequests, ['first']);
    assert.equal(observedSignals[0]?.aborted, false);

    await queryClient.cancelQueries({ queryKey: firstQueryKey });
    assert.equal(observedSignals[0]?.aborted, true);
    await assert.rejects(firstPromise);

    const secondData = await queryClient.fetchInfiniteQuery({
      queryKey: ['photos', null, 'second', {}],
      initialPageParam: 0,
      queryFn: ({ pageParam = 0, signal }) =>
        searchPhotosRequest({
          baseUrl: 'http://127.0.0.1:8123',
          query: 'second',
          filters: {},
          limit: 50,
          offset: Number(pageParam) * 50,
          folder: null,
          signal,
          fetchImpl: controlledFetch,
        }),
    });
    assert.equal(secondData.pages[0][0].id, 'second-1');
  } finally {
    queryClient.clear();
  }
});

test('TC-SRC-17.4: PhotoGallery and ApiClient wire AbortSignal through queryFn, searchPhotos, postJson, and fetchPhotos', () => {
  const gallerySource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PhotoGallery.tsx'), 'utf8');
  const apiSource = fs.readFileSync(path.resolve(process.cwd(), 'src/services/api.ts'), 'utf8');

  assert.equal(/queryFn:\s*async\s*\(\{\s*pageParam\s*=\s*0,\s*signal\s*\}\)/.test(gallerySource), true);
  assert.equal(/api\.searchPhotos\([\s\S]*?signal,?\s*\)/.test(gallerySource), true);
  assert.equal(/api\.fetchPhotos\([\s\S]*?signal,?\s*\)/.test(gallerySource), true);

  assert.equal(/async fetchPhotos\([\s\S]*?signal\?: AbortSignal/.test(apiSource), true);
  assert.equal(/private async postJson<T>\([\s\S]*?signal\?: AbortSignal/.test(apiSource), true);
  assert.equal(/async searchPhotos\([\s\S]*?signal\?: AbortSignal/.test(apiSource), true);
});

function createDebounceTimelineHarness(initialValue, delayMs, shouldSyncImmediately) {
  let currentTimeMs = 0;
  let nextTimerId = 1;
  const scheduledTimers = new Map();
  let currentValue = initialValue;
  let debouncedValue = initialValue;
  let cleanupEffect = null;

  function scheduleTimer(callback, delay) {
    const timerId = nextTimerId++;
    scheduledTimers.set(timerId, { fireAtMs: currentTimeMs + delay, callback });
    return timerId;
  }

  function clearTimer(timerId) {
    scheduledTimers.delete(timerId);
  }

  function runEffect(nextValue) {
    if (cleanupEffect) {
      cleanupEffect();
      cleanupEffect = null;
    }
    if (shouldSyncImmediately?.(nextValue)) {
      debouncedValue = nextValue;
      return;
    }
    const timerId = scheduleTimer(() => {
      debouncedValue = nextValue;
    }, delayMs);
    cleanupEffect = () => {
      clearTimer(timerId);
    };
  }

  runEffect(initialValue);

  return {
    setValue(nextValue) {
      currentValue = nextValue;
      runEffect(nextValue);
      return this.getEffectiveQuery();
    },
    advanceBy(deltaMs) {
      const targetTimeMs = currentTimeMs + deltaMs;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [timerId, entry] of scheduledTimers.entries()) {
          if (entry.fireAtMs <= targetTimeMs && (!earliest || entry.fireAtMs < earliest.fireAtMs)) {
            earliestId = timerId;
            earliest = entry;
          }
        }
        if (!earliest || earliestId === null) {
          break;
        }
        scheduledTimers.delete(earliestId);
        currentTimeMs = earliest.fireAtMs;
        earliest.callback();
      }
      currentTimeMs = targetTimeMs;
      return this.getEffectiveQuery();
    },
    getDebouncedValue() {
      return shouldSyncImmediately?.(currentValue) ? currentValue : debouncedValue;
    },
    getEffectiveQuery() {
      return resolveEffectiveSearchQuery(currentValue, this.getDebouncedValue());
    },
    getPendingTimerCount() {
      return scheduledTimers.size;
    },
  };
}

test('TC-SRC-22.1 (DEFECT-15): isImmediateSearchQuery and resolveEffectiveSearchQuery classify empty and similar: queries', () => {
  assert.equal(isImmediateSearchQuery(''), true);
  assert.equal(isImmediateSearchQuery('   '), true);
  assert.equal(isImmediateSearchQuery('similar:abc'), true);
  assert.equal(isImmediateSearchQuery('  similar:abc '), true);
  assert.equal(isImmediateSearchQuery('sunset'), false);

  assert.equal(resolveEffectiveSearchQuery('', 'sunset'), '');
  assert.equal(resolveEffectiveSearchQuery('   ', 'sunset'), '');
  assert.equal(resolveEffectiveSearchQuery('similar:p1', 'sunset'), 'similar:p1');
  assert.equal(resolveEffectiveSearchQuery('sunset', 'prev-query'), 'prev-query');
});

test('TC-SRC-22.2 (DEFECT-15): clearing or typing within 500ms after similar: never resurrects stale debounced query', () => {
  const clearTimeline = createDebounceTimelineHarness('', 500, isImmediateSearchQuery);
  assert.equal(clearTimeline.setValue('sunset'), '');
  assert.equal(clearTimeline.advanceBy(500), 'sunset');

  // Bypass to similar:p1 immediately clears prior state and skips debounce timer.
  assert.equal(clearTimeline.setValue('similar:p1'), 'similar:p1');
  assert.equal(clearTimeline.getPendingTimerCount(), 0);

  // Clearing within 500ms must stay '' and never revert to 'sunset'.
  assert.equal(clearTimeline.advanceBy(100), 'similar:p1');
  assert.equal(clearTimeline.setValue(''), '');
  assert.equal(clearTimeline.advanceBy(500), '');

  // Transitioning "sunset" -> "similar:p1" -> "b" within 500ms must hold "similar:p1", never "sunset", then debounce to "b".
  const typeTimeline = createDebounceTimelineHarness('', 500, isImmediateSearchQuery);
  typeTimeline.setValue('sunset');
  assert.equal(typeTimeline.advanceBy(500), 'sunset');
  assert.equal(typeTimeline.setValue('similar:p1'), 'similar:p1');
  assert.equal(typeTimeline.advanceBy(100), 'similar:p1');
  assert.equal(typeTimeline.setValue('b'), 'similar:p1');
  assert.equal(typeTimeline.advanceBy(499), 'similar:p1');
  assert.equal(typeTimeline.advanceBy(1), 'b');

  // Unsettled "sunset" cancelled by immediate "similar:p1" must never fire later.
  const unsettledTimeline = createDebounceTimelineHarness('', 500, isImmediateSearchQuery);
  unsettledTimeline.setValue('sunset');
  assert.equal(unsettledTimeline.advanceBy(200), '');
  assert.equal(unsettledTimeline.setValue('similar:p2'), 'similar:p2');
  assert.equal(unsettledTimeline.getPendingTimerCount(), 0);
  assert.equal(unsettledTimeline.setValue('b'), 'similar:p2');
  assert.equal(unsettledTimeline.advanceBy(500), 'b');
});

test('TC-SRC-22.3 (DEFECT-15): useDebounce and PhotoGallery wire shouldSyncImmediately, isImmediateSearchQuery, and resolveEffectiveSearchQuery', () => {
  const debounceSource = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useDebounce.ts'), 'utf8');
  const gallerySource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PhotoGallery.tsx'), 'utf8');

  assert.equal(/shouldSyncImmediately\?:\s*\(nextValue:\s*T\)\s*=>\s*boolean/.test(debounceSource), true);
  assert.equal(/setDebouncedValue\(value\);\s*return;/.test(debounceSource), true);
  assert.equal(/return\s+(?:isImmediate|shouldSyncImmediately\?\.\(value\))\s*\?\s*value\s*:\s*debouncedValue/.test(debounceSource), true);

  assert.equal(/useDebounce\(searchQuery,\s*500,\s*isImmediateSearchQuery\)/.test(gallerySource), true);
  assert.equal(/resolveEffectiveSearchQuery\(\s*searchQuery,\s*debouncedSearchQuery,?\s*\)/.test(gallerySource), true);
});
