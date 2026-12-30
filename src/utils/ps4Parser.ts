import { ContentType, ParsedScanCandidate } from '../types/ps4';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const tb = 1024 ** 4;
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;
  if (bytes >= tb) return `${(bytes / tb).toFixed(2).replace('.', ',')} TB`;
  if (bytes >= gb) return `${(bytes / gb).toFixed(1).replace('.', ',')} GB`;
  return `${Math.max(1, Math.round(bytes / mb))} MB`;
}

export function normalizeCusaId(raw: string): string {
  const match = raw.toUpperCase().match(/(CUSA|PPSA|NPUB|NPEB|BLES|BLUS)[-_]?(\d{5})/);
  if (!match) return '';
  return `${match[1]}-${match[2]}`;
}

function detectRegion(raw: string): string {
  const upper = raw.toUpperCase();
  if (/\b(EUR|EU|PAL|DE|GER)\b/.test(upper) || upper.startsWith('EP') || upper.includes('-EP')) {
    return 'EUR';
  }
  if (/\b(USA|US|NTSC)\b/.test(upper) || upper.startsWith('UP') || upper.includes('-UP')) {
    return 'USA';
  }
  if (/\b(JPN|JP)\b/.test(upper) || upper.startsWith('JP') || upper.includes('-JP')) {
    return 'JPN';
  }
  if (/\b(ASIA|AS)\b/.test(upper) || upper.startsWith('HP')) {
    return 'ASIA';
  }
  return 'EUR';
}

function detectContentType(raw: string): ContentType {
  const lower = raw.toLowerCase();
  if (/\b(update|patch)\b/.test(lower) || /-a\d{4}-/i.test(raw)) {
    return 'Update';
  }
  if (/\b(dlc|addon|add-on|expansion|season[\s._-]?pass)\b/.test(lower)) {
    return 'DLC';
  }
  if (/\btheme\b/.test(lower)) {
    return 'Theme';
  }
  if (/\b(app|media|player|homebrew)\b/.test(lower)) {
    return 'App';
  }
  return 'Spiel';
}

function detectVersion(raw: string): string {
  const aMatch = raw.match(/-A(\d{2})(\d{2})/i);
  if (aMatch) {
    return `v${aMatch[1]}.${aMatch[2]}`;
  }
  const vMatch = raw.match(/\bv(?:er)?[\s._-]?(\d{1,2}\.\d{2})\b/i);
  if (vMatch) {
    return `v${vMatch[1].padStart(5, '0')}`;
  }
  const vSimple = raw.match(/\bv(\d+\.\d+)\b/i);
  if (vSimple) return `v${vSimple[1]}`;
  return 'v01.00';
}

function detectFirmware(raw: string): string {
  const fwMatch = raw.match(/\b(?:fw|firmware)[\s._-]?(\d{1,2}\.\d{2})\b/i);
  if (fwMatch) return `FW ${fwMatch[1]}`;
  const bpMatch = raw.match(/\bbackport[\s._-]?(\d{1,2}\.\d{2})\b/i);
  if (bpMatch) return `FW ${bpMatch[1]}`;
  return '';
}

