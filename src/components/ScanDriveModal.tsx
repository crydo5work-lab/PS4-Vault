import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ChangeEvent } from 'react';
import {
  FolderOpen,
  HardDrive,
  ImagePlus,
  Link2,
  Scissors,
  Sparkles,
  Upload,
  X,
  Check,
  FileText,
  Plus,
} from 'lucide-react';
import { ParsedScanCandidate, Ps4Game } from '../types/ps4';
import { readAndResizeCoverFile, resolveRenderableCoverUrl } from '../utils/coverTexture';
import {
  indexCoverDirectoryFiles,
  matchCoversForDraft,
  type ImportDraft,
  type IndexedCoverFile,
} from '../utils/coverFolderMatch';
import { parseImportFile } from '../utils/importExport';
import { formatBytes, normalizeCusaId, parseScannedFiles, parseTextListing } from '../utils/ps4Parser';
import CoverEditorModal from './CoverEditorModal';

interface QuickLookupResult {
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
  coverUrl: string;
  backCoverUrl: string;
  galleryCoverUrls: string[];
  sourceUrl: string;
  notice?: string;
}

interface QuickBatchItem extends QuickLookupResult {
  id: string;
  sizeBytes: number;
  selected: boolean;
  error?: string;
}

type InputMode = 'import' | 'folder' | 'quick' | 'list' | 'manual';

interface ImportBundleItem {
  id: string;
  draft: ImportDraft;
  selected: boolean;
  frontFile?: File;
  backFile?: File;
  frontLabel?: string;
  backLabel?: string;
  frontPreviewUrl: string;
  backPreviewUrl: string;
  customFrontDataUrl?: string;
  customBackDataUrl?: string;
}

interface ScanDriveModalProps {
  isOpen: boolean;
  initialMode?: InputMode;
  onClose: () => void;
  onImportCandidates: (
    candidates: ParsedScanCandidate[],
    driveLabel: string,
    autoEnrich: boolean
  ) => void;
  onQuickAddGame: (game: Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>) => Promise<void>;
  onBatchAddGames: (games: Array<Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>>) => Promise<void>;
}

async function collectFilesFromEntry(entry: FileSystemEntry, prefix = ''): Promise<File[]> {
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => {
          Object.defineProperty(file, 'webkitRelativePath', {
            value: prefix ? `${prefix}/${file.name}` : file.name,
            configurable: true,
          });
          resolve([file]);
        },
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    const dirReader = (entry as FileSystemDirectoryEntry).createReader();
    const allEntries: FileSystemEntry[] = [];
    const readBatch = (): Promise<FileSystemEntry[]> =>
      new Promise((resolve) => {
        dirReader.readEntries(
          (entries) => resolve(entries),
          () => resolve([])
        );
      });

    let batch = await readBatch();
    while (batch.length > 0) {
      allEntries.push(...batch);
      batch = await readBatch();
    }

    const nested = await Promise.all(
      allEntries.map((child) =>
        collectFilesFromEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name)
      )
    );
    return nested.flat();
  }
  return [];
}

