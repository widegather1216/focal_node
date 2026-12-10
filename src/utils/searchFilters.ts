import type { SearchFilters } from '../types/photo';

export const MAX_ISO_FILTER_VALUE = 2_147_483_647;

const FILTER_MODIFIER_KEYS = new Set<string>([
  'use_35mm_equivalent',
  'exact_gear_match',
]);

const NON_NEGATIVE_FLOAT_FILTER_FIELDS = [
  'f_number_min',
  'f_number_max',
  'focal_length_min',
  'focal_length_max',
] as const;

function isActiveFilterValue(filterValue: unknown): boolean {
  if (filterValue === undefined || filterValue === null) {
    return false;
  }
  if (typeof filterValue === 'string') {
    return filterValue.trim() !== '';
  }
  if (typeof filterValue === 'number') {
    return Number.isFinite(filterValue);
  }
  return typeof filterValue === 'boolean';
}

export function clampIsoFilterValue(rawValue: number): number | undefined {
  if (!Number.isFinite(rawValue)) {
    return undefined;
  }
  const integerValue = Math.trunc(rawValue);
  if (integerValue < 0) {
    return 0;
  }
  if (integerValue > MAX_ISO_FILTER_VALUE) {
    return MAX_ISO_FILTER_VALUE;
  }
  return integerValue;
}

export function parseNumericFilterInput(rawInput: string): number | undefined {
  const trimmed = rawInput.trim();
  if (trimmed === '') {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function clampNonNegativeFloat(rawValue: number): number | undefined {
  if (!Number.isFinite(rawValue)) {
    return undefined;
  }
  return rawValue < 0 ? 0 : rawValue;
}

export function parseNonNegativeNumericFilterInput(rawInput: string): number | undefined {
  const parsed = parseNumericFilterInput(rawInput);
  if (parsed === undefined) {
    return undefined;
  }
  return clampNonNegativeFloat(parsed);
}

export function parseIsoFilterInput(rawInput: string): number | undefined {
  const parsed = parseNumericFilterInput(rawInput);
  if (parsed === undefined) {
    return undefined;
  }
  return clampIsoFilterValue(parsed);
}

function applyClampedIsoField(
  target: SearchFilters,
  field: 'iso_min' | 'iso_max',
): void {
  const rawValue = target[field];
  if (rawValue === undefined) {
    return;
  }
  const clamped = clampIsoFilterValue(rawValue);
  if (clamped === undefined) {
    delete target[field];
    return;
  }
  target[field] = clamped;
}

function normalizeIsoFilterRange(filters: SearchFilters): SearchFilters {
  if (filters.iso_min === undefined && filters.iso_max === undefined) {
    return filters;
  }
  const normalized: SearchFilters = { ...filters };
  applyClampedIsoField(normalized, 'iso_min');
  applyClampedIsoField(normalized, 'iso_max');
  if (
    normalized.iso_min !== undefined &&
    normalized.iso_max !== undefined &&
    normalized.iso_min > normalized.iso_max
  ) {
    return {
      ...normalized,
      iso_min: normalized.iso_max,
      iso_max: normalized.iso_min,
    };
  }
  return normalized;
}

function normalizeNonNegativeFloatFilters(filters: SearchFilters): SearchFilters {
  let updatedFilters: SearchFilters | null = null;
  for (const field of NON_NEGATIVE_FLOAT_FILTER_FIELDS) {
    const rawValue = filters[field];
    if (rawValue === undefined) {
      continue;
    }
    const clamped = clampNonNegativeFloat(rawValue);
    if (clamped !== rawValue) {
      updatedFilters ??= { ...filters };
      if (clamped === undefined) {
        delete updatedFilters[field];
      } else {
        updatedFilters[field] = clamped;
      }
    }
  }
  return updatedFilters ?? filters;
}

export function updateGearModelFilter(
  filters: SearchFilters,
  field: 'camera_model' | 'lens_model',
  value: string,
): SearchFilters {
  return {
    ...filters,
    [field]: value,
    exact_gear_match: undefined,
  };
}

export function sanitizeSearchFilters(
  filters: SearchFilters | null | undefined,
): SearchFilters {
  if (!filters || typeof filters !== 'object') {
    return {};
  }
  const activeEntries = Object.entries(filters).filter(([, filterValue]) =>
    isActiveFilterValue(filterValue),
  );
  const activeFilters = Object.fromEntries(activeEntries) as SearchFilters;
  if (
    activeFilters.focal_length_min === undefined &&
    activeFilters.focal_length_max === undefined
  ) {
    delete activeFilters.use_35mm_equivalent;
  }
  if (
    (activeFilters.camera_model === undefined &&
      activeFilters.lens_model === undefined) ||
    activeFilters.exact_gear_match !== true
  ) {
    delete activeFilters.exact_gear_match;
  }
  return normalizeNonNegativeFloatFilters(normalizeIsoFilterRange(activeFilters));
}

export function toggleFavoriteFilter(
  filters: SearchFilters | null | undefined,
): SearchFilters {
  const normalized = sanitizeSearchFilters(filters);
  if (Boolean(normalized.is_favorite)) {
    const { is_favorite: _removedFavorite, ...remainingFilters } = normalized;
    return remainingFilters;
  }
  return { ...normalized, is_favorite: true };
}

export function countActiveSearchFilters(
  filters: SearchFilters | null | undefined,
): number {
  const sanitized = sanitizeSearchFilters(filters);
  return Object.keys(sanitized).filter((key) => !FILTER_MODIFIER_KEYS.has(key)).length;
}

export function hasActiveSearchFilters(
  filters: SearchFilters | null | undefined,
): boolean {
  return countActiveSearchFilters(filters) > 0;
}
