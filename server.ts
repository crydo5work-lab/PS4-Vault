import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

interface EnrichedMetadata {
  title: string;
  cusaId: string;
  genre: string;
  releaseYear: string;
  developer: string;
  publisher: string;
  description: string;
  backCoverNote: string;
  uskRating: string;
  ratingScore: number;
  region: string;
  accentColor: string;
  searchCoverQuery: string;
  coverUrl: string;
  rawCoverUrl: string;
  backCoverUrl: string;
  rawBackCoverUrl: string;
  galleryCoverUrls: string[];
  sourceUrl: string;
  notice?: string;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80:')) return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIp(normalized.slice(7));
    }
    return false;
  }
  return true;
}

async function isSafePublicHttpsUrl(rawUrl: string): Promise<URL | null> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    if (net.isIP(host)) {
      if (isPrivateIp(host)) return null;
      return parsed;
    }
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateIp(rec.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface WikiGameMeta {
  title: string;
  description: string;
  imageUrl: string;
  pageUrl: string;
  releaseYear: string;
  developer: string;
  publisher: string;
  genre: string;
}

function cleanGameSearchTitle(queryTitle: string): string {
  return queryTitle
    .replace(/\b(PS4|PS5|PlayStation\s*4|PKG|EUR|USA|JPN|GOTY|Edition|Standard|Day One|Update|DLC|Backport|FakePKG|FPKG|USK\s*\d+|PEGI\s*\d+|Steelbook|Hits|Remastered)\b/gi, '')
    .replace(/[\[\]()]/g, ' ')
    .replace(/[_–—|:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstSentences(text: string, maxChars = 750): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  const slice = cleaned.slice(0, maxChars);
  const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastPeriod > 120) return slice.slice(0, lastPeriod + 1).trim();
  return `${slice.trim()}…`;
}

function extractYearFromText(text: string): string {
  const m = text.match(/\b(201[3-9]|202[0-6])\b/);
  return m ? m[1] : '';
}

function guessGenreFromText(text: string): string {
  const t = text.toLowerCase();
  if (t.includes('action-rollenspiel') || t.includes('action-rpg') || t.includes('action role-playing')) return 'Action-RPG';
  if (t.includes('rollenspiel') || t.includes('rpg') || t.includes('role-playing')) return 'Rollenspiel';
  if (t.includes('action-adventure')) return 'Action-Adventure';
  if (t.includes('ego-shooter') || t.includes('first-person shooter')) return 'Ego-Shooter';
  if (t.includes('third-person-shooter') || t.includes('third-person shooter') || t.includes('shooter')) return 'Shooter';
  if (t.includes('rennspiel') || t.includes('racing') || t.includes('motorsport')) return 'Rennspiel';
  if (t.includes('survival-horror') || t.includes('horror')) return 'Survival-Horror';
  if (t.includes('jump ’n’ run') || t.includes("jump'n'run") || t.includes('platformer')) return 'Plattformer';
  if (t.includes('beat ’em up') || t.includes('fighting') || t.includes('kampfspiel')) return 'Kampfspiel';
  if (t.includes('open-world') || t.includes('open world')) return 'Open-World';
  if (t.includes('sport') || t.includes('fußball') || t.includes('football') || t.includes('basketball')) return 'Sport';
  if (t.includes('strategie') || t.includes('strategy')) return 'Strategie';
  if (t.includes('simulation') || t.includes('simulator')) return 'Simulation';
  if (t.includes('adventure')) return 'Adventure';
  if (t.includes('action')) return 'Action';
  return '';
}

async function fetchWikipediaMetadata(queryTitle: string): Promise<WikiGameMeta | null> {
  const cleanTitle = cleanGameSearchTitle(queryTitle);
  if (!cleanTitle) return null;

  const endpoints = [
    { lang: 'de', suffix: ' (Computerspiel)' },
    { lang: 'de', suffix: '' },
    { lang: 'en', suffix: ' (video game)' },
    { lang: 'en', suffix: '' },
  ];

  let bestTextMeta: WikiGameMeta | null = null;
  let bestImageUrl = '';

  for (const ep of endpoints) {
    try {
      const searchUrl = new URL(`https://${ep.lang}.wikipedia.org/w/api.php`);
      searchUrl.searchParams.set('action', 'query');
      searchUrl.searchParams.set('generator', 'search');
      searchUrl.searchParams.set('gsrsearch', `${cleanTitle}${ep.suffix}`);
      searchUrl.searchParams.set('gsrlimit', '3');
      searchUrl.searchParams.set('prop', 'pageimages|extracts|info');
      searchUrl.searchParams.set('piprop', 'original|thumbnail');
      searchUrl.searchParams.set('pithumbsize', '900');
      searchUrl.searchParams.set('exintro', '1');
      searchUrl.searchParams.set('explaintext', '1');
      searchUrl.searchParams.set('exsentences', '4');
      searchUrl.searchParams.set('inprop', 'url');
      searchUrl.searchParams.set('format', 'json');

      const resp = await fetch(searchUrl.toString(), {
        headers: { 'User-Agent': 'PS4VaultApp/1.0 (game-library-organizer)' },
        signal: AbortSignal.timeout(5500),
      });
      if (!resp.ok) continue;

      const data = (await resp.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              index?: number;
              title?: string;
              fullurl?: string;
              extract?: string;
              original?: { source?: string };
              thumbnail?: { source?: string };
            }
          >;
        };
      };

      const pages = Object.values(data.query?.pages ?? {}).sort(
        (a, b) => (a.index ?? 99) - (b.index ?? 99)
      );

      for (const page of pages) {
        const lowerTitle = (page.title || '').toLowerCase();
        if (lowerTitle.includes('list of') || lowerTitle.includes('liste der') || lowerTitle.includes('disambiguation') || lowerTitle.includes('begriffsklärung')) {
          continue;
        }
        const imgUrl = page.thumbnail?.source || page.original?.source || '';
        const lowerUrl = imgUrl.toLowerCase();
        const usableImg = imgUrl && !lowerUrl.endsWith('.svg') && !lowerUrl.endsWith('.svg.png') ? imgUrl : '';
        if (usableImg && !bestImageUrl) {
          bestImageUrl = usableImg;
        }

        const extract = (page.extract || '').trim();
        if (!bestTextMeta && extract.length > 40) {
          const cleanPageTitle = (page.title || cleanTitle).replace(/\s*\((?:Computerspiel|video game|Spiel)\)$/i, '').trim();
          const devMatch = extract.match(/(?:entwickelt(?:e|en)?|developed)\s+(?:von|by)\s+([A-ZÄÖÜ][^,.;()]{2,50})/i);
          const pubMatch = extract.match(/(?:veröffentlicht|herausgegeben|published)\s+(?:von|durch|by)\s+([A-ZÄÖÜ][^,.;()]{2,50})/i);
          bestTextMeta = {
            title: cleanPageTitle,
            description: extractFirstSentences(extract, 780),
            imageUrl: usableImg || bestImageUrl,
            pageUrl: page.fullurl || '',
            releaseYear: extractYearFromText(extract),
            developer: devMatch ? devMatch[1].trim() : '',
            publisher: pubMatch ? pubMatch[1].trim() : '',
            genre: guessGenreFromText(extract),
          };
        }

        if (bestTextMeta && bestImageUrl) {
          return { ...bestTextMeta, imageUrl: bestTextMeta.imageUrl || bestImageUrl };
        }
      }
    } catch {
      // Try next Wikipedia variant
    }
  }

  if (bestTextMeta) {
    return { ...bestTextMeta, imageUrl: bestTextMeta.imageUrl || bestImageUrl };
  }
  if (bestImageUrl) {
    return {
      title: '',
      description: '',
      imageUrl: bestImageUrl,
      pageUrl: '',
      releaseYear: '',
      developer: '',
      publisher: '',
      genre: '',
    };
  }
  return null;
}

