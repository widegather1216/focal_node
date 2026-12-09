import type { GearStatItem } from '../types/analytics';

/**
 * Selects the aperture entry with the highest photo count from an array of
 * aperture distribution items (typically sorted ascending by f-number).
 */
export function selectMostUsedAperture(
  apertures: readonly GearStatItem[] | null | undefined,
): GearStatItem | null {
  if (!apertures || apertures.length === 0) {
    return null;
  }

  let bestAperture: GearStatItem | null = null;
  for (const candidate of apertures) {
    const isValidCandidate =
      typeof candidate.count === 'number' &&
      Number.isFinite(candidate.count) &&
      candidate.count > 0 &&
      typeof candidate.name === 'string' &&
      candidate.name.trim() !== '';
    if (!isValidCandidate) {
      continue;
    }
    if (bestAperture === null || candidate.count > bestAperture.count) {
      bestAperture = candidate;
    }
  }

  return bestAperture;
}

/**
 * Formats the most frequently used aperture label for KPI display.
 */
export function formatMostUsedApertureLabel(
  apertures: readonly GearStatItem[] | null | undefined,
): string {
  return selectMostUsedAperture(apertures)?.name ?? 'N/A';
}
