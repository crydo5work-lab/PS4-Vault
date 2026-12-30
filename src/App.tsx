import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { FolderSearch, Plus } from 'lucide-react';
import DatabaseView from './components/DatabaseView';
import DrivesView from './components/DrivesView';
import GameDetailDrawer from './components/GameDetailDrawer';
import Ps4Gallery3D from './components/Ps4Gallery3D';
import ScanDriveModal from './components/ScanDriveModal';
import { DEMO_DRIVES, DEMO_GAMES } from './data/demoLibrary';
import { auth, googleProvider, testConnection } from './firebase';
import {
  batchCreateFirestoreGames,
  deleteFirestoreDrive,
  deleteFirestoreGame,
  fetchFirestoreDrives,
  fetchFirestoreGames,
  loadLocalDrives,
  loadLocalGames,
  saveLocalDrives,
  saveLocalGames,
  updateFirestoreGameMetadata,
  updateFirestoreGamePersonal,
  upsertFirestoreDrive,
} from './services/vaultStorage';
import {
  deleteGameCovers,
  loadAllStoredCovers,
  loadIdbGames,
  mergeStoredCoversIntoGames,
  saveGameCovers,
  saveIdbDrives,
  saveIdbGames,
  syncGameCoversBatch,
} from './services/coverStore';
import {
  ActiveTab,
  GalleryLayout,
  GalleryTheme,
  ParsedScanCandidate,
  PlayStatus,
  Ps4Game,
  SortKey,
  StorageDrive,
} from './types/ps4';
import { getGalleryGridColumns } from './utils/galleryGrid';
import { sortGames } from './utils/gameSort';

interface EnrichApiResponse {
  metadata?: {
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
    backCoverUrl?: string;
    galleryCoverUrls?: string[];
    sourceUrl: string;
    notice?: string;
  };
  error?: string;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [games, setGames] = useState<Ps4Game[]>(() => loadLocalGames() ?? DEMO_GAMES);
  const [drives, setDrives] = useState<StorageDrive[]>(() => loadLocalDrives() ?? DEMO_DRIVES);

  const [activeTab, setActiveTab] = useState<ActiveTab>('gallery');
  const [theme, setTheme] = useState<GalleryTheme>('obsidian');
  const effectiveLayout: GalleryLayout = theme === 'walnut' ? 'shelf' : 'arc';

