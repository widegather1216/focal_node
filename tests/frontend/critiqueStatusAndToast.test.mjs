import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CritiqueRecoveryError,
  isTerminalCritiqueStatus,
  normalizeCritiqueProgress,
  pollAndRecoverCritiqueWith,
  recoverInterruptedCritique,
  resolveCritiqueToastViewState,
} from '../../src/utils/critiqueStatusHelpers.ts';

test('TC-CRT-19.1: resolveCritiqueToastViewState separates completed, error, cancelled, and processing without fake completion', () => {
  const errorStatus = {
    photo_id: 'photo-1',
    step: 0,
    total_steps: 4,
    message: '오류 발생: CUDA Out of Memory',
    progress: 0,
    status: 'error',
  };
  assert.equal(isTerminalCritiqueStatus(errorStatus), true);
  assert.deepEqual(resolveCritiqueToastViewState(errorStatus), {
    phase: 'error',
    isTerminal: true,
    title: '오류 발생: CUDA Out of Memory',
    progress: 0,
    accentColor: '#ef4444',
    closeButtonTitle: '닫기',
  });

  // Even if progress === 100 somehow accompanies error, error must take precedence
  assert.equal(
    resolveCritiqueToastViewState({ ...errorStatus, progress: 100 }).phase,
    'error',
  );

  const cancelledStatus = {
    photo_id: 'photo-1',
    step: 0,
    total_steps: 4,
    message: '비평 생성이 사용자에 의해 중단되었습니다.',
    progress: 0,
    status: 'cancelled',
  };
  assert.equal(isTerminalCritiqueStatus(cancelledStatus), true);
  assert.deepEqual(resolveCritiqueToastViewState(cancelledStatus), {
    phase: 'cancelled',
    isTerminal: true,
    title: '비평 생성이 사용자에 의해 중단되었습니다.',
    progress: 0,
    accentColor: 'var(--text-muted)',
    closeButtonTitle: '닫기',
  });

  const completedStatus = {
    photo_id: 'photo-1',
    step: 4,
    total_steps: 4,
    message: '비평 완료',
    progress: 100,
    status: 'completed',
  };
  assert.deepEqual(resolveCritiqueToastViewState(completedStatus), {
    phase: 'completed',
    isTerminal: true,
    title: '비평 생성 완료',
    progress: 100,
    accentColor: 'var(--accent-focal)',
    closeButtonTitle: '닫기',
  });

  const processingView = resolveCritiqueToastViewState({
    photo_id: 'photo-1',
    step: 2,
    total_steps: 4,
    message: '비평 작성 중',
    progress: 50,
    status: 'processing',
  });
  assert.equal(processingView.phase, 'processing');
  assert.equal(processingView.isTerminal, false);
  assert.equal(processingView.title, '비평 작성 중');
  assert.equal(processingView.progress, 50);
  assert.equal(processingView.closeButtonTitle, '비평 중단');

  const initialNullView = resolveCritiqueToastViewState(null);
  assert.equal(initialNullView.phase, 'processing');
  assert.equal(initialNullView.isTerminal, false);
  assert.equal(initialNullView.progress, 5);
});

