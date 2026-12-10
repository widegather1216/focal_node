import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildApertureDrilldownFilter,
  buildCameraDrilldownFilter,
  buildFocalLengthDrilldownFilter,
  buildLensDrilldownFilter,
  extractChartEntryName,
  parseApertureLabel,
  parseFocalLengthLabel,
  resolveAnalyticsDrilldownState,
} from '../../src/utils/analyticsDrilldown.ts';

test('TC-UI-04.1: parseFocalLengthLabel and parseApertureLabel parse valid EXIF chart labels and reject invalid/non-positive inputs', () => {
  assert.equal(parseFocalLengthLabel('35mm'), 35);
  assert.equal(parseFocalLengthLabel(' 50 mm '), 50);
  assert.equal(parseFocalLengthLabel('24.5MM'), 24.5);
  assert.equal(parseFocalLengthLabel('0mm'), null);
  assert.equal(parseFocalLengthLabel('-35mm'), null);
  assert.equal(parseFocalLengthLabel('35'), null);
  assert.equal(parseFocalLengthLabel('mm'), null);
  assert.equal(parseFocalLengthLabel('   '), null);
  assert.equal(parseFocalLengthLabel('NaNmm'), null);

  assert.equal(parseApertureLabel('f/1.4'), 1.4);
  assert.equal(parseApertureLabel('ƒ/2.8'), 2.8);
  assert.equal(parseApertureLabel(' F/ 4 '), 4);
  assert.equal(parseApertureLabel('f/11'), 11);
  assert.equal(parseApertureLabel('f/0'), null);
  assert.equal(parseApertureLabel('f/-1.4'), null);
  assert.equal(parseApertureLabel('1.4'), null);
  assert.equal(parseApertureLabel('f/'), null);
  assert.equal(parseApertureLabel('ƒ/abc'), null);
  assert.equal(parseApertureLabel(''), null);
});

test('TC-UI-04.2: camera, lens, focal-length (35mm & physical), and aperture drilldown builders produce exact SearchFilters patches', () => {
  assert.deepEqual(buildCameraDrilldownFilter(' ILCE-7RM5 '), {
    camera_model: 'ILCE-7RM5',
    exact_gear_match: true,
  });
  assert.equal(buildCameraDrilldownFilter('   '), null);

  assert.deepEqual(buildLensDrilldownFilter(' FE 24-70mm F2.8 GM II '), {
    lens_model: 'FE 24-70mm F2.8 GM II',
    exact_gear_match: true,
  });
  assert.equal(buildLensDrilldownFilter(''), null);

  assert.deepEqual(buildFocalLengthDrilldownFilter('35mm', true), {
    focal_length_min: 35,
    focal_length_max: 35,
    use_35mm_equivalent: true,
  });
  assert.deepEqual(buildFocalLengthDrilldownFilter('23 mm', false), {
    focal_length_min: 23,
    focal_length_max: 23,
    use_35mm_equivalent: false,
  });
  assert.equal(buildFocalLengthDrilldownFilter('invalid', true), null);

  assert.deepEqual(buildApertureDrilldownFilter('f/1.4'), {
    f_number_min: 1.4,
    f_number_max: 1.4,
  });
  assert.deepEqual(buildApertureDrilldownFilter('ƒ/2.8'), {
    f_number_min: 2.8,
    f_number_max: 2.8,
  });
  assert.equal(buildApertureDrilldownFilter('f/0'), null);
});

