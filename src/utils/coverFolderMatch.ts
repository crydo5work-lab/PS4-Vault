import { Ps4Game } from '../types/ps4';

export type ImportDraft = Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>;

export interface IndexedCoverFile {
  file: File;
  fileName: string; // e.g. "CUSA-07408_front.jpg"
  relPath: string; // lowercase forward-slash relative path
  stem: string; // filename without extension (lowercase)
  normStem: string; // alphanumeric normalized stem
  normStemNoRole: string; // stem with trailing front/back marker stripped
  compactCusaIds: string[]; // e.g. ["CUSA07408"]
  role: 'front' | 'back' | 'unknown';
}

export interface CoverMatchResult {
  frontFile?: File;
  backFile?: File;
  frontLabel?: string;
  backLabel?: string;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif)$/i;
const CUSA_FIND_RE = /\b(cusa|pcsa|cpsa)[-_ ]?(\d{5})\b/gi;
const BACK_ROLE_RE = /(?:^|[\s._\-([\]])(back|rear|rueck|rück|rueckseite|rückseite|hinten|bck|cover_?b|side_?b)(?:$|[\s._\-)\]])/i;
const FRONT_ROLE_RE = /(?:^|[\s._\-([\]])(front|vorne|vorderseite|frnt|cover_?f|side_?f|cover)(?:$|[\s._\-)\]])/i;
const TRAILING_ROLE_STRIP_RE = /[\s._\-([\]](back|rear|rueck|rück|rueckseite|rückseite|hinten|bck|front|vorne|vorderseite|frnt|cover_?f|cover_?b|side_?f|side_?b|ps4|eur|usa|jpn|pal|de|en|us|eu)[\])]?$/i;

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '');
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function extractCompactCusaIds(text: string): string[] {
  const out = new Set<string>();
  const matches = text.matchAll(CUSA_FIND_RE);
  for (const m of matches) {
    out.add(`${m[1].toUpperCase()}${m[2]}`);
  }
  return Array.from(out);
}

function detectRole(stem: string): 'front' | 'back' | 'unknown' {
  if (BACK_ROLE_RE.test(stem)) return 'back';
  if (FRONT_ROLE_RE.test(stem)) return 'front';
  return 'unknown';
}

function stripTrailingRoles(stem: string): string {
  let cur = stem.trim();
  for (let i = 0; i < 3; i++) {
    const next = cur.replace(TRAILING_ROLE_STRIP_RE, '').trim();
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name);
}

export function indexCoverDirectoryFiles(files: File[]): {
  indexed: IndexedCoverFile[];
  folderName: string;
} {
  const imgFiles = files.filter(isImageFile);
  let folderName = '';

  const indexed: IndexedCoverFile[] = imgFiles.map((file) => {
    const rawRel =
      ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(
        /\\/g,
        '/'
      );
    if (!folderName && rawRel.includes('/')) {
      folderName = rawRel.split('/')[0];
    }
    const fileName = rawRel.split('/').pop() || file.name;
    const stem = stripExtension(fileName).toLowerCase();
    const role = detectRole(stem);
    const strippedStem = stripTrailingRoles(stem);
    return {
      file,
      fileName,
      relPath: rawRel.toLowerCase(),
      stem,
      normStem: normalizeText(stem),
      normStemNoRole: normalizeText(strippedStem),
      compactCusaIds: extractCompactCusaIds(`${rawRel}`),
      role,
    };
  });

  return {
    indexed,
    folderName: folderName || (imgFiles.length > 0 ? 'Cover-Ordner' : ''),
  };
}

