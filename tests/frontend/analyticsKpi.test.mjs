import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  formatMostUsedApertureLabel,
  selectMostUsedAperture,
} from '../../src/utils/analyticsKpi.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL ? path.dirname(fileURLToPath(context.parentURL)) : process.cwd();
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

const { AnalyticsKpiGrid } = await import('../../src/components/analytics/AnalyticsKpiGrid.tsx');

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

test('TC-UI-05.3: AnalyticsKpiGrid renders highest-count aperture instead of apertures[0] and formats KPI counts', () => {
  const html = renderToStaticMarkup(
    React.createElement(AnalyticsKpiGrid, {
      stats: {
        total_photos: 1240,
        cameras: [{ name: 'ILCE-7M4', count: 800 }],
        lenses: [
          { name: 'FE 35mm F1.4 GM', count: 500 },
          { name: 'FE 85mm F1.4 GM', count: 300 },
        ],
        apertures: [
          { name: 'f/1.4', count: 2 },
          { name: 'f/5.6', count: 42 },
          { name: 'f/8.0', count: 9 },
        ],
      },
    }),
  );

  assert.equal(html.includes('1,240'), true);
  assert.equal(html.includes('1종'), true);
  assert.equal(html.includes('2종'), true);
  assert.equal(html.includes('f/5.6'), true);
  assert.equal(html.includes('f/1.4'), false);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(AnalyticsKpiGrid, {
      stats: {
        total_photos: 0,
        cameras: [],
        lenses: [],
        apertures: [],
      },
    }),
  );
  assert.equal(emptyHtml.includes('N/A'), true);
});
