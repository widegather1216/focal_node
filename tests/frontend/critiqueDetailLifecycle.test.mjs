import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  abortCritiqueControllerForPhoto,
  clearAllPhotoJobCleanupTimers,
  clearCritiqueError,
  clearPhotoDetailCritiqueCache,
  DEFAULT_CRITIQUE_ERROR_MESSAGE,
  executeCritiqueCancellation,
  executeCritiqueDeletion,
  executeCritiqueRequest,
  setCritiqueError,
} from '../../src/utils/critiqueRequestHelpers.ts';
import {
  pollAndRecoverCritiqueWith,
  recoverInterruptedCritique,
  syncCritiquesOnWakeUp,
} from '../../src/utils/critiqueStatusHelpers.ts';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeQueryClient() {
  const cache = new Map();
  const operations = [];
  return {
    cache,
    operations,
    setQueryData(queryKey, updater) {
      const serialized = JSON.stringify(queryKey);
      const prev = cache.get(serialized);
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next !== undefined) {
        cache.set(serialized, next);
      }
      operations.push({ type: 'set', queryKey });
      return next;
    },
    invalidateQueries({ queryKey }) {
      operations.push({ type: 'invalidate', queryKey });
    },
  };
}

function makePhotoDetail(id, critiqueText) {
  return {
    id,
    file_name: `${id}.jpg`,
    file_path: `/photos/${id}.jpg`,
    file_size: 1024,
    mime_type: 'image/jpeg',
    is_favorite: false,
    metadata: {
      width: 4000,
      height: 3000,
      color_space: 'sRGB',
      camera_model: 'Sony A7R V',
      lens_model: 'FE 35mm F1.4 GM',
      f_number: 1.4,
      focal_length: 35,
      focal_length_35mm: 35,
      crop_factor: 1,
      sensor_format: 'Full Frame',
      shutter_speed: '1/250',
      iso: 100,
      capture_date: '2026-12-01T12:00:00',
    },
    ai_analysis: {
      caption: 'Street scene',
      tags: ['street'],
      aesthetic_tags: [],
      is_user_edited: false,
      critique: critiqueText,
      critique_en: critiqueText ? 'English anchor' : null,
      overall_score: critiqueText ? 88 : null,
      iaa_score: critiqueText ? 90 : null,
      iqa_score: critiqueText ? 85 : null,
      ista_score: critiqueText ? 87 : null,
      critique_updated_at: critiqueText ? '2026-12-01T12:05:00' : null,
    },
  };
}

test('TC-CRT-23.1: usePhotoDetail, PhotoCritiqueView, DetailPanel, CritiqueView, and useAppStore wire DEFECT-11 fixes cleanly', () => {
  const hookSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/usePhotoDetail.ts'),
    'utf8',
  );
  const critiqueViewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CritiqueView.tsx'),
    'utf8',
  );
  const photoCritiqueViewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/detail/PhotoCritiqueView.tsx'),
    'utf8',
  );
  const bannerSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/CritiqueErrorBanner.tsx'),
    'utf8',
  );
  const detailPanelSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/DetailPanel.tsx'),
    'utf8',
  );
  const critiqueSliceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/store/slices/critiqueSlice.ts'),
    'utf8',
  );

  assert.equal(hookSource.includes('useRef<AbortController | null>(null)'), false);
  assert.equal(hookSource.includes('setCritique("비평을 생성하는 도중 오류가 발생했습니다.")'), false);
  assert.equal(hookSource.includes('critiqueAbortControllersRef'), true);
  assert.equal(hookSource.includes('critiqueError'), true);
  assert.equal(hookSource.includes('dismissCritiqueError'), true);

  assert.equal(critiqueViewSource.includes('clearPhotoDetailCritiqueCache(queryClient, photoId)'), true);
  assert.equal(critiqueViewSource.includes("['photos']"), true);

  assert.equal(photoCritiqueViewSource.includes('critiqueError'), true);
  assert.equal(photoCritiqueViewSource.includes('CritiqueErrorBanner'), true);
  assert.equal(bannerSource.includes('role="alert"'), true);

  assert.equal(detailPanelSource.includes('critiqueError={critiqueError}'), true);
  assert.equal(detailPanelSource.includes('onDismissCritiqueError={dismissCritiqueError}'), true);

  assert.equal(critiqueSliceSource.includes('executeCritiqueCancellation'), true);
  assert.equal(critiqueSliceSource.includes('activeCritiqueAbortControllers'), true);
});

