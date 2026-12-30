import { ContentType, PlayStatus, Ps4Game } from '../types/ps4';
import { normalizeCusaId } from './ps4Parser';

const CSV_HEADERS = [
  'title',
  'cusaId',
  'contentType',
  'genre',
  'releaseYear',
  'developer',
  'publisher',
  'uskRating',
  'ratingScore',
  'region',
  'version',
  'firmware',
  'driveLabel',
  'fileSizeBytes',
  'fileSizeGB',
  'playStatus',
  'favorite',
  'notes',
  'description',
  'backCoverNote',
  'coverUrl',
  'backCoverUrl',
  'sourceUrl',
  'fileName',
  'filePath',
] as const;

const VALID_CONTENT_TYPES: ContentType[] = ['Spiel', 'Update', 'DLC', 'Theme', 'App'];
const VALID_PLAY_STATUSES: PlayStatus[] = ['Offen', 'Spiele ich', 'Durchgespielt', 'Archiviert'];

function escapeCsvCell(value: string | number | boolean | undefined): string {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes(';') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeExportCoverForCsv(url: string | undefined): string {
  if (!url) return '';
  // Skip giant base64 data URLs in CSV so spreadsheet tools stay responsive
  if (url.startsWith('data:') && url.length > 1000) return '';
  return url;
}

export function exportGamesToCsv(games: Ps4Game[]): void {
  const lines: string[] = [CSV_HEADERS.join(',')];
  for (const g of games) {
    const sizeGb = g.fileSizeBytes > 0 ? (g.fileSizeBytes / 1024 ** 3).toFixed(2) : '';
    const row = [
      g.title,
      g.cusaId,
      g.contentType,
      g.genre,
      g.releaseYear,
      g.developer,
      g.publisher,
      g.uskRating,
      g.ratingScore || 0,
      g.region,
      g.version,
      g.firmware,
      g.driveLabel,
      g.fileSizeBytes || 0,
      sizeGb,
      g.playStatus,
      g.favorite ? 'true' : 'false',
      g.notes,
      g.description,
      g.backCoverNote,
      sanitizeExportCoverForCsv(g.coverUrl),
      sanitizeExportCoverForCsv(g.backCoverUrl),
      g.sourceUrl,
      g.fileName,
      g.filePath,
    ].map(escapeCsvCell);
    lines.push(row.join(','));
  }

  // UTF-8 BOM ensures Excel opens German umlauts cleanly
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerDownload(blob, `ps4-vault-datenbank-${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportGamesToJson(games: Ps4Game[]): void {
  const blob = new Blob([JSON.stringify(games, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  triggerDownload(blob, `ps4-vault-datenbank-${new Date().toISOString().slice(0, 10)}.json`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function detectDelimiter(headerLine: string): ',' | ';' | '\t' {
  const counts = {
    ',': (headerLine.match(/,/g) || []).length,
    ';': (headerLine.match(/;/g) || []).length,
    '\t': (headerLine.match(/\t/g) || []).length,
  };
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function toContentType(val: string | undefined): ContentType {
  if (!val) return 'Spiel';
  const low = val.trim().toLowerCase();
  const found = VALID_CONTENT_TYPES.find((t) => t.toLowerCase() === low);
  if (found) return found;
  if (low.includes('update') || low.includes('patch')) return 'Update';
  if (low.includes('dlc')) return 'DLC';
  if (low.includes('theme')) return 'Theme';
  if (low.includes('app')) return 'App';
  return 'Spiel';
}

function toPlayStatus(val: string | undefined): PlayStatus {
  if (!val) return 'Offen';
  const low = val.trim().toLowerCase();
  const found = VALID_PLAY_STATUSES.find((s) => s.toLowerCase() === low);
  if (found) return found;
  if (low.includes('durch') || low.includes('done') || low.includes('completed')) return 'Durchgespielt';
  if (low.includes('spiel') || low.includes('play')) return 'Spiele ich';
  if (low.includes('archiv')) return 'Archiviert';
  return 'Offen';
}

function toBoolean(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'ja' || s === 'yes';
}

function toImportedDraft(
  raw: Record<string, unknown>,
  fallbackDrive = 'Importierte Sammlung'
): Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'> | null {
  const get = (...keys: string[]): string => {
    for (const k of keys) {
      const target = normalizeHeaderKey(k);
      for (const [rk, rv] of Object.entries(raw)) {
        if (normalizeHeaderKey(rk) === target && rv !== undefined && rv !== null) {
          const str = String(rv).trim();
          if (str) return str;
        }
      }
    }
    return '';
  };

  const title = get('title', 'titel', 'name', 'spiel', 'spieltitel', 'game');
  const rawCusa = get('cusaid', 'cusa', 'titleid', 'id');
  const sourceUrl = get('sourceurl', 'amazon', 'amazonurl', 'link', 'url');
  const fileNameRaw = get('filename', 'dateiname', 'file');

  if (!title && !rawCusa && !sourceUrl) return null;

  const cusaId = rawCusa ? normalizeCusaId(rawCusa) : '';
  const sizeBytesRaw = Number(get('filesizebytes', 'bytes').replace(/[^0-9.]/g, ''));
  const sizeGbRaw = Number(get('filesizegb', 'sizegb', 'größe', 'groesse', 'gb').replace(',', '.').replace(/[^0-9.]/g, ''));
  const fileSizeBytes =
    Number.isFinite(sizeBytesRaw) && sizeBytesRaw > 0
      ? Math.round(sizeBytesRaw)
      : Number.isFinite(sizeGbRaw) && sizeGbRaw > 0
        ? Math.round(sizeGbRaw * 1024 ** 3)
        : 0;

  const scoreRaw = Number(get('ratingscore', 'bewertung', 'rating', 'score').replace(',', '.'));
  const ratingScore = Number.isFinite(scoreRaw)
    ? Math.max(0, Math.min(100, Math.round(scoreRaw)))
    : 0;

  const coverUrl = get('coverurl', 'cover', 'frontcover', 'vorderseite', 'bild');
  const backCoverUrl = get('backcoverurl', 'backcover', 'rückseite', 'rueckseite');
  const description = get('description', 'beschreibung', 'synopsis', 'summary');
  const driveLabel = get('drivelabel', 'laufwerk', 'drive', 'ordner') || fallbackDrive;
  const resolvedTitle = title || cusaId || sourceUrl;

  return {
    title: resolvedTitle.slice(0, 160),
    cusaId,
    contentType: toContentType(get('contenttype', 'typ', 'type')),
    genre: get('genre').slice(0, 60),
    releaseYear: get('releaseyear', 'jahr', 'year', 'alter', 'release').slice(0, 10),
    developer: get('developer', 'entwickler', 'studio').slice(0, 100),
    publisher: get('publisher', 'hersteller', 'verlag').slice(0, 100),
    description: description.slice(0, 2000),
    coverUrl,
    backCoverUrl,
    backCoverNote: get('backcovernote', 'kurztext').slice(0, 500),
    region: (get('region') || 'EUR').slice(0, 20),
    version: (get('version') || 'v01.00').slice(0, 30),
    firmware: get('firmware', 'fw').slice(0, 20),
    fileName: (fileNameRaw || `${cusaId || resolvedTitle}.pkg`).slice(0, 300),
    filePath: (get('filepath', 'pfad', 'path') || `/${driveLabel}/${cusaId || resolvedTitle}.pkg`).slice(0, 600),
    driveLabel: driveLabel.slice(0, 80),
    fileSizeBytes,
    uskRating: get('uskrating', 'usk', 'pegi', 'altersfreigabe').slice(0, 20),
    ratingScore,
    playStatus: toPlayStatus(get('playstatus', 'status')),
    favorite: toBoolean(raw.favorite ?? raw.Favorit ?? get('favorite', 'favorit')),
    notes: get('notes', 'notiz', 'notizen').slice(0, 1000),
    metadataLoaded: Boolean(description || coverUrl || backCoverUrl),
    sourceUrl: sourceUrl.slice(0, 1000),
    accentColor: /^#[0-9a-fA-F]{6}$/.test(get('accentcolor')) ? get('accentcolor') : '#0070D1',
  };
}

export interface ParsedImportFile {
  games: Array<Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>>;
  format: 'json' | 'csv';
  lookupLines: string[];
}

export async function parseImportFile(
  file: File,
  fallbackDrive = 'Importierte Sammlung'
): Promise<ParsedImportFile> {
  const rawText = (await file.text()).replace(/^\uFEFF/, '').trim();
  if (!rawText) {
    return { games: [], format: 'csv', lookupLines: [] };
  }

  const lowerName = file.name.toLowerCase();
  const looksLikeJson = lowerName.endsWith('.json') || rawText.startsWith('[') || rawText.startsWith('{');

  if (looksLikeJson) {
    const parsed = JSON.parse(rawText) as unknown;
    const items: unknown[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { games?: unknown[] }).games)
        ? (parsed as { games: unknown[] }).games
        : parsed && typeof parsed === 'object'
          ? [parsed]
          : [];

    const games = items
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it) => toImportedDraft(it, fallbackDrive))
      .filter((it): it is NonNullable<typeof it> => it !== null);

    return { games, format: 'json', lookupLines: [] };
  }

  // CSV / TSV parsing
  const firstLine = rawText.split(/\r?\n/)[0] || '';
  const delimiter = detectDelimiter(firstLine);
  const rows = parseCsvRows(rawText, delimiter);
  if (rows.length === 0) return { games: [], format: 'csv', lookupLines: [] };

  const headerNorm = rows[0].map(normalizeHeaderKey);
  const knownHeaders = new Set([
    'title', 'titel', 'name', 'spiel', 'spieltitel', 'game',
    'cusa', 'cusaid', 'titleid', 'genre', 'jahr', 'releaseyear', 'year',
    'amazon', 'amazonurl', 'link', 'url', 'sourceurl', 'cover', 'coverurl',
    'description', 'beschreibung', 'developer', 'entwickler', 'publisher',
    'status', 'playstatus', 'favorite', 'favorit', 'notes', 'notizen', 'usk', 'uskrating',
  ]);
  const hasHeader = headerNorm.some((h) => knownHeaders.has(h));

  if (!hasHeader) {
    // Plain list of Amazon URLs, CUSA IDs, or game titles (one per line)
    const lookupLines = rows
      .map((r) => r.join(' | ').trim())
      .filter(Boolean);
    return { games: [], format: 'csv', lookupLines };
  }

  const headers = rows[0];
  const games: Array<Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>> = [];
  for (let i = 1; i < rows.length; i++) {
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = rows[i][c] ?? '';
    }
    const draft = toImportedDraft(obj, fallbackDrive);
    if (draft) games.push(draft);
  }

  return { games, format: 'csv', lookupLines: [] };
}