function cleanHumanTitle(fileName: string, folderHint: string): string {
  // Prefer a descriptive folder name if the filename is just a raw Sony Content ID
  const baseName = fileName.replace(/\.(pkg|iso|bin|fpkg)$/i, '');
  const isPureContentId = /^(EP|UP|JP|HP|KP)\d{4}-(CUSA|PPSA)\d{5}/i.test(baseName);

  const source =
    isPureContentId && folderHint && !/^(ps4|games|spiele|downloads|pkg|pkgs)$/i.test(folderHint)
      ? folderHint
      : baseName;

  let cleaned = source
    .replace(/^(EP|UP|JP|HP|KP)\d{4}-(CUSA|PPSA)\d{5}_\d{2}-/i, '')
    .replace(/[-_](A\d{4}|V\d{4})/gi, '')
    .replace(/\[(CUSA|PPSA)[- ]?\d{5}\]/gi, '')
    .replace(/\((CUSA|PPSA)[- ]?\d{5}\)/gi, '')
    .replace(/\b(CUSA|PPSA)[- ]?\d{5}\b/gi, '')
    .replace(/[\[(](EUR|USA|JPN|ASIA|PS4|FPKG|PKG|DUPLEX|PRELUDE|CYB1K|OPOISSO\d*|BACKPORT|FIX|UPDATE|PATCH|DLC|GAME|GERMAN|MULTI\d*|FW[\s._-]?\d+\.\d+|v?\d+\.\d+)[\])]/gi, ' ')
    .replace(/\b(PS4|FPKG|PKG|BACKPORT|DUPLEX|CYB1K|OPOISSO893|UPDATE|PATCH)\b/gi, ' ')
    .replace(/[_.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove trailing numeric padding from Sony content IDs like GODOFWAR00000000
  cleaned = cleaned.replace(/0{4,}$/, '').trim();

  if (!cleaned) {
    return baseName.slice(0, 80) || 'PS4 Paket';
  }

  return cleaned
    .split(' ')
    .map((word) => {
      if (/^[A-Z0-9]{2,4}$/.test(word) && word.length <= 3) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

export interface SfoData {
  title?: string;
  titleId?: string;
  appVer?: string;
  version?: string;
}

export function parseParamSfo(buffer: ArrayBuffer): SfoData | null {
  try {
    const view = new DataView(buffer);
    if (buffer.byteLength < 20) return null;
    // Magic: \0PSF (0x00, 0x50, 0x53, 0x46) -> little-endian 0x46535000
    const magic = view.getUint32(0, true);
    if (magic !== 0x46535000) return null;

    const keyTableStart = view.getUint32(8, true);
    const dataTableStart = view.getUint32(12, true);
    const entryCount = view.getUint32(16, true);
    const bytes = new Uint8Array(buffer);
    const decoder = new TextDecoder('utf-8');

    const result: SfoData = {};

    for (let i = 0; i < Math.min(entryCount, 200); i++) {
      const entryOffset = 20 + i * 16;
      if (entryOffset + 16 > buffer.byteLength) break;

      const keyOffset = view.getUint16(entryOffset, true);
      const dataFmt = view.getUint16(entryOffset + 2, true);
      const dataLen = view.getUint32(entryOffset + 4, true);
      const dataOffset = view.getUint32(entryOffset + 12, true);

      const absKeyStart = keyTableStart + keyOffset;
      let absKeyEnd = absKeyStart;
      while (absKeyEnd < dataTableStart && bytes[absKeyEnd] !== 0) {
        absKeyEnd++;
      }
      const key = decoder.decode(bytes.subarray(absKeyStart, absKeyEnd));

      if (dataFmt === 0x0204 || dataFmt === 0x0004) {
        const absDataStart = dataTableStart + dataOffset;
        const absDataEnd = Math.min(buffer.byteLength, absDataStart + dataLen);
        const rawStr = decoder.decode(bytes.subarray(absDataStart, absDataEnd)).replace(/\0+$/, '').trim();
        if (key === 'TITLE') result.title = rawStr;
        if (key === 'TITLE_ID') result.titleId = normalizeCusaId(rawStr) || rawStr;
        if (key === 'APP_VER') result.appVer = rawStr;
        if (key === 'VERSION') result.version = rawStr;
      }
    }

    return result;
  } catch {
    return null;
  }
}

async function readPkgContentId(file: File): Promise<string> {
  try {
    const slice = file.slice(0, 128);
    const buf = await slice.arrayBuffer();
    const bytes = new Uint8Array(buf);
    // PS4 PKG header starts with 0x7F 'C' 'N' 'T'
    if (bytes.length >= 0x64 && bytes[0] === 0x7f && bytes[1] === 0x43 && bytes[2] === 0x4e && bytes[3] === 0x54) {
      const contentBytes = bytes.subarray(0x40, 0x64);
      const text = new TextDecoder('ascii').decode(contentBytes).replace(/\0/g, '').trim();
      return text;
    }
  } catch {
    // Ignore binary slice read error
  }
  return '';
}

async function readLocalCoverAsDataUrl(file: File): Promise<string | undefined> {
  if (file.size > 15 * 1024 * 1024) return undefined;
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const targetW = 520;
        const aspect = img.naturalHeight / Math.max(1, img.naturalWidth);
        const targetH = Math.max(200, Math.min(820, Math.round(targetW * aspect)));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(undefined);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(undefined);
    };
    img.src = objectUrl;
  });
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|avif)$/i;
const GENERIC_COVER_NAMES = new Set([
  'icon0.png',
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'cover.webp',
  'boxart.jpg',
  'boxart.jpeg',
  'boxart.png',
  'boxart.webp',
  'folder.jpg',
  'folder.png',
  'front.jpg',
  'front.png',
]);

export async function parseScannedFiles(files: File[]): Promise<{
  driveLabel: string;
  candidates: ParsedScanCandidate[];
}> {
  const pkgFiles: File[] = [];
  const sfoByDir = new Map<string, File>();
  const iconByDir = new Map<string, File>();
  const imageByBasePath = new Map<string, File>();

  let detectedRootLabel = 'Externe PS4-Festplatte';

  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rel.split('/').filter(Boolean);
    if (parts.length > 1 && detectedRootLabel === 'Externe PS4-Festplatte') {
      detectedRootLabel = parts[0];
    }

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.pkg') || lowerName.endsWith('.fpkg') || lowerName.endsWith('.iso')) {
      pkgFiles.push(file);
    } else if (lowerName === 'param.sfo') {
      const dirKey = parts.slice(0, Math.max(0, parts.length - 2)).join('/') || parts[0] || '';
      sfoByDir.set(dirKey, file);
    } else if (IMAGE_EXT_REGEX.test(lowerName)) {
      const baseNoExt = rel.replace(IMAGE_EXT_REGEX, '').toLowerCase();
      imageByBasePath.set(baseNoExt, file);

      const parentDir = parts.slice(0, Math.max(0, parts.length - 1)).join('/');
      const grandParentDir = parts.slice(0, Math.max(0, parts.length - 2)).join('/') || parts[0] || '';
      if (GENERIC_COVER_NAMES.has(lowerName) || lowerName.includes('cover')) {
        if (!iconByDir.has(parentDir)) iconByDir.set(parentDir, file);
        if (parts[parts.length - 2]?.toLowerCase() === 'sce_sys' && !iconByDir.has(grandParentDir)) {
          iconByDir.set(grandParentDir, file);
        }
      }
    }
  }

  const candidates: ParsedScanCandidate[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < pkgFiles.length; i++) {
    const file = pkgFiles[i];
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rel.split('/').filter(Boolean);
    const parentFolder = parts.length >= 2 ? parts[parts.length - 2] : '';

    const pkgHeaderId = await readPkgContentId(file);
    const combinedHint = `${pkgHeaderId} ${rel}`;
    const cusaId = normalizeCusaId(combinedHint);
    const contentType = detectContentType(combinedHint);
    const region = detectRegion(combinedHint);
    const version = detectVersion(combinedHint);
    const firmware = detectFirmware(combinedHint);
    const title = cleanHumanTitle(pkgHeaderId || file.name, parentFolder);

    const dirKey = parts.slice(0, Math.max(0, parts.length - 1)).join('/');
    const baseNoExt = rel.replace(/\.(pkg|fpkg|iso)$/i, '').toLowerCase();
    const iconFile = imageByBasePath.get(baseNoExt) || iconByDir.get(dirKey);
    const localCoverDataUrl = iconFile ? await readLocalCoverAsDataUrl(iconFile) : undefined;

    seenKeys.add(rel);
    candidates.push({
      tempId: `scan_${Date.now()}_${i}`,
      title,
      cusaId,
      contentType,
      region,
      version,
      firmware,
      fileName: file.name,
      filePath: rel.startsWith('/') ? rel : `/${rel}`,
      fileSizeBytes: file.size,
      localCoverDataUrl,
      selected: true,
    });
  }

  // Also check extracted PS4 game folders that contain param.sfo without .pkg
  for (const [dirKey, sfoFile] of sfoByDir.entries()) {
    const hasPkgInSameDir = candidates.some((c) => c.filePath.includes(`/${dirKey}/`));
    if (hasPkgInSameDir) continue;

    try {
      const buf = await sfoFile.arrayBuffer();
      const sfo = parseParamSfo(buf);
      if (sfo?.title || sfo?.titleId) {
        const iconFile = iconByDir.get(dirKey);
        const localCoverDataUrl = iconFile ? await readLocalCoverAsDataUrl(iconFile) : undefined;
        candidates.push({
          tempId: `sfo_${Date.now()}_${candidates.length}`,
          title: sfo.title || dirKey || 'PS4 Ordner',
          cusaId: normalizeCusaId(sfo.titleId || ''),
          contentType: 'Spiel',
          region: 'EUR',
          version: sfo.appVer ? `v${sfo.appVer}` : 'v01.00',
          firmware: sfo.version || '',
          fileName: 'param.sfo',
          filePath: `/${dirKey}`,
          fileSizeBytes: 0,
          localCoverDataUrl,
          selected: true,
        });
      }
    } catch {
      // Skip malformed SFO
    }
  }

  return {
    driveLabel: detectedRootLabel,
    candidates,
  };
}