interface SteamGameMeta {
  title: string;
  description: string;
  genre: string;
  releaseYear: string;
  developer: string;
  publisher: string;
  ratingScore: number;
  headerImage: string;
  screenshots: string[];
  sourceUrl: string;
}

async function fetchSteamMetadata(queryTitle: string): Promise<SteamGameMeta | null> {
  const cleanTitle = cleanGameSearchTitle(queryTitle);
  if (!cleanTitle || cleanTitle.length < 2) return null;

  try {
    const searchUrl = new URL('https://store.steampowered.com/api/storesearch/');
    searchUrl.searchParams.set('term', cleanTitle);
    searchUrl.searchParams.set('l', 'german');
    searchUrl.searchParams.set('cc', 'DE');

    const resp = await fetch(searchUrl.toString(), {
      headers: { 'User-Agent': 'PS4VaultApp/1.0 (game-library-organizer)' },
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return null;

    const searchData = (await resp.json()) as {
      items?: Array<{ id?: number; name?: string; type?: string }>;
    };
    const normQuery = cleanTitle.toLowerCase();
    const first =
      searchData.items?.find((it) => it.id && (it.name || '').toLowerCase().includes(normQuery)) ||
      searchData.items?.find((it) => it.id);
    if (!first?.id) return null;

    const detailUrl = `https://store.steampowered.com/api/appdetails?appids=${first.id}&l=german&cc=DE`;
    const dResp = await fetch(detailUrl, {
      headers: { 'User-Agent': 'PS4VaultApp/1.0 (game-library-organizer)' },
      signal: AbortSignal.timeout(4500),
    });
    if (!dResp.ok) return null;

    const dJson = (await dResp.json()) as Record<
      string,
      {
        success?: boolean;
        data?: {
          name?: string;
          short_description?: string;
          genres?: Array<{ description?: string }>;
          developers?: string[];
          publishers?: string[];
          release_date?: { date?: string };
          metacritic?: { score?: number };
          header_image?: string;
          screenshots?: Array<{ path_full?: string }>;
        };
      }
    >;
    const appData = dJson[String(first.id)]?.data;
    if (!appData?.name) return null;

    return {
      title: appData.name,
      description: decodeHtmlEntities((appData.short_description || '').replace(/<[^>]+>/g, '')).slice(0, 900),
      genre: (appData.genres ?? [])
        .map((g) => g.description)
        .filter(Boolean)
        .slice(0, 2)
        .join(' / '),
      releaseYear: extractYearFromText(appData.release_date?.date || ''),
      developer: (appData.developers ?? []).slice(0, 2).join(', '),
      publisher: (appData.publishers ?? []).slice(0, 2).join(', '),
      ratingScore: Math.max(0, Math.min(100, Math.round(Number(appData.metacritic?.score || 0)))),
      headerImage: appData.header_image || '',
      screenshots: (appData.screenshots ?? [])
        .map((s) => s.path_full || '')
        .filter((u) => /^https:\/\//i.test(u))
        .slice(0, 3),
      sourceUrl: `https://store.steampowered.com/app/${first.id}/`,
    };
  } catch {
    return null;
  }
}

function sanitizeHexColor(input: unknown): string {
  if (typeof input === 'string' && /^#[0-9a-fA-F]{6}$/.test(input.trim())) {
    return input.trim();
  }
  return '#1f6feb';
}

function clampString(input: unknown, maxLen: number, fallback = ''): string {
  if (typeof input !== 'string') return fallback;
  return input.trim().slice(0, maxLen);
}

function normalizeCusaCode(raw: string): { display: string; compact: string } {
  const match = raw.toUpperCase().match(/\b([A-Z]{4})[-_ ]?(\d{5})\b/);
  if (!match) {
    const cleaned = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    return { display: cleaned, compact: cleaned.replace(/-/g, '') };
  }
  return {
    display: `${match[1]}-${match[2]}`,
    compact: `${match[1]}${match[2]}`,
  };
}

function isAllowedAmazonHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'amzn.to' || host === 'amzn.eu' || host === 'a.co') return true;
  return /(?:^|\.)amazon\.(?:de|com|co\.uk|fr|es|it|nl|at|ch|com\.be|se|pl|ca|co\.jp)$/i.test(host);
}

function extractAsinAndHintFromAmazonUrl(rawUrl: string): { asin: string; titleHint: string } {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const asinMatch = parsed.pathname.match(/\/(?:dp|gp\/product|product)\/([A-Z0-9]{10})/i);
    const asin = asinMatch ? asinMatch[1].toUpperCase() : '';
    let titleHint = '';
    for (const seg of segments) {
      if (/^(dp|gp|product|ref=.*|exec|obidos)$/i.test(seg)) break;
      if (seg.length >= 4 && seg !== asin) {
        titleHint = decodeURIComponent(seg)
          .replace(/[-_]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140);
        break;
      }
    }
    return { asin, titleHint };
  } catch {
    return { asin: '', titleHint: '' };
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n) || 32))
    .replace(/\s+/g, ' ')
    .trim();
}