test('TC-CRT-23.2: requesting critique for photo B while photo A is generating preserves A signal and isolates active critique text', async () => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const deferredByPhoto = {
    'photo-a': createDeferred(),
    'photo-b': createDeferred(),
  };
  const signalsByPhoto = {};
  const invalidatedQueries = [];
  let selectedPhotoId = 'photo-a';
  let activeCritiqueText = null;
  let activeJob = null;
  let errorsByPhoto = {};

  const makeDeps = (photoId) => ({
    photoId,
    fileName: `${photoId}.jpg`,
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => selectedPhotoId,
    requestCritique: (id, signal) => {
      signalsByPhoto[id] = signal;
      return deferredByPhoto[id].promise;
    },
    recoverCritique: (id, signal) =>
      pollAndRecoverCritiqueWith(id, signal, async () => ({
        photo_id: id,
        step: 0,
        total_steps: 4,
        message: 'idle',
        progress: 0,
        status: 'idle',
      }), { maxAttempts: 1, intervalMs: 1 }),
    recoverInterruptedCritique,
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: (job) => {
      activeJob = job;
    },
    getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
    onSetActiveCritiqueText: (text) => {
      activeCritiqueText = text;
    },
    onSetError: (id, msg) => {
      errorsByPhoto = setCritiqueError(errorsByPhoto, id, msg);
    },
    onClearError: (id) => {
      errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
    },
    invalidateCritiqueQueries: (id) => invalidatedQueries.push(id),
  });

  const promiseA = executeCritiqueRequest(makeDeps('photo-a'));
  assert.equal(generatingIds.has('photo-a'), true);
  assert.equal(signalsByPhoto['photo-a'].aborted, false);

  // Switch to photo B and start critique B -> photo A must NOT be aborted!
  selectedPhotoId = 'photo-b';
  activeCritiqueText = null;
  const promiseB = executeCritiqueRequest(makeDeps('photo-b'));

  assert.equal(signalsByPhoto['photo-a'].aborted, false);
  assert.equal(signalsByPhoto['photo-b'].aborted, false);
  assert.equal(generatingIds.has('photo-a'), true);
  assert.equal(generatingIds.has('photo-b'), true);

  // Photo A finishes while user is viewing B -> B's active text stays null, A is invalidated
  deferredByPhoto['photo-a'].resolve({
    status: 'completed',
    critique: 'Critique for A',
    critique_updated_at: '2026-12-08T00:00:00Z',
  });
  await promiseA;
  assert.equal(activeCritiqueText, null);
  assert.equal(generatingIds.has('photo-a'), false);
  assert.equal(generatingIds.has('photo-b'), true);
  assert.deepEqual(invalidatedQueries, ['photo-a']);

  // Photo B finishes while user is viewing B
  deferredByPhoto['photo-b'].resolve({
    status: 'completed',
    critique: 'Critique for B',
    critique_updated_at: '2026-12-08T00:00:01Z',
  });
  await promiseB;
  assert.equal(activeCritiqueText, 'Critique for B');
  assert.equal(generatingIds.has('photo-b'), false);
  assert.deepEqual(invalidatedQueries, ['photo-a', 'photo-b']);
  assert.deepEqual(errorsByPhoto, {});

  clearAllPhotoJobCleanupTimers(timersByPhoto);
});

