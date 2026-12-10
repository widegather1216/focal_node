import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  buildApertureDrilldownFilter,
  buildCameraDrilldownFilter,
  buildFocalLengthDrilldownFilter,
  buildLensDrilldownFilter,
  extractChartEntryName,
  parseApertureLabel,
  parseFocalLengthLabel,
  resolveAnalyticsDrilldownState,
  resolveFocalLengthChartState,
} from '../../src/utils/analyticsDrilldown.ts';
import {
  countActiveSearchFilters,
  updateGearModelFilter,
} from '../../src/utils/searchFilters.ts';

const rechartsStubCode = `
import React from 'react';
globalThis.__rechartsCaptured ??= [];
const makeStub = (name) => (props) => {
  globalThis.__rechartsCaptured.push({ name, props });
  return React.createElement('div', { 'data-recharts': name }, props.children);
};
export const ResponsiveContainer = makeStub('ResponsiveContainer');
export const PieChart = makeStub('PieChart');
export const Pie = makeStub('Pie');
export const Cell = makeStub('Cell');
export const BarChart = makeStub('BarChart');
export const Bar = makeStub('Bar');
export const XAxis = makeStub('XAxis');
export const YAxis = makeStub('YAxis');
export const CartesianGrid = makeStub('CartesianGrid');
export const Tooltip = (props) => {
  globalThis.__rechartsCaptured.push({ name: 'Tooltip', props });
  return props.content
    ? React.cloneElement(props.content, {
        active: true,
        payload: [{ name: '35mm', value: 12 }],
        label: '35mm',
      })
    : null;
};
export const Legend = makeStub('Legend');
`;