export default function ScanDriveModal({
  isOpen,
  initialMode = 'folder',
  onClose,
  onImportCandidates,
  onQuickAddGame,
  onBatchAddGames,
}: ScanDriveModalProps) {
  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const bundleDataInputRef = useRef<HTMLInputElement | null>(null);
  const bundleCoverDirInputRef = useRef<HTMLInputElement | null>(null);
  const bundleObjectUrlsRef = useRef<string[]>([]);
  const manualCoverInputRef = useRef<HTMLInputElement | null>(null);
  const rowCoverInputRef = useRef<HTMLInputElement | null>(null);
  const pendingRowTempIdRef = useRef<string | null>(null);

  const [mode, setMode] = useState<InputMode>(initialMode);
  const [driveLabel, setDriveLabel] = useState('Externe PS4-Festplatte');
  const [candidates, setCandidates] = useState<ParsedScanCandidate[]>([]);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
    }
  }, [isOpen, initialMode]);
  const [autoEnrich, setAutoEnrich] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);

  // Quick CUSA / Amazon lookup mode (single or multi-line batch)
  const [quickQuery, setQuickQuery] = useState('');
  const [quickSizeGb, setQuickSizeGb] = useState('');
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickBatchNote, setQuickBatchNote] = useState<string | null>(null);
  const [quickResult, setQuickResult] = useState<QuickLookupResult | null>(null);
  const [quickBatchItems, setQuickBatchItems] = useState<QuickBatchItem[]>([]);
  const [quickBatchProgress, setQuickBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [quickPasteOpen, setQuickPasteOpen] = useState(false);
  const [quickPastedHtml, setQuickPastedHtml] = useState('');

  // Text listing mode
  const [listingText, setListingText] = useState('');

  // Manual entry mode
  const [manualTitle, setManualTitle] = useState('');
  const [manualCusa, setManualCusa] = useState('');
  const [manualSizeGb, setManualSizeGb] = useState('');
  const [manualCover, setManualCover] = useState('');
  const [manualBackCover, setManualBackCover] = useState('');
  const [manualCoverDrag, setManualCoverDrag] = useState(false);
  const [manualCoverBusy, setManualCoverBusy] = useState(false);
  const [manualCoverError, setManualCoverError] = useState<string | null>(null);

  // CSV / JSON + Cover directory bundle import mode
  const [bundleFileName, setBundleFileName] = useState('');
  const [bundleFormat, setBundleFormat] = useState<'csv' | 'json' | null>(null);
  const [bundleRawDrafts, setBundleRawDrafts] = useState<ImportDraft[]>([]);
  const [bundleCoverFolderName, setBundleCoverFolderName] = useState('');
  const [bundleIndexedCovers, setBundleIndexedCovers] = useState<IndexedCoverFile[]>([]);
  const [bundleItems, setBundleItems] = useState<ImportBundleItem[]>([]);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [bundleNote, setBundleNote] = useState<string | null>(null);
  const [bundleImporting, setBundleImporting] = useState(false);
  const [bundleProgress, setBundleProgress] = useState<{ done: number; total: number } | null>(null);

  // Shared Cover Editor state
  const [editorTarget, setEditorTarget] = useState<
    | { mode: 'manual' }
    | { mode: 'quick' }
    | { mode: 'quickBatch'; itemId: string }
    | { mode: 'importItem'; itemId: string }
    | { mode: 'row'; tempId: string }
    | null
  >(null);

  const revokeBundleObjectUrls = () => {
    for (const url of bundleObjectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    bundleObjectUrlsRef.current = [];
  };

  useEffect(() => {
    return () => {
      revokeBundleObjectUrls();
    };
  }, []);

  if (!isOpen) return null;

  const handleFilesFound = async (files: File[]) => {
    if (files.length === 0) return;
    setScanning(true);
    setScanNote(null);
    try {
      const parsed = await parseScannedFiles(files);
      if (parsed.driveLabel) {
        setDriveLabel(parsed.driveLabel);
      }
      setCandidates(parsed.candidates);
      if (parsed.candidates.length === 0) {
        setScanNote(
          `${files.length} Dateien geprüft, aber keine PS4-Dateien (.pkg, .fpkg, .iso oder param.sfo) gefunden.`
        );
      }
    } finally {
      setScanning(false);
    }
  };

  const handleDirectoryChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    await handleFilesFound(Array.from(fileList));
    e.target.value = '';
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      setScanning(true);
      const collected: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const entry = items[i].webkitGetAsEntry?.();
        if (entry) {
          const nested = await collectFilesFromEntry(entry);
          collected.push(...nested);
        } else {
          const f = items[i].getAsFile();
          if (f) collected.push(f);
        }
      }
      setScanning(false);
      await handleFilesFound(collected);
      return;
    }

    if (e.dataTransfer?.files?.length) {
      await handleFilesFound(Array.from(e.dataTransfer.files));
    }
  };

  const handleParseText = () => {
    const parsed = parseTextListing(listingText);
    setCandidates(parsed);
    if (parsed.length === 0) {
      setScanNote('Keine gültigen Zeilen erkannt.');
    } else {
      setScanNote(null);
    }
  };

  const applyManualCoverFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setManualCoverError('Bitte wähle eine Bilddatei (.jpg, .png, .webp).');
      return;
    }
    setManualCoverBusy(true);
    setManualCoverError(null);
    try {
      const dataUrl = await readAndResizeCoverFile(file);
      setManualCover(dataUrl);
    } catch (err) {
      setManualCoverError(err instanceof Error ? err.message : 'Bild konnte nicht geladen werden.');
    } finally {
      setManualCoverBusy(false);
    }
  };

  const handleManualCoverFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await applyManualCoverFile(file);
  };

  const handleManualCoverDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setManualCoverDrag(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) await applyManualCoverFile(file);
  };

  const handleManualCoverPaste = async (e: ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          await applyManualCoverFile(file);
          return;
        }
      }
    }
  };

  const handleRowCoverFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetTempId = pendingRowTempIdRef.current;
    e.target.value = '';
    pendingRowTempIdRef.current = null;
    if (!file || !targetTempId || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await readAndResizeCoverFile(file);
      setCandidates((prev) =>
        prev.map((c) => (c.tempId === targetTempId ? { ...c, localCoverDataUrl: dataUrl } : c))
      );
    } catch (err) {
      setScanNote(err instanceof Error ? err.message : 'Cover konnte nicht gelesen werden.');
    }
  };

  const handleAddManual = () => {
    const title = manualTitle.trim();
    const cusaId = normalizeCusaId(manualCusa);
    if (!title && !cusaId) return;
    const sizeNum = parseFloat(manualSizeGb.replace(',', '.'));
    const bytes = Number.isFinite(sizeNum) && sizeNum > 0 ? Math.round(sizeNum * 1024 ** 3) : 0;
    const coverValue = manualCover.trim();

    setCandidates((prev) => [
      ...prev,
      {
        tempId: `manual_${Date.now()}_${prev.length}`,
        title: title || cusaId,
        cusaId,
        contentType: 'Spiel',
        region: 'EUR',
        version: 'v01.00',
        firmware: '',
        fileName: title ? `${title}.pkg` : `${cusaId}.pkg`,
        filePath: `/${driveLabel}/${title || cusaId}.pkg`,
        fileSizeBytes: bytes,
        localCoverDataUrl: coverValue || undefined,
        localBackCoverDataUrl: manualBackCover.trim() || undefined,
        selected: true,
      },
    ]);
    setManualTitle('');
    setManualCusa('');
    setManualSizeGb('');
    setManualCover('');
    setManualBackCover('');
    setManualCoverError(null);
  };

  const parseSizeToBytes = (rawSize: string): number => {
    const cleaned = rawSize.replace(/\s*(gb|gib|mb|mib)\s*$/i, '').replace(',', '.').trim();
    const num = parseFloat(cleaned);
    if (!Number.isFinite(num) || num <= 0) return 0;
    if (/\b(mb|mib)\b/i.test(rawSize)) {
      return Math.round(num * 1024 ** 2);
    }
    return Math.round(num * 1024 ** 3);
  };

  const parseQuickLine = (line: string): { query: string; sizeBytes: number } => {
    const parts = line.split('|').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const maybeSize = parseSizeToBytes(parts[parts.length - 1]);
      if (maybeSize > 0) {
        return {
          query: parts.slice(0, -1).join(' ').trim(),
          sizeBytes: maybeSize,
        };
      }
    }
    return {
      query: line.trim(),
      sizeBytes: parseSizeToBytes(quickSizeGb),
    };
  };

  const fetchQuickMetadata = async (
    raw: string,
    pastedHtml?: string
  ): Promise<{ result?: QuickLookupResult; error?: string }> => {
    const isUrl = /^https?:\/\/|amazon\.|amzn\.|a\.co/i.test(raw);
    const isCusa = /\b(CUSA|PCSA|CPSA)[-_ ]?\d{5}\b/i.test(raw);
    const bodyPayload: Record<string, string> = {};
    if (isUrl) bodyPayload.amazonUrl = raw;
    else if (isCusa) bodyPayload.cusaId = raw;
    else if (raw) bodyPayload.title = raw;
    if (pastedHtml && pastedHtml.length >= 40) bodyPayload.pastedHtml = pastedHtml;

    const resp = await fetch('/api/ps4/enrich', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    });
    const data = (await resp.json()) as { metadata?: Partial<QuickLookupResult>; error?: string };
    if (!resp.ok || !data.metadata) {
      return { error: data.error || 'Spieldaten konnten nicht abgerufen werden.' };
    }
    const m = data.metadata;
    return {
      result: {
        title: m.title || raw || 'PS4-Spiel',
        cusaId: m.cusaId || '',
        genre: m.genre || '',
        releaseYear: m.releaseYear || '',
        developer: m.developer || '',
        publisher: m.publisher || '',
        description: m.description || '',
        backCoverNote: m.backCoverNote || '',
        uskRating: m.uskRating || '',
        ratingScore: Number(m.ratingScore || 0),
        region: m.region || 'EUR',
        accentColor: m.accentColor || '#0070D1',
        coverUrl: m.coverUrl || '',
        backCoverUrl: m.backCoverUrl || '',
        galleryCoverUrls: Array.isArray(m.galleryCoverUrls) ? m.galleryCoverUrls : [],
        sourceUrl: m.sourceUrl || '',
        notice: m.notice,
      },
    };
  };

  const resetQuickState = () => {
    setQuickQuery('');
    setQuickSizeGb('');
    setQuickPastedHtml('');
    setQuickPasteOpen(false);
    setQuickResult(null);
    setQuickBatchItems([]);
    setQuickBatchProgress(null);
    setQuickBatchNote(null);
    setQuickError(null);
  };

  const toQuickGameDraft = (
    item: QuickLookupResult,
    sizeBytes: number
  ): Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'> => {
    const safeFileBase = item.cusaId || item.title || 'ps4-game';
    const drive = driveLabel.trim() || 'Externe Festplatte';
    return {
      title: item.title,
      cusaId: item.cusaId,
      contentType: 'Spiel',
      genre: item.genre,
      releaseYear: item.releaseYear,
      developer: item.developer,
      publisher: item.publisher,
      description: item.description,
      coverUrl: item.coverUrl,
      backCoverUrl: item.backCoverUrl || '',
      backCoverNote: item.backCoverNote,
      region: item.region || 'EUR',
      version: 'v01.00',
      firmware: '',
      fileName: `${safeFileBase}.pkg`,
      filePath: `/${drive}/${safeFileBase}.pkg`,
      driveLabel: drive,
      fileSizeBytes: sizeBytes,
      uskRating: item.uskRating,
      ratingScore: item.ratingScore,
      playStatus: 'Offen',
      favorite: false,
      notes: '',
      metadataLoaded: true,
      sourceUrl: item.sourceUrl,
      accentColor: item.accentColor || '#0070D1',
    };
  };

  const handleQuickLookup = async () => {
    const lines = quickQuery
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const html = quickPastedHtml.trim();
    if ((lines.length === 0 && html.length < 40) || quickLoading) return;

    setQuickLoading(true);
    setQuickError(null);
    setQuickBatchNote(null);
    setQuickResult(null);
    setQuickBatchItems([]);
    setQuickBatchProgress(null);

    try {
      // Single entry (or pasted Amazon HTML) keeps the full interactive preview
      if (lines.length <= 1 || html.length >= 40) {
        const parsedLine = lines.length === 1 ? parseQuickLine(lines[0]) : { query: '', sizeBytes: 0 };
        const { result, error } = await fetchQuickMetadata(parsedLine.query, html);
        if (error || !result) {
          setQuickError(error || 'Spieldaten konnten nicht abgerufen werden.');
          return;
        }
        setQuickResult(result);
        if (result.notice && result.notice.includes('Amazon hat den automatischen')) {
          setQuickPasteOpen(true);
        }
        return;
      }

      // Multi-line batch lookup (concurrency 2)
      const parsedEntries = lines.map(parseQuickLine).filter((e) => e.query.length > 0);
      if (parsedEntries.length === 0) return;

      const results: Array<QuickBatchItem | null> = new Array(parsedEntries.length).fill(null);
      let nextIndex = 0;
      let done = 0;
      setQuickBatchProgress({ done: 0, total: parsedEntries.length });

      const worker = async () => {
        while (nextIndex < parsedEntries.length) {
          const idx = nextIndex++;
          const entry = parsedEntries[idx];
          const itemId = `qbatch_${Date.now()}_${idx}`;
          try {
            const { result, error } = await fetchQuickMetadata(entry.query);
            if (result) {
              results[idx] = {
                ...result,
                id: itemId,
                sizeBytes: entry.sizeBytes,
                selected: true,
              };
            } else {
              results[idx] = {
                id: itemId,
                title: entry.query,
                cusaId: normalizeCusaId(entry.query),
                genre: '',
                releaseYear: '',
                developer: '',
                publisher: '',
                description: '',
                backCoverNote: '',
                uskRating: '',
                ratingScore: 0,
                region: 'EUR',
                accentColor: '#0070D1',
                coverUrl: '',
                backCoverUrl: '',
                galleryCoverUrls: [],
                sourceUrl: /^https?:\/\//i.test(entry.query) ? entry.query : '',
                sizeBytes: entry.sizeBytes,
                selected: false,
                error: error || 'Nicht gefunden',
              };
            }
          } catch (err) {
            results[idx] = {
              id: itemId,
              title: entry.query,
              cusaId: normalizeCusaId(entry.query),
              genre: '',
              releaseYear: '',
              developer: '',
              publisher: '',
              description: '',
              backCoverNote: '',
              uskRating: '',
              ratingScore: 0,
              region: 'EUR',
              accentColor: '#0070D1',
              coverUrl: '',
              backCoverUrl: '',
              galleryCoverUrls: [],
              sourceUrl: /^https?:\/\//i.test(entry.query) ? entry.query : '',
              sizeBytes: entry.sizeBytes,
              selected: false,
              error: err instanceof Error ? err.message : 'Verbindungsfehler',
            };
          } finally {
            done += 1;
            setQuickBatchProgress({ done, total: parsedEntries.length });
            setQuickBatchItems(results.filter((it): it is QuickBatchItem => it !== null));
          }
        }
      };

      const concurrency = Math.min(2, parsedEntries.length);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      setQuickBatchProgress(null);
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Verbindungsfehler beim Abrufen.');
    } finally {
      setQuickLoading(false);
    }
  };

  const handleQuickFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQuickError(null);
    setQuickBatchNote(null);
    try {
      const parsed = await parseImportFile(file, driveLabel.trim() || 'Externe Festplatte');
      if (parsed.games.length > 0) {
        setQuickSaving(true);
        try {
          await onBatchAddGames(parsed.games);
          resetQuickState();
          onClose();
        } finally {
          setQuickSaving(false);
        }
        return;
      }
      if (parsed.lookupLines.length > 0) {
        setQuickQuery(parsed.lookupLines.join('\n'));
        setQuickBatchNote(
          `${parsed.lookupLines.length} Zeilen aus „${file.name}“ geladen — klicke jetzt auf „Alle abrufen“.`
        );
        return;
      }
      setQuickError('In der Datei wurden keine gültigen Spiele, CUSA-IDs oder Amazon-Links gefunden.');
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Datei konnte nicht importiert werden.');
    }
  };

  const rebuildBundleItems = (
    drafts: ImportDraft[],
    indexedCovers: IndexedCoverFile[],
    prevItems: ImportBundleItem[] = []
  ) => {
    revokeBundleObjectUrls();
    const prevByIdx = new Map(prevItems.map((it) => [it.id, it]));
    const newUrls: string[] = [];

    const next = drafts.map((draft, idx) => {
      const id = `bundle_${idx}`;
      const prev = prevByIdx.get(id);
      const match = matchCoversForDraft(draft, indexedCovers);
      let frontPreviewUrl = '';
      let backPreviewUrl = '';
      if (match.frontFile) {
        frontPreviewUrl = URL.createObjectURL(match.frontFile);
        newUrls.push(frontPreviewUrl);
      } else if (draft.coverUrl && (/^https?:\/\//i.test(draft.coverUrl) || draft.coverUrl.startsWith('data:'))) {
        frontPreviewUrl = resolveRenderableCoverUrl(draft.coverUrl);
      }
      if (match.backFile) {
        backPreviewUrl = URL.createObjectURL(match.backFile);
        newUrls.push(backPreviewUrl);
      } else if (
        draft.backCoverUrl &&
        (/^https?:\/\//i.test(draft.backCoverUrl) || draft.backCoverUrl.startsWith('data:'))
      ) {
        backPreviewUrl = resolveRenderableCoverUrl(draft.backCoverUrl);
      }

      return {
        id,
        draft,
        selected: prev ? prev.selected : true,
        frontFile: match.frontFile,
        backFile: match.backFile,
        frontLabel: match.frontLabel,
        backLabel: match.backLabel,
        frontPreviewUrl,
        backPreviewUrl,
        customFrontDataUrl: prev?.customFrontDataUrl,
        customBackDataUrl: prev?.customBackDataUrl,
      };
    });

    bundleObjectUrlsRef.current = newUrls;
    setBundleItems(next);
  };

  const handleBundleDataFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBundleError(null);
    setBundleNote(null);
    try {
      const parsed = await parseImportFile(file, driveLabel.trim() || 'Importierte Sammlung');
      if (parsed.games.length === 0) {
        if (parsed.lookupLines.length > 0) {
          setQuickQuery(parsed.lookupLines.join('\n'));
          setQuickBatchNote(
            `${parsed.lookupLines.length} Zeilen aus „${file.name}“ geladen — klicke auf „Alle abrufen“.`
          );
          setMode('quick');
          return;
        }
        setBundleError('Keine gültigen Spiele-Einträge in der CSV- oder JSON-Datei gefunden.');
        return;
      }
      setBundleFileName(file.name);
      setBundleFormat(parsed.format);
      setBundleRawDrafts(parsed.games);
      rebuildBundleItems(parsed.games, bundleIndexedCovers);
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : 'CSV/JSON-Datei konnte nicht gelesen werden.');
    }
  };

  const handleBundleCoverDirChange = (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const files = Array.from(list);
    e.target.value = '';
    setBundleError(null);
    const { indexed, folderName } = indexCoverDirectoryFiles(files);
    if (indexed.length === 0) {
      setBundleError(
        `Im gewählten Ordner wurden keine Bilddateien (.jpg, .jpeg, .png, .webp, .avif) gefunden.`
      );
      return;
    }
    setBundleCoverFolderName(folderName);
    setBundleIndexedCovers(indexed);
    if (bundleRawDrafts.length > 0) {
      rebuildBundleItems(bundleRawDrafts, indexed, bundleItems);
      setBundleNote(null);
    } else {
      setBundleNote(
        `${indexed.length} Cover-Bilder aus „${folderName}“ geladen — wähle jetzt die passende CSV- oder JSON-Datei aus.`
      );
    }
  };

  const handleConfirmBundleImport = async () => {
    const chosen = bundleItems.filter((it) => it.selected);
    if (chosen.length === 0 || bundleImporting) return;
    setBundleImporting(true);
    setBundleError(null);
    setBundleProgress({ done: 0, total: chosen.length });
    try {
      const finalDrafts: ImportDraft[] = [];
      for (let i = 0; i < chosen.length; i++) {
        const item = chosen[i];
        let coverUrl = item.customFrontDataUrl ?? item.draft.coverUrl;
        let backCoverUrl = item.customBackDataUrl ?? item.draft.backCoverUrl ?? '';

        if (!item.customFrontDataUrl && item.frontFile) {
          try {
            coverUrl = await readAndResizeCoverFile(item.frontFile);
          } catch {
            // Leave existing coverUrl fallback if resizing fails
          }
        }
        if (!item.customBackDataUrl && item.backFile) {
          try {
            backCoverUrl = await readAndResizeCoverFile(item.backFile);
          } catch {
            // Leave existing backCoverUrl fallback if resizing fails
          }
        }

        // Do not persist dead relative local filenames if no matching file was loaded
        if (coverUrl && !/^https?:\/\//i.test(coverUrl) && !coverUrl.startsWith('data:') && !coverUrl.startsWith('/')) {
          coverUrl = '';
        }
        if (
          backCoverUrl &&
          !/^https?:\/\//i.test(backCoverUrl) &&
          !backCoverUrl.startsWith('data:') &&
          !backCoverUrl.startsWith('/')
        ) {
          backCoverUrl = '';
        }

        finalDrafts.push({
          ...item.draft,
          coverUrl,
          backCoverUrl,
          driveLabel: item.draft.driveLabel || driveLabel.trim() || 'Importierte Sammlung',
          metadataLoaded: item.draft.metadataLoaded || Boolean(coverUrl || backCoverUrl),
        });
        setBundleProgress({ done: i + 1, total: chosen.length });
      }

      await onBatchAddGames(finalDrafts);
      revokeBundleObjectUrls();
      setBundleFileName('');
      setBundleFormat(null);
      setBundleRawDrafts([]);
      setBundleCoverFolderName('');
      setBundleIndexedCovers([]);
      setBundleItems([]);
      setBundleProgress(null);
      setBundleNote(null);
      onClose();
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : 'Import fehlgeschlagen.');
    } finally {
      setBundleImporting(false);
    }
  };

  const bundleSelectedCount = bundleItems.filter((it) => it.selected).length;
  const bundleFrontMatchCount = bundleItems.filter(
    (it) => Boolean(it.frontFile || it.customFrontDataUrl || /^https?:\/\//i.test(it.draft.coverUrl))
  ).length;
  const bundleBackMatchCount = bundleItems.filter(
    (it) => Boolean(it.backFile || it.customBackDataUrl || /^https?:\/\//i.test(it.draft.backCoverUrl || ''))
  ).length;

  const handleSaveQuickGame = async () => {
    if (!quickResult || quickSaving) return;
    setQuickSaving(true);
    try {
      const bytes = parseSizeToBytes(quickSizeGb);
      await onQuickAddGame(toQuickGameDraft(quickResult, bytes));
      resetQuickState();
      onClose();
    } finally {
      setQuickSaving(false);
    }
  };

  const handleSaveQuickBatch = async () => {
    const chosen = quickBatchItems.filter((it) => it.selected);
    if (chosen.length === 0 || quickSaving) return;
    setQuickSaving(true);
    try {
      const drafts = chosen.map((item) => toQuickGameDraft(item, item.sizeBytes));
      await onBatchAddGames(drafts);
      resetQuickState();
      onClose();
    } finally {
      setQuickSaving(false);
    }
  };

  const quickLineCount = quickQuery
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean).length;
  const quickBatchSelectedCount = quickBatchItems.filter((it) => it.selected).length;

  const toggleCandidate = (tempId: string) => {
    setCandidates((prev) =>
      prev.map((c) => (c.tempId === tempId ? { ...c, selected: !c.selected } : c))
    );
  };

  const selectedCount = candidates.filter((c) => c.selected).length;
  const selectedTotalBytes = candidates
    .filter((c) => c.selected)
    .reduce((acc, c) => acc + c.fileSizeBytes, 0);

  const handleConfirmImport = () => {
    const chosen = candidates.filter((c) => c.selected);
    if (chosen.length === 0) return;
    onImportCandidates(chosen, driveLabel.trim() || 'Externe Festplatte', autoEnrich);
    setCandidates([]);
    setListingText('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Festplatte oder Ordner einlesen"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] rounded-xl bg-[#111827] border border-white/12 flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              PS4-Downloads von Festplatte einlesen
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Erkennt automatisch .pkg-, .fpkg-, .iso-Dateien sowie entpackte param.sfo-Ordner direkt lokal im Browser.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Schließen"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Drive label & input mode tabs */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div>
              <label
                htmlFor="drive-label-input"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Laufwerks- oder Ordnername
              </label>
              <div className="relative">
                <HardDrive className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="drive-label-input"
                  type="text"
                  value={driveLabel}
                  onChange={(e) => setDriveLabel(e.target.value)}
                  maxLength={80}
                  placeholder="z.B. Seagate 5TB PS4-Archiv"
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-sm text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
            </div>

            <div className="flex items-center p-1 rounded-lg bg-[#090D15] border border-white/10 overflow-x-auto">
              <button
                type="button"
                onClick={() => setMode('import')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'import' ? 'bg-[#0070D1] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                CSV / JSON
              </button>
              <button
                type="button"
                onClick={() => setMode('quick')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'quick' ? 'bg-[#0070D1] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                CUSA / Amazon
              </button>
              <button
                type="button"
                onClick={() => setMode('folder')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'folder' ? 'bg-[#0070D1] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Ordner
              </button>
              <button
                type="button"
                onClick={() => setMode('list')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'list' ? 'bg-[#0070D1] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Dateiliste
              </button>
              <button
                type="button"
                onClick={() => setMode('manual')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  mode === 'manual' ? 'bg-[#0070D1] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Einzeln
              </button>
            </div>
          </div>

          {/* Mode: CSV / JSON + Cover Directory Bundle Import */}
          {mode === 'import' && (
            <div className="rounded-xl bg-[#090D15] border border-white/10 p-5 space-y-5">
              <input
                ref={bundleDataInputRef}
                type="file"
                accept=".csv,.json,.tsv,.txt"
                onChange={(e) => void handleBundleDataFileChange(e)}
                className="hidden"
              />
              <input
                ref={bundleCoverDirInputRef}
                type="file"
                multiple
                webkitdirectory=""
                onChange={handleBundleCoverDirChange}
                className="hidden"
              />

              <div className="space-y-1">
                <p className="text-sm font-medium text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#3395FF]" />
                  CSV / JSON-Liste mit lokalem Cover-Verzeichnis importieren
                </p>
                <p className="text-xs text-slate-400">
                  Ordnet Vorder- und Rückseiten automatisch über Dateinamen in der Liste, CUSA-ID (z.B. <span className="font-mono text-slate-300">CUSA-07408.jpg</span>, <span className="font-mono text-slate-300">CUSA07408_back.jpg</span>) oder den Spieltitel zu — alle Cover werden dauerhaft gespeichert.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {/* Step 1: CSV / JSON file */}
                <div
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                    bundleFileName
                      ? 'bg-[#0070D1]/8 border-[#3395FF]/40'
                      : 'bg-[#111827] border-white/12'
                  }`}
                >
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-slate-300">1. Spiele-Liste (CSV oder JSON)</p>
                    <p className="text-sm font-medium text-white truncate">
                      {bundleFileName || 'Noch keine Datei ausgewählt'}
                    </p>
                    {bundleRawDrafts.length > 0 && (
                      <p className="text-[11px] text-[#93c5fd]">
                        {bundleRawDrafts.length} Einträge aus {bundleFormat?.toUpperCase()} erkannt
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={bundleImporting}
                    onClick={() => bundleDataInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-45 text-white text-xs font-medium flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {bundleFileName ? 'Andere CSV / JSON wählen' : 'CSV / JSON wählen'}
                  </button>
                </div>

                {/* Step 2: Cover directory */}
                <div
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                    bundleIndexedCovers.length > 0
                      ? 'bg-emerald-500/8 border-emerald-400/35'
                      : 'bg-[#111827] border-white/12'
                  }`}
                >
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-slate-300">2. Cover-Verzeichnis (optional)</p>
                    <p className="text-sm font-medium text-white truncate">
                      {bundleCoverFolderName || 'Kein Cover-Ordner ausgewählt'}
                    </p>
                    {bundleIndexedCovers.length > 0 && (
                      <p className="text-[11px] text-emerald-300">
                        {bundleIndexedCovers.length} Bilddateien gefunden (inkl. Unterordner)
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={bundleImporting}
                    onClick={() => bundleCoverDirInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/15 text-slate-100 text-xs font-medium flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#3395FF]" />
                    {bundleCoverFolderName ? 'Anderen Cover-Ordner wählen' : 'Cover-Ordner wählen'}
                  </button>
                </div>
              </div>

              {bundleNote && (
                <p className="text-xs text-[#93c5fd] bg-[#0070D1]/12 border border-[#3395FF]/30 rounded-lg px-3.5 py-2.5">
                  {bundleNote}
                </p>
              )}

              {bundleError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3.5 py-2.5">
                  {bundleError}
                </p>
              )}

              {bundleProgress && (
                <div className="space-y-1.5">
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#3395FF] transition-all duration-200"
                      style={{
                        width: `${Math.round((bundleProgress.done / Math.max(1, bundleProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Verarbeite Cover & importiere {bundleProgress.done} von {bundleProgress.total} Spielen…
                  </p>
                </div>
              )}

              {bundleItems.length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="font-medium">
                      {bundleSelectedCount} von {bundleItems.length} Spielen ausgewählt ·{' '}
                      <span className="text-emerald-300">{bundleFrontMatchCount} Vorne</span> ·{' '}
                      <span className="text-[#93c5fd]">{bundleBackMatchCount} Hinten</span>
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setBundleItems((prev) =>
                            prev.map((it) => ({
                              ...it,
                              selected: bundleSelectedCount < prev.length,
                            }))
                          )
                        }
                        className="text-[#3395FF] hover:underline"
                      >
                        {bundleSelectedCount < bundleItems.length
                          ? 'Alle auswählen'
                          : 'Auswahl aufheben'}
                      </button>
                      <button
                        type="button"
                        disabled={bundleSelectedCount === 0 || bundleImporting}
                        onClick={() => void handleConfirmBundleImport()}
                        className="px-4 py-1.5 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-45 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {bundleImporting
                          ? 'Importiere…'
                          : `${bundleSelectedCount} Spiele inkl. Cover importieren`}
                      </button>
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto rounded-xl border border-white/10 divide-y divide-white/8 bg-[#111827]">
                    {bundleItems.map((item) => {
                      const frontSrc = item.customFrontDataUrl || item.frontPreviewUrl;
                      const backSrc = item.customBackDataUrl || item.backPreviewUrl;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-white/[0.03] text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={() =>
                              setBundleItems((prev) =>
                                prev.map((it) =>
                                  it.id === item.id ? { ...it, selected: !it.selected } : it
                                )
                              )
                            }
                            className="rounded border-white/25 bg-slate-900 text-[#0070D1] shrink-0"
                          />

                          <div className="flex items-center gap-1 shrink-0">
                            <div className="w-8 h-11 rounded overflow-hidden bg-slate-950 border border-white/15">
                              {frontSrc ? (
                                <img
                                  src={frontSrc}
                                  alt={`${item.draft.title} vorne`}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-600">
                                  —
                                </div>
                              )}
                            </div>
                            <div className="w-8 h-11 rounded overflow-hidden bg-slate-950 border border-white/10">
                              {backSrc ? (
                                <img
                                  src={backSrc}
                                  alt={`${item.draft.title} hinten`}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-600">
                                  R
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex-1 min-w-0 space-y-0.5">
                            <p className="text-sm font-medium text-white truncate">
                              {item.draft.title}
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {[item.draft.cusaId || 'PS4', item.draft.genre, item.draft.releaseYear]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                            <p className="text-[10px] font-mono text-slate-500 truncate">
                              {[
                                item.customFrontDataUrl
                                  ? 'Vorne: zugeschnitten'
                                  : item.frontLabel
                                    ? `Vorne: ${item.frontLabel}`
                                    : item.frontPreviewUrl
                                      ? 'Vorne: URL'
                                      : 'Vorne: fehlt',
                                item.customBackDataUrl
                                  ? 'Hinten: zugeschnitten'
                                  : item.backLabel
                                    ? `Hinten: ${item.backLabel}`
                                    : item.backPreviewUrl
                                      ? 'Hinten: URL'
                                      : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={!frontSrc && !backSrc}
                            onClick={() => setEditorTarget({ mode: 'importItem', itemId: item.id })}
                            className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-[11px] font-medium text-slate-200 flex items-center gap-1 shrink-0 disabled:opacity-40"
                          >
                            <Scissors className="w-3 h-3" />
                            Cover
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mode: Quick CUSA-ID or Amazon-Link Auto-Import (Single or Batch) */}
          {mode === 'quick' && (
            <div className="rounded-xl bg-[#090D15] border border-white/10 p-5 space-y-4">
              <input
                ref={quickFileInputRef}
                type="file"
                accept=".csv,.json,.tsv,.txt"
                onChange={(e) => void handleQuickFileImport(e)}
                className="hidden"
              />

              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-white flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-[#3395FF]" />
                    Ein oder mehrere Spiele, CUSA-IDs oder Amazon-Links
                  </p>
                  <p className="text-xs text-slate-400">
                    Eine Eingabe pro Zeile (optional mit Größe wie „| 48.5 GB“) — lädt Details sowie Cover vorne & hinten automatisch und kostenlos.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={quickLoading || quickSaving}
                  onClick={() => quickFileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
                >
                  <Upload className="w-3.5 h-3.5" />
                  CSV / JSON laden
                </button>
              </div>

              <div className="space-y-2.5">
                <textarea
                  rows={4}
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      void handleQuickLookup();
                    }
                  }}
                  placeholder={`Eine Zeile pro Spiel, z.B.:\nCUSA-07408\nhttps://www.amazon.de/dp/B07YBXN98J | 78.2 GB\nRed Dead Redemption 2 | 89.5 GB`}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#111827] border border-white/12 text-xs sm:text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#3395FF] leading-relaxed"
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="text"
                      value={quickSizeGb}
                      onChange={(e) => setQuickSizeGb(e.target.value)}
                      placeholder="Standard-GB (opt.)"
                      className="w-40 px-3 py-2 rounded-lg bg-[#111827] border border-white/12 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#3395FF]"
                    />
                    {quickLineCount > 0 && (
                      <span className="text-xs text-slate-400">
                        {quickLineCount} {quickLineCount === 1 ? 'Zeile' : 'Zeilen'} erkannt
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={(!quickQuery.trim() && quickPastedHtml.trim().length < 40) || quickLoading || quickSaving}
                    onClick={() => void handleQuickLookup()}
                    className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-45 text-white text-sm font-medium flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <Sparkles className={`w-4 h-4 ${quickLoading ? 'animate-spin' : ''}`} />
                    {quickLoading
                      ? quickBatchProgress
                        ? `Lade ${quickBatchProgress.done}/${quickBatchProgress.total}…`
                        : 'Suche Daten…'
                      : quickLineCount > 1
                        ? `Alle ${quickLineCount} abrufen`
                        : 'Alles abrufen'}
                  </button>
                </div>
              </div>

              {quickBatchProgress && (
                <div className="space-y-1.5">
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#3395FF] transition-all duration-300"
                      style={{
                        width: `${Math.round((quickBatchProgress.done / Math.max(1, quickBatchProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Rufe {quickBatchProgress.done} von {quickBatchProgress.total} Spielen ab…
                  </p>
                </div>
              )}

              {quickLineCount <= 1 && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setQuickPasteOpen((v) => !v)}
                    className="text-xs text-slate-400 hover:text-[#60A5FA] transition-colors"
                  >
                    {quickPasteOpen
                      ? 'Seitenquelltext-Feld ausblenden'
                      : 'Optional: Amazon-Seitenquelltext (Strg+U) direkt einfügen'}
                  </button>
                  {quickPasteOpen && (
                    <textarea
                      rows={3}
                      value={quickPastedHtml}
                      onChange={(e) => setQuickPastedHtml(e.target.value)}
                      placeholder="Falls Amazon blockiert: Auf der Amazon-Seite Strg+U → Strg+A → Strg+C und hier einfügen, dann „Alles abrufen“ klicken."
                      className="w-full rounded-lg bg-[#111827] border border-white/12 p-2.5 text-[11px] font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#3395FF]"
                    />
                  )}
                </div>
              )}

              {quickBatchNote && (
                <p className="text-xs text-[#93c5fd] bg-[#0070D1]/12 border border-[#3395FF]/30 rounded-lg px-3.5 py-2.5">
                  {quickBatchNote}
                </p>
              )}

              {quickResult?.notice && (
                <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3.5 py-2.5">
                  {quickResult.notice}
                </p>
              )}

              {quickError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3.5 py-2.5">
                  {quickError}
                </p>
              )}

              {quickBatchItems.length > 0 && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span className="font-medium">
                      Abgerufene Spiele ({quickBatchSelectedCount} von {quickBatchItems.length} ausgewählt)
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setQuickBatchItems((prev) =>
                            prev.map((it) => ({
                              ...it,
                              selected: quickBatchSelectedCount < prev.length,
                            }))
                          )
                        }
                        className="text-[#3395FF] hover:underline"
                      >
                        {quickBatchSelectedCount < quickBatchItems.length
                          ? 'Alle auswählen'
                          : 'Auswahl aufheben'}
                      </button>
                      <button
                        type="button"
                        disabled={quickBatchSelectedCount === 0 || quickSaving}
                        onClick={() => void handleSaveQuickBatch()}
                        className="px-3.5 py-1.5 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-45 text-white text-xs font-medium flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {quickSaving
                          ? 'Speichere…'
                          : `${quickBatchSelectedCount} Spiele in Sammlung speichern`}
                      </button>
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto rounded-xl border border-white/10 divide-y divide-white/8 bg-[#111827]">
                    {quickBatchItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-white/[0.03] text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={() =>
                            setQuickBatchItems((prev) =>
                              prev.map((it) =>
                                it.id === item.id ? { ...it, selected: !it.selected } : it
                              )
                            )
                          }
                          className="rounded border-white/25 bg-slate-900 text-[#0070D1] shrink-0"
                        />

                        {/* Front & Back Cover mini preview */}
                        <div className="flex items-center gap-1 shrink-0">
                          <div className="w-8 h-11 rounded overflow-hidden bg-slate-950 border border-white/15">
                            {item.coverUrl ? (
                              <img
                                src={resolveRenderableCoverUrl(item.coverUrl)}
                                alt={`${item.title} vorne`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-600">
                                —
                              </div>
                            )}
                          </div>
                          <div className="w-8 h-11 rounded overflow-hidden bg-slate-950 border border-white/10">
                            {item.backCoverUrl ? (
                              <img
                                src={resolveRenderableCoverUrl(item.backCoverUrl)}
                                alt={`${item.title} hinten`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[8px] text-slate-600">
                                R
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex-1 min-w-0 space-y-0.5">
                          <p className="text-sm font-medium text-white truncate">{item.title}</p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {[
                              item.cusaId || 'PS4',
                              item.genre,
                              item.releaseYear,
                              item.uskRating,
                              item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {item.error && (
                            <p className="text-[11px] text-rose-300 truncate">{item.error}</p>
                          )}
                          {!item.error && item.notice && (
                            <p className="text-[11px] text-amber-200/90 truncate">{item.notice}</p>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setEditorTarget({ mode: 'quickBatch', itemId: item.id })}
                          className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-[11px] font-medium text-slate-200 flex items-center gap-1 shrink-0"
                        >
                          <Scissors className="w-3 h-3" />
                          Cover
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {quickResult && (
                <div className="rounded-xl bg-[#111827] border border-white/12 p-4 space-y-4">
                  <div className="flex flex-col md:flex-row gap-4">
                    {/* Front & Back Cover Preview */}
                    <div className="flex items-start gap-2.5 shrink-0">
                      <div className="space-y-1 text-center">
                        <div className="w-24 aspect-[3/4] rounded-lg overflow-hidden bg-slate-950 border border-white/15">
                          {quickResult.coverUrl ? (
                            <img
                              src={resolveRenderableCoverUrl(quickResult.coverUrl)}
                              alt="Vorderseite"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-500 px-1">
                              Kein Cover
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 block">Vorne</span>
                      </div>
                      <div className="space-y-1 text-center">
                        <div className="w-24 aspect-[3/4] rounded-lg overflow-hidden bg-slate-950 border border-white/15">
                          {quickResult.backCoverUrl ? (
                            <img
                              src={resolveRenderableCoverUrl(quickResult.backCoverUrl)}
                              alt="Rückseite"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-500 px-1">
                              Auto-Rückseite
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 block">Hinten</span>
                      </div>
                    </div>

                    {/* Metadata Summary */}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-lg font-semibold text-white">
                          {quickResult.title}
                        </h3>
                        <span className="font-mono text-xs text-[#60A5FA]">
                          {quickResult.cusaId || 'PS4'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">
                        {[
                          quickResult.genre,
                          quickResult.releaseYear,
                          quickResult.uskRating,
                          quickResult.ratingScore > 0 ? `${quickResult.ratingScore}/100` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {(quickResult.developer || quickResult.publisher) && (
                        <p className="text-xs text-slate-400">
                          {[quickResult.developer, quickResult.publisher].filter(Boolean).join(' / ')}
                        </p>
                      )}
                      <p className="text-xs text-slate-200 leading-relaxed line-clamp-4">
                        {quickResult.description || 'Keine Beschreibung gefunden.'}
                      </p>

                      <div className="pt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditorTarget({ mode: 'quick' })}
                          className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-1.5"
                        >
                          <Scissors className="w-3.5 h-3.5" />
                          Cover zuschneiden
                        </button>
                        <button
                          type="button"
                          disabled={quickSaving}
                          onClick={() => void handleSaveQuickGame()}
                          className="px-4 py-1.5 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {quickSaving ? 'Speichere…' : 'Direkt in Sammlung speichern'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Optional fetched cover gallery picker (Amazon/GameTDB/Wiki) */}
                  {quickResult.galleryCoverUrls.length > 1 && (
                    <div className="pt-3 border-t border-white/10 space-y-2">
                      <p className="text-[11px] text-slate-400">
                        Gefundene Bilder (Vorne / Hinten per Klick zuweisen):
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {quickResult.galleryCoverUrls.map((imgUrl, idx) => (
                          <div
                            key={`${imgUrl}_${idx}`}
                            className="group relative w-14 h-[74px] rounded overflow-hidden border border-white/15 bg-slate-950"
                          >
                            <img
                              src={resolveRenderableCoverUrl(imgUrl)}
                              alt={`Bild ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 bg-black/75 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 p-0.5 text-[9px] font-medium">
                              <button
                                type="button"
                                onClick={() =>
                                  setQuickResult((prev) =>
                                    prev ? { ...prev, coverUrl: imgUrl } : prev
                                  )
                                }
                                className="w-full py-0.5 rounded bg-[#0070D1] text-white"
                              >
                                Vorne
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setQuickResult((prev) =>
                                    prev ? { ...prev, backCoverUrl: imgUrl } : prev
                                  )
                                }
                                className="w-full py-0.5 rounded bg-slate-700 text-white"
                              >
                                Hinten
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Mode: Folder / Dropzone */}
          {mode === 'folder' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`rounded-xl border border-dashed p-8 text-center transition-colors ${
                dragActive
                  ? 'border-[#3395FF] bg-[#0070D1]/10'
                  : 'border-white/20 bg-[#090D15]/70'
              }`}
            >
              <FolderOpen className="w-9 h-9 text-[#3395FF] mx-auto mb-3" />
              <p className="text-sm font-medium text-white">
                Festplatte oder PS4-Download-Ordner auswählen oder hierher ziehen
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-lg mx-auto">
                Es werden keine großen Spiele-Dateien hochgeladen — nur Dateinamen, Dateigrößen, PKG-Header und eventuelle param.sfo-Infos lokal ausgelesen.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => dirInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap"
                >
                  <FolderOpen className="w-4 h-4" />
                  Ordner / Laufwerk durchsuchen
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  Einzelne .pkg-Dateien wählen
                </button>
              </div>

              {/* Hidden directory & file inputs */}
              <input
                ref={dirInputRef}
                type="file"
                multiple
                webkitdirectory=""
                onChange={handleDirectoryChange}
                className="hidden"
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pkg,.fpkg,.iso,.sfo"
                onChange={handleDirectoryChange}
                className="hidden"
              />
            </div>
          )}

          {/* Mode: Paste Text Listing */}
          {mode === 'list' && (
            <div className="space-y-3">
              <label
                htmlFor="text-listing-input"
                className="block text-xs font-medium text-slate-300"
              >
                Dateipfade oder Dateinamen zeilenweise einfügen (optional mit Größe wie „42.5 GB“)
              </label>
              <textarea
                id="text-listing-input"
                rows={5}
                value={listingText}
                onChange={(e) => setListingText(e.target.value)}
                placeholder={`D:\\PS4\\EP9000-CUSA07408_00-GODOFWAR00000000.pkg 48.6 GB\nD:\\PS4\\The Last of Us Part II (CUSA10249).pkg 78.2 GB\nD:\\PS4\\Elden Ring [CUSA18723] [v1.10].pkg 44.8 GB`}
                className="w-full rounded-lg bg-[#090D15] border border-white/12 p-3 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-[#3395FF]"
              />
              <button
                type="button"
                onClick={handleParseText}
                className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-xs font-medium transition-colors flex items-center gap-2"
              >
                <FileText className="w-4 h-4" />
                Liste auswerten
              </button>
            </div>
          )}

          {/* Mode: Manual Entry */}
          {mode === 'manual' && (
            <div className="bg-[#090D15] p-4 rounded-xl border border-white/10 space-y-4">
              <input
                ref={manualCoverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                onChange={handleManualCoverFileChange}
                className="hidden"
              />

              <div className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-start">
                {/* Click / Drop 3:4 Cover Picker */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setManualCoverDrag(true);
                  }}
                  onDragLeave={() => setManualCoverDrag(false)}
                  onDrop={handleManualCoverDrop}
                  onClick={() => manualCoverInputRef.current?.click()}
                  title="Cover-Bild auswählen oder hierher ziehen"
                  className={`relative w-24 h-32 shrink-0 rounded-lg border border-dashed overflow-hidden cursor-pointer flex flex-col items-center justify-center text-center transition-colors bg-[#111827] ${
                    manualCoverDrag
                      ? 'border-[#3395FF] bg-[#0070D1]/15'
                      : manualCover
                        ? 'border-white/25 hover:border-[#3395FF]'
                        : 'border-white/20 hover:border-[#3395FF]'
                  }`}
                >
                  {manualCover ? (
                    <>
                      <img
                        src={resolveRenderableCoverUrl(manualCover)}
                        alt="Cover-Vorschau"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setManualCover('');
                          setManualCoverError(null);
                        }}
                        aria-label="Cover entfernen"
                        className="absolute top-1 right-1 p-0.5 rounded bg-black/75 text-white hover:bg-rose-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </>
                  ) : (
                    <div className="px-2 space-y-1">
                      <ImagePlus className="w-5 h-5 text-slate-400 mx-auto" />
                      <p className="text-[10px] text-slate-400 leading-tight">
                        {manualCoverBusy ? 'Lädt…' : 'Cover wählen / ziehen'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Fields */}
                <div className="flex-1 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-400 mb-1">Spieltitel</label>
                      <input
                        type="text"
                        value={manualTitle}
                        onChange={(e) => setManualTitle(e.target.value)}
                        placeholder="z.B. Red Dead Redemption 2"
                        className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-white/12 text-sm text-white focus:outline-none focus:border-[#3395FF]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">CUSA-ID (optional)</label>
                      <input
                        type="text"
                        value={manualCusa}
                        onChange={(e) => setManualCusa(e.target.value)}
                        placeholder="CUSA-08519"
                        className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-white/12 text-sm font-mono text-white focus:outline-none focus:border-[#3395FF]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Größe (GB)</label>
                      <input
                        type="text"
                        value={manualSizeGb}
                        onChange={(e) => setManualSizeGb(e.target.value)}
                        placeholder="89.5"
                        className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-white/12 text-sm font-mono text-white focus:outline-none focus:border-[#3395FF]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                    <div className="flex-1">
                      <label className="block text-xs text-slate-400 mb-1">
                        Cover-URL, Bilddatei oder Strg+V (optional)
                      </label>
                      <input
                        type="text"
                        value={manualCover.startsWith('data:image/') ? '' : manualCover}
                        onChange={(e) => {
                          setManualCover(e.target.value);
                          setManualCoverError(null);
                        }}
                        onPaste={handleManualCoverPaste}
                        placeholder={
                          manualCover.startsWith('data:image/')
                            ? 'Eigenes Bild geladen (neue URL oder Bild zum Ersetzen einfügen)'
                            : 'https://…/cover.jpg oder Bild per Strg+V einfügen'
                        }
                        className="w-full px-3 py-2 rounded-lg bg-[#111827] border border-white/12 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-[#3395FF]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => manualCoverInputRef.current?.click()}
                      disabled={manualCoverBusy}
                      className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {manualCoverBusy ? 'Lädt…' : 'Bild wählen'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditorTarget({ mode: 'manual' })}
                      className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-xs font-medium text-[#93c5fd] flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      Zuschneiden
                    </button>
                    <button
                      type="button"
                      onClick={handleAddManual}
                      className="px-3.5 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Hinzufügen
                    </button>
                  </div>

                  {manualCoverError && (
                    <p className="text-xs text-rose-300">{manualCoverError}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {scanning && (
            <p className="text-sm text-slate-300">Lese Dateien und PKG-Header ein…</p>
          )}

          {scanNote && (
            <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-4 py-2.5">
              {scanNote}
            </p>
          )}

          {/* Hidden per-row cover picker */}
          <input
            ref={rowCoverInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            onChange={handleRowCoverFileChange}
            className="hidden"
          />

          {/* Parsed Candidates Table */}
          {candidates.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="font-medium">
                  Erkannte PS4-Downloads ({selectedCount} von {candidates.length} ausgewählt ·{' '}
                  <span className="font-mono tabular-nums">{formatBytes(selectedTotalBytes)}</span>)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCandidates((prev) =>
                      prev.map((c) => ({ ...c, selected: selectedCount < prev.length }))
                    )
                  }
                  className="text-[#3395FF] hover:underline"
                >
                  {selectedCount < candidates.length ? 'Alle auswählen' : 'Auswahl aufheben'}
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-white/10 divide-y divide-white/8 bg-[#090D15]">
                {candidates.map((c) => (
                  <label
                    key={c.tempId}
                    className="flex items-center justify-between gap-4 px-4 py-2.5 hover:bg-white/[0.03] cursor-pointer text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={c.selected}
                        onChange={() => toggleCandidate(c.tempId)}
                        className="rounded border-white/25 bg-slate-900 text-[#0070D1]"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          pendingRowTempIdRef.current = c.tempId;
                          rowCoverInputRef.current?.click();
                        }}
                        title="Cover-Bild hochladen oder ersetzen"
                        className="w-9 h-12 shrink-0 rounded border border-white/15 hover:border-[#3395FF] bg-[#111827] overflow-hidden flex items-center justify-center transition-colors"
                      >
                        {c.localCoverDataUrl ? (
                          <img
                            src={resolveRenderableCoverUrl(c.localCoverDataUrl)}
                            alt={c.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImagePlus className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{c.title}</p>
                        <p className="text-slate-400 font-mono truncate mt-0.5">
                          {c.fileName}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 font-mono text-slate-300 tabular-nums">
                      <span>{c.cusaId || '—'}</span>
                      <span className="text-slate-500">·</span>
                      <span>{c.contentType}</span>
                      <span className="text-slate-500">·</span>
                      <span>{formatBytes(c.fileSizeBytes)}</span>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/10 bg-[#0d1320] flex flex-wrap items-center justify-between gap-4">
          <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoEnrich}
              onChange={(e) => setAutoEnrich(e.target.checked)}
              className="rounded border-white/25 bg-slate-900 text-[#0070D1]"
            />
            Cover, Beschreibung, Entwickler & Bewertung automatisch herunterladen
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleConfirmImport}
              className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-40 disabled:pointer-events-none text-white text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              {selectedCount > 0
                ? `${selectedCount} Einträge importieren`
                : 'Einträge importieren'}
            </button>
          </div>
        </div>
      </div>

      {editorTarget && (
        <CoverEditorModal
          isOpen
          gameTitle={
            editorTarget.mode === 'manual'
              ? manualTitle.trim() || 'Neues PS4-Spiel'
              : editorTarget.mode === 'quick'
                ? quickResult?.title || 'PS4-Spiel'
                : editorTarget.mode === 'quickBatch'
                  ? quickBatchItems.find((it) => it.id === editorTarget.itemId)?.title || 'PS4-Spiel'
                  : editorTarget.mode === 'importItem'
                    ? bundleItems.find((it) => it.id === editorTarget.itemId)?.draft.title || 'PS4-Spiel'
                    : candidates.find((c) => c.tempId === editorTarget.tempId)?.title || 'PS4-Spiel'
          }
          regionLabel="EUR"
          initialFrontUrl={
            editorTarget.mode === 'manual'
              ? manualCover
              : editorTarget.mode === 'quick'
                ? quickResult?.coverUrl || ''
                : editorTarget.mode === 'quickBatch'
                  ? quickBatchItems.find((it) => it.id === editorTarget.itemId)?.coverUrl || ''
                  : editorTarget.mode === 'importItem'
                    ? (() => {
                        const hit = bundleItems.find((it) => it.id === editorTarget.itemId);
                        return hit?.customFrontDataUrl || hit?.frontPreviewUrl || '';
                      })()
                    : candidates.find((c) => c.tempId === editorTarget.tempId)?.localCoverDataUrl || ''
          }
          initialBackUrl={
            editorTarget.mode === 'manual'
              ? manualBackCover
              : editorTarget.mode === 'quick'
                ? quickResult?.backCoverUrl || ''
                : editorTarget.mode === 'quickBatch'
                  ? quickBatchItems.find((it) => it.id === editorTarget.itemId)?.backCoverUrl || ''
                  : editorTarget.mode === 'importItem'
                    ? (() => {
                        const hit = bundleItems.find((it) => it.id === editorTarget.itemId);
                        return hit?.customBackDataUrl || hit?.backPreviewUrl || '';
                      })()
                    : candidates.find((c) => c.tempId === editorTarget.tempId)?.localBackCoverDataUrl || ''
          }
          onClose={() => setEditorTarget(null)}
          onSave={({ coverUrl, backCoverUrl }) => {
            if (editorTarget.mode === 'manual') {
              setManualCover(coverUrl);
              setManualBackCover(backCoverUrl);
            } else if (editorTarget.mode === 'quick') {
              setQuickResult((prev) =>
                prev ? { ...prev, coverUrl, backCoverUrl } : prev
              );
            } else if (editorTarget.mode === 'quickBatch') {
              const targetId = editorTarget.itemId;
              setQuickBatchItems((prev) =>
                prev.map((it) =>
                  it.id === targetId ? { ...it, coverUrl, backCoverUrl } : it
                )
              );
            } else if (editorTarget.mode === 'importItem') {
              const targetId = editorTarget.itemId;
              setBundleItems((prev) =>
                prev.map((it) =>
                  it.id === targetId
                    ? {
                        ...it,
                        customFrontDataUrl: coverUrl || undefined,
                        customBackDataUrl: backCoverUrl || undefined,
                      }
                    : it
                )
              );
            } else {
              const targetId = editorTarget.tempId;
              setCandidates((prev) =>
                prev.map((c) =>
                  c.tempId === targetId
                    ? {
                        ...c,
                        localCoverDataUrl: coverUrl || undefined,
                        localBackCoverDataUrl: backCoverUrl || undefined,
                      }
                    : c
                )
              );
            }
          }}
        />
      )}
    </div>
  );
}