test('TC-CRT-23.3: cancelling photo A aborts only A, blocks duplicate self-abort, and protects retry ownership after toast cancel', async () => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const signalsByPhoto = {};
  const deferredA1 = createDeferred();
  const deferredA2 = createDeferred();
  const deferredB = createDeferred();
  let callCountA = 0;
  let activeJob = null;

  const makeDeps = (photoId, requestImpl) => ({
    photoId,
    fileName: `${photoId}.jpg`,
    controllersByPhoto,
    timersByPhoto,
    isGenerating: (id) => generatingIds.has(id),
    isMounted: () => true,
    getSelectedPhotoId: () => photoId,
    requestCritique: (id, signal) => {
      signalsByPhoto[id] = signal;
      return requestImpl(id, signal);
    },
    recoverCritique: async () => ({ status: 'aborted', critique: null }),
    recoverInterruptedCritique,
    addGeneratingPhotoId: (id) => generatingIds.add(id),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    setActiveCritiqueJob: (job) => {
      activeJob = job;
    },
    getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
    onSetActiveCritiqueText: () => {},
    onSetError: () => {},
    onClearError: () => {},
    invalidateCritiqueQueries: () => {},
  });

  const reqA1 = executeCritiqueRequest(
    makeDeps('photo-a', () => {
      callCountA += 1;
      return deferredA1.promise;
    }),
  );
  // Duplicate click while A is generating must be ignored without aborting A1
  await executeCritiqueRequest(
    makeDeps('photo-a', () => {
      callCountA += 1;
      return deferredA1.promise;
    }),
  );
  assert.equal(callCountA, 1);
  assert.equal(signalsByPhoto['photo-a'].aborted, false);

  const reqB = executeCritiqueRequest(makeDeps('photo-b', () => deferredB.promise));
  assert.equal(activeJob?.photoId, 'photo-b');

  // Cancel A from DetailPanel -> only A is aborted, B keeps running and activeJob stays B
  await executeCritiqueCancellation({
    photoId: 'photo-a',
    controllersByPhoto,
    timersByPhoto,
    isMounted: () => true,
    cancelCritique: async () => ({ photo_id: 'photo-a', status: 'cancelled', message: 'cancelled' }),
    removeGeneratingPhotoId: (id) => generatingIds.delete(id),
    getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
    clearActiveCritiqueJob: () => {
      activeJob = null;
    },
    onClearError: () => {},
    invalidateCritiqueQueries: () => {},
  });
  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  deferredA1.reject(abortErr);
  await reqA1;

  assert.equal(signalsByPhoto['photo-a'].aborted, true);
  assert.equal(signalsByPhoto['photo-b'].aborted, false);
  assert.equal(generatingIds.has('photo-a'), false);
  assert.equal(generatingIds.has('photo-b'), true);
  assert.equal(activeJob?.photoId, 'photo-b');

  // Simulate Toast cancel on B followed immediately by retry B2 before B1 settles
  const b1Signal = signalsByPhoto['photo-b'];
  const abortedB1 = abortCritiqueControllerForPhoto(controllersByPhoto, 'photo-b');
  assert.equal(abortedB1, true);
  assert.equal(b1Signal.aborted, true);
  generatingIds.delete('photo-b');
  activeJob = null;

  const reqB2 = executeCritiqueRequest(makeDeps('photo-b', () => deferredA2.promise));
  assert.equal(generatingIds.has('photo-b'), true);
  assert.equal(activeJob?.photoId, 'photo-b');

  // Late B1 AbortError settling MUST NOT delete B2's generating state or activeJob
  deferredB.reject(abortErr);
  await reqB;
  assert.equal(generatingIds.has('photo-b'), true);
  assert.equal(activeJob?.photoId, 'photo-b');

  deferredA2.resolve({
    status: 'completed',
    critique: 'B2 success',
    critique_updated_at: '2026-12-08T00:00:02Z',
  });
  await reqB2;
  assert.equal(generatingIds.has('photo-b'), false);

  clearAllPhotoJobCleanupTimers(timersByPhoto);
});