  // Focused game in 3D scene (always defaults to first visible game) vs open detail drawer
  const [focusedGameId, setFocusedGameId] = useState<string | null>(
    () => (loadLocalGames() ?? DEMO_GAMES)[0]?.id ?? null
  );
  const [detailGameId, setDetailGameId] = useState<string | null>(null);
  const [inspectBack, setInspectBack] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [driveFilter, setDriveFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('updated_desc');
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanModalMode, setScanModalMode] = useState<'import' | 'folder' | 'quick' | 'list' | 'manual'>('folder');
  const [selectedGameIds, setSelectedGameIds] = useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);

  const [isEnrichingId, setIsEnrichingId] = useState<string | null>(null);
  const [isEnrichingBatch, setIsEnrichingBatch] = useState(false);
  const [enrichProgress, setEnrichProgress] = useState<{ done: number; total: number } | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const idbHydratedRef = useRef(false);

  // Hydrate full library & high-resolution local/back covers from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [idbGames, coverMap] = await Promise.all([
          loadIdbGames(),
          loadAllStoredCovers(),
        ]);
        if (cancelled) return;
        setGames((prev) => {
          // If signed out and IndexedDB has a fuller list (e.g. localStorage hit quota), prefer it
          const base =
            !auth.currentUser && idbGames && idbGames.length > 0 ? idbGames : prev;
          return mergeStoredCoversIntoGames(base, coverMap);
        });
      } finally {
        if (!cancelled) {
          idbHydratedRef.current = true;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!idbHydratedRef.current) return;
    // Always preserve uploaded/cropped front covers & back covers locally (even when signed in)
    void syncGameCoversBatch(games);
    if (!user) {
      saveLocalGames(games);
      saveLocalDrives(drives);
      void saveIdbGames(games);
      void saveIdbDrives(drives);
    }
  }, [games, drives, user]);

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          const [cloudGames, cloudDrives, coverMap] = await Promise.all([
            fetchFirestoreGames(nextUser.uid),
            fetchFirestoreDrives(nextUser.uid),
            loadAllStoredCovers(),
          ]);
          if (cloudGames.length > 0 || cloudDrives.length > 0) {
            // Re-attach any locally stored custom/cropped covers & back covers that Firestore strips
            setGames(mergeStoredCoversIntoGames(cloudGames, coverMap));
            setDrives(cloudDrives);
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Cloud-Daten konnten nicht geladen werden.');
        }
      } else {
        const [idbGames, coverMap] = await Promise.all([
          loadIdbGames(),
          loadAllStoredCovers(),
        ]);
        const localFallback = idbGames && idbGames.length > 0 ? idbGames : (loadLocalGames() ?? DEMO_GAMES);
        setGames(mergeStoredCoversIntoGames(localFallback, coverMap));
        setDrives(loadLocalDrives() ?? DEMO_DRIVES);
      }
    });
    return unsub;
  }, [showToast]);

  const allDriveLabels = useMemo(() => {
    const set = new Set<string>();
    drives.forEach((d) => set.add(d.label));
    games.forEach((g) => {
      if (g.driveLabel) set.add(g.driveLabel);
    });
    return Array.from(set);
  }, [drives, games]);

  const filteredGalleryGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = games.filter((g) => {
      if (driveFilter !== 'ALL' && g.driveLabel !== driveFilter) return false;
      if (q) {
        const hay = `${g.title} ${g.cusaId} ${g.genre} ${g.developer} ${g.fileName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortGames(list, sortBy);
  }, [games, driveFilter, searchQuery, sortBy]);

  // Keep first game focused automatically when filtered list changes or nothing is focused
  useEffect(() => {
    if (filteredGalleryGames.length === 0) {
      setFocusedGameId(null);
      return;
    }
    const stillVisible = focusedGameId && filteredGalleryGames.some((g) => g.id === focusedGameId);
    if (!stillVisible) {
      setFocusedGameId(filteredGalleryGames[0].id);
    }
  }, [filteredGalleryGames, focusedGameId]);

  // Drop deleted IDs from selection automatically
  useEffect(() => {
    setSelectedGameIds((prev) => {
      if (prev.length === 0) return prev;
      const validIds = new Set(games.map((g) => g.id));
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [games]);

  const detailGame = useMemo(
    () => games.find((g) => g.id === detailGameId) ?? null,
    [games, detailGameId]
  );

  const missingMetadataCount = useMemo(
    () => games.filter((g) => !g.metadataLoaded).length,
    [games]
  );

  const hasUnsyncedLocal = useMemo(() => {
    if (!user) return false;
    return games.some((g) => g.ownerId !== user.uid);
  }, [games, user]);

  // Global keyboard navigation in 3D Gallery (Arrow keys, Enter, Escape)
  useEffect(() => {
    if (activeTab !== 'gallery' || scanModalOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (detailGameId) {
          e.preventDefault();
          setDetailGameId(null);
          setInspectBack(false);
        } else if (multiSelectMode || selectedGameIds.length > 0) {
          e.preventDefault();
          setSelectedGameIds([]);
          setMultiSelectMode(false);
        }
        return;
      }

      if (filteredGalleryGames.length === 0) return;

      if (e.key === ' ' && focusedGameId) {
        e.preventDefault();
        setMultiSelectMode(true);
        setSelectedGameIds((prev) =>
          prev.includes(focusedGameId)
            ? prev.filter((id) => id !== focusedGameId)
            : [...prev, focusedGameId]
        );
        return;
      }

      if (e.key === 'Enter') {
        if (focusedGameId) {
          e.preventDefault();
          if (multiSelectMode) {
            setSelectedGameIds((prev) =>
              prev.includes(focusedGameId)
                ? prev.filter((id) => id !== focusedGameId)
                : [...prev, focusedGameId]
            );
          } else {
            setDetailGameId(focusedGameId);
            setInspectBack(false);
          }
        }
        return;
      }

      const isArrow =
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown';
      if (!isArrow) return;

      e.preventDefault();
      const count = filteredGalleryGames.length;
      const curIdx = Math.max(
        0,
        filteredGalleryGames.findIndex((g) => g.id === focusedGameId)
      );
      const cols = getGalleryGridColumns(count, effectiveLayout, theme);

      let nextIdx = curIdx;
      if (effectiveLayout === 'arc') {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          nextIdx = (curIdx + 1) % count;
        } else {
          nextIdx = (curIdx - 1 + count) % count;
        }
      } else {
        if (e.key === 'ArrowRight') {
          nextIdx = (curIdx + 1) % count;
        } else if (e.key === 'ArrowLeft') {
          nextIdx = (curIdx - 1 + count) % count;
        } else if (e.key === 'ArrowDown') {
          nextIdx = curIdx + cols < count ? curIdx + cols : curIdx % cols;
        } else if (e.key === 'ArrowUp') {
          if (curIdx - cols >= 0) {
            nextIdx = curIdx - cols;
          } else {
            const col = curIdx % cols;
            const lastRowIdx = Math.floor((count - 1 - col) / cols) * cols + col;
            nextIdx = lastRowIdx < count ? lastRowIdx : count - 1;
          }
        }
      }

      const nextGame = filteredGalleryGames[nextIdx];
      if (nextGame) {
        setFocusedGameId(nextGame.id);
        setInspectBack(false);
        if (detailGameId) {
          setDetailGameId(nextGame.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    scanModalOpen,
    filteredGalleryGames,
    focusedGameId,
    detailGameId,
    effectiveLayout,
    theme,
    multiSelectMode,
    selectedGameIds.length,
  ]);

  const handleSwitchToGalleryTab = useCallback(() => {
    setActiveTab('gallery');
    setDetailGameId(null);
    setInspectBack(false);
    if (filteredGalleryGames[0]) {
      setFocusedGameId(filteredGalleryGames[0].id);
    }
  }, [filteredGalleryGames]);

  const handleChangeLayout = useCallback(
    (_nextLayout: GalleryLayout) => {
      setInspectBack(false);
    },
    []
  );

  const handleFocusGame = useCallback(
    (gameId: string | null) => {
      setFocusedGameId(gameId);
      setInspectBack(false);
      if (detailGameId && gameId) {
        setDetailGameId(gameId);
      }
    },
    [detailGameId]
  );

  const handleOpenGameDetail = useCallback((gameId: string) => {
    setFocusedGameId(gameId);
    setDetailGameId(gameId);
    setInspectBack(false);
  }, []);

  const enrichSingleGame = useCallback(
    async (
      target: Ps4Game,
      options?: { preserveLocalCover?: boolean; amazonUrl?: string; cusaId?: string }
    ): Promise<Ps4Game | null> => {
      setIsEnrichingId(target.id);
      try {
        const resp = await fetch('/api/ps4/enrich', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: options?.amazonUrl || options?.cusaId ? '' : target.title,
            fileName: options?.amazonUrl || options?.cusaId ? '' : target.fileName,
            cusaId: options?.cusaId ?? target.cusaId,
            amazonUrl: options?.amazonUrl || '',
          }),
        });
        const data = (await resp.json()) as EnrichApiResponse;
        if (!resp.ok || !data.metadata) {
          showToast(data.error || `Konnte Daten für „${target.title}“ nicht abrufen.`);
          return null;
        }

        const m = data.metadata;
        const keepLocal =
          options?.preserveLocalCover && Boolean(target.coverUrl.trim());
        const keepLocalBack =
          options?.preserveLocalCover && Boolean(target.backCoverUrl?.trim());
        const updated: Ps4Game = {
          ...target,
          title: m.title || target.title,
          cusaId: m.cusaId || target.cusaId,
          genre: m.genre || target.genre,
          releaseYear: m.releaseYear || target.releaseYear,
          developer: m.developer || target.developer,
          publisher: m.publisher || target.publisher,
          description: m.description || target.description,
          backCoverNote: m.backCoverNote || target.backCoverNote,
          uskRating: m.uskRating || target.uskRating,
          ratingScore: m.ratingScore || target.ratingScore,
          region: m.region || target.region,
          accentColor: m.accentColor || target.accentColor,
          coverUrl: keepLocal ? target.coverUrl : m.coverUrl || target.coverUrl,
          backCoverUrl: keepLocalBack
            ? target.backCoverUrl
            : m.backCoverUrl || target.backCoverUrl || '',
          sourceUrl: m.sourceUrl || target.sourceUrl,
          metadataLoaded: true,
          updatedAtMs: Date.now(),
        };

        setGames((prev) =>
          prev.map((g) => {
            if (g.id !== target.id) return g;
            const liveKeepLocal = options?.preserveLocalCover && Boolean(g.coverUrl.trim());
            const liveKeepBack = options?.preserveLocalCover && Boolean(g.backCoverUrl?.trim());
            return {
              ...g,
              title: m.title || g.title,
              cusaId: m.cusaId || g.cusaId,
              genre: m.genre || g.genre,
              releaseYear: m.releaseYear || g.releaseYear,
              developer: m.developer || g.developer,
              publisher: m.publisher || g.publisher,
              description: m.description || g.description,
              backCoverNote: m.backCoverNote || g.backCoverNote,
              uskRating: m.uskRating || g.uskRating,
              ratingScore: m.ratingScore || g.ratingScore,
              region: m.region || g.region,
              accentColor: m.accentColor || g.accentColor,
              coverUrl: liveKeepLocal ? g.coverUrl : m.coverUrl || g.coverUrl,
              backCoverUrl: liveKeepBack ? g.backCoverUrl : m.backCoverUrl || g.backCoverUrl || '',
              sourceUrl: m.sourceUrl || g.sourceUrl,
              metadataLoaded: true,
              updatedAtMs: Date.now(),
            };
          })
        );
        void saveGameCovers(updated.id, updated.coverUrl, updated.backCoverUrl);
        if (user && updated.ownerId === user.uid) {
          await updateFirestoreGameMetadata(user.uid, updated);
        }
        if (m.notice && !options?.preserveLocalCover) {
          showToast(m.notice);
        }
        return updated;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Verbindungsfehler beim Cover-Download.');
        return null;
      } finally {
        setIsEnrichingId(null);
      }
    },
    [user, showToast]
  );

  const enrichBatch = useCallback(
    async (targets: Ps4Game[]) => {
      if (targets.length === 0 || isEnrichingBatch) return;
      setIsEnrichingBatch(true);
      setEnrichProgress({ done: 0, total: targets.length });

      let done = 0;
      for (const item of targets) {
        await enrichSingleGame(item, { preserveLocalCover: true });
        done++;
        setEnrichProgress({ done, total: targets.length });
      }

      setIsEnrichingBatch(false);
      setEnrichProgress(null);
      showToast(`${done} PS4-Titel mit Covern & Spieltexten aktualisiert.`);
    },
    [enrichSingleGame, isEnrichingBatch, showToast]
  );

  const handleEnrichAllMissing = useCallback(() => {
    const targets = games.filter((g) => !g.metadataLoaded);
    void enrichBatch(targets);
  }, [games, enrichBatch]);

  const handleImportCandidates = useCallback(
    async (candidates: ParsedScanCandidate[], driveLabel: string, autoEnrich: boolean) => {
      const now = Date.now();
      const ownerId = user?.uid || 'local';
      const hasOnlyDemos = games.every((g) => g.id.startsWith('demo_'));

      const newGames: Ps4Game[] = candidates.map((c, index) => ({
        id: `ps4_${now}_${index}_${Math.random().toString(36).slice(2, 7)}`,
        ownerId,
        title: c.title,
        cusaId: c.cusaId,
        contentType: c.contentType,
        genre: '',
        releaseYear: '',
        developer: '',
        publisher: '',
        description: '',
        coverUrl: c.localCoverDataUrl || '',
        backCoverUrl: c.localBackCoverDataUrl || '',
        backCoverNote: '',
        region: c.region,
        version: c.version,
        firmware: c.firmware,
        fileName: c.fileName,
        filePath: c.filePath,
        driveLabel,
        fileSizeBytes: c.fileSizeBytes,
        uskRating: '',
        ratingScore: 0,
        playStatus: 'Offen',
        favorite: false,
        notes: '',
        metadataLoaded: false,
        sourceUrl: '',
        accentColor: '#0070D1',
        createdAtMs: now,
        updatedAtMs: now,
      }));

      const driveTotalBytes = newGames.reduce((acc, g) => acc + g.fileSizeBytes, 0);
      const driveId = `drv_${driveLabel.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 48)}`;
      const existingDrive = drives.find((d) => d.label === driveLabel);

      const nextDrive: StorageDrive = {
        id: existingDrive?.id || driveId,
        ownerId,
        label: driveLabel,
        totalFiles: (existingDrive?.totalFiles ?? 0) + newGames.length,
        totalBytes: (existingDrive?.totalBytes ?? 0) + driveTotalBytes,
        lastScannedAtMs: now,
      };

      setGames((prev) => (hasOnlyDemos ? newGames : [...newGames, ...prev]));
      setDrives((prev) => {
        const base = hasOnlyDemos ? [] : prev;
        const idx = base.findIndex((d) => d.label === driveLabel);
        if (idx >= 0) {
          const copy = [...base];
          copy[idx] = nextDrive;
          return copy;
        }
        return [nextDrive, ...base];
      });

      setDriveFilter(driveLabel);
      setActiveTab('gallery');
      if (newGames[0]) {
        setFocusedGameId(newGames[0].id);
        setDetailGameId(null);
      }

      if (user) {
        try {
          await batchCreateFirestoreGames(user.uid, newGames);
          await upsertFirestoreDrive(user.uid, nextDrive, Boolean(existingDrive));
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Fehler beim Speichern in Firestore.');
        }
      }

      if (autoEnrich) {
        void enrichBatch(newGames);
      } else {
        showToast(`${newGames.length} PS4-Downloads eingelesen.`);
      }
    },
    [user, games, drives, enrichBatch, showToast]
  );

  const handleQuickAddGame = useCallback(
    async (draft: Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>) => {
      const now = Date.now();
      const ownerId = user?.uid || 'local';
      const hasOnlyDemos = games.every((g) => g.id.startsWith('demo_'));
      const newGame: Ps4Game = {
        ...draft,
        id: `ps4_${now}_${Math.random().toString(36).slice(2, 7)}`,
        ownerId,
        createdAtMs: now,
        updatedAtMs: now,
      };
      const driveLabel = newGame.driveLabel || 'Externe Festplatte';
      const driveId = `drv_${driveLabel.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 48)}`;
      const existingDrive = drives.find((d) => d.label === driveLabel);
      const nextDrive: StorageDrive = {
        id: existingDrive?.id || driveId,
        ownerId,
        label: driveLabel,
        totalFiles: (existingDrive?.totalFiles ?? 0) + 1,
        totalBytes: (existingDrive?.totalBytes ?? 0) + (newGame.fileSizeBytes || 0),
        lastScannedAtMs: now,
      };

      setGames((prev) => (hasOnlyDemos ? [newGame] : [newGame, ...prev]));
      setDrives((prev) => {
        const base = hasOnlyDemos ? [] : prev;
        const idx = base.findIndex((d) => d.label === driveLabel);
        if (idx >= 0) {
          const copy = [...base];
          copy[idx] = nextDrive;
          return copy;
        }
        return [nextDrive, ...base];
      });
      setDriveFilter('ALL');
      setActiveTab('gallery');
      setFocusedGameId(newGame.id);
      setDetailGameId(newGame.id);
      setInspectBack(false);

      if (user) {
        try {
          await batchCreateFirestoreGames(user.uid, [newGame]);
          await upsertFirestoreDrive(user.uid, nextDrive, Boolean(existingDrive));
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Fehler beim Speichern in Firestore.');
        }
      }
      showToast(`„${newGame.title}“ mit Covern & Details hinzugefügt.`);
    },
    [user, games, drives, showToast]
  );

  const handleImportStructuredGames = useCallback(
    async (
      drafts: Array<Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>>,
      options?: { focusGallery?: boolean; label?: string }
    ) => {
      if (drafts.length === 0) return;
      const now = Date.now();
      const ownerId = user?.uid || 'local';
      const hasOnlyDemos = games.every((g) => g.id.startsWith('demo_'));

      const newGames: Ps4Game[] = drafts.map((draft, idx) => ({
        ...draft,
        id: `ps4_${now}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        ownerId,
        createdAtMs: now + idx,
        updatedAtMs: now + idx,
      }));

      // Aggregate per-drive stats
      const driveAdds = new Map<string, { files: number; bytes: number }>();
      for (const g of newGames) {
        const label = g.driveLabel || 'Externe Festplatte';
        const cur = driveAdds.get(label) ?? { files: 0, bytes: 0 };
        driveAdds.set(label, { files: cur.files + 1, bytes: cur.bytes + (g.fileSizeBytes || 0) });
      }

      const nextDrivesToUpsert: Array<{ drive: StorageDrive; exists: boolean }> = [];
      setDrives((prev) => {
        const base = hasOnlyDemos ? [] : [...prev];
        for (const [label, stats] of driveAdds.entries()) {
          const existingIdx = base.findIndex((d) => d.label === label);
          if (existingIdx >= 0) {
            const updated: StorageDrive = {
              ...base[existingIdx],
              totalFiles: base[existingIdx].totalFiles + stats.files,
              totalBytes: base[existingIdx].totalBytes + stats.bytes,
              lastScannedAtMs: now,
            };
            base[existingIdx] = updated;
            nextDrivesToUpsert.push({ drive: updated, exists: true });
          } else {
            const created: StorageDrive = {
              id: `drv_${label.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 48)}_${Math.random().toString(36).slice(2, 5)}`,
              ownerId,
              label,
              totalFiles: stats.files,
              totalBytes: stats.bytes,
              lastScannedAtMs: now,
            };
            base.unshift(created);
            nextDrivesToUpsert.push({ drive: created, exists: false });
          }
        }
        return base;
      });

      setGames((prev) => (hasOnlyDemos ? newGames : [...newGames, ...prev]));
      if (options?.focusGallery !== false && newGames[0]) {
        setDriveFilter('ALL');
        setActiveTab('gallery');
        setFocusedGameId(newGames[0].id);
        setDetailGameId(newGames.length === 1 ? newGames[0].id : null);
        setInspectBack(false);
      }

      if (user) {
        try {
          await batchCreateFirestoreGames(user.uid, newGames);
          for (const item of nextDrivesToUpsert) {
            await upsertFirestoreDrive(user.uid, item.drive, item.exists);
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Fehler beim Speichern in Firestore.');
        }
      }

      showToast(
        options?.label ||
          (newGames.length === 1
            ? `„${newGames[0].title}“ hinzugefügt.`
            : `${newGames.length} Spiele in die Sammlung importiert.`)
      );
    },
    [user, games, showToast]
  );

  const handleUpdatePersonal = useCallback(
    async (
      gameId: string,
      updates: { playStatus: PlayStatus; favorite: boolean; notes: string }
    ) => {
      setGames((prev) =>
        prev.map((g) =>
          g.id === gameId ? { ...g, ...updates, updatedAtMs: Date.now() } : g
        )
      );
      const target = games.find((g) => g.id === gameId);
      if (user && target && target.ownerId === user.uid) {
        await updateFirestoreGamePersonal(user.uid, gameId, updates);
      }
    },
    [games, user]
  );

  const handleUpdateMetadata = useCallback(
    async (updatedGame: Ps4Game) => {
      const stamped = { ...updatedGame, updatedAtMs: Date.now() };
      setGames((prev) => prev.map((g) => (g.id === stamped.id ? stamped : g)));
      // Persist front & back covers immediately in IndexedDB (never lost to quota or Firestore reload)
      await saveGameCovers(stamped.id, stamped.coverUrl, stamped.backCoverUrl);
      if (user && stamped.ownerId === user.uid) {
        await updateFirestoreGameMetadata(user.uid, stamped);
      }
      showToast('Spieldaten & Cover dauerhaft gespeichert.');
    },
    [user, showToast]
  );

  const handleDeleteGame = useCallback(
    async (gameId: string) => {
      const target = games.find((g) => g.id === gameId);
      setGames((prev) => prev.filter((g) => g.id !== gameId));
      setSelectedGameIds((prev) => prev.filter((id) => id !== gameId));
      if (detailGameId === gameId) setDetailGameId(null);
      if (focusedGameId === gameId) setFocusedGameId(null);
      void deleteGameCovers([gameId]);
      if (user && target && target.ownerId === user.uid) {
        await deleteFirestoreGame(user.uid, gameId);
      }
      showToast('Eintrag entfernt.');
    },
    [games, detailGameId, focusedGameId, user, showToast]
  );

  const handleToggleSelectGame = useCallback((gameId: string) => {
    setSelectedGameIds((prev) =>
      prev.includes(gameId) ? prev.filter((id) => id !== gameId) : [...prev, gameId]
    );
  }, []);

  const handleSetSelectedGames = useCallback((ids: string[]) => {
    setSelectedGameIds(Array.from(new Set(ids)));
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedGameIds([]);
    setMultiSelectMode(false);
  }, []);

  const handleBulkDeleteGames = useCallback(
    async (gameIds: string[]) => {
      if (gameIds.length === 0) return;
      const idSet = new Set(gameIds);
      const toDelete = games.filter((g) => idSet.has(g.id));
      setGames((prev) => prev.filter((g) => !idSet.has(g.id)));
      setSelectedGameIds([]);
      setMultiSelectMode(false);
      if (detailGameId && idSet.has(detailGameId)) {
        setDetailGameId(null);
        setInspectBack(false);
      }
      if (focusedGameId && idSet.has(focusedGameId)) {
        setFocusedGameId(null);
      }
      void deleteGameCovers(gameIds);
      if (user) {
        await Promise.all(
          toDelete
            .filter((g) => g.ownerId === user.uid)
            .map((g) => deleteFirestoreGame(user.uid, g.id))
        );
      }
      showToast(
        toDelete.length === 1
          ? '1 Spiel aus der Sammlung entfernt.'
          : `${toDelete.length} Spiele aus der Sammlung entfernt.`
      );
    },
    [games, detailGameId, focusedGameId, user, showToast]
  );

  const handleBulkUpdateStatus = useCallback(
    async (gameIds: string[], playStatus: PlayStatus) => {
      if (gameIds.length === 0) return;
      const idSet = new Set(gameIds);
      const now = Date.now();
      const targets = games.filter((g) => idSet.has(g.id));
      setGames((prev) =>
        prev.map((g) => (idSet.has(g.id) ? { ...g, playStatus, updatedAtMs: now } : g))
      );
      if (user) {
        await Promise.all(
          targets
            .filter((g) => g.ownerId === user.uid)
            .map((g) =>
              updateFirestoreGamePersonal(user.uid, g.id, {
                playStatus,
                favorite: g.favorite,
                notes: g.notes,
              })
            )
        );
      }
      showToast(`Status für ${targets.length} Spiele auf „${playStatus}“ gesetzt.`);
    },
    [games, user, showToast]
  );

  const handleBulkSetFavorite = useCallback(
    async (gameIds: string[], favorite: boolean) => {
      if (gameIds.length === 0) return;
      const idSet = new Set(gameIds);
      const now = Date.now();
      const targets = games.filter((g) => idSet.has(g.id));
      setGames((prev) =>
        prev.map((g) => (idSet.has(g.id) ? { ...g, favorite, updatedAtMs: now } : g))
      );
      if (user) {
        await Promise.all(
          targets
            .filter((g) => g.ownerId === user.uid)
            .map((g) =>
              updateFirestoreGamePersonal(user.uid, g.id, {
                playStatus: g.playStatus,
                favorite,
                notes: g.notes,
              })
            )
        );
      }
      showToast(
        favorite
          ? `${targets.length} Spiele als Favorit markiert.`
          : `Favoriten-Markierung für ${targets.length} Spiele entfernt.`
      );
    },
    [games, user, showToast]
  );

  const handleBulkEnrichGames = useCallback(
    (gameIds: string[]) => {
      if (gameIds.length === 0) return;
      const idSet = new Set(gameIds);
      const targets = games.filter((g) => idSet.has(g.id));
      void enrichBatch(targets);
    },
    [games, enrichBatch]
  );

  const handleDeleteDrive = useCallback(
    async (driveId: string, driveLabel: string) => {
      const toRemove = games.filter((g) => g.driveLabel === driveLabel);
      setDrives((prev) => prev.filter((d) => d.id !== driveId));
      setGames((prev) => prev.filter((g) => g.driveLabel !== driveLabel));
      if (driveFilter === driveLabel) setDriveFilter('ALL');

      if (user) {
        await deleteFirestoreDrive(user.uid, driveId);
        await Promise.all(
          toRemove
            .filter((g) => g.ownerId === user.uid)
            .map((g) => deleteFirestoreGame(user.uid, g.id))
        );
      }
      showToast(`Laufwerk „${driveLabel}“ entfernt.`);
    },
    [games, driveFilter, user, showToast]
  );

  const handleSignIn = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Mit Google Cloud-Vault verbunden.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Anmeldung fehlgeschlagen.');
    }
  }, [showToast]);

  const handleSignOut = useCallback(async () => {
    await signOut(auth);
    showToast('Abgemeldet.');
  }, [showToast]);

  const handleSyncLocalToCloud = useCallback(async () => {
    if (!user) return;
    setSyncBusy(true);
    try {
      const ownedGames = games.map((g) => ({ ...g, ownerId: user.uid }));
      await batchCreateFirestoreGames(user.uid, ownedGames);
      for (const drv of drives) {
        const ownedDrv = { ...drv, ownerId: user.uid };
        await upsertFirestoreDrive(user.uid, ownedDrv, false);
      }
      setGames(ownedGames);
      setDrives((prev) => prev.map((d) => ({ ...d, ownerId: user.uid })));
      showToast('Alle lokalen Daten erfolgreich in deinen Cloud-Vault übertragen.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cloud-Synchronisierung fehlgeschlagen.');
    } finally {
      setSyncBusy(false);
    }
  }, [user, games, drives, showToast]);

  const handleChangeTheme = useCallback(
    (nextTheme: GalleryTheme) => {
      setTheme(nextTheme);
      setInspectBack(false);
      if (filteredGalleryGames[0] && !focusedGameId) {
        setFocusedGameId(filteredGalleryGames[0].id);
      }
    },
    [filteredGalleryGames, focusedGameId]
  );

  const isWalnutHeader = activeTab === 'gallery' && theme === 'walnut';

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#090D15] text-slate-100">
      <header
        className={`h-[61px] shrink-0 px-6 lg:px-8 border-b flex items-center justify-between gap-8 transition-colors z-40 ${
          isWalnutHeader
            ? 'bg-[#14110F] border-[#2C231D]'
            : 'bg-[#090D15] border-white/10'
        }`}
      >
        <button
          type="button"
          onClick={handleSwitchToGalleryTab}
          className={`text-lg sm:text-xl font-semibold tracking-tight whitespace-nowrap shrink-0 text-left ${
            isWalnutHeader
              ? 'font-serif-display text-[#F4EFE6]'
              : 'font-display text-white'
          }`}
        >
          PS4 Vault
        </button>

        <nav className="flex items-center gap-6 sm:gap-8 text-sm font-medium">
          <button
            type="button"
            onClick={handleSwitchToGalleryTab}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activeTab === 'gallery'
                ? isWalnutHeader
                  ? 'text-[#F4EFE6] border-[#B49A67]'
                  : 'text-white border-[#3395FF]'
                : isWalnutHeader
                  ? 'text-[#B5A99A] hover:text-[#F4EFE6] border-transparent'
                  : 'text-slate-400 hover:text-white border-transparent'
            }`}
          >
            {isWalnutHeader ? '3D-Regal' : '3D-Galerie'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('database')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activeTab === 'database'
                ? 'text-white border-[#3395FF]'
                : isWalnutHeader
                  ? 'text-[#B5A99A] hover:text-[#F4EFE6] border-transparent'
                  : 'text-slate-400 hover:text-white border-transparent'
            }`}
          >
            Datenbank
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('drives')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activeTab === 'drives'
                ? 'text-white border-[#3395FF]'
                : isWalnutHeader
                  ? 'text-[#B5A99A] hover:text-[#F4EFE6] border-transparent'
                  : 'text-slate-400 hover:text-white border-transparent'
            }`}
          >
            Laufwerke
          </button>
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setScanModalMode('quick');
              setScanModalOpen(true);
            }}
            className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
              isWalnutHeader
                ? 'bg-[#211a14]/80 hover:bg-[#2c231b] border-[#C5A059]/45 text-[#F4EFE6]'
                : 'bg-white/5 hover:bg-white/10 border-white/15 text-white'
            }`}
          >
            <Plus className="w-4 h-4" />
            Neu hinzufügen
          </button>
          <button
            type="button"
            onClick={() => {
              setScanModalMode('folder');
              setScanModalOpen(true);
            }}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
              isWalnutHeader
                ? 'bg-[#B49A67] hover:bg-[#c5ac79] text-[#14110F]'
                : 'bg-[#0070D1] hover:bg-[#1982e0] text-white'
            }`}
          >
            <FolderSearch className="w-4 h-4" />
            Ordner scannen
          </button>
        </div>
      </header>

      <main className="flex-1 min-h-0 relative">
        {activeTab === 'gallery' && (
          <Ps4Gallery3D
            games={filteredGalleryGames}
            allDrives={allDriveLabels}
            focusedGameId={focusedGameId}
            detailOpen={Boolean(detailGame)}
            onFocusGame={handleFocusGame}
            onOpenGameDetail={handleOpenGameDetail}
            onCloseDetail={() => {
              setDetailGameId(null);
              setInspectBack(false);
            }}
            layout={effectiveLayout}
            onChangeLayout={handleChangeLayout}
            theme={theme}
            onChangeTheme={handleChangeTheme}
            inspectBack={inspectBack}
            onToggleInspectBack={() => setInspectBack((v) => !v)}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            driveFilter={driveFilter}
            onDriveFilterChange={setDriveFilter}
            sortBy={sortBy}
            onSortChange={setSortBy}
            missingMetadataCount={missingMetadataCount}
            isEnrichingBatch={isEnrichingBatch}
            enrichProgress={enrichProgress}
            onEnrichAllMissing={handleEnrichAllMissing}
            onOpenScanModal={() => setScanModalOpen(true)}
            selectedGameIds={selectedGameIds}
            multiSelectMode={multiSelectMode}
            onToggleMultiSelectMode={() => {
              setMultiSelectMode((prev) => {
                if (prev) setSelectedGameIds([]);
                return !prev;
              });
            }}
            onToggleSelectGame={handleToggleSelectGame}
            onSetSelectedGames={handleSetSelectedGames}
            onClearSelection={handleClearSelection}
            onBulkDeleteGames={handleBulkDeleteGames}
            onBulkUpdateStatus={handleBulkUpdateStatus}
            onBulkSetFavorite={handleBulkSetFavorite}
            onBulkEnrichGames={handleBulkEnrichGames}
          />
        )}

        {activeTab === 'database' && (
          <DatabaseView
            games={games}
            allDrives={allDriveLabels}
            onSelectAndOpen3D={(id) => {
              setFocusedGameId(id);
              setDetailGameId(id);
              setInspectBack(false);
              setActiveTab('gallery');
            }}
            onSelectDetail={(id) => {
              setFocusedGameId(id);
              setDetailGameId(id);
              setInspectBack(false);
            }}
            onEnrichSingle={async (g) => {
              await enrichSingleGame(g);
            }}
            onEnrichAllMissing={handleEnrichAllMissing}
            isEnrichingBatch={isEnrichingBatch}
            enrichProgress={enrichProgress}
            isEnrichingId={isEnrichingId}
            userEmail={authReady ? user?.email || null : null}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onSyncLocalToCloud={handleSyncLocalToCloud}
            hasUnsyncedLocal={hasUnsyncedLocal}
            syncBusy={syncBusy}
            selectedGameIds={selectedGameIds}
            onToggleSelectGame={handleToggleSelectGame}
            onSetSelectedGames={handleSetSelectedGames}
            onClearSelection={handleClearSelection}
            onBulkDeleteGames={handleBulkDeleteGames}
            onBulkUpdateStatus={handleBulkUpdateStatus}
            onBulkSetFavorite={handleBulkSetFavorite}
            onBulkEnrichGames={handleBulkEnrichGames}
            onImportGames={async (drafts, format) => {
              await handleImportStructuredGames(drafts, {
                focusGallery: false,
                label: `${drafts.length} Spiele aus ${format.toUpperCase()} importiert.`,
              });
            }}
            onOpenImportWithCovers={() => {
              setScanModalMode('import');
              setScanModalOpen(true);
            }}
            sortBy={sortBy}
            onSortChange={setSortBy}
          />
        )}

        {activeTab === 'drives' && (
          <DrivesView
            drives={drives}
            games={games}
            onOpenScanModal={() => setScanModalOpen(true)}
            onViewDriveInGallery={(label) => {
              setDriveFilter(label);
              setDetailGameId(null);
              setActiveTab('gallery');
            }}
            onDeleteDrive={handleDeleteDrive}
          />
        )}

        <GameDetailDrawer
          game={detailGame}
          inspectBack={inspectBack}
          onToggleInspectBack={() => setInspectBack((v) => !v)}
          onClose={() => {
            setDetailGameId(null);
            setInspectBack(false);
          }}
          onEnrichSingle={async (g, override) => {
            await enrichSingleGame(g, override);
          }}
          isEnrichingId={isEnrichingId}
          onUpdatePersonal={handleUpdatePersonal}
          onUpdateMetadata={handleUpdateMetadata}
          onDelete={handleDeleteGame}
        />

        {toastMessage && (
          <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-[#111827] border border-white/15 text-xs sm:text-sm text-white shadow-xl">
            {toastMessage}
          </div>
        )}
      </main>

      <ScanDriveModal
        isOpen={scanModalOpen}
        initialMode={scanModalMode}
        onClose={() => setScanModalOpen(false)}
        onImportCandidates={handleImportCandidates}
        onQuickAddGame={handleQuickAddGame}
        onBatchAddGames={async (drafts) => {
          await handleImportStructuredGames(drafts, { focusGallery: true });
        }}
      />
    </div>
  );
}
