import type { MouseEvent } from 'react';
import type { PhotoSummary, PhotoSummaryMetadata } from '../types/photo.ts';
import {
  formatAperture,
  formatFocalLength,
  formatIso,
  formatShutterSpeed,
  roundPositiveFocalLength,
} from './exif.ts';

export interface PhotoCardComparableProps {
  photo: PhotoSummary;
  isSelected: boolean;
  onSelectPhoto: (id: string) => void;
  onToggleSelection: (id: string) => void;
  onToggleFavorite: (id: string, event: MouseEvent) => void;
}

/**
 * Performs shallow key-by-key equality on optional photo metadata objects.
 */
export function arePhotoMetadataEqual(
  prevMetadata: PhotoSummaryMetadata | null | undefined,
  nextMetadata: PhotoSummaryMetadata | null | undefined,
): boolean {
  if (prevMetadata === nextMetadata) {
    return true;
  }
  if (!prevMetadata || !nextMetadata) {
    return false;
  }

  const prevKeys = Object.keys(prevMetadata) as Array<keyof PhotoSummaryMetadata>;
  const nextKeys = Object.keys(nextMetadata) as Array<keyof PhotoSummaryMetadata>;
  if (prevKeys.length !== nextKeys.length) {
    return false;
  }

  return prevKeys.every((key) => Object.is(prevMetadata[key], nextMetadata[key]));
}

/**
 * React.memo comparator for PhotoCard covering rendered photo fields, metadata, selection, and callbacks.
 */
export function arePhotoCardPropsEqual(
  prevProps: PhotoCardComparableProps,
  nextProps: PhotoCardComparableProps,
): boolean {
  return (
    prevProps.photo.id === nextProps.photo.id &&
    prevProps.photo.file_name === nextProps.photo.file_name &&
    prevProps.photo.is_favorite === nextProps.photo.is_favorite &&
    prevProps.isSelected === nextProps.isSelected &&
    prevProps.onSelectPhoto === nextProps.onSelectPhoto &&
    prevProps.onToggleSelection === nextProps.onToggleSelection &&
    prevProps.onToggleFavorite === nextProps.onToggleFavorite &&
    arePhotoMetadataEqual(prevProps.photo.metadata, nextProps.photo.metadata)
  );
}

/**
 * Formats compact EXIF HUD badges for PhotoCard using shared EXIF formatters.
 */
export function buildPhotoCardExifBadges(
  metadata?: PhotoSummaryMetadata | null,
): string[] {
  if (!metadata) {
    return [];
  }

  const preferredFocal =
    roundPositiveFocalLength(metadata.focal_length_35mm) ??
    roundPositiveFocalLength(metadata.focal_length);

  return [
    formatAperture(metadata.f_number),
    formatShutterSpeed(metadata.shutter_speed),
    formatIso(metadata.iso),
    formatFocalLength(preferredFocal),
  ].filter(Boolean);
}