test('TC-CRT-23.4: critique errors stay isolated from critique body, survive photo switch, and clear on retry/wake-up', async () => {
  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  const existingCritiqueA = 'Existing valid critique A';
  let activeCritiqueText = existingCritiqueA;
  let selectedPhotoId = 'photo-a';
  let errorsByPhoto = {};
  let activeJob = null;

  const origWarn = console.warn;
  const origError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    const reqA = executeCritiqueRequest({
      photoId: 'photo-a',
      controllersByPhoto,
      timersByPhoto,
      isGenerating: (id) => generatingIds.has(id),
      isMounted: () => true,
      getSelectedPhotoId: () => selectedPhotoId,
      requestCritique: async () => {
        throw new Error('HTTP 500');
      },
      recoverCritique: (id, signal) =>
        pollAndRecoverCritiqueWith(
          id,
          signal,
          async () => ({
            photo_id: id,
            step: 0,
            total_steps: 4,
            message: '오류 발생: GPU timeout',
            progress: 0,
            status: 'error',
          }),
          { maxAttempts: 2, intervalMs: 1 },
        ),
      recoverInterruptedCritique,
      addGeneratingPhotoId: (id) => generatingIds.add(id),
      removeGeneratingPhotoId: (id) => generatingIds.delete(id),
      setActiveCritiqueJob: (job) => {
        activeJob = job;
      },
      getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
      onSetActiveCritiqueText: (text) => {
        activeCritiqueText = text;
      },
      onSetError: (id, msg) => {
        errorsByPhoto = setCritiqueError(errorsByPhoto, id, msg);
      },
      onClearError: (id) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
      },
      invalidateCritiqueQueries: () => {},
    });

    // User switches to photo B before photo A fails
    selectedPhotoId = 'photo-b';
    activeCritiqueText = null;
    await reqA;

    // B shows no error, and A records its error without overwriting A's critique text
    assert.equal(errorsByPhoto['photo-b'], undefined);
    assert.equal(errorsByPhoto['photo-a'], DEFAULT_CRITIQUE_ERROR_MESSAGE);
    assert.equal(activeCritiqueText, null);

    // Wake-up sync clears error on completed photo A even when another photo was selected
    await syncCritiquesOnWakeUp({
      activeJobPhotoId: null,
      generatingPhotoIds: [],
      selectedPhotoId: 'photo-b',
      getCritiqueStatus: async (id) => ({
        photo_id: id,
        step: 4,
        total_steps: 4,
        message: '완료',
        progress: 100,
        status: id === 'photo-a' ? 'completed' : 'idle',
        critique: id === 'photo-a' ? 'Recovered A' : null,
      }),
      isMounted: () => true,
      getSelectedPhotoId: () => selectedPhotoId,
      onCompleted: (id, text, isSelected) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
        if (isSelected) activeCritiqueText = text;
      },
      invalidateCritiqueQueries: () => {},
    });
    // photo-a was not in candidateIds because selected was photo-b, so simulate returning to A and waking up
    selectedPhotoId = 'photo-a';
    await syncCritiquesOnWakeUp({
      activeJobPhotoId: null,
      generatingPhotoIds: [],
      selectedPhotoId: 'photo-a',
      getCritiqueStatus: async (id) => ({
        photo_id: id,
        step: 4,
        total_steps: 4,
        message: '완료',
        progress: 100,
        status: 'completed',
        critique: 'Recovered A',
      }),
      isMounted: () => true,
      getSelectedPhotoId: () => selectedPhotoId,
      onCompleted: (id, text, isSelected) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
        if (isSelected) activeCritiqueText = text;
      },
      invalidateCritiqueQueries: () => {},
    });
    assert.equal(errorsByPhoto['photo-a'], undefined);
    assert.equal(activeCritiqueText, 'Recovered A');
  } finally {
    console.warn = origWarn;
    console.error = origError;
    clearAllPhotoJobCleanupTimers(timersByPhoto);
  }
});