function findByExplicitRef(
  refRaw: string | undefined,
  indexed: IndexedCoverFile[]
): IndexedCoverFile | undefined {
  const ref = (refRaw || '').trim();
  if (!ref || /^https?:\/\//i.test(ref) || ref.startsWith('data:')) return undefined;

  const cleanRel = ref.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const baseName = cleanRel.split('/').pop() || cleanRel;
  const baseStem = stripExtension(baseName);
  const normBase = normalizeText(baseStem);

  // Exact relative path suffix match
  const relHit = indexed.find(
    (c) => c.relPath === cleanRel || c.relPath.endsWith(`/${cleanRel}`)
  );
  if (relHit) return relHit;

  // Exact filename match
  const nameHit = indexed.find((c) => c.fileName.toLowerCase() === baseName);
  if (nameHit) return nameHit;

  // Same stem regardless of extension (.png vs .jpg)
  const stemHit = indexed.find((c) => c.stem === baseStem);
  if (stemHit) return stemHit;

  // Normalized stem fallback
  if (normBase.length >= 3) {
    return indexed.find((c) => c.normStem === normBase);
  }
  return undefined;
}

function scoreCandidates(
  candidates: IndexedCoverFile[],
  preferredRole: 'front' | 'back'
): IndexedCoverFile | undefined {
  if (candidates.length === 0) return undefined;
  const scored = candidates
    .map((c) => {
      let score = 0;
      if (c.role === preferredRole) score += 20;
      else if (c.role === 'unknown') score += preferredRole === 'front' ? 10 : -10;
      else score -= 30; // opposite side
      return { c, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.c;
}

export function matchCoversForDraft(
  draft: ImportDraft,
  indexed: IndexedCoverFile[]
): CoverMatchResult {
  if (indexed.length === 0) return {};

  // Priority 1: Explicit local filename/path from CSV or JSON
  let frontHit = findByExplicitRef(draft.coverUrl, indexed);
  let backHit = findByExplicitRef(draft.backCoverUrl, indexed);

  // Priority 2: CUSA-ID match
  const gameCusa = extractCompactCusaIds(`${draft.cusaId} ${draft.fileName}`)[0];
  if (gameCusa && (!frontHit || !backHit)) {
    const cusaMatches = indexed.filter((c) => c.compactCusaIds.includes(gameCusa));
    if (cusaMatches.length > 0) {
      if (!frontHit) frontHit = scoreCandidates(cusaMatches, 'front');
      if (!backHit) backHit = scoreCandidates(cusaMatches, 'back');
    }
  }

  // Priority 3: Normalized title (or filename stem) match
  if (!frontHit || !backHit) {
    const normTitle = normalizeText(draft.title || '');
    const normFile = normalizeText(stripExtension(draft.fileName || ''));
    const keys = [normTitle, normFile].filter((k) => k.length >= 3);

    for (const key of keys) {
      // Exact match first
      const exactMatches = indexed.filter(
        (c) => c.normStem === key || c.normStemNoRole === key
      );
      if (exactMatches.length > 0) {
        if (!frontHit) frontHit = scoreCandidates(exactMatches, 'front');
        if (!backHit) backHit = scoreCandidates(exactMatches, 'back');
        if (frontHit && backHit) break;
      }

      // Fuzzy contains match only for reasonably specific titles (>= 6 chars)
      if (key.length >= 6 && (!frontHit || !backHit)) {
        const fuzzyMatches = indexed.filter(
          (c) =>
            c.normStemNoRole.length >= 5 &&
            (c.normStemNoRole.startsWith(key) ||
              key.startsWith(c.normStemNoRole) ||
              c.normStemNoRole.includes(key))
        );
        if (fuzzyMatches.length > 0) {
          if (!frontHit) frontHit = scoreCandidates(fuzzyMatches, 'front');
          if (!backHit) backHit = scoreCandidates(fuzzyMatches, 'back');
        }
      }
    }
  }

  // Never assign the exact same image file as both front & back
  if (frontHit && backHit && frontHit.file === backHit.file) {
    backHit = undefined;
  }

  return {
    frontFile: frontHit?.file,
    backFile: backHit?.file,
    frontLabel: frontHit?.fileName,
    backLabel: backHit?.fileName,
  };
}