test('TC-UI-04.3: resolveAnalyticsDrilldownState replaces active filters, resets searchQuery, selectedPhotoId, and selectedFolder, switches to gallery, and rejects empty patches', () => {
  const cameraTransition = resolveAnalyticsDrilldownState(
    buildCameraDrilldownFilter('ILCE-7RM5'),
  );
  assert.deepEqual(cameraTransition, {
    searchQuery: '',
    searchFilters: { camera_model: 'ILCE-7RM5', exact_gear_match: true },
    activeTab: 'gallery',
    selectedPhotoId: null,
    selectedFolder: null,
  });

  const physicalFocalTransition = resolveAnalyticsDrilldownState(
    buildFocalLengthDrilldownFilter('23mm', false),
  );
  assert.deepEqual(physicalFocalTransition, {
    searchQuery: '',
    searchFilters: {
      focal_length_min: 23,
      focal_length_max: 23,
      use_35mm_equivalent: false,
    },
    activeTab: 'gallery',
    selectedPhotoId: null,
    selectedFolder: null,
  });

  assert.equal(resolveAnalyticsDrilldownState(null), null);
  assert.equal(resolveAnalyticsDrilldownState(undefined), null);
  assert.equal(resolveAnalyticsDrilldownState({}), null);
  assert.equal(resolveAnalyticsDrilldownState({ camera_model: '   ' }), null);
  assert.equal(resolveAnalyticsDrilldownState({ use_35mm_equivalent: true }), null);
  assert.equal(resolveAnalyticsDrilldownState({ use_35mm_equivalent: false }), null);
  assert.equal(resolveAnalyticsDrilldownState({ exact_gear_match: true }), null);
  assert.equal(resolveAnalyticsDrilldownState({ exact_gear_match: false }), null);
});

test('TC-UI-04.4: extractChartEntryName extracts category names across Recharts v3 Bar, Pie, Legend payloads and index fallback', () => {
  const items = [
    { name: '24mm', count: 120 },
    { name: '35mm', count: 310 },
    { name: '85mm', count: 290 },
  ];

  // Recharts v3 BarRectangleItem: payload.name carries category while value/name may be bar count or series key
  assert.equal(
    extractChartEntryName(
      { payload: { name: '35mm', count: 310 }, name: 'count', value: 310 },
      items,
      1,
    ),
    '35mm',
  );

  // Recharts v3 PieSectorDataItem
  assert.equal(
    extractChartEntryName({ name: 'ILCE-7RM5', value: 820 }, items, 0),
    'ILCE-7RM5',
  );

  // Recharts v3 LegendPayload
  assert.equal(
    extractChartEntryName({ value: 'FE 35mm F1.4 GM', dataKey: 'count' }, items, 0),
    'FE 35mm F1.4 GM',
  );

  // Numeric value without payload/name falls back to items[index]
  assert.equal(extractChartEntryName({ value: 290 }, items, 2), '85mm');
  assert.equal(extractChartEntryName(null, items, 0), '24mm');

  // Invalid or out-of-bounds inputs return null
  assert.equal(extractChartEntryName({ payload: { name: '   ' }, name: '' }, items, 99), null);
  assert.equal(extractChartEntryName(undefined, items, -1), null);
  assert.equal(extractChartEntryName(undefined, items, 1.5), null);
});

test('TC-UI-04.5: searchSlice wires applyAnalyticsDrilldown using resolveAnalyticsDrilldownState and zero any types', () => {
  const searchSliceSource = readFileSync(
    new URL('../../src/store/slices/searchSlice.ts', import.meta.url),
    'utf8',
  );
  const storeSource = readFileSync(
    new URL('../../src/store/useAppStore.ts', import.meta.url),
    'utf8',
  );
  const drilldownSource = readFileSync(
    new URL('../../src/utils/analyticsDrilldown.ts', import.meta.url),
    'utf8',
  );

  assert.equal(searchSliceSource.includes('applyAnalyticsDrilldown: (filterPatch: Partial<SearchFilters>) => void;'), true);
  assert.equal(searchSliceSource.includes('resolveAnalyticsDrilldownState(filterPatch)'), true);
  assert.equal(storeSource.includes('createSearchSlice'), true);
  assert.equal(/\bany\b/.test(searchSliceSource), false);
  assert.equal(/\bany\b/.test(drilldownSource), false);
});

