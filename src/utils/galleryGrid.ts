import { GalleryLayout, GalleryTheme } from '../types/ps4';

export function getGalleryGridColumns(
  count: number,
  layout: GalleryLayout,
  theme: GalleryTheme
): number {
  if (count <= 0) return 1;
  if (layout === 'arc') return 1;
  if (layout === 'shelf') {
    if (theme === 'walnut') {
      // 3 bays × 3 angled hero cover slots per bay = 9 games per tier
      return 9;
    }
    return Math.min(6, Math.max(3, Math.ceil(Math.sqrt(count * 1.4))));
  }
  // wall
  return Math.min(5, Math.max(2, Math.ceil(Math.sqrt(count))));
}