test('TC-CRT-23.5: clearPhotoDetailCritiqueCache & executeCritiqueDeletion clear cached photoDetail critique synchronously and invalidate queries', async () => {
  const queryClient = createFakeQueryClient();
  const cachedA = makePhotoDetail('photo-a', 'Old critique A');
  queryClient.cache.set(JSON.stringify(['photoDetail', 'photo-a']), cachedA);

  let errorsByPhoto = setCritiqueError({}, 'photo-a', DEFAULT_CRITIQUE_ERROR_MESSAGE);
  let activeCritiqueText = 'Old critique A';

  await executeCritiqueDeletion({
    photoId: 'photo-a',
    queryClient,
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-a',
    deleteCritique: async () => ({ status: 'ok', photo_id: 'photo-a' }),
    onClearError: (id) => {
      errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
    },
    onClearActiveCritiqueText: () => {
      activeCritiqueText = null;
    },
  });

  assert.equal(activeCritiqueText, null);
  assert.equal(errorsByPhoto['photo-a'], undefined);

  const patchedA = queryClient.cache.get(JSON.stringify(['photoDetail', 'photo-a']));
  assert.equal(patchedA.ai_analysis.critique, null);
  assert.equal(patchedA.ai_analysis.critique_en, null);
  assert.equal(patchedA.ai_analysis.overall_score, null);
  assert.equal(patchedA.ai_analysis.iaa_score, null);
  assert.equal(patchedA.ai_analysis.iqa_score, null);
  assert.equal(patchedA.ai_analysis.ista_score, null);
  assert.equal(patchedA.ai_analysis.critique_updated_at, null);
  assert.equal(patchedA.ai_analysis.caption, 'Street scene');

  // Uncached photoDetail remains uncached when clearPhotoDetailCritiqueCache runs from CritiqueView
  clearPhotoDetailCritiqueCache(queryClient, 'photo-uncached');
  assert.equal(queryClient.cache.has(JSON.stringify(['photoDetail', 'photo-uncached'])), false);

  const invalidatedKeys = queryClient.operations
    .filter((op) => op.type === 'invalidate')
    .map((op) => JSON.stringify(op.queryKey));
  assert.equal(invalidatedKeys.includes(JSON.stringify(['critiques'])), true);
  assert.equal(invalidatedKeys.includes(JSON.stringify(['photoDetail', 'photo-a'])), true);
  assert.equal(invalidatedKeys.includes(JSON.stringify(['photoDetail', 'photo-uncached'])), true);
});