test('TC-UI-04.6: AnalyticsView wires applyAnalyticsDrilldown to chart components and displays drilldown tooltip hint', () => {
  const viewSource = readFileSync(
    new URL('../../src/components/AnalyticsView.tsx', import.meta.url),
    'utf8',
  );

  assert.equal(viewSource.includes('state.applyAnalyticsDrilldown'), true);
  assert.equal(viewSource.includes('클릭하여 갤러리에서 보기'), true);
  assert.equal(viewSource.includes("fontSize: '10px'"), true);
  assert.equal(viewSource.includes("color: 'var(--text-muted)'"), true);
  assert.match(
    viewSource,
    /<GearDonutCharts[\s\S]*onDrilldown=\{applyAnalyticsDrilldown\}[\s\S]*\/>/,
  );
  assert.match(
    viewSource,
    /<ExifBarCharts[\s\S]*onDrilldown=\{applyAnalyticsDrilldown\}[\s\S]*\/>/,
  );
  assert.equal(/\bany\b/.test(viewSource), false);
});

test('TC-UI-04.7: GearDonutCharts integrates Recharts v3 Pie, Cell, and Legend click drilldown with pointer cursor and zero any', () => {
  const donutSource = readFileSync(
    new URL('../../src/components/analytics/GearDonutCharts.tsx', import.meta.url),
    'utf8',
  );

  assert.equal(donutSource.includes('onDrilldown: (filterPatch: Partial<SearchFilters>) => void;'), true);
  assert.equal(donutSource.includes('GearDonutCard'), true);
  assert.equal(donutSource.includes('extractChartEntryName'), true);
  assert.equal(donutSource.includes('buildCameraDrilldownFilter'), true);
  assert.equal(donutSource.includes('buildLensDrilldownFilter'), true);
  assert.equal(donutSource.includes('PieSectorDataItem'), true);
  assert.equal(donutSource.includes('LegendPayload'), true);
  assert.equal(donutSource.includes('handleCameraClick'), true);
  assert.equal(donutSource.includes('handleLensClick'), true);
  assert.equal((donutSource.match(/cursor:\s*'pointer'/g) ?? []).length >= 3, true);
  assert.equal((donutSource.match(/onClick=\{onChartClick\}/g) ?? []).length, 2);
  assert.equal(donutSource.includes('onChartClick={handleCameraClick}'), true);
  assert.equal(donutSource.includes('onChartClick={handleLensClick}'), true);
  assert.equal(/\bany\b/.test(donutSource), false);
});

test('TC-UI-04.8: ExifBarCharts integrates focal-length (with isEffective35mmMode fallback guard) and aperture Bar click drilldown', () => {
  const barSource = readFileSync(
    new URL('../../src/components/analytics/ExifBarCharts.tsx', import.meta.url),
    'utf8',
  );

  assert.equal(barSource.includes('onDrilldown: (filterPatch: Partial<SearchFilters>) => void;'), true);
  assert.equal(barSource.includes('ExifBarCard'), true);
  assert.equal(barSource.includes('ExifToggleButton'), true);
  assert.equal(barSource.includes('BarRectangleItem'), true);
  assert.equal(barSource.includes('extractChartEntryName'), true);
  assert.equal(barSource.includes('buildFocalLengthDrilldownFilter'), true);
  assert.equal(barSource.includes('buildApertureDrilldownFilter'), true);
  assert.equal(
    barSource.includes('const isEffective35mmMode = use35mmMode && focal_lengths_35mm.length > 0;'),
    true,
  );
  assert.equal(
    barSource.includes('const activeFocalLengths = isEffective35mmMode ? focal_lengths_35mm : focal_lengths;'),
    true,
  );
  assert.equal(
    barSource.includes('buildFocalLengthDrilldownFilter(label, isEffective35mmMode)'),
    true,
  );
  assert.equal((barSource.match(/cursor="pointer"/g) ?? []).length, 1);
  assert.equal(barSource.includes('onClick={onBarClick}'), true);
  assert.equal(barSource.includes('onBarClick={handleFocalLengthClick}'), true);
  assert.equal(barSource.includes('onBarClick={handleApertureClick}'), true);
  assert.equal(/\bany\b/.test(barSource), false);
});

