/**
 * Formatting utilities for EXIF camera metadata (aperture, shutter speed, ISO, focal length).
 */

function isPositiveFiniteNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function formatAperture(fNumber?: number | string | null): string {
  if (fNumber === undefined || fNumber === null) return '';
  const rawInput = typeof fNumber === 'string' ? fNumber.trim() : fNumber;
  if (rawInput === '') return '';
  const apertureNumber = typeof rawInput === 'number' ? rawInput : Number(rawInput);
  if (!isPositiveFiniteNumber(apertureNumber)) return '';
  const roundedAperture = Math.round(apertureNumber * 10) / 10;
  return `f/${roundedAperture % 1 === 0 ? roundedAperture.toFixed(1) : roundedAperture}`;
}

function formatFractionalShutterSpeed(trimmedSpeed: string): string {
  const withoutUnit = trimmedSpeed.replace(/s$/i, '');
  const parts = withoutUnit.split('/');
  if (parts.length !== 2) return '';
  const numerator = Number(parts[0].trim());
  const denominator = Number(parts[1].trim());
  if (!isPositiveFiniteNumber(numerator) || !isPositiveFiniteNumber(denominator)) {
    return '';
  }
  return trimmedSpeed.endsWith('s') ? trimmedSpeed : `${trimmedSpeed}s`;
}

function formatNumericShutterSpeed(seconds: number): string {
  if (!isPositiveFiniteNumber(seconds)) return '';
  if (seconds >= 1) {
    const roundedSeconds = Math.round(seconds * 10) / 10;
    return `${roundedSeconds}s`;
  }
  // Convert sub-second decimals into standard shutter fractions like 1/250s.
  const denominator = Math.round(1 / seconds);
  if (!isPositiveFiniteNumber(denominator)) return '';
  return `1/${denominator}s`;
}

export function formatShutterSpeed(shutterSpeed?: string | number | null): string {
  if (shutterSpeed === undefined || shutterSpeed === null) return '';
  if (typeof shutterSpeed === 'number') {
    return formatNumericShutterSpeed(shutterSpeed);
  }
  const trimmedSpeed = shutterSpeed.trim();
  if (!trimmedSpeed) return '';
  if (trimmedSpeed.includes('/')) {
    return formatFractionalShutterSpeed(trimmedSpeed);
  }
  const parsedSeconds = Number(trimmedSpeed.replace(/s$/i, ''));
  return formatNumericShutterSpeed(parsedSeconds);
}

export function formatIso(iso?: number | string | null): string {
  if (iso === undefined || iso === null) return '';
  const rawInput = typeof iso === 'string' ? iso.trim() : iso;
  if (rawInput === '') return '';
  const isoNumber = typeof rawInput === 'number' ? rawInput : Number(rawInput);
  if (!isPositiveFiniteNumber(isoNumber)) return '';
  return `ISO ${Math.round(isoNumber)}`;
}

export function roundPositiveFocalLength(focalLength?: number | null): number | null {
  if (focalLength === undefined || focalLength === null || !isPositiveFiniteNumber(focalLength)) {
    return null;
  }
  return Math.round(focalLength);
}

export function formatFocalLength(focalLength?: number | null, focal35mm?: number | null): string {
  if (focalLength === undefined || focalLength === null || !isPositiveFiniteNumber(focalLength)) {
    return '';
  }
  let formattedLabel = `${focalLength}mm`;
  const hasDistinct35mm =
    focal35mm !== undefined &&
    focal35mm !== null &&
    isPositiveFiniteNumber(focal35mm) &&
    focal35mm !== focalLength;
  if (hasDistinct35mm) {
    formattedLabel += ` (35mm 환산 ${focal35mm}mm)`;
  }
  return formattedLabel;
}
