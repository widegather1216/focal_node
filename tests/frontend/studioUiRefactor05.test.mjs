import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clampFullscreenScale,
  hasFullscreenModifierKey,
  resolveFullscreenKeyboardAction,
  resolveFullscreenWheelScale,
  shouldInterceptFullscreenWheel,
} from '../../src/utils/fullscreenKeyboard.ts';
import {
  arePhotoCardPropsEqual,
  arePhotoMetadataEqual,
} from '../../src/utils/photoCardHelpers.ts';
import {
  formatPhotoColorSpace,
  formatPhotoResolution,
} from '../../src/utils/photoDetailDisplay.ts';

function readProjectFile(relativePath) {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

test('REFACTOR-05.1: resolveFullscreenKeyboardAction blocks modifier combos and maps viewer actions', () => {
  assert.equal(hasFullscreenModifierKey({ metaKey: true }), true);
  assert.equal(hasFullscreenModifierKey({ ctrlKey: true }), true);
  assert.equal(hasFullscreenModifierKey({ altKey: true }), true);
  assert.equal(hasFullscreenModifierKey({}), false);

  // Modifier shortcuts must be ignored so browser/OS commands (Cmd+I, Ctrl+0, Alt+ArrowLeft, Cmd+=) pass through.
  assert.equal(resolveFullscreenKeyboardAction({ key: 'i', code: 'KeyI', metaKey: true }, false), 'ignore');
  assert.equal(resolveFullscreenKeyboardAction({ key: '0', code: 'Digit0', ctrlKey: true }, false), 'ignore');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'ArrowLeft', altKey: true }, false), 'ignore');
  assert.equal(resolveFullscreenKeyboardAction({ key: '=', code: 'Equal', metaKey: true }, false), 'ignore');

  // Shift + '=' produces '+' and must still zoom in.
  assert.equal(resolveFullscreenKeyboardAction({ key: '+', code: 'Equal' }, false), 'zoom-in');
  assert.equal(resolveFullscreenKeyboardAction({ key: '-', code: 'Minus' }, false), 'zoom-out');
  assert.equal(resolveFullscreenKeyboardAction({ key: '0', code: 'Numpad0' }, false), 'zoom-reset');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'ArrowLeft' }, false), 'prev-photo');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'ArrowRight' }, false), 'next-photo');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'ㅑ' }, false), 'toggle-metadata');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'f', code: 'KeyF' }, false), 'toggle-zen');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'Escape' }, true), 'exit-zen');
  assert.equal(resolveFullscreenKeyboardAction({ key: 'Escape' }, false), 'close');
});

test('REFACTOR-05.2: clampFullscreenScale and wheel helpers enforce zoom bounds and passive-prevention conditions', () => {
  assert.equal(clampFullscreenScale(Number.NaN), 1);
  assert.equal(clampFullscreenScale(0.1), 0.5);
  assert.equal(clampFullscreenScale(8), 4);
  assert.equal(clampFullscreenScale(2.5), 2.5);

  assert.equal(shouldInterceptFullscreenWheel(1, { ctrlKey: false, metaKey: false }), false);
  assert.equal(shouldInterceptFullscreenWheel(1, { ctrlKey: true, metaKey: false }), true);
  assert.equal(shouldInterceptFullscreenWheel(1, { ctrlKey: false, metaKey: true }), true);
  assert.equal(shouldInterceptFullscreenWheel(1.5, { ctrlKey: false, metaKey: false }), true);

  assert.equal(resolveFullscreenWheelScale(1, { ctrlKey: false, metaKey: false, deltaY: -100 }), null);
  assert.equal(resolveFullscreenWheelScale(1.5, { ctrlKey: false, metaKey: false, deltaY: 0 }), null);
  assert.equal(resolveFullscreenWheelScale(1, { ctrlKey: true, metaKey: false, deltaY: -100 }), 1.25);
  assert.equal(resolveFullscreenWheelScale(1.5, { ctrlKey: false, metaKey: false, deltaY: 100 }), 1.25);
  assert.equal(resolveFullscreenWheelScale(4, { ctrlKey: true, metaKey: false, deltaY: -100 }), 4);
  assert.equal(resolveFullscreenWheelScale(0.5, { ctrlKey: true, metaKey: false, deltaY: 100 }), 0.5);
});

