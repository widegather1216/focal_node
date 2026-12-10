import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_ISO_FILTER_VALUE,
  clampIsoFilterValue,
  countActiveSearchFilters,
  hasActiveSearchFilters,
  parseIsoFilterInput,
  parseNonNegativeNumericFilterInput,
  parseNumericFilterInput,
  sanitizeSearchFilters,
  toggleFavoriteFilter,
} from '../../src/utils/searchFilters.ts';

function resolvePhotoGalleryEndpoint(query, filters) {
  const hasFilters = hasActiveSearchFilters(filters);
  const hasQuery = Boolean(query && query.trim() !== '');
  return hasQuery || hasFilters ? 'searchPhotos' : 'fetchPhotos';
}

test('TC-SRC-12.1: toggleFavoriteFilter toggles is_favorite ON and completely removes key on OFF', () => {
  assert.deepEqual(toggleFavoriteFilter(undefined), { is_favorite: true });
  assert.deepEqual(toggleFavoriteFilter({ is_favorite: false }), { is_favorite: true });

  const enabled = toggleFavoriteFilter({});
  assert.deepEqual(enabled, { is_favorite: true });
  assert.equal('is_favorite' in enabled, true);
  assert.equal(Object.keys(enabled).length, 1);

  const disabled = toggleFavoriteFilter(enabled);
  assert.deepEqual(disabled, {});
  assert.equal('is_favorite' in disabled, false);
  assert.equal(Object.keys(disabled).length, 0);
  assert.equal(countActiveSearchFilters(disabled), 0);
  assert.equal(hasActiveSearchFilters(disabled), false);
});

test('TC-SRC-12.2: toggleFavoriteFilter preserves other active filters and drops stale undefined keys', () => {
  const combined = toggleFavoriteFilter({
    camera_model: 'ILCE-7M4',
    lens_model: '',
    iso_min: Number.NaN,
  });
  assert.deepEqual(combined, {
    camera_model: 'ILCE-7M4',
    is_favorite: true,
  });

  const withoutFavorite = toggleFavoriteFilter(combined);
  assert.deepEqual(withoutFavorite, {
    camera_model: 'ILCE-7M4',
  });
  assert.equal('is_favorite' in withoutFavorite, false);
  assert.equal(countActiveSearchFilters(withoutFavorite), 1);
  assert.equal(hasActiveSearchFilters(withoutFavorite), true);
});

test('TC-SRC-12.3: sanitizeSearchFilters strips undefined, null, empty/whitespace strings, and non-finite numbers while keeping 0 and booleans', () => {
  assert.deepEqual(sanitizeSearchFilters(undefined), {});
  assert.deepEqual(sanitizeSearchFilters(null), {});

  const sanitized = sanitizeSearchFilters({
    is_favorite: undefined,
    camera_model: '   ',
    lens_model: '',
    iso_min: 0,
    iso_max: Number.NaN,
    f_number_min: Number.POSITIVE_INFINITY,
    focal_length_min: 35,
    date_from: undefined,
  });

  assert.deepEqual(sanitized, {
    iso_min: 0,
    focal_length_min: 35,
  });
  assert.equal('is_favorite' in sanitized, false);
  assert.equal(countActiveSearchFilters(sanitized), 2);
});

test('TC-SRC-12.4: countActiveSearchFilters and hasActiveSearchFilters ignore polluted undefined keys to prevent phantom badge and fetchPhotos misrouting', () => {
  const pollutedFilters = {
    is_favorite: undefined,
    camera_model: '',
    iso_min: Number.NaN,
  };

  assert.equal(countActiveSearchFilters(pollutedFilters), 0);
  assert.equal(hasActiveSearchFilters(pollutedFilters), false);
  assert.equal(resolvePhotoGalleryEndpoint('', pollutedFilters), 'fetchPhotos');
  assert.equal(resolvePhotoGalleryEndpoint('   ', pollutedFilters), 'fetchPhotos');
  assert.equal(resolvePhotoGalleryEndpoint('', { is_favorite: true }), 'searchPhotos');
  assert.equal(resolvePhotoGalleryEndpoint('sunset', pollutedFilters), 'searchPhotos');
});