function upgradeAmazonImageUrl(url: string): string {
  const clean = url.replace(/\\\//g, '/').trim();
  if (!/^https:\/\/(?:m\.media-amazon\.com|images-[a-z-]+\.ssl-images-amazon\.com)\/images\/I\//i.test(clean)) {
    return '';
  }
  // Remove sizing modifiers to get crisp original/high-res box art
  return clean.replace(/\._[A-Z0-9_,]+_\.(jpe?g|png|webp)$/i, '._SL1000_.$1');
}

interface AmazonScrapedData {
  resolvedUrl: string;
  asin: string;
  title: string;
  description: string;
  imageUrls: string[];
  cusaHint: string;
  uskHint: string;
  releaseYear: string;
  developer: string;
  publisher: string;
  genre: string;
  blocked: boolean;
}

function parseTableValue(html: string, labelPattern: RegExp): string {
  const rowMatches = html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const row of rowMatches) {
    const thMatch = row[1].match(/<th[^>]*>([\s\S]*?)<\/th>/i);
    const tdMatch = row[1].match(/<td[^>]*>([\s\S]*?)<\/td>/i);
    if (!thMatch || !tdMatch) continue;
    const key = decodeHtmlEntities(thMatch[1].replace(/<[^>]+>/g, ''));
    if (labelPattern.test(key)) {
      const val = decodeHtmlEntities(tdMatch[1].replace(/<[^>]+>/g, '').replace(/[\u200E\u200F\u202A-\u202E]/g, ''));
      if (val) return val.slice(0, 100);
    }
  }
  const bulletMatches = html.matchAll(/<span[^>]*class="a-text-bold"[^>]*>([\s\S]*?)<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/gi);
  for (const b of bulletMatches) {
    const key = decodeHtmlEntities(b[1].replace(/<[^>]+>/g, ''));
    if (labelPattern.test(key)) {
      const val = decodeHtmlEntities(b[2].replace(/<[^>]+>/g, '').replace(/[\u200E\u200F\u202A-\u202E]/g, ''));
      if (val) return val.slice(0, 100);
    }
  }
  return '';
}

