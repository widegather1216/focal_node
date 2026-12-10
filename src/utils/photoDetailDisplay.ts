/**
 * Formats image pixel dimensions for DetailPanel while guarding missing width or height values.
 */
export function formatPhotoResolution(
  width: number | null | undefined,
  height: number | null | undefined,
): string {
  if (width != null && height != null) {
    return `${width} × ${height}`;
  }
  return '알 수 없음';
}

/**
 * Formats color space label with an explicit sRGB fallback when null or undefined.
 */
export function formatPhotoColorSpace(colorSpace: string | null | undefined): string {
  return colorSpace ?? 'sRGB';
}