test('TC-SRC-21.1: parseIsoFilterInput and clampIsoFilterValue clamp oversized, negative, decimal, and scientific notation inputs', () => {
  assert.equal(MAX_ISO_FILTER_VALUE, 2_147_483_647);
  assert.equal(parseIsoFilterInput(''), undefined);
  assert.equal(parseIsoFilterInput('   '), undefined);
  assert.equal(parseIsoFilterInput('abc'), undefined);
  assert.equal(parseIsoFilterInput('1e400'), undefined);
  assert.equal(parseIsoFilterInput('800'), 800);
  assert.equal(parseIsoFilterInput('100.9'), 100);
  assert.equal(parseIsoFilterInput('1e4'), 10_000);
  assert.equal(parseIsoFilterInput('-50'), 0);
  assert.equal(parseIsoFilterInput('99999999999999999999'), 2_147_483_647);
  assert.equal(parseIsoFilterInput('1e20'), 2_147_483_647);
  assert.equal(clampIsoFilterValue(Number.NaN), undefined);
  assert.equal(clampIsoFilterValue(Number.POSITIVE_INFINITY), undefined);
  assert.equal(parseNumericFilterInput('1.4'), 1.4);
  assert.equal(parseNumericFilterInput('1e400'), undefined);
});

test('TC-SRC-21.2: sanitizeSearchFilters clamps ISO bounds to 32-bit int and normalizes reversed iso_min > iso_max range', () => {
  assert.deepEqual(
    sanitizeSearchFilters({
      iso_min: 99_999_999_999_999_999_999,
      iso_max: 2_147_483_648,
    }),
    {
      iso_min: 2_147_483_647,
      iso_max: 2_147_483_647,
    },
  );

  assert.deepEqual(
    sanitizeSearchFilters({
      iso_min: -100,
      iso_max: 400.8,
    }),
    {
      iso_min: 0,
      iso_max: 400,
    },
  );

  assert.deepEqual(
    sanitizeSearchFilters({
      iso_min: 1600,
      iso_max: 400,
    }),
    {
      iso_min: 400,
      iso_max: 1600,
    },
  );
});

test('TC-SRC-21.3: SearchFilterMenu and FilterRangeInput wire integer ISO input bounds and sanitization helpers', () => {
  const menuSource = readFileSync(new URL('../../src/components/SearchFilterMenu.tsx', import.meta.url), 'utf8');
  const rangeInputSource = readFileSync(new URL('../../src/components/filter/FilterRangeInput.tsx', import.meta.url), 'utf8');

  assert.equal(menuSource.includes('parseIsoFilterInput'), true);
  assert.equal(menuSource.includes('parseNonNegativeNumericFilterInput'), true);
  assert.equal(menuSource.includes('MAX_ISO_FILTER_VALUE'), true);
  assert.equal(rangeInputSource.includes('min?: number'), true);
  assert.equal(rangeInputSource.includes('max?: number'), true);
  assert.equal(rangeInputSource.includes('step?:'), true);
});

test('TC-UI-04.6: use_35mm_equivalent acts as focal-length modifier and is stripped when focal range is absent', () => {
  assert.deepEqual(
    sanitizeSearchFilters({
      focal_length_min: 35,
      focal_length_max: 35,
      use_35mm_equivalent: true,
    }),
    {
      focal_length_min: 35,
      focal_length_max: 35,
      use_35mm_equivalent: true,
    },
  );

  assert.deepEqual(
    sanitizeSearchFilters({
      focal_length_min: 23,
      use_35mm_equivalent: false,
    }),
    {
      focal_length_min: 23,
      use_35mm_equivalent: false,
    },
  );

  assert.deepEqual(sanitizeSearchFilters({ use_35mm_equivalent: true }), {});
  assert.deepEqual(sanitizeSearchFilters({ use_35mm_equivalent: false }), {});
  assert.deepEqual(
    sanitizeSearchFilters({
      camera_model: 'ILCE-7RM5',
      focal_length_min: Number.NaN,
      use_35mm_equivalent: true,
    }),
    { camera_model: 'ILCE-7RM5' },
  );

  assert.equal(
    countActiveSearchFilters({
      focal_length_min: 35,
      focal_length_max: 35,
      use_35mm_equivalent: true,
    }),
    2,
  );
  assert.equal(
    countActiveSearchFilters({
      focal_length_min: 23,
      use_35mm_equivalent: false,
    }),
    1,
  );
  assert.equal(countActiveSearchFilters({ use_35mm_equivalent: true }), 0);
  assert.equal(hasActiveSearchFilters({ use_35mm_equivalent: true }), false);
});