const rechartsStubUrl = pathToFileURL(
  path.resolve(process.cwd(), 'node_modules/recharts/index.js'),
).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'recharts') {
      return { url: `${rechartsStubUrl}?drilldown-stub=1`, shortCircuit: true };
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL
        ? path.dirname(fileURLToPath(context.parentURL))
        : process.cwd();
      for (const ext of ['.tsx', '.ts']) {
        const candidate = path.resolve(parentDir, specifier + ext);
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('?drilldown-stub=1')) {
      return { format: 'module', source: rechartsStubCode, shortCircuit: true };
    }
    if (url.endsWith('.tsx') || url.endsWith('.ts')) {
      const filePath = fileURLToPath(url);
      const source = fs.readFileSync(filePath, 'utf8');
      const { outputText } = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { useAppStore } = await import('../../src/store/useAppStore.ts');
const { AnalyticsView } = await import('../../src/components/AnalyticsView.tsx');
const { GearDonutCharts } = await import('../../src/components/analytics/GearDonutCharts.tsx');
const { ExifBarCharts } = await import('../../src/components/analytics/ExifBarCharts.tsx');
const { SearchFilterMenu } = await import('../../src/components/SearchFilterMenu.tsx');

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

test('TC-UI-04.5: useAppStore.applyAnalyticsDrilldown transitions store state and ignores empty/invalid patches', (t) => {
  const initialState = useAppStore.getState();
  t.after(() => {
    useAppStore.setState({
      activeTab: initialState.activeTab,
      searchQuery: initialState.searchQuery,
      searchFilters: initialState.searchFilters,
      selectedPhotoId: initialState.selectedPhotoId,
      selectedFolder: initialState.selectedFolder,
    });
  });

  useAppStore.setState({
    activeTab: 'analytics',
    searchQuery: 'portrait',
    searchFilters: { is_favorite: true, iso_min: 100 },
    selectedPhotoId: 'photo-99',
    selectedFolder: '/photos/trip',
  });

  // Invalid / modifier-only patches must leave state completely intact.
  useAppStore.getState().applyAnalyticsDrilldown({});
  useAppStore.getState().applyAnalyticsDrilldown({ camera_model: '   ' });
  useAppStore.getState().applyAnalyticsDrilldown({ use_35mm_equivalent: true });
  assert.equal(useAppStore.getState().activeTab, 'analytics');
  assert.equal(useAppStore.getState().searchQuery, 'portrait');
  assert.equal(useAppStore.getState().selectedFolder, '/photos/trip');

  // Valid drilldown replaces filters, clears searchQuery/selectedPhotoId/selectedFolder, and switches to gallery.
  useAppStore.getState().applyAnalyticsDrilldown({
    focal_length_min: 35,
    focal_length_max: 35,
    use_35mm_equivalent: true,
  });
  const nextState = useAppStore.getState();
  assert.equal(nextState.activeTab, 'gallery');
  assert.equal(nextState.searchQuery, '');
  assert.equal(nextState.selectedPhotoId, null);
  assert.equal(nextState.selectedFolder, null);
  assert.deepEqual(nextState.searchFilters, {
    focal_length_min: 35,
    focal_length_max: 35,
    use_35mm_equivalent: true,
  });
});

test('TC-UI-04.6: AnalyticsView renders drilldown tooltip hint and wires chart clicks into useAppStore', (t) => {
  const initialState = useAppStore.getState();
  t.after(() => {
    useAppStore.setState({
      activeTab: initialState.activeTab,
      searchQuery: initialState.searchQuery,
      searchFilters: initialState.searchFilters,
      selectedPhotoId: initialState.selectedPhotoId,
      selectedFolder: initialState.selectedFolder,
    });
  });

  useAppStore.setState({
    activeTab: 'analytics',
    searchQuery: 'stale-query',
    searchFilters: {},
    selectedPhotoId: 'photo-1',
    selectedFolder: '/Trip',
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(['analyticsStats'], {
    total_photos: 25,
    cameras: [{ name: 'ILCE-7RM5', count: 20 }],
    lenses: [{ name: 'FE 35mm F1.4 GM', count: 20 }],
    focal_lengths: [{ name: '35mm', count: 20 }],
    focal_lengths_35mm: [{ name: '35mm', count: 20 }],
    apertures: [{ name: 'f/1.4', count: 20 }],
  });

  globalThis.__rechartsCaptured = [];
  const html = renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(AnalyticsView),
    ),
  );

  assert.equal(html.includes('클릭하여 갤러리에서 보기'), true);
  assert.equal(html.includes('color:var(--text-muted)'), true);
  assert.equal(html.includes('font-size:10px'), true);

  const focalBar = globalThis.__rechartsCaptured.find((entry) => entry.name === 'Bar');
  assert.notEqual(focalBar, undefined);
  focalBar.props.onClick({ payload: { name: '35mm', count: 20 }, value: 20 }, 0);

  assert.equal(useAppStore.getState().activeTab, 'gallery');
  assert.equal(useAppStore.getState().searchQuery, '');
  assert.equal(useAppStore.getState().selectedFolder, null);
  assert.deepEqual(useAppStore.getState().searchFilters, {
    focal_length_min: 35,
    focal_length_max: 35,
    use_35mm_equivalent: true,
  });
});

test('TC-UI-04.7: GearDonutCharts executes camera/lens Pie and Legend click drilldowns with pointer cursors', () => {
  const receivedPatches = [];
  const DummyTooltip = () => null;
  globalThis.__rechartsCaptured = [];

  renderToStaticMarkup(
    React.createElement(GearDonutCharts, {
      cameras: [{ name: 'ILCE-7RM5', count: 820 }],
      lenses: [{ name: 'FE 35mm F1.4 GM', count: 510 }],
      colors: ['#e11d48'],
      customTooltip: DummyTooltip,
      onDrilldown: (patch) => receivedPatches.push(patch),
    }),
  );

  const pies = globalThis.__rechartsCaptured.filter((entry) => entry.name === 'Pie');
  const cells = globalThis.__rechartsCaptured.filter((entry) => entry.name === 'Cell');
  const legends = globalThis.__rechartsCaptured.filter((entry) => entry.name === 'Legend');

  assert.equal(pies.length, 2);
  assert.equal(cells.length, 2);
  assert.equal(legends.length, 2);
  assert.equal(pies.every((pie) => pie.props.style?.cursor === 'pointer'), true);
  assert.equal(cells.every((cell) => cell.props.style?.cursor === 'pointer'), true);
  assert.equal(legends.every((legend) => legend.props.wrapperStyle?.cursor === 'pointer'), true);

  pies[0].props.onClick({ name: 'ILCE-7RM5', value: 820 }, 0);
  legends[0].props.onClick({ value: 'ILCE-7RM5' }, 0);
  pies[1].props.onClick({ name: 'FE 35mm F1.4 GM', value: 510 }, 0);
  legends[1].props.onClick({ value: 'FE 35mm F1.4 GM' }, 0);

  assert.deepEqual(receivedPatches, [
    { camera_model: 'ILCE-7RM5', exact_gear_match: true },
    { camera_model: 'ILCE-7RM5', exact_gear_match: true },
    { lens_model: 'FE 35mm F1.4 GM', exact_gear_match: true },
    { lens_model: 'FE 35mm F1.4 GM', exact_gear_match: true },
  ]);
});

test('TC-UI-04.8: ExifBarCharts executes focal-length (35mm & empty fallback) and aperture Bar click drilldowns', () => {
  const DummyTooltip = () => null;

  // 1. 35mm mode active when focal_lengths_35mm is populated
  const patches35mm = [];
  globalThis.__rechartsCaptured = [];
  renderToStaticMarkup(
    React.createElement(ExifBarCharts, {
      focal_lengths: [{ name: '23mm', count: 12 }],
      focal_lengths_35mm: [{ name: '35mm', count: 12 }],
      apertures: [{ name: 'f/1.4', count: 8 }],
      customTooltip: DummyTooltip,
      onDrilldown: (patch) => patches35mm.push(patch),
    }),
  );
  const bars35mm = globalThis.__rechartsCaptured.filter((entry) => entry.name === 'Bar');
  assert.equal(bars35mm.length, 2);
  assert.equal(bars35mm.every((bar) => bar.props.cursor === 'pointer'), true);

  bars35mm[0].props.onClick({ payload: { name: '35mm', count: 12 } }, 0);
  bars35mm[1].props.onClick({ payload: { name: 'f/1.4', count: 8 } }, 0);
  assert.deepEqual(patches35mm, [
    { focal_length_min: 35, focal_length_max: 35, use_35mm_equivalent: true },
    { f_number_min: 1.4, f_number_max: 1.4 },
  ]);

  // 2. Empty focal_lengths_35mm forces isEffective35mmMode = false fallback to physical focal_lengths
  const fallbackPatches = [];
  globalThis.__rechartsCaptured = [];
  renderToStaticMarkup(
    React.createElement(ExifBarCharts, {
      focal_lengths: [{ name: '23mm', count: 12 }],
      focal_lengths_35mm: [],
      apertures: [{ name: 'f/2.8', count: 5 }],
      customTooltip: DummyTooltip,
      onDrilldown: (patch) => fallbackPatches.push(patch),
    }),
  );
  const fallbackBars = globalThis.__rechartsCaptured.filter((entry) => entry.name === 'Bar');
  fallbackBars[0].props.onClick({ payload: { name: '23mm', count: 12 } }, 0);
  assert.deepEqual(fallbackPatches, [
    { focal_length_min: 23, focal_length_max: 23, use_35mm_equivalent: false },
  ]);

  // 3. Explicit physical mode toggle state resolution
  assert.deepEqual(
    resolveFocalLengthChartState(false, [{ name: '23mm', count: 12 }], [{ name: '35mm', count: 12 }]),
    {
      isEffective35mmMode: false,
      activeFocalLengths: [{ name: '23mm', count: 12 }],
    },
  );
});

test('TC-UI-04.9 (DEFECT-03): applyAnalyticsDrilldown resets selectedFolder to null while findSimilarPhotos preserves selectedFolder', (t) => {
  const initialState = useAppStore.getState();
  t.after(() => {
    useAppStore.setState({
      activeTab: initialState.activeTab,
      searchQuery: initialState.searchQuery,
      searchFilters: initialState.searchFilters,
      selectedPhotoId: initialState.selectedPhotoId,
      selectedFolder: initialState.selectedFolder,
    });
  });

  useAppStore.getState().setSelectedFolder('/photos/kyoto');
  useAppStore.getState().setActiveTab('analytics');
  useAppStore.getState().applyAnalyticsDrilldown(buildApertureDrilldownFilter('f/2.8') ?? {});
  assert.equal(useAppStore.getState().selectedFolder, null);
  assert.equal(useAppStore.getState().activeTab, 'gallery');
  assert.deepEqual(useAppStore.getState().searchFilters, { f_number_min: 2.8, f_number_max: 2.8 });

  // TC-SRC-11 invariant: findSimilarPhotos keeps active selectedFolder scope intact
  useAppStore.getState().setSelectedFolder('/photos/kyoto');
  useAppStore.getState().findSimilarPhotos('photo-42');
  assert.equal(useAppStore.getState().selectedFolder, '/photos/kyoto');
  assert.equal(useAppStore.getState().searchQuery, 'similar:photo-42');
});

test('TC-UI-04.10 (DEFECT-05): gear drilldown sets exact_gear_match=true while manual edits clear exact_gear_match and SearchFilterMenu counts accurately', (t) => {
  const initialState = useAppStore.getState();
  t.after(() => {
    useAppStore.setState({ searchFilters: initialState.searchFilters });
  });

  const cameraDrilldown = buildCameraDrilldownFilter('iPhone 15');
  assert.deepEqual(cameraDrilldown, {
    camera_model: 'iPhone 15',
    exact_gear_match: true,
  });
  const lensDrilldown = buildLensDrilldownFilter('FE 35mm F1.4 GM');
  assert.deepEqual(lensDrilldown, {
    lens_model: 'FE 35mm F1.4 GM',
    exact_gear_match: true,
  });

  // Manual edits via updateGearModelFilter clear exact_gear_match so ILIKE matching resumes
  const editedCamera = updateGearModelFilter(cameraDrilldown, 'camera_model', 'iPhone');
  assert.deepEqual(editedCamera, {
    camera_model: 'iPhone',
    exact_gear_match: undefined,
  });
  const editedLens = updateGearModelFilter(lensDrilldown, 'lens_model', '35mm');
  assert.deepEqual(editedLens, {
    lens_model: '35mm',
    exact_gear_match: undefined,
  });

  // SearchFilterMenu renders cleanly and store searchFilters exclude exact_gear_match modifier from badge count
  useAppStore.setState({ searchFilters: cameraDrilldown });
  assert.equal(countActiveSearchFilters(useAppStore.getState().searchFilters), 1);
  const menuHtml = renderToStaticMarkup(React.createElement(SearchFilterMenu));
  assert.equal(menuHtml.includes('EXIF 하이브리드 필터'), true);
});