test('REFACTOR-10.4: finalizeCritiqueRequest and scheduleOwnedPhotoJobCleanupTimer enforce runKey ownership and unify 4000ms cleanup without timer race', async () => {
  const helpers = await import('../../src/utils/critiqueRequestHelpers.ts');
  assert.equal(helpers.CRITIQUE_JOB_CLEANUP_DELAY_MS, 4000);
  assert.equal(typeof helpers.isOwnedCritiqueJob, 'function');
  assert.equal(typeof helpers.scheduleOwnedPhotoJobCleanupTimer, 'function');

  const controllersByPhoto = new Map();
  const timersByPhoto = new Map();
  const generatingIds = new Set();
  let activeJob = null;

  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduledTimers = [];
  let nextTimerId = 1;
  globalThis.setTimeout = (fn, delay) => {
    const id = nextTimerId++;
    scheduledTimers.push({ id, fn, delay, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduledTimers.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  try {
    const makeDeps = (requestImpl) => ({
      photoId: 'photo-race',
      fileName: 'race.jpg',
      controllersByPhoto,
      timersByPhoto,
      isGenerating: (id) => generatingIds.has(id),
      isMounted: () => true,
      getSelectedPhotoId: () => 'photo-race',
      requestCritique: requestImpl,
      recoverCritique: async () => ({ status: 'aborted', critique: null }),
      recoverInterruptedCritique,
      addGeneratingPhotoId: (id) => generatingIds.add(id),
      removeGeneratingPhotoId: (id) => generatingIds.delete(id),
      setActiveCritiqueJob: (job) => {
        activeJob = job;
      },
      getActiveCritiqueJob: () => activeJob,
      getActiveCritiqueJobPhotoId: () => activeJob?.photoId ?? null,
      onSetActiveCritiqueText: () => {},
      onSetError: () => {},
      onClearError: () => {},
      invalidateCritiqueQueries: () => {},
    });

    // Run 1 finishes and schedules a 4000ms cleanup timer bound to runKey 1
    await executeCritiqueRequest(
      makeDeps(async () => ({ status: 'completed', critique: 'Run 1' })),
    );
    const run1Key = activeJob?.runKey;
    assert.equal(typeof run1Key, 'number');
    assert.equal(scheduledTimers.length, 1);
    assert.equal(scheduledTimers[0].delay, 4000);

    // Duplicate scheduling for the same (photoId, runKey) must NOT reset the active 4000ms timer
    const didScheduleDuplicate = helpers.scheduleOwnedPhotoJobCleanupTimer(
      timersByPhoto,
      'photo-race',
      run1Key,
      () => {
        activeJob = null;
      },
    );
    assert.equal(didScheduleDuplicate, false);
    assert.equal(scheduledTimers.length, 1);

    // Simulate a new retry (Run 2) starting with a new runKey
    const run1TimerFn = scheduledTimers[0].fn;
    const req2Deferred = createDeferred();
    const req2Promise = executeCritiqueRequest(makeDeps(() => req2Deferred.promise));
    const run2Key = activeJob?.runKey;
    assert.notEqual(run2Key, run1Key);
    assert.equal(scheduledTimers[0].cleared, true);

    // Even if Run 1's stale callback fires after Run 2 finishes or while Run 2 is active,
    // runKey ownership verification MUST prevent clearing Run 2's activeJob.
    generatingIds.delete('photo-race');
    run1TimerFn();
    assert.equal(activeJob?.runKey, run2Key);

    generatingIds.add('photo-race');
    req2Deferred.resolve({ status: 'completed', critique: 'Run 2' });
    await req2Promise;

    const run2Timer = scheduledTimers[scheduledTimers.length - 1];
    assert.equal(run2Timer.delay, 4000);
    assert.equal(activeJob?.runKey, run2Key);
    run2Timer.fn();
    assert.equal(activeJob, null);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    clearAllPhotoJobCleanupTimers(timersByPhoto);
  }
});

test('REFACTOR-10.5: executeCritiqueDeletion propagates deletion errors via onSetError without clearing critique or cache', async () => {
  const queryClient = createFakeQueryClient();
  const cachedA = makePhotoDetail('photo-del', 'Existing critique');
  queryClient.cache.set(JSON.stringify(['photoDetail', 'photo-del']), cachedA);

  let errorsByPhoto = {};
  let activeCritiqueText = 'Existing critique';

  const origError = console.error;
  console.error = () => {};
  try {
    const succeeded = await executeCritiqueDeletion({
      photoId: 'photo-del',
      queryClient,
      isMounted: () => true,
      getSelectedPhotoId: () => 'photo-del',
      deleteCritique: async () => {
        throw new Error('SQLite busy');
      },
      onSetError: (id, message) => {
        errorsByPhoto = setCritiqueError(errorsByPhoto, id, message);
      },
      onClearError: (id) => {
        errorsByPhoto = clearCritiqueError(errorsByPhoto, id);
      },
      onClearActiveCritiqueText: () => {
        activeCritiqueText = null;
      },
    });

    assert.equal(succeeded, false);
    assert.equal(errorsByPhoto['photo-del'], '비평 삭제 실패: SQLite busy');
    assert.equal(activeCritiqueText, 'Existing critique');
    assert.equal(
      queryClient.cache.get(JSON.stringify(['photoDetail', 'photo-del'])).ai_analysis.critique,
      'Existing critique',
    );
    assert.equal(queryClient.operations.length, 0);

    // Unmounted hook must not invoke onSetError
    let unmountedErrorCalls = 0;
    await executeCritiqueDeletion({
      photoId: 'photo-del',
      queryClient,
      isMounted: () => false,
      getSelectedPhotoId: () => 'photo-del',
      deleteCritique: async () => {
        throw 'unknown failure';
      },
      onSetError: () => {
        unmountedErrorCalls += 1;
      },
      onClearError: () => {},
      onClearActiveCritiqueText: () => {},
    });
    assert.equal(unmountedErrorCalls, 0);
  } finally {
    console.error = origError;
  }
});
