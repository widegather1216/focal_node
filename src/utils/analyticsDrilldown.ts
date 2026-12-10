import type { GearStatItem } from '../types/analytics';
import type { SearchFilters } from '../types/photo';
import { hasActiveSearchFilters, sanitizeSearchFilters } from './searchFilters.ts';

const FOCAL_LENGTH_LABEL_PATTERN = /^(\d+(?:\.\d+)?)\s*mm$/i;
const APERTURE_LABEL_PATTERN = /^(?:f|ƒ)\/\s*(\d+(?:\.\d+)?)$/i;

export interface AnalyticsDrilldownState {
  searchQuery: string;
  searchFilters: SearchFilters;
  activeTab: 'gallery';
  selectedPhotoId: null;
  selectedFolder: null;
}

function parsePositiveMetricLabel(label: string, pattern: RegExp): number | null {
  const match = label.trim().match(pattern);
  if (!match) {
    return null;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed !== '' ? trimmed : null;
}

/**
 * Parses a positive focal length number from chart labels such as "35mm" or "24.5 mm".
 */
export function parseFocalLengthLabel(label: string): number | null {
  return parsePositiveMetricLabel(label, FOCAL_LENGTH_LABEL_PATTERN);
}

/**
 * Parses a positive f-number from chart labels such as "f/1.4" or "ƒ/2.8".
 */
export function parseApertureLabel(label: string): number | null {
  return parsePositiveMetricLabel(label, APERTURE_LABEL_PATTERN);
}

/**
 * Builds a camera model drilldown filter patch, returning null for blank labels.
 */
export function buildCameraDrilldownFilter(cameraName: string): Partial<SearchFilters> | null {
  const trimmed = cameraName.trim();
  if (!trimmed) {
    return null;
  }
  return { camera_model: trimmed, exact_gear_match: true };
}

/**
 * Builds a lens model drilldown filter patch, returning null for blank labels.
 */
export function buildLensDrilldownFilter(lensName: string): Partial<SearchFilters> | null {
  const trimmed = lensName.trim();
  if (!trimmed) {
    return null;
  }
  return { lens_model: trimmed, exact_gear_match: true };
}

/**
 * Builds an exact focal-length drilldown filter patch bound to 35mm or physical mode.
 */
export function buildFocalLengthDrilldownFilter(
  label: string,
  use35mmEquivalent: boolean,
): Partial<SearchFilters> | null {
  const focalLength = parseFocalLengthLabel(label);
  if (focalLength === null) {
    return null;
  }
  return {
    focal_length_min: focalLength,
    focal_length_max: focalLength,
    use_35mm_equivalent: use35mmEquivalent,
  };
}

/**
 * Builds an exact aperture drilldown filter patch from a formatted f-stop label.
 */
export function buildApertureDrilldownFilter(label: string): Partial<SearchFilters> | null {
  const aperture = parseApertureLabel(label);
  if (aperture === null) {
    return null;
  }
  return {
    f_number_min: aperture,
    f_number_max: aperture,
  };
}

/**
 * Resolves the store state transition for an analytics chart drilldown, or null if empty.
 */
export function resolveAnalyticsDrilldownState(
  filterPatch: Partial<SearchFilters> | null | undefined,
): AnalyticsDrilldownState | null {
  const sanitized = sanitizeSearchFilters(filterPatch);
  if (!hasActiveSearchFilters(sanitized)) {
    return null;
  }
  return {
    searchQuery: '',
    searchFilters: sanitized,
    activeTab: 'gallery' as const,
    selectedPhotoId: null,
    selectedFolder: null,
  };
}

export interface FocalLengthChartState {
  isEffective35mmMode: boolean;
  activeFocalLengths: GearStatItem[];
}

/**
 * Resolves effective 35mm mode (falling back to physical focal lengths when 35mm data is empty).
 */
export function resolveFocalLengthChartState(
  use35mmMode: boolean,
  focalLengths: readonly GearStatItem[],
  focalLengths35mm: readonly GearStatItem[],
): FocalLengthChartState {
  const isEffective35mmMode = use35mmMode && focalLengths35mm.length > 0;
  return {
    isEffective35mmMode,
    activeFocalLengths: [...(isEffective35mmMode ? focalLengths35mm : focalLengths)],
  };
}

/**
 * Safely extracts a category label from Recharts v3 Pie, Bar, or Legend click payloads.
 */
export function extractChartEntryName(
  entry: unknown,
  items: readonly GearStatItem[],
  index?: number,
): string | null {
  if (isRecord(entry)) {
    const payloadName = isRecord(entry.payload)
      ? readNonEmptyString(entry.payload.name)
      : null;
    if (payloadName !== null) {
      return payloadName;
    }
    const directName = readNonEmptyString(entry.name) ?? readNonEmptyString(entry.value);
    if (directName !== null) {
      return directName;
    }
  }
  if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < items.length) {
    return readNonEmptyString(items[index]?.name);
  }
  return null;
}