test('TC-UI-04.10 (DEFECT-05): exact_gear_match acts as gear modifier, strips orphan or false values, and is excluded from badge count', () => {
  assert.deepEqual(
    sanitizeSearchFilters({
      camera_model: 'iPhone 15',
      exact_gear_match: true,
    }),
    {
      camera_model: 'iPhone 15',
      exact_gear_match: true,
    },
  );

  assert.deepEqual(
    sanitizeSearchFilters({
      lens_model: 'FE 35mm F1.4 GM',
      exact_gear_match: true,
    }),
    {
      lens_model: 'FE 35mm F1.4 GM',
      exact_gear_match: true,
    },
  );

  assert.deepEqual(
    sanitizeSearchFilters({
      camera_model: 'iPhone 15',
      exact_gear_match: false,
    }),
    {
      camera_model: 'iPhone 15',
    },
  );

  assert.deepEqual(sanitizeSearchFilters({ exact_gear_match: true }), {});
  assert.deepEqual(sanitizeSearchFilters({ exact_gear_match: false }), {});
  assert.deepEqual(
    sanitizeSearchFilters({
      camera_model: '   ',
      lens_model: '',
      iso_min: 100,
      exact_gear_match: true,
    }),
    { iso_min: 100 },
  );

  assert.equal(
    countActiveSearchFilters({
      camera_model: 'iPhone 15',
      exact_gear_match: true,
    }),
    1,
  );
  assert.equal(
    countActiveSearchFilters({
      camera_model: 'iPhone 15',
      lens_model: 'FE 35mm F1.4 GM',
      exact_gear_match: true,
    }),
    2,
  );
  assert.equal(countActiveSearchFilters({ exact_gear_match: true }), 0);
  assert.equal(hasActiveSearchFilters({ exact_gear_match: true }), false);
});

test('TC-SRC-23.1: parseNonNegativeNumericFilterInput preserves decimals >= 0 and clamps negative inputs to 0', () => {
  assert.equal(parseNonNegativeNumericFilterInput(''), undefined);
  assert.equal(parseNonNegativeNumericFilterInput('   '), undefined);
  assert.equal(parseNonNegativeNumericFilterInput('abc'), undefined);
  assert.equal(parseNonNegativeNumericFilterInput('1e400'), undefined);
  assert.equal(parseNonNegativeNumericFilterInput('0'), 0);
  assert.equal(parseNonNegativeNumericFilterInput('1.4'), 1.4);
  assert.equal(parseNonNegativeNumericFilterInput('35.5'), 35.5);
  assert.equal(parseNonNegativeNumericFilterInput('-1.4'), 0);
  assert.equal(parseNonNegativeNumericFilterInput('-35'), 0);
});

test('TC-SRC-23.2: sanitizeSearchFilters clamps negative aperture and focal length floats to 0 while stripping non-finite values', () => {
  assert.deepEqual(
    sanitizeSearchFilters({
      f_number_min: -1.4,
      f_number_max: 2.8,
      focal_length_min: -35,
      focal_length_max: 85.5,
    }),
    {
      f_number_min: 0,
      f_number_max: 2.8,
      focal_length_min: 0,
      focal_length_max: 85.5,
    },
  );

  assert.deepEqual(
    sanitizeSearchFilters({
      f_number_min: Number.NaN,
      f_number_max: Number.POSITIVE_INFINITY,
      focal_length_min: Number.NEGATIVE_INFINITY,
      focal_length_max: -0.5,
      use_35mm_equivalent: true,
    }),
    {
      focal_length_max: 0,
      use_35mm_equivalent: true,
    },
  );
});

test('TC-SRC-23.3: SearchFilterMenu wires min={0} and parseNonNegativeNumericFilterInput to aperture and focal length inputs', () => {
  const menuSource = readFileSync(new URL('../../src/components/SearchFilterMenu.tsx', import.meta.url), 'utf8');

  assert.equal(menuSource.includes('parseNonNegativeNumericFilterInput'), true);
  assert.equal(menuSource.includes('parseNumericFilterInput('), false);
  assert.match(
    menuSource,
    /label="조리개 \(ƒ\/\)"[\s\S]*?min=\{0\}[\s\S]*?parseNonNegativeNumericFilterInput/,
  );
  assert.match(
    menuSource,
    /label="화각 \(mm\)"[\s\S]*?min=\{0\}[\s\S]*?parseNonNegativeNumericFilterInput/,
  );
});

