import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { roundPositiveFocalLength } from '../../src/utils/exif.ts';
import { buildPhotoCardExifBadges } from '../../src/utils/photoCardHelpers.ts';

function readProjectFile(relativePath) {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

test('REFACTOR-07.1: roundPositiveFocalLength and buildPhotoCardExifBadges reuse shared EXIF formatters with defensive guards', () => {
  assert.equal(roundPositiveFocalLength(35), 35);
  assert.equal(roundPositiveFocalLength(52.4), 52);
  assert.equal(roundPositiveFocalLength(52.6), 53);
  assert.equal(roundPositiveFocalLength(0), null);
  assert.equal(roundPositiveFocalLength(-24), null);
  assert.equal(roundPositiveFocalLength(Number.NaN), null);
  assert.equal(roundPositiveFocalLength(Number.POSITIVE_INFINITY), null);
  assert.equal(roundPositiveFocalLength(null), null);
  assert.equal(roundPositiveFocalLength(undefined), null);

  assert.deepEqual(buildPhotoCardExifBadges(null), []);
  assert.deepEqual(buildPhotoCardExifBadges(undefined), []);
  assert.deepEqual(
    buildPhotoCardExifBadges({
      f_number: 2.8,
      shutter_speed: '1/250',
      iso: 400,
      focal_length: 35,
      focal_length_35mm: 52.5,
    }),
    ['f/2.8', '1/250s', 'ISO 400', '53mm'],
  );

  // Invalid 35mm focal length falls back to physical focal length; invalid fields are omitted.
  assert.deepEqual(
    buildPhotoCardExifBadges({
      f_number: 0,
      shutter_speed: '0.004',
      iso: -100,
      focal_length: 23.4,
      focal_length_35mm: 0,
    }),
    ['1/250s', '23mm'],
  );
});

test('REFACTOR-07.2: App.css defines required studio design tokens and refactored components eliminate hardcoded hex/rgba colors', () => {
  const appCss = readProjectFile('src/App.css');
  for (const token of [
    '--bg-canvas:',
    '--bg-surface:',
    '--bg-card:',
    '--bg-elevated:',
    '--bg-backdrop:',
    '--bg-scrim:',
    '--bg-scrim-strong:',
    '--bg-glass-surface:',
    '--bg-glass-nav:',
    '--bg-glass-nav-hover:',
    '--bg-card-scrim:',
    '--border-subtle:',
    '--border-default:',
    '--border-glass:',
    '--border-control:',
    '--text-primary:',
    '--text-secondary:',
    '--text-muted:',
    '--accent-focal:',
    '--accent-focal-hover:',
    '--accent-focal-glow-strong:',
    '--status-danger:',
  ]) {
    assert.equal(appCss.includes(token), true, `Missing CSS token ${token} in src/App.css`);
  }

  const targetFiles = [
    'src/components/analytics/GearDonutCharts.tsx',
    'src/components/analytics/ExifBarCharts.tsx',
    'src/components/fullscreen/FullscreenToolbar.tsx',
    'src/components/fullscreen/FullscreenNavigation.tsx',
    'src/components/fullscreen/FullscreenMetadataOverlay.tsx',
    'src/App.tsx',
    'src/components/FullscreenViewer.tsx',
  ];

  for (const filePath of targetFiles) {
    const source = readProjectFile(filePath);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(source), false, `Found hardcoded hex color in ${filePath}`);
    assert.equal(/rgba\(/i.test(source), false, `Found hardcoded rgba() color in ${filePath}`);
    assert.equal(/\bany\b/.test(source), false, `Found any type in ${filePath}`);
  }

  // PhotoCard.tsx must preserve FALLBACK_SVG data URI intact while eliminating hardcoded colors elsewhere.
  const photoCardSource = readProjectFile('src/components/gallery/PhotoCard.tsx');
  assert.equal(
    photoCardSource.includes('data:image/svg+xml;utf8,<svg') && photoCardSource.includes('fill="%2318181b"'),
    true,
  );
  const photoCardWithoutFallback = photoCardSource.replace(/const FALLBACK_SVG = '[^']*';/, '');
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(photoCardWithoutFallback), false);
  assert.equal(/rgba\(/i.test(photoCardWithoutFallback), false);
  assert.equal(/\bany\b/.test(photoCardSource), false);
});

test('REFACTOR-07.3: UI components reuse shared subcomponents and exif.ts formatters cleanly', () => {
  const photoCardSource = readProjectFile('src/components/gallery/PhotoCard.tsx');
  assert.equal(photoCardSource.includes('buildPhotoCardExifBadges'), true);
  assert.equal(photoCardSource.includes('ƒ/'), false);

  const overlaySource = readProjectFile('src/components/fullscreen/FullscreenMetadataOverlay.tsx');
  assert.equal(overlaySource.includes('formatAperture'), true);
  assert.equal(overlaySource.includes('formatShutterSpeed'), true);
  assert.equal(overlaySource.includes('formatIso'), true);
  assert.equal(overlaySource.includes('formatFocalLength'), true);
  assert.equal(overlaySource.includes('roundPositiveFocalLength'), true);
  assert.equal(overlaySource.includes('ExifHudItem'), true);
  assert.equal(overlaySource.includes('ƒ/'), false);

  const toolbarSource = readProjectFile('src/components/fullscreen/FullscreenToolbar.tsx');
  assert.equal(toolbarSource.includes('ToolbarIconButton'), true);
  assert.equal(toolbarSource.includes('FitModeButton'), true);
  assert.equal(toolbarSource.includes('ToolbarGlassActionButton'), true);

  const navSource = readProjectFile('src/components/fullscreen/FullscreenNavigation.tsx');
  assert.equal(navSource.includes('FullscreenNavButton'), true);
});
