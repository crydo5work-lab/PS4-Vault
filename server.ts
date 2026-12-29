import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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
  sourceUrl: string;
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

async function fetchWikipediaCover(queryTitle: string): Promise<{ imageUrl: string; pageUrl: string } | null> {
  const cleanTitle = queryTitle
    .replace(/\b(PS4|PKG|EUR|USA|JPN|GOTY|Update|DLC|Backport|FakePKG|FPKG)\b/gi, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanTitle) return null;

  const endpoints = [
    { lang: 'en', suffix: ' (video game)' },
    { lang: 'en', suffix: '' },
    { lang: 'de', suffix: ' (Computerspiel)' },
    { lang: 'de', suffix: '' },
  ];

  for (const ep of endpoints) {
    try {
      const searchUrl = new URL(`https://${ep.lang}.wikipedia.org/w/api.php`);
      searchUrl.searchParams.set('action', 'query');
      searchUrl.searchParams.set('generator', 'search');
      searchUrl.searchParams.set('gsrsearch', `${cleanTitle}${ep.suffix}`);
      searchUrl.searchParams.set('gsrlimit', '3');
      searchUrl.searchParams.set('prop', 'pageimages|info');
      searchUrl.searchParams.set('piprop', 'original|thumbnail');
      searchUrl.searchParams.set('pithumbsize', '700');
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
              original?: { source?: string; width?: number; height?: number };
              thumbnail?: { source?: string; width?: number; height?: number };
            }
          >;
        };
      };

      const pages = Object.values(data.query?.pages ?? {}).sort(
        (a, b) => (a.index ?? 99) - (b.index ?? 99)
      );

      for (const page of pages) {
        const imgUrl = page.thumbnail?.source || page.original?.source || '';
        const lowerTitle = (page.title || '').toLowerCase();
        const lowerUrl = imgUrl.toLowerCase();
        if (!imgUrl) continue;
        if (lowerUrl.endsWith('.svg') || lowerUrl.endsWith('.svg.png')) continue;
        if (lowerTitle.includes('list of') || lowerTitle.includes('disambiguation')) continue;

        return {
          imageUrl: imgUrl,
          pageUrl: page.fullurl || '',
        };
      }
    } catch {
      // Try next Wikipedia language/query variant
    }
  }

  return null;
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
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

const app = express();
app.use(express.json({ limit: '256kb' }));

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

    const contentType = upstream.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) {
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

    res.setHeader('Content-Type', contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(arrayBuffer));
  } catch {
    res.status(502).send('Zeitüberschreitung oder Verbindungsfehler beim Laden des Covers.');
  }
});

app.post('/api/ps4/enrich', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { title?: unknown; fileName?: unknown; cusaId?: unknown };
  const titleInput = clampString(body.title, 160);
  const fileNameInput = clampString(body.fileName, 300);
  const cusaInput = clampString(body.cusaId, 20).toUpperCase().replace(/[^A-Z0-9-]/g, '');

  if (!titleInput && !fileNameInput && !cusaInput) {
    res.status(400).json({ error: 'Bitte gib mindestens einen Spieltitel, Dateinamen oder eine CUSA-ID an.' });
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY ist nicht konfiguriert. Bitte prüfe die Secrets-Einstellungen.',
    });
    return;
  }

  try {
    const prompt = [
      'Identifiziere dieses PlayStation-4-Spiel anhand der folgenden Festplatten-Informationen und recherchiere die korrekten offiziellen Spieldaten auf Deutsch.',
      `Titel-Hinweis: ${titleInput || 'unbekannt'}`,
      `Dateiname: ${fileNameInput || 'unbekannt'}`,
      `CUSA/Title-ID: ${cusaInput || 'unbekannt'}`,
      '',
      'Antworte ausschließlich mit einem validen JSON-Objekt (ohne weiteren Fließtext) mit exakt diesen Feldern:',
      '{',
      '  "title": "Offizieller Spieltitel",',
      '  "cusaId": "CUSA-XXXXX (oder leer falls unbekannt)",',
      '  "genre": "Kurzes deutsches Genre z.B. Action-RPG, Action-Adventure, Shooter, Rennspiel",',
      '  "releaseYear": "YYYY",',
      '  "developer": "Entwicklerstudio",',
      '  "publisher": "Publisher",',
      '  "description": "Hochwertige, natürliche deutsche Spielbeschreibung in 2 bis 3 Sätzen (max. 700 Zeichen).",',
      '  "backCoverNote": "Kurzer prägnanter deutscher Rückseiten-Satz für die Spielehülle (max. 140 Zeichen).",',
      '  "uskRating": "z.B. USK 16 oder USK 18",',
      '  "ratingScore": 85,',
      '  "region": "EUR, USA, JPN oder INT",',
      '  "accentColor": "#2e6fd9",',
      '  "searchCoverQuery": "Exakter englischer Haupttitel des Spiels für Cover-Suche"',
      '}',
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      tools: [{ type: 'google_search' }],
      store: false,
    });

    const outputText = interaction.output_text ?? '';
    const parsed = extractJsonObject(outputText);

    const sources: Array<{ url: string; title?: string }> = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                sources.push({ url: ann.url, title: ann.title });
              }
            }
          }
        }
      }
    }

    if (!parsed) {
      res.status(502).json({ error: 'Konnte keine strukturierten Spieldaten extrahieren.' });
      return;
    }

    const resolvedTitle = clampString(parsed.title, 160, titleInput || 'Unbekanntes PS4-Spiel');
    const searchQuery = clampString(parsed.searchCoverQuery, 140, resolvedTitle);
    const wikiCover = await fetchWikipediaCover(searchQuery);

    const rawCoverUrl = wikiCover?.imageUrl || '';
    const proxiedCoverUrl = rawCoverUrl
      ? `/api/ps4/cover-proxy?url=${encodeURIComponent(rawCoverUrl)}`
      : '';

    const normalizedCusa = clampString(parsed.cusaId, 20, cusaInput)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');

    const rawScore = Number(parsed.ratingScore);
    const ratingScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 0;

    const payload: EnrichedMetadata = {
      title: resolvedTitle,
      cusaId: normalizedCusa,
      genre: clampString(parsed.genre, 60, 'Action'),
      releaseYear: clampString(parsed.releaseYear, 10, ''),
      developer: clampString(parsed.developer, 100, ''),
      publisher: clampString(parsed.publisher, 100, ''),
      description: clampString(parsed.description, 2000, ''),
      backCoverNote: clampString(parsed.backCoverNote, 500, ''),
      uskRating: clampString(parsed.uskRating, 20, 'USK ?'),
      ratingScore,
      region: clampString(parsed.region, 20, 'EUR'),
      accentColor: sanitizeHexColor(parsed.accentColor),
      searchCoverQuery: searchQuery,
      coverUrl: proxiedCoverUrl,
      rawCoverUrl,
      sourceUrl: clampString(wikiCover?.pageUrl || sources[0]?.url || '', 1000),
    };

    res.json({ metadata: payload, sources });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')) {
      res.status(403).json({
        error: 'Zugriff auf den Metadaten-Dienst fehlgeschlagen. Bitte prüfe den GEMINI_API_KEY in den Secrets-Einstellungen.',
      });
      return;
    }
    if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
      res.status(429).json({
        error: 'Anfragelimit erreicht. Bitte warte kurz oder prüfe das API-Kontingent.',
      });
      return;
    }
    res.status(502).json({
      error: `Fehler beim Abrufen der Spieldaten: ${message}`,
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