export function parseTextListing(text: string): ParsedScanCandidate[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ParsedScanCandidate[] = [];

  lines.forEach((line, idx) => {
    const cleanLine = line.replace(/^["']|["']$/g, '').trim();
    if (!cleanLine || cleanLine.startsWith('#')) return;

    // Try extracting optional size e.g. "45.2 GB" or "38000 MB"
    let fileSizeBytes = 0;
    const sizeMatch = cleanLine.match(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)\b/i);
    if (sizeMatch) {
      const val = parseFloat(sizeMatch[1].replace(',', '.'));
      const unit = sizeMatch[2].toUpperCase();
      if (unit === 'TB') fileSizeBytes = Math.round(val * 1024 ** 4);
      else if (unit === 'GB') fileSizeBytes = Math.round(val * 1024 ** 3);
      else fileSizeBytes = Math.round(val * 1024 ** 2);
    }

    const lineWithoutSize = cleanLine.replace(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)\b/gi, '').trim();
    const fileName = lineWithoutSize.split(/[\\/]/).pop() || lineWithoutSize;
    const cusaId = normalizeCusaId(lineWithoutSize);

    results.push({
      tempId: `txt_${Date.now()}_${idx}`,
      title: cleanHumanTitle(fileName, ''),
      cusaId,
      contentType: detectContentType(lineWithoutSize),
      region: detectRegion(lineWithoutSize),
      version: detectVersion(lineWithoutSize),
      firmware: detectFirmware(lineWithoutSize),
      fileName,
      filePath: lineWithoutSize.startsWith('/') ? lineWithoutSize : `/${lineWithoutSize}`,
      fileSizeBytes,
      selected: true,
    });
  });

  return results;
}