test('TC-CRT-19.2: pollAndRecoverCritiqueWith propagates backend error immediately without 52.5s loop and tolerates transient network errors', async () => {
  let pollCount = 0;
  const controller = new AbortController();

  await assert.rejects(
    () =>
      pollAndRecoverCritiqueWith(
        'photo-err',
        controller.signal,
        async () => {
          pollCount += 1;
          return {
            photo_id: 'photo-err',
            step: 0,
            total_steps: 4,
            message: '오류 발생: Out of memory',
            progress: 0,
            status: 'error',
          };
        },
        { maxAttempts: 35, intervalMs: 1 },
      ),
    (err) => err instanceof CritiqueRecoveryError && err.message === '오류 발생: Out of memory',
  );
  assert.equal(pollCount, 1);

  // Empty critique on completed must also fail fast rather than polling 35 times
  let emptyCompletedCount = 0;
  await assert.rejects(
    () =>
      pollAndRecoverCritiqueWith(
        'photo-empty',
        controller.signal,
        async () => {
          emptyCompletedCount += 1;
          return {
            photo_id: 'photo-empty',
            step: 4,
            total_steps: 4,
            message: '비평 완료',
            progress: 100,
            status: 'completed',
            critique: '   ',
          };
        },
        { maxAttempts: 10, intervalMs: 1 },
      ),
    (err) => err instanceof CritiqueRecoveryError,
  );
  assert.equal(emptyCompletedCount, 1);

  // Transient network drop followed by backend error still propagates error immediately once reached
  let transientThenErrCount = 0;
  await assert.rejects(
    () =>
      pollAndRecoverCritiqueWith(
        'photo-net',
        controller.signal,
        async () => {
          transientThenErrCount += 1;
          if (transientThenErrCount === 1) {
            throw new Error('ECONNREFUSED');
          }
          return {
            photo_id: 'photo-net',
            step: 0,
            total_steps: 4,
            message: '오류 발생: Model load failed',
            progress: 0,
            status: 'error',
          };
        },
        { maxAttempts: 10, intervalMs: 1 },
      ),
    (err) => err instanceof CritiqueRecoveryError && err.message === '오류 발생: Model load failed',
  );
  assert.equal(transientThenErrCount, 2);

  // Repeated idle stops early at maxConsecutiveIdle instead of 35 attempts
  let idleCount = 0;
  const idleResult = await pollAndRecoverCritiqueWith(
    'photo-idle',
    controller.signal,
    async () => {
      idleCount += 1;
      return {
        photo_id: 'photo-idle',
        step: 0,
        total_steps: 4,
        message: '준비 중...',
        progress: 0,
        status: 'idle',
      };
    },
    { maxAttempts: 35, intervalMs: 1, maxConsecutiveIdle: 3 },
  );
  assert.deepEqual(idleResult, { status: 'timeout', critique: null });
  assert.equal(idleCount, 3);
});

test('TC-CRT-19.3: recoverInterruptedCritique preserves existing critique on cancel/abort and only reports failure on error/timeout', async () => {
  const existingCritique = '기존 저장된 비평 본문입니다.';
  let currentCritique = existingCritique;
  let failureCount = 0;
  const invalidatedIds = [];

  // Case 1: Backend status is 'cancelled' -> must NOT overwrite existing critique with error text
  const controllerCancel = new AbortController();
  await recoverInterruptedCritique(
    {
      photoId: 'photo-1',
      signal: controllerCancel.signal,
      recoverCritique: (id, sig) =>
        pollAndRecoverCritiqueWith(
          id,
          sig,
          async () => ({
            photo_id: id,
            step: 0,
            total_steps: 4,
            message: '비평 생성이 사용자에 의해 중단되었습니다.',
            progress: 0,
            status: 'cancelled',
          }),
          { maxAttempts: 5, intervalMs: 1 },
        ),
      getSelectedPhotoId: () => 'photo-1',
      onRecoveredCritique: (text) => {
        currentCritique = text;
      },
      onRecoveryFailed: () => {
        failureCount += 1;
        currentCritique = '비평을 생성하는 도중 오류가 발생했습니다.';
      },
      invalidateCritiqueQueries: (id) => invalidatedIds.push(id),
    },
    new Error('Network dropped during cancel'),
  );
  assert.equal(failureCount, 0);
  assert.equal(currentCritique, existingCritique);
  assert.deepEqual(invalidatedIds, ['photo-1']);

  // Case 2: Backend status is 'error' -> must call onRecoveryFailed immediately
  const origWarn = console.warn;
  const origError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    await recoverInterruptedCritique(
      {
        photoId: 'photo-1',
        signal: new AbortController().signal,
        recoverCritique: (id, sig) =>
          pollAndRecoverCritiqueWith(
            id,
            sig,
            async () => ({
              photo_id: id,
              step: 0,
              total_steps: 4,
              message: '오류 발생: GPU timeout',
              progress: 0,
              status: 'error',
            }),
            { maxAttempts: 5, intervalMs: 1 },
          ),
        getSelectedPhotoId: () => 'photo-1',
        onRecoveredCritique: (text) => {
          currentCritique = text;
        },
        onRecoveryFailed: () => {
          failureCount += 1;
          currentCritique = '비평을 생성하는 도중 오류가 발생했습니다.';
        },
        invalidateCritiqueQueries: (id) => invalidatedIds.push(id),
      },
      new Error('HTTP 500'),
    );
  } finally {
    console.warn = origWarn;
    console.error = origError;
  }
  assert.equal(failureCount, 1);
  assert.equal(currentCritique, '비평을 생성하는 도중 오류가 발생했습니다.');

  // Case 3: Backend status recovers with completed critique -> updates critique & invalidates
  await recoverInterruptedCritique(
    {
      photoId: 'photo-1',
      signal: new AbortController().signal,
      recoverCritique: (id, sig) =>
        pollAndRecoverCritiqueWith(
          id,
          sig,
          async () => ({
            photo_id: id,
            step: 4,
            total_steps: 4,
            message: '비평 완료',
            progress: 100,
            status: 'completed',
            critique: '복구된 신규 비평',
          }),
          { maxAttempts: 5, intervalMs: 1 },
        ),
      getSelectedPhotoId: () => 'photo-1',
      onRecoveredCritique: (text) => {
        currentCritique = text;
      },
      onRecoveryFailed: () => {
        failureCount += 1;
      },
      invalidateCritiqueQueries: (id) => invalidatedIds.push(id),
    },
    new Error('Sleep disconnect'),
  );
  assert.equal(failureCount, 1);
  assert.equal(currentCritique, '복구된 신규 비평');
});