function parseAmazonHtml(html: string, finalUrl: string): AmazonScrapedData {
  const { asin, titleHint } = extractAsinAndHintFromAmazonUrl(finalUrl);
  const blocked =
    !html ||
    /api-services-support@amazon\.com|validateCaptcha|Type the characters you see in this image|Gib die Zeichen ein, die du in diesem Bild siehst/i.test(
      html
    );

  if (blocked) {
    return {
      resolvedUrl: finalUrl,
      asin,
      title: titleHint,
      description: '',
      imageUrls: [],
      cusaHint: '',
      uskHint: '',
      releaseYear: '',
      developer: '',
      publisher: '',
      genre: '',
      blocked: true,
    };
  }

  let title = '';
  const productTitleMatch = html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/i);
  if (productTitleMatch) {
    title = decodeHtmlEntities(productTitleMatch[1].replace(/<[^>]+>/g, ''));
  }
  if (!title) {
    const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    if (ogTitleMatch) {
      title = decodeHtmlEntities(ogTitleMatch[1]).replace(/\s*:\s*Amazon\.[a-z.]+.*$/i, '');
    }
  }
  if (!title) title = titleHint;

  const imageSet = new Set<string>();
  const addImg = (raw: string) => {
    const upgraded = upgradeAmazonImageUrl(raw);
    if (upgraded) imageSet.add(upgraded);
  };
  for (const m of html.matchAll(/"hiRes"\s*:\s*"(https:[^"]+\.(?:jpe?g|png|webp))"/gi)) addImg(m[1]);
  for (const m of html.matchAll(/"large"\s*:\s*"(https:[^"]+\.(?:jpe?g|png|webp))"/gi)) addImg(m[1]);
  for (const m of html.matchAll(/data-old-hires="(https:[^"]+\.(?:jpe?g|png|webp))"/gi)) addImg(m[1]);
  if (imageSet.size === 0) {
    const ogImgMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    if (ogImgMatch) addImg(ogImgMatch[1]);
  }
  if (imageSet.size < 2) {
    for (const m of html.matchAll(/(https:\/\/(?:m\.media-amazon\.com|images-[a-z-]+\.ssl-images-amazon\.com)\/images\/I\/[A-Za-z0-9+._-]+\.(?:jpe?g|png|webp))/gi)) {
      if (!/sprite|icon|pixel|play-button|badge/i.test(m[1])) {
        addImg(m[1]);
      }
      if (imageSet.size >= 8) break;
    }
  }

  const descParts: string[] = [];
  const bulletBlock = html.match(/id="feature-bullets"[\s\S]*?<ul[^>]*>([\s\S]*?)<\/ul>/i);
  if (bulletBlock) {
    for (const it of bulletBlock[1].matchAll(/<span[^>]*class="a-list-item"[^>]*>([\s\S]*?)<\/span>/gi)) {
      const txt = decodeHtmlEntities(it[1].replace(/<[^>]+>/g, ''));
      if (txt.length > 15 && descParts.length < 5) descParts.push(txt);
    }
  }
  const prodDesc = html.match(/id="productDescription"[^>]*>([\s\S]*?)<\/div>/i);
  if (prodDesc && descParts.join(' ').length < 180) {
    const clean = decodeHtmlEntities(prodDesc[1].replace(/<[^>]+>/g, ''));
    if (clean.length > 25) descParts.push(clean);
  }
  if (descParts.length === 0) {
    const ogDescMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    if (ogDescMatch) descParts.push(decodeHtmlEntities(ogDescMatch[1]));
  }

  const cusaMatch = html.match(/\b(CUSA[-_ ]?\d{5})\b/i);
  const uskMatch = html.match(/\bUSK\s*(?:ab\s*)?(0|6|12|16|18)\b/i);
  const publisher = parseTableValue(html, /Hersteller|Publisher|Marke|Brand/i);
  const developer = parseTableValue(html, /Entwickler|Developer/i);
  const releaseStr = parseTableValue(html, /Erscheinungstermin|Release|Veröffentlichung|Date First Available|Im Angebot von Amazon/i);
  const genreRaw = parseTableValue(html, /Genre|Kategorie/i);

  return {
    resolvedUrl: finalUrl,
    asin,
    title: title.slice(0, 160),
    description: descParts.join(' ').slice(0, 1800),
    imageUrls: Array.from(imageSet).slice(0, 8),
    cusaHint: cusaMatch ? normalizeCusaCode(cusaMatch[1]).display : '',
    uskHint: uskMatch ? `USK ${uskMatch[1]}` : '',
    releaseYear: extractYearFromText(releaseStr || title),
    developer,
    publisher,
    genre: genreRaw || guessGenreFromText(`${title} ${descParts.join(' ')}`),
    blocked: false,
  };
}

