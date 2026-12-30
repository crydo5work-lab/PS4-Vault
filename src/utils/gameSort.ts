import { Ps4Game, SortKey } from '../types/ps4';

export const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'title_asc', label: 'Alphabet (A–Z)' },
  { value: 'title_desc', label: 'Alphabet (Z–A)' },
  { value: 'year_desc', label: 'Alter (Neueste zuerst)' },
  { value: 'year_asc', label: 'Alter (Älteste zuerst)' },
  { value: 'genre_asc', label: 'Genre (A–Z)' },
  { value: 'rating_desc', label: 'Bewertung (Beste zuerst)' },
  { value: 'size_desc', label: 'Dateigröße (Größte zuerst)' },
  { value: 'cusa_asc', label: 'CUSA-ID (A–Z)' },
  { value: 'updated_desc', label: 'Zuletzt aktualisiert' },
];

function parseReleaseYear(yearStr: string | undefined): number | null {
  if (!yearStr) return null;
  const match = yearStr.match(/\b(19|20)\d{2}\b/);
  if (!match) return null;
  return Number(match[0]);
}

export function sortGames(games: Ps4Game[], sortBy: SortKey): Ps4Game[] {
  const list = [...games];
  list.sort((a, b) => {
    switch (sortBy) {
      case 'title_asc':
        return a.title.localeCompare(b.title, 'de', { numeric: true, sensitivity: 'base' });
      case 'title_desc':
        return b.title.localeCompare(a.title, 'de', { numeric: true, sensitivity: 'base' });
      case 'year_desc': {
        const ya = parseReleaseYear(a.releaseYear);
        const yb = parseReleaseYear(b.releaseYear);
        if (ya === null && yb === null) return a.title.localeCompare(b.title, 'de');
        if (ya === null) return 1;
        if (yb === null) return -1;
        if (yb !== ya) return yb - ya;
        return a.title.localeCompare(b.title, 'de');
      }
      case 'year_asc': {
        const ya = parseReleaseYear(a.releaseYear);
        const yb = parseReleaseYear(b.releaseYear);
        if (ya === null && yb === null) return a.title.localeCompare(b.title, 'de');
        if (ya === null) return 1;
        if (yb === null) return -1;
        if (ya !== yb) return ya - yb;
        return a.title.localeCompare(b.title, 'de');
      }
      case 'genre_asc': {
        const ga = (a.genre || '').trim();
        const gb = (b.genre || '').trim();
        if (!ga && !gb) return a.title.localeCompare(b.title, 'de');
        if (!ga) return 1;
        if (!gb) return -1;
        const cmp = ga.localeCompare(gb, 'de', { sensitivity: 'base' });
        return cmp !== 0 ? cmp : a.title.localeCompare(b.title, 'de');
      }
      case 'rating_desc': {
        const diff = (b.ratingScore || 0) - (a.ratingScore || 0);
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'de');
      }
      case 'size_desc': {
        const diff = (b.fileSizeBytes || 0) - (a.fileSizeBytes || 0);
        return diff !== 0 ? diff : a.title.localeCompare(b.title, 'de');
      }
      case 'cusa_asc': {
        const ca = (a.cusaId || '').trim();
        const cb = (b.cusaId || '').trim();
        if (!ca && !cb) return a.title.localeCompare(b.title, 'de');
        if (!ca) return 1;
        if (!cb) return -1;
        const cmp = ca.localeCompare(cb, 'de', { numeric: true });
        return cmp !== 0 ? cmp : a.title.localeCompare(b.title, 'de');
      }
      case 'updated_desc':
      default:
        return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    }
  });
  return list;
}