test('TC-UI-04.9 (DEFECT-03): resolveAnalyticsDrilldownState resets selectedFolder to null and App.tsx shares useAppStore selectedFolder without breaking findSimilarPhotos', () => {
  const drilldownTransition = resolveAnalyticsDrilldownState(
    buildApertureDrilldownFilter('f/2.8'),
  );
  assert.notEqual(drilldownTransition, null);
  assert.equal(drilldownTransition?.selectedFolder, null);

  const searchSliceSource = readFileSync(
    new URL('../../src/store/slices/searchSlice.ts', import.meta.url),
    'utf8',
  );
  const selectionSliceSource = readFileSync(
    new URL('../../src/store/slices/selectionSlice.ts', import.meta.url),
    'utf8',
  );
  const appSource = readFileSync(
    new URL('../../src/App.tsx', import.meta.url),
    'utf8',
  );

  assert.equal(selectionSliceSource.includes('selectedFolder: string | null;'), true);
  assert.equal(selectionSliceSource.includes('setSelectedFolder: (folder: string | null) => void;'), true);
  assert.equal(selectionSliceSource.includes('selectedFolder: null,'), true);
  assert.equal(selectionSliceSource.includes('setSelectedFolder: (selectedFolder) => set({ selectedFolder }),'), true);

  const similarMatch = searchSliceSource.match(/findSimilarPhotos:\s*\(photoId\)\s*=>\s*set\(\{([\s\S]*?)\}\),/);
  assert.notEqual(similarMatch, null);
  assert.equal(similarMatch?.[1].includes('selectedFolder'), false);

  assert.equal(appSource.includes('useState'), false);
  assert.equal(/\buseAppStore\(\s*\)/.test(appSource), false);
  assert.match(
    appSource,
    /const\s*\{[\s\S]*\bselectedFolder\b[\s\S]*\bsetSelectedFolder\b[\s\S]*\}\s*=\s*useAppStore\(/,
  );
  assert.equal(
    appSource.includes('<Sidebar onSelectFolder={setSelectedFolder} selectedFolder={selectedFolder} />'),
    true,
  );
  assert.equal(
    appSource.includes('<PhotoGallery selectedFolder={selectedFolder} />'),
    true,
  );
  assert.equal(/\bany\b/.test(searchSliceSource), false);
  assert.equal(/\bany\b/.test(selectionSliceSource), false);
  assert.equal(/\bany\b/.test(appSource), false);
});

test('TC-UI-04.10 (DEFECT-05): gear drilldown sets exact_gear_match=true while manual SearchFilterMenu edits clear exact_gear_match', () => {
  assert.deepEqual(buildCameraDrilldownFilter('iPhone 15'), {
    camera_model: 'iPhone 15',
    exact_gear_match: true,
  });
  assert.deepEqual(buildLensDrilldownFilter('FE 35mm F1.4 GM'), {
    lens_model: 'FE 35mm F1.4 GM',
    exact_gear_match: true,
  });

  const menuSource = readFileSync(
    new URL('../../src/components/SearchFilterMenu.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    menuSource,
    /onChange=\{e => setLocalFilters\(\{\.\.\.localFilters,\s*camera_model:\s*e\.target\.value,\s*exact_gear_match:\s*undefined\}\)\}/,
  );
  assert.match(
    menuSource,
    /onChange=\{e => setLocalFilters\(\{\.\.\.localFilters,\s*lens_model:\s*e\.target\.value,\s*exact_gear_match:\s*undefined\}\)\}/,
  );
  assert.equal(/\bany\b/.test(menuSource), false);
});
