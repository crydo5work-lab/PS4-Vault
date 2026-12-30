export type ContentType = 'Spiel' | 'Update' | 'DLC' | 'Theme' | 'App';

export type PlayStatus = 'Offen' | 'Spiele ich' | 'Durchgespielt' | 'Archiviert';

export type GalleryLayout = 'arc' | 'shelf' | 'wall';

export type GalleryTheme = 'obsidian' | 'walnut';

export type ActiveTab = 'gallery' | 'database' | 'drives';

export type SortKey =
  | 'updated_desc'
  | 'title_asc'
  | 'title_desc'
  | 'year_desc'
  | 'year_asc'
  | 'genre_asc'
  | 'rating_desc'
  | 'size_desc'
  | 'cusa_asc';

export interface Ps4Game {
  id: string;
  ownerId: string;
  title: string;
  cusaId: string;
  contentType: ContentType;
  genre: string;
  releaseYear: string;
  developer: string;
  publisher: string;
  description: string;
  coverUrl: string;
  backCoverUrl?: string;
  backCoverNote: string;
  region: string;
  version: string;
  firmware: string;
  fileName: string;
  filePath: string;
  driveLabel: string;
  fileSizeBytes: number;
  uskRating: string;
  ratingScore: number;
  playStatus: PlayStatus;
  favorite: boolean;
  notes: string;
  metadataLoaded: boolean;
  sourceUrl: string;
  accentColor: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StorageDrive {
  id: string;
  ownerId: string;
  label: string;
  totalFiles: number;
  totalBytes: number;
  lastScannedAtMs: number;
}

export interface ParsedScanCandidate {
  tempId: string;
  title: string;
  cusaId: string;
  contentType: ContentType;
  region: string;
  version: string;
  firmware: string;
  fileName: string;
  filePath: string;
  fileSizeBytes: number;
  localCoverDataUrl?: string;
  localBackCoverDataUrl?: string;
  selected: boolean;
}