async function fetchAmazonProductSafely(rawUrl: string): Promise<AmazonScrapedData | null> {
  let currentUrl = rawUrl.trim();
  if (!currentUrl || currentUrl.length > 1000) return null;

  try {
    let finalHtml = '';
    let finalUrl = currentUrl;

    for (let hop = 0; hop < 4; hop++) {
      const safeUrl = await isSafePublicHttpsUrl(currentUrl);
      if (!safeUrl || !isAllowedAmazonHostname(safeUrl.hostname)) {
        return null;
      }

      const resp = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) break;
        currentUrl = new URL(location, safeUrl.toString()).toString();
        continue;
      }

      if (!resp.ok) return parseAmazonHtml('', safeUrl.toString());
      finalUrl = safeUrl.toString();
      finalHtml = await resp.text();
      break;
    }

    return parseAmazonHtml(finalHtml, finalUrl);
  } catch {
    return parseAmazonHtml('', currentUrl);
  }
}

async function verifyPublicImageUrl(rawUrl: string): Promise<boolean> {
  if (!rawUrl || rawUrl.length > 1000) return false;
  const safe = await isSafePublicHttpsUrl(rawUrl);
  if (!safe) return false;
  try {
    const resp = await fetch(safe.toString(), {
      method: 'HEAD',
      headers: { 'User-Agent': 'PS4VaultApp/1.0 (cover-check)' },
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return false;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    return ct.startsWith('image/') || (/\.(jpe?g|png|webp|avif)$/i.test(safe.pathname) && ct.startsWith('application/octet-stream'));
  } catch {
    return false;
  }
}

interface GameTdbResult {
  title: string;
  description: string;
  developer: string;
  publisher: string;
  genre: string;
  releaseYear: string;
  region: string;
  rating: string;
  front: string;
  back: string;
  pageUrl: string;
}

async function fetchGameTdbDetailsAndCovers(cusaCompact: string): Promise<GameTdbResult> {
  const empty: GameTdbResult = {
    title: '',
    description: '',
    developer: '',
    publisher: '',
    genre: '',
    releaseYear: '',
    region: '',
    rating: '',
    front: '',
    back: '',
    pageUrl: '',
  };
  const clean = cusaCompact.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^(CUSA|PCSA|CPSA)\d{5}$/.test(clean)) return empty;

  const pageUrl = `https://www.gametdb.com/PS4/${clean}`;
  const regions = ['DE', 'EN', 'US', 'FR', 'ES', 'IT'];

  const htmlPromise = fetch(pageUrl, {
    headers: { 'User-Agent': 'PS4VaultApp/1.0 (game-library-organizer)' },
    signal: AbortSignal.timeout(5500),
  })
    .then(async (r) => (r.ok ? await r.text() : ''))
    .catch(() => '');

  const frontCandidates: string[] = [];
  const backCandidates: string[] = [];
  for (const r of regions) {
    frontCandidates.push(`https://art.gametdb.com/ps4/coverHQ/${r}/${clean}.jpg`);
    frontCandidates.push(`https://art.gametdb.com/ps4/coverM/${r}/${clean}.jpg`);
    frontCandidates.push(`https://art.gametdb.com/ps4/cover/${r}/${clean}.jpg`);
    backCandidates.push(`https://art.gametdb.com/ps4/coverfull/${r}/${clean}.jpg`);
  }

  const coverCheckPromise = (async () => {
    let front = '';
    for (const url of frontCandidates.slice(0, 6)) {
      if (await verifyPublicImageUrl(url)) {
        front = url;
        break;
      }
    }
    if (!front) {
      for (const url of frontCandidates.slice(6)) {
        if (await verifyPublicImageUrl(url)) {
          front = url;
          break;
        }
      }
    }
    let back = '';
    for (const url of backCandidates.slice(0, 4)) {
      if (await verifyPublicImageUrl(url)) {
        back = url;
        break;
      }
    }
    return { front, back };
  })();

  const [html, covers] = await Promise.all([htmlPromise, coverCheckPromise]);
  if (!html) return { ...empty, ...covers };

  const getRow = (label: string) => {
    const re = new RegExp(`<td[^>]*>\\s*${label}\\s*<\\/td>\\s*<td[^>]*>([\\s\\S]*?)<\\/td>`, 'i');
    const m = html.match(re);
    return m ? decodeHtmlEntities(m[1].replace(/<[^>]+>/g, '')) : '';
  };

  const title = getRow('title \\(DE\\)') || getRow('title \\(EN\\)') || getRow('title') || (() => {
    const h = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    return h ? decodeHtmlEntities(h[1].replace(/<[^>]+>/g, '')).replace(/^PS4\s*:\s*/i, '').replace(new RegExp(`\\s*\\(?${clean}\\)?\\s*$`, 'i'), '').trim() : '';
  })();

  const description = getRow('synopsis \\(DE\\)') || getRow('synopsis \\(EN\\)') || getRow('synopsis');
  const developer = getRow('developer');
  const publisher = getRow('publisher');
  const genre = getRow('genre');
  const releaseStr = getRow('release date');
  const regionRaw = getRow('region');
  const ratingRaw = getRow('rating');
  const uskMatch = ratingRaw.match(/\b(USK|PEGI)\s*(\d+)\b/i);

  return {
    title: title.slice(0, 160),
    description: description.slice(0, 1800),
    developer: developer.slice(0, 100),
    publisher: publisher.slice(0, 100),
    genre: genre.split(',')[0]?.trim().slice(0, 60) || '',
    releaseYear: extractYearFromText(releaseStr),
    region: regionRaw.includes('EUR') || regionRaw.includes('PAL') ? 'EUR' : regionRaw.includes('USA') || regionRaw.includes('NTSC-U') ? 'USA' : regionRaw.includes('JPN') || regionRaw.includes('NTSC-J') ? 'JPN' : '',
    rating: uskMatch ? `${uskMatch[1].toUpperCase()} ${uskMatch[2]}` : ratingRaw.slice(0, 20),
    front: covers.front,
    back: covers.back,
    pageUrl,
  };
}

const app = express();
app.use(express.json({ limit: '4mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/ps4/cover-proxy', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl || rawUrl.length > 1000) {
    res.status(400).send('Ungültige Cover-URL.');
    return;
  }

  const safeUrl = await isSafePublicHttpsUrl(rawUrl);
  if (!safeUrl) {
    res.status(403).send('URL wird aus Sicherheitsgründen blockiert.');
    return;
  }

  try {
    const upstream = await fetch(safeUrl.toString(), {
      headers: {
        'User-Agent': 'PS4VaultApp/1.0 (game-cover-proxy)',
        Accept: 'image/webp,image/avif,image/jpeg,image/png,image/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });

    if (!upstream.ok) {
      res.status(502).send('Cover konnte nicht geladen werden.');
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const looksLikeImagePath = /\.(jpe?g|png|webp|avif|gif)$/i.test(safeUrl.pathname);
    const isImageContent =
      contentType.startsWith('image/') ||
      (looksLikeImagePath && contentType.startsWith('application/octet-stream'));

    if (!isImageContent) {
      res.status(415).send('Die Quelle liefert kein gültiges Bildformat.');
      return;
    }

    const contentLength = Number(upstream.headers.get('content-length') || '0');
    if (contentLength > 6 * 1024 * 1024) {
      res.status(413).send('Bilddatei ist zu groß.');
      return;
    }

    const arrayBuffer = await upstream.arrayBuffer();
    if (arrayBuffer.byteLength > 6 * 1024 * 1024) {
      res.status(413).send('Bilddatei ist zu groß.');
      return;
    }

    const outType = contentType.startsWith('image/')
      ? contentType
      : safeUrl.pathname.toLowerCase().endsWith('.png')
        ? 'image/png'
        : safeUrl.pathname.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';

    res.setHeader('Content-Type', outType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(arrayBuffer));
  } catch {
    res.status(502).send('Zeitüberschreitung oder Verbindungsfehler beim Laden des Covers.');
  }
});

app.post('/api/ps4/enrich', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as {
    title?: unknown;
    fileName?: unknown;
    cusaId?: unknown;
    amazonUrl?: unknown;
    pastedHtml?: unknown;
  };
  let titleInput = clampString(body.title, 200);
  const fileNameInput = clampString(body.fileName, 300);
  let cusaRawInput = clampString(body.cusaId, 40);
  let amazonUrlInput = clampString(body.amazonUrl, 1000);
  const pastedHtml = typeof body.pastedHtml === 'string' ? body.pastedHtml.slice(0, 2_500_000) : '';

  // Auto-detect if user pasted an Amazon URL into title or cusaId
  if (!amazonUrlInput && /^https?:\/\/.*(?:amazon\.|amzn\.to|amzn\.eu|a\.co)/i.test(titleInput)) {
    amazonUrlInput = titleInput;
    titleInput = '';
  }
  if (!amazonUrlInput && /^https?:\/\/.*(?:amazon\.|amzn\.to|amzn\.eu|a\.co)/i.test(cusaRawInput)) {
    amazonUrlInput = cusaRawInput;
    cusaRawInput = '';
  }

  let amazonData: AmazonScrapedData | null = null;
  if (pastedHtml.trim().length > 40) {
    amazonData = parseAmazonHtml(pastedHtml, amazonUrlInput || 'https://www.amazon.de/');
    amazonData.blocked = false;
  } else if (amazonUrlInput) {
    if (!amazonUrlInput.startsWith('https://')) {
      amazonUrlInput = amazonUrlInput.startsWith('http://')
        ? `https://${amazonUrlInput.slice(7)}`
        : `https://${amazonUrlInput}`;
    }
    const checked = await isSafePublicHttpsUrl(amazonUrlInput);
    if (!checked || !isAllowedAmazonHostname(checked.hostname)) {
      res.status(400).json({
        error: 'Bitte gib einen gültigen HTTPS-Amazon-Link ein (z.B. https://www.amazon.de/dp/…).',
      });
      return;
    }
    amazonData = await fetchAmazonProductSafely(checked.toString());
  }

  if (!titleInput && amazonData?.title) {
    titleInput = amazonData.title;
  }
  if (!cusaRawInput && amazonData?.cusaHint) {
    cusaRawInput = amazonData.cusaHint;
  }
  if (!cusaRawInput && /\b(CUSA|PCSA|CPSA)[-_ ]?\d{5}\b/i.test(titleInput)) {
    cusaRawInput = titleInput;
  }
  if (!cusaRawInput && /\b(CUSA|PCSA|CPSA)[-_ ]?\d{5}\b/i.test(fileNameInput)) {
    cusaRawInput = fileNameInput;
  }

  const normalizedCusa = normalizeCusaCode(cusaRawInput);
  const cusaDisplay = normalizedCusa.display;
  const cusaCompact = normalizedCusa.compact;

  if (!titleInput && !fileNameInput && !cusaDisplay && !amazonUrlInput && !pastedHtml.trim()) {
    res.status(400).json({
      error: 'Bitte gib mindestens eine CUSA-ID, einen Amazon-Link oder einen Spieltitel an.',
    });
    return;
  }

  try {
    // Step 1: Fetch GameTDB by CUSA ID (100% free, no API key)
    const gameTdb = cusaCompact
      ? await fetchGameTdbDetailsAndCovers(cusaCompact)
      : {
          title: '',
          description: '',
          developer: '',
          publisher: '',
          genre: '',
          releaseYear: '',
          region: '',
          rating: '',
          front: '',
          back: '',
          pageUrl: '',
        };

    // Determine best search query for Wikipedia DE/EN & Steam DE
    const effectiveTitle = cleanGameSearchTitle(
      amazonData?.title || gameTdb.title || titleInput || fileNameInput
    );

    // Step 2: Query Wikipedia (DE + EN) and Steam Store (DE) in parallel (both 100% free, no key, no rate limit)
    const [wikiMeta, steamMeta] = effectiveTitle
      ? await Promise.all([
          fetchWikipediaMetadata(effectiveTitle),
          fetchSteamMetadata(effectiveTitle),
        ])
      : [null, null];

    const resolvedTitle =
      gameTdb.title ||
      amazonData?.title ||
      steamMeta?.title ||
      wikiMeta?.title ||
      cleanGameSearchTitle(titleInput || fileNameInput) ||
      cusaDisplay ||
      'PS4-Spiel';

    const resolvedDescription = clampString(
      amazonData?.description || gameTdb.description || wikiMeta?.description || steamMeta?.description || '',
      2000
    );

    const backCoverNote = resolvedDescription
      ? extractFirstSentences(resolvedDescription, 140)
      : '';

    const galleryRawUrls: string[] = [];
    const pushUnique = (u: string) => {
      const clean = (u || '').trim();
      if (clean && /^https:\/\//i.test(clean) && !galleryRawUrls.includes(clean)) {
        galleryRawUrls.push(clean);
      }
    };

    for (const u of amazonData?.imageUrls ?? []) pushUnique(u);
    if (gameTdb.front) pushUnique(gameTdb.front);
    if (wikiMeta?.imageUrl) pushUnique(wikiMeta.imageUrl);
    if (steamMeta?.headerImage) pushUnique(steamMeta.headerImage);
    if (gameTdb.back) pushUnique(gameTdb.back);
    for (const u of steamMeta?.screenshots ?? []) pushUnique(u);

    const rawCoverUrl =
      amazonData?.imageUrls[0] ||
      gameTdb.front ||
      wikiMeta?.imageUrl ||
      steamMeta?.headerImage ||
      '';

    let rawBackCoverUrl = '';
    if ((amazonData?.imageUrls.length ?? 0) > 1 && amazonData!.imageUrls[1] !== rawCoverUrl) {
      rawBackCoverUrl = amazonData!.imageUrls[1];
    } else if (gameTdb.back && gameTdb.back !== rawCoverUrl) {
      rawBackCoverUrl = gameTdb.back;
    }

    const proxy = (u: string) => (u ? `/api/ps4/cover-proxy?url=${encodeURIComponent(u)}` : '');

    const sources: Array<{ url: string; title?: string }> = [];
    if (amazonData?.resolvedUrl && !amazonData.blocked) {
      sources.push({ url: amazonData.resolvedUrl, title: 'Amazon Produktseite' });
    }
    if (gameTdb.pageUrl && (gameTdb.title || gameTdb.front)) {
      sources.push({ url: gameTdb.pageUrl, title: 'GameTDB PS4 Datenbank' });
    }
    if (wikiMeta?.pageUrl) {
      sources.push({ url: wikiMeta.pageUrl, title: 'Wikipedia' });
    }
    if (steamMeta?.sourceUrl) {
      sources.push({ url: steamMeta.sourceUrl, title: 'Steam Datenbank (DE)' });
    }

    const notice = amazonData?.blocked
      ? 'Amazon hat den automatischen Seitenabruf blockiert. Es wurden kostenlose Spieledatenbanken (GameTDB, Wikipedia, Steam) genutzt — alternativ kannst du den Amazon-Seitenquelltext direkt einfügen.'
      : !rawCoverUrl && !resolvedDescription
        ? 'Keine öffentlichen Einträge zu dieser Eingabe gefunden. Du kannst Cover vorne/hinten direkt im Cover-Editor hochladen oder den Spieltitel ergänzen.'
        : undefined;

    const payload: EnrichedMetadata = {
      title: clampString(resolvedTitle, 160, 'PS4-Spiel'),
      cusaId: cusaDisplay,
      genre: clampString(
        gameTdb.genre || steamMeta?.genre || amazonData?.genre || wikiMeta?.genre || guessGenreFromText(resolvedDescription) || 'Action',
        60
      ),
      releaseYear: clampString(
        gameTdb.releaseYear || amazonData?.releaseYear || steamMeta?.releaseYear || wikiMeta?.releaseYear || extractYearFromText(resolvedDescription),
        10
      ),
      developer: clampString(
        gameTdb.developer || steamMeta?.developer || amazonData?.developer || wikiMeta?.developer || '',
        100
      ),
      publisher: clampString(
        gameTdb.publisher || steamMeta?.publisher || amazonData?.publisher || wikiMeta?.publisher || '',
        100
      ),
      description: resolvedDescription,
      backCoverNote,
      uskRating: clampString(amazonData?.uskHint || gameTdb.rating || 'USK ?', 20),
      ratingScore: steamMeta?.ratingScore || 0,
      region: clampString(gameTdb.region || 'EUR', 20),
      accentColor: '#0070D1',
      searchCoverQuery: effectiveTitle || resolvedTitle,
      coverUrl: proxy(rawCoverUrl),
      rawCoverUrl,
      backCoverUrl: proxy(rawBackCoverUrl),
      rawBackCoverUrl,
      galleryCoverUrls: galleryRawUrls.slice(0, 8).map(proxy),
      sourceUrl: clampString(sources[0]?.url || amazonUrlInput || '', 1000),
      notice,
    };

    res.json({ metadata: payload, sources });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(502).json({
      error: `Fehler beim direkten Abrufen der Spieldaten: ${message}`,
    });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.use((req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API-Endpunkt nicht gefunden.' });
        return;
      }
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build nicht gefunden.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PS4 Vault Server läuft auf Port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Serverstart fehlgeschlagen:', err);
  process.exit(1);
});
