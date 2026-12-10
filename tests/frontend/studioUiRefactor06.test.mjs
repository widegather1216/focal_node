import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatAperture,
  formatFocalLength,
  formatIso,
  formatShutterSpeed,
} from '../../src/utils/exif.ts';
import {
  clearPhotoErrorById,
  executePhotoDetailAction,
  executePhotoMetadataSave,
  formatPhotoErrorMessage,
  setPhotoErrorById,
} from '../../src/utils/photoMetadataEdit.ts';

function readProjectFile(relativePath) {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('REFACTOR-06.1: exif formatters format valid values and guard non-finite or non-positive inputs', () => {
  // Valid formatting
  assert.equal(formatAperture(1.4), 'f/1.4');
  assert.equal(formatAperture(2), 'f/2.0');
  assert.equal(formatAperture('2.8'), 'f/2.8');
  assert.equal(formatShutterSpeed('1/250'), '1/250s');
  assert.equal(formatShutterSpeed('1/250s'), '1/250s');
  assert.equal(formatShutterSpeed(0.004), '1/250s');
  assert.equal(formatShutterSpeed(2.5), '2.5s');
  assert.equal(formatIso(100), 'ISO 100');
  assert.equal(formatIso('400'), 'ISO 400');
  assert.equal(formatFocalLength(35), '35mm');
  assert.equal(formatFocalLength(35, 52.5), '35mm (35mm 환산 52.5mm)');
  assert.equal(formatFocalLength(50, 50), '50mm');

  // Non-finite, zero, negative, and malformed inputs must safely yield ''
  for (const invalidInput of [null, undefined, '', '   ', 0, -1.4, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '0', '-2.8', 'Infinity', 'abc']) {
    assert.equal(formatAperture(invalidInput), '');
    assert.equal(formatIso(invalidInput), '');
    assert.equal(formatShutterSpeed(invalidInput), '');
  }

  for (const invalidFraction of ['1/0', '0/250', '-1/250', '1/NaN', 'bad/250', '1/2/3']) {
    assert.equal(formatShutterSpeed(invalidFraction), '');
  }

  assert.equal(formatFocalLength(0), '');
  assert.equal(formatFocalLength(-35), '');
  assert.equal(formatFocalLength(Number.NaN), '');
  assert.equal(formatFocalLength(Number.POSITIVE_INFINITY), '');
  assert.equal(formatFocalLength(35, 0), '35mm');
  assert.equal(formatFocalLength(35, -50), '35mm');
  assert.equal(formatFocalLength(35, Number.NaN), '35mm');
  assert.equal(formatFocalLength(35, Number.POSITIVE_INFINITY), '35mm');
});

test('REFACTOR-06.2: executePhotoMetadataSave guards unmount and photoId switch and surfaces save errors', async () => {
  // 1. Active & mounted -> closes edit mode via onSuccessActive
  let editing = true;
  let errorsById = { 'photo-a': 'stale error' };
  const ok = await executePhotoMetadataSave({
    targetId: 'photo-a',
    caption: 'sunset',
    tags: ['sea'],
    saveMetadata: async () => ({ status: 'ok' }),
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-a',
    onStart: (id) => { errorsById = clearPhotoErrorById(errorsById, id); },
    onSuccessActive: () => { editing = false; },
    onError: (id, message) => { errorsById = setPhotoErrorById(errorsById, id, message); },
  });
  assert.equal(ok, true);
  assert.equal(editing, false);
  assert.deepEqual(errorsById, {});

  // 2. Photo switches A -> B while A save is in flight -> must NOT close B edit mode
  const deferredSwitch = createDeferred();
  let selectedPhotoId = 'photo-a';
  let activeEditing = true;
  const switchPromise = executePhotoMetadataSave({
    targetId: 'photo-a',
    caption: 'updated',
    tags: [],
    saveMetadata: () => deferredSwitch.promise,
    isMounted: () => true,
    getSelectedPhotoId: () => selectedPhotoId,
    onStart: () => {},
    onSuccessActive: () => { activeEditing = false; },
    onError: () => {},
  });
  selectedPhotoId = 'photo-b';
  deferredSwitch.resolve({ status: 'ok' });
  await switchPromise;
  assert.equal(activeEditing, true);

  // 3. Unmount while save is in flight -> must NOT call onSuccessActive
  const deferredUnmount = createDeferred();
  let mounted = true;
  let unmountEditing = true;
  const unmountPromise = executePhotoMetadataSave({
    targetId: 'photo-a',
    caption: 'updated',
    tags: [],
    saveMetadata: () => deferredUnmount.promise,
    isMounted: () => mounted,
    getSelectedPhotoId: () => 'photo-a',
    onStart: () => {},
    onSuccessActive: () => { unmountEditing = false; },
    onError: () => {},
  });
  mounted = false;
  deferredUnmount.resolve({ status: 'ok' });
  await unmountPromise;
  assert.equal(unmountEditing, true);

  // 4. Failure while mounted -> surfaces error message and keeps editing open
  let errorMap = {};
  let failedEditing = true;
  const failed = await executePhotoMetadataSave({
    targetId: 'photo-a',
    caption: 'updated',
    tags: [],
    saveMetadata: async () => { throw new Error('Database locked'); },
    isMounted: () => true,
    getSelectedPhotoId: () => 'photo-a',
    onStart: (id) => { errorMap = clearPhotoErrorById(errorMap, id); },
    onSuccessActive: () => { failedEditing = false; },
    onError: (id, message) => { errorMap = setPhotoErrorById(errorMap, id, message); },
  });
  assert.equal(failed, false);
  assert.equal(failedEditing, true);
  assert.equal(errorMap['photo-a'], '메타데이터 저장 실패: Database locked');
});

test('REFACTOR-06.3: executePhotoDetailAction surfaces action errors cleanly and respects unmount guard', async () => {
  let errorsById = {};
  const failed = await executePhotoDetailAction({
    targetId: 'photo-1',
    runAction: async () => { throw new Error('Permission denied'); },
    actionPrefix: 'Finder 열기 실패',
    defaultErrorMessage: '파일 위치를 열 수 없습니다.',
    logContext: 'Failed to reveal in finder',
    isMounted: () => true,
    onStart: (id) => { errorsById = clearPhotoErrorById(errorsById, id); },
    onError: (id, message) => { errorsById = setPhotoErrorById(errorsById, id, message); },
  });
  assert.equal(failed, false);
  assert.equal(errorsById['photo-1'], 'Finder 열기 실패: Permission denied');
  assert.equal(formatPhotoErrorMessage('Prefix', 'Default', 'non-error'), 'Default');

  let unmountedErrors = {};
  const failedUnmounted = await executePhotoDetailAction({
    targetId: 'photo-1',
    runAction: async () => { throw new Error('Network error'); },
    actionPrefix: '즐겨찾기 변경 실패',
    defaultErrorMessage: '즐겨찾기 상태를 변경할 수 없습니다.',
    logContext: 'Failed to toggle favorite',
    isMounted: () => false,
    onStart: () => {},
    onError: (id, message) => { unmountedErrors = setPhotoErrorById(unmountedErrors, id, message); },
  });
  assert.equal(failedUnmounted, false);
  assert.deepEqual(unmountedErrors, {});
});

test('REFACTOR-06.4: type contracts, dead code removal, and usePhotoDetail wiring remain aligned', () => {
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/utils/formatters.ts')), false);

  const photoTypesSource = readProjectFile('src/types/photo.ts');
  assert.equal(photoTypesSource.includes('export interface PhotoSummaryMetadata'), true);
  assert.equal(photoTypesSource.includes('metadata?: PhotoSummaryMetadata | null;'), true);
  assert.equal(photoTypesSource.includes('color_space: string | null;'), true);
  assert.equal(photoTypesSource.includes('export interface PhotoMetadata'), false);
  assert.equal(photoTypesSource.includes('export interface PhotosResponse'), false);
  assert.equal(/export interface Photo\b/.test(photoTypesSource), false);

  const systemTypesSource = readProjectFile('src/types/system.ts');
  assert.equal(systemTypesSource.includes('step?:'), false);
  assert.equal(systemTypesSource.includes('total_steps?:'), false);
  assert.equal(systemTypesSource.includes('overall?: ModelDownloadOverall'), false);
  assert.equal(systemTypesSource.includes('overall: ModelDownloadOverall'), true);

  const exifSource = readProjectFile('src/utils/exif.ts');
  assert.equal(exifSource.includes('formatExifSummary'), false);
  assert.equal(/\blet res\b/.test(exifSource), false);
  assert.equal(exifSource.includes('Number.isFinite'), true);

  const hookSource = readProjectFile('src/hooks/usePhotoDetail.ts');
  assert.equal(hookSource.trimEnd().split('\n').length <= 300, true);
  assert.equal(/\bany\b/.test(hookSource), false);
  assert.equal(/const editingRef = useRef\(editing\);\s*\n\s*editingRef\.current = editing;/.test(hookSource), false);
  assert.equal(hookSource.includes('executePhotoMetadataSave'), true);
  assert.equal(hookSource.includes('executePhotoDetailAction'), true);
  assert.equal(hookSource.includes('saveError:'), true);
  assert.equal(hookSource.includes('detailActionError:'), true);

  const detailPanelSource = readProjectFile('src/components/DetailPanel.tsx');
  assert.equal(detailPanelSource.includes('saveError={saveError}'), true);
  assert.equal(detailPanelSource.includes('detailActionError'), true);
});
