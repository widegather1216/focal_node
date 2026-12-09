import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatMostUsedApertureLabel,
  selectMostUsedAperture,
} from '../../src/utils/analyticsKpi.ts';

test('TC-UI-05.1: selectMostUsedAperture picks max-count entry from ascending-sorted apertures', () => {
  const ascendingApertures = [
    { name: 'f/1.4', count: 2 },
    { name: 'f/2.8', count: 14 },
    { name: 'f/5.6', count: 42 },
    { name: 'f/11.0', count: 9 },
  ];

  const selected = selectMostUsedAperture(ascendingApertures);
  assert.deepEqual(selected, { name: 'f/5.6', count: 42 });
  assert.equal(formatMostUsedApertureLabel(ascendingApertures), 'f/5.6');
});

test('TC-UI-05.2: selectMostUsedAperture breaks ties deterministically and handles empty or invalid inputs', () => {
  assert.equal(selectMostUsedAperture([]), null);
  assert.equal(selectMostUsedAperture(undefined), null);
  assert.equal(selectMostUsedAperture(null), null);
  assert.equal(formatMostUsedApertureLabel([]), 'N/A');

  const tiedApertures = [
    { name: 'f/2.8', count: 15 },
    { name: 'f/5.6', count: 15 },
  ];
  assert.deepEqual(selectMostUsedAperture(tiedApertures), { name: 'f/2.8', count: 15 });

  const noisyApertures = [
    { name: 'f/0.0', count: 0 },
    { name: 'f/1.4', count: Number.NaN },
    { name: '', count: 99 },
    { name: 'f/4.0', count: 7 },
  ];
  assert.deepEqual(selectMostUsedAperture(noisyApertures), { name: 'f/4.0', count: 7 });
});

test('TC-UI-05.3: AnalyticsKpiGrid uses formatMostUsedApertureLabel instead of stats.apertures[0]', () => {
  const componentPath = path.resolve(
    process.cwd(),
    'src/components/analytics/AnalyticsKpiGrid.tsx',
  );
  const source = fs.readFileSync(componentPath, 'utf8');
  assert.equal(source.includes('formatMostUsedApertureLabel'), true);
  assert.equal(source.includes('stats.apertures[0]'), false);
});