test('TC-CRT-19.4: GlobalCritiqueToast, useCritiqueStatusPolling, and usePhotoDetail wire DEFECT-07 helpers cleanly', () => {
  const toastSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/critique/GlobalCritiqueToast.tsx'),
    'utf8',
  );
  const pollingSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useCritiqueStatusPolling.ts'),
    'utf8',
  );
  const detailSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/usePhotoDetail.ts'),
    'utf8',
  );

  assert.equal(toastSource.includes('resolveCritiqueToastViewState'), true);
  assert.equal(toastSource.includes('!toastView.isTerminal'), true);
  assert.equal(toastSource.includes('isCompleted ?'), false);

  assert.equal(pollingSource.includes('pollAndRecoverCritiqueWith'), true);
  assert.equal(pollingSource.includes('비평 생성 오류'), false);

  assert.equal(detailSource.includes('recoverInterruptedCritique'), true);
});

test('REFACTOR-09.1: normalizeCritiqueProgress and resolveCritiqueToastViewState clamp non-finite, negative, and >100 progress values to 0..100 integers', () => {
  assert.equal(normalizeCritiqueProgress(Number.NaN), 0);
  assert.equal(normalizeCritiqueProgress(Number.NaN, 5), 5);
  assert.equal(normalizeCritiqueProgress(Number.POSITIVE_INFINITY, 5), 5);
  assert.equal(normalizeCritiqueProgress(Number.NEGATIVE_INFINITY, 5), 5);
  assert.equal(normalizeCritiqueProgress(-5), 0);
  assert.equal(normalizeCritiqueProgress(150), 100);
  assert.equal(normalizeCritiqueProgress(42.6), 43);

  const baseProcessing = {
    photo_id: 'photo-bounds',
    step: 2,
    total_steps: 4,
    message: '진행 중',
    status: 'processing',
  };

  for (const rawProgress of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5, 150, 42.6]) {
    const view = resolveCritiqueToastViewState({ ...baseProcessing, progress: rawProgress });
    assert.equal(view.phase, 'processing');
    assert.equal(Number.isInteger(view.progress), true);
    assert.equal(view.progress >= 0 && view.progress <= 100, true);
  }

  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: Number.NaN }).progress, 5);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: Number.POSITIVE_INFINITY }).progress, 5);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: -5 }).progress, 5);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: 150 }).progress, 100);
  assert.equal(resolveCritiqueToastViewState({ ...baseProcessing, progress: 42.6 }).progress, 43);

  assert.equal(
    resolveCritiqueToastViewState({ ...baseProcessing, status: 'completed', progress: 150 }).progress,
    100,
  );
  assert.equal(
    resolveCritiqueToastViewState({ ...baseProcessing, status: 'completed', progress: Number.POSITIVE_INFINITY }).progress,
    100,
  );
});
