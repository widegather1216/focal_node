import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const {
  normalizeCritiqueScoreMetric,
  resolveCritiqueScores,
  resolveCritiqueEnglishText,
} = await import('../../src/utils/critiqueScoreHelpers.ts');

const { CritiqueContentRenderer } = await import(
  '../../src/components/critique/CritiqueContentRenderer.tsx'
);
const { PhotoCritiqueView } = await import(
  '../../src/components/detail/PhotoCritiqueView.tsx'
);

test('REFACTOR-12.1: resolveCritiqueScores handles explicit null precedence, zero values, non-finite guards, and fallback', () => {
  assert.equal(normalizeCritiqueScoreMetric(87.6), 88);
  assert.equal(normalizeCritiqueScoreMetric(0), 0);
  assert.equal(normalizeCritiqueScoreMetric(Number.NaN), null);
  assert.equal(normalizeCritiqueScoreMetric(Number.POSITIVE_INFINITY), null);
  assert.equal(normalizeCritiqueScoreMetric(null), null);

  const fallback = { overall: 75, iaa: 76, iqa: 74, ista: 73 };

  assert.deepEqual(
    resolveCritiqueScores(
      {
        overallScore: null,
        overall_score: 95,
        iaaScore: 88.4,
        iqaScore: 0,
        istaScore: undefined,
        ista_score: 81.6,
      },
      fallback,
    ),
    { overall: null, iaa: 88, iqa: 0, ista: 82 },
  );

  assert.deepEqual(
    resolveCritiqueScores(
      {
        overallScore: Number.NaN,
        iaaScore: Number.POSITIVE_INFINITY,
        iqaScore: null,
        istaScore: undefined,
      },
      fallback,
    ),
    fallback,
  );

  assert.equal(resolveCritiqueEnglishText(null, 'snake text'), null);
  assert.equal(resolveCritiqueEnglishText(undefined, 'snake text'), 'snake text');
});

test('REFACTOR-12.2: CritiqueContentRenderer and PhotoCritiqueView render normalized scores via shared helper', () => {
  const rendererMarkup = renderToStaticMarkup(
    React.createElement(CritiqueContentRenderer, {
      content: '## 1. [시각적 미학 및 EXIF 광학 진단]\n- 좋은 구도입니다.',
      overallScore: 91.7,
      iaaScore: 93.2,
      iqaScore: 89.4,
      istaScore: 90.1,
      critiqueEn: 'Balanced highlights.',
    }),
  );

  assert.equal(rendererMarkup.includes('92'), true);
  assert.equal(rendererMarkup.includes('93'), true);
  assert.equal(rendererMarkup.includes('89'), true);
  assert.equal(rendererMarkup.includes('90'), true);
  assert.equal(rendererMarkup.includes('UniPercept 8B VQA 영문 원문'), true);

  const nullEnMarkup = renderToStaticMarkup(
    React.createElement(CritiqueContentRenderer, {
      content: '## 1. [시각적 미학 및 EXIF 광학 진단]\n- 좋은 구도입니다.',
      critiqueEn: null,
      critique_en: 'Should not render',
    }),
  );
  assert.equal(nullEnMarkup.includes('UniPercept 8B VQA 영문 원문'), false);

  const viewMarkup = renderToStaticMarkup(
    React.createElement(PhotoCritiqueView, {
      photoId: 'ref12-view',
      critique: '> **한 줄 총평**: 완성도 높은 야경입니다.\n\n## 1. [시각적 미학 및 EXIF 광학 진단]\n- 구도 우수.',
      loadingCritique: false,
      onRequestCritique: () => {},
      overallScore: 91.7,
      iaaScore: 93.2,
      iqaScore: 89.4,
      istaScore: 90.1,
    }),
  );
  assert.equal(viewMarkup.includes('92'), true);
  assert.equal(viewMarkup.includes('93'), true);
  assert.equal(viewMarkup.includes('89'), true);
  assert.equal(viewMarkup.includes('90'), true);
  assert.equal(viewMarkup.includes('완성도 높은 야경입니다.'), true);
});