test('REFACTOR-05.3: arePhotoCardPropsEqual detects file_name, metadata, selection, and callback changes', () => {
  const onSelectPhoto = () => {};
  const onToggleSelection = () => {};
  const onToggleFavorite = () => {};

  const baseProps = {
    photo: {
      id: 'photo-1',
      file_name: 'IMG_0001.ARW',
      file_path: '/photos/IMG_0001.ARW',
      is_favorite: false,
      metadata: { f_number: 2.8, shutter_speed: '1/250', iso: 100, focal_length: 35 },
    },
    isSelected: false,
    onSelectPhoto,
    onToggleSelection,
    onToggleFavorite,
  };

  // Cloned photo + cloned identical metadata should remain memo-equal.
  assert.equal(
    arePhotoCardPropsEqual(baseProps, {
      ...baseProps,
      photo: {
        ...baseProps.photo,
        metadata: { ...baseProps.photo.metadata },
      },
    }),
    true,
  );

  // file_name change must re-render.
  assert.equal(
    arePhotoCardPropsEqual(baseProps, {
      ...baseProps,
      photo: { ...baseProps.photo, file_name: 'RENAMED.ARW' },
    }),
    false,
  );

  // metadata field changes or null <-> object transitions must re-render.
  assert.equal(
    arePhotoCardPropsEqual(baseProps, {
      ...baseProps,
      photo: { ...baseProps.photo, metadata: { ...baseProps.photo.metadata, iso: 400 } },
    }),
    false,
  );
  assert.equal(arePhotoMetadataEqual(baseProps.photo.metadata, null), false);
  assert.equal(arePhotoMetadataEqual(null, null), true);

  // Callback identity change must re-render.
  assert.equal(
    arePhotoCardPropsEqual(baseProps, {
      ...baseProps,
      onToggleFavorite: () => {},
    }),
    false,
  );
  assert.equal(
    arePhotoCardPropsEqual(baseProps, {
      ...baseProps,
      onSelectPhoto: () => {},
    }),
    false,
  );
  assert.equal(
    arePhotoCardPropsEqual(baseProps, {
      ...baseProps,
      onToggleSelection: () => {},
    }),
    false,
  );
});

test('REFACTOR-05.4: formatPhotoResolution and formatPhotoColorSpace guard nullish dimensions and color_space', () => {
  assert.equal(formatPhotoResolution(6000, 4000), '6000 × 4000');
  assert.equal(formatPhotoResolution(null, null), '알 수 없음');
  assert.equal(formatPhotoResolution(6000, null), '알 수 없음');
  assert.equal(formatPhotoResolution(undefined, 4000), '알 수 없음');

  assert.equal(formatPhotoColorSpace(null), 'sRGB');
  assert.equal(formatPhotoColorSpace(undefined), 'sRGB');
  assert.equal(formatPhotoColorSpace('Adobe RGB'), 'Adobe RGB');
});

test('REFACTOR-05.5: fullscreen, PhotoCard, and DetailPanel sources maintain dead-code removal, AnimatePresence, and passive:false wheel', () => {
  const hookSource = readProjectFile('src/hooks/useFullscreenControls.ts');
  const viewerSource = readProjectFile('src/components/FullscreenViewer.tsx');
  const overlaySource = readProjectFile('src/components/fullscreen/FullscreenMetadataOverlay.tsx');
  const toolbarSource = readProjectFile('src/components/fullscreen/FullscreenToolbar.tsx');
  const cardSource = readProjectFile('src/components/gallery/PhotoCard.tsx');
  const detailSource = readProjectFile('src/components/DetailPanel.tsx');

  // Dead code removal & shared resolveAdjacentPhotoId reuse
  assert.equal(hookSource.includes('showZenHint'), false);
  assert.equal(hookSource.includes('zenHintTimerRef'), false);
  assert.equal(hookSource.includes("'cover'"), false);
  assert.equal(viewerSource.includes("'cover'"), false);
  assert.equal(toolbarSource.includes("'cover'"), false);
  assert.equal(hookSource.includes('resolveAdjacentPhotoId'), true);
  assert.equal(hookSource.includes('hasBlockingPhotoOverlay'), true);

  // AnimatePresence must wrap conditional children directly (no early return null disabling exit)
  const viewerReturnIdx = viewerSource.indexOf('<AnimatePresence>');
  const viewerEarlyNullIdx = viewerSource.indexOf('if (!isFullscreenOpen || !fullscreenPhotoId) return null;');
  assert.equal(viewerReturnIdx !== -1, true);
  assert.equal(viewerEarlyNullIdx, -1);
  assert.equal(overlaySource.includes('<AnimatePresence>'), true);
  assert.equal(overlaySource.includes('return null;'), false);

  // Non-passive native wheel listener instead of React synthetic onWheel
  assert.equal(viewerSource.includes("addEventListener('wheel'"), true);
  assert.equal(viewerSource.includes('{ passive: false }'), true);
  assert.equal(viewerSource.includes('onWheel={'), false);

  // PhotoCard memo & DetailPanel helpers wired
  assert.equal(cardSource.includes('arePhotoCardPropsEqual'), true);
  assert.equal(detailSource.includes('formatPhotoResolution'), true);
  assert.equal(detailSource.includes('formatPhotoColorSpace'), true);
});
