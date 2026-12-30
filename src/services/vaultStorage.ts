import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { ContentType, PlayStatus, Ps4Game, StorageDrive } from '../types/ps4';

const LOCAL_GAMES_KEY = 'ps4_vault_games_v1';
const LOCAL_DRIVES_KEY = 'ps4_vault_drives_v1';

const VALID_CONTENT_TYPES: ContentType[] = ['Spiel', 'Update', 'DLC', 'Theme', 'App'];
const VALID_PLAY_STATUSES: PlayStatus[] = ['Offen', 'Spiele ich', 'Durchgespielt', 'Archiviert'];

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `item_${Date.now()}`;
}

function clampStr(val: string | undefined, maxLen: number, fallback = ''): string {
  return (val ?? fallback).trim().slice(0, maxLen);
}

function sanitizeCusa(val: string | undefined): string {
  return (val ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
}

function sanitizeHexColor(val: string | undefined): string {
  if (val && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim();
  }
  return '#0070D1';
}

function sanitizeCoverUrl(val: string | undefined): string {
  const str = (val ?? '').trim();
  if (!str) return '';
  // Never store giant base64 data URLs inside Firestore (respect 1MB limit & blueprint maxLength: 1000)
  if (str.startsWith('data:') && str.length > 900) {
    return '';
  }
  return str.slice(0, 1000);
}

function toFirestoreGamePayload(game: Ps4Game, uid: string, isCreate: boolean) {
  const contentType: ContentType = VALID_CONTENT_TYPES.includes(game.contentType)
    ? game.contentType
    : 'Spiel';
  const playStatus: PlayStatus = VALID_PLAY_STATUSES.includes(game.playStatus)
    ? game.playStatus
    : 'Offen';

  const base = {
    ownerId: uid,
    title: clampStr(game.title, 160, 'Unbenanntes PS4-Spiel'),
    cusaId: sanitizeCusa(game.cusaId),
    contentType,
    genre: clampStr(game.genre, 60),
    releaseYear: clampStr(game.releaseYear, 10),
    developer: clampStr(game.developer, 100),
    publisher: clampStr(game.publisher, 100),
    description: clampStr(game.description, 2000),
    coverUrl: sanitizeCoverUrl(game.coverUrl),
    backCoverNote: clampStr(game.backCoverNote, 500),
    region: clampStr(game.region, 20, 'EUR'),
    version: clampStr(game.version, 30),
    firmware: clampStr(game.firmware, 20),
    fileName: clampStr(game.fileName, 300),
    filePath: clampStr(game.filePath, 600),
    driveLabel: clampStr(game.driveLabel, 80, 'Lokale Festplatte'),
    fileSizeBytes: Math.max(0, Math.min(2_000_000_000_000, Math.round(Number(game.fileSizeBytes) || 0))),
    uskRating: clampStr(game.uskRating, 20),
    ratingScore: Math.max(0, Math.min(100, Math.round(Number(game.ratingScore) || 0))),
    playStatus,
    favorite: Boolean(game.favorite),
    notes: clampStr(game.notes, 1000),
    metadataLoaded: Boolean(game.metadataLoaded),
    sourceUrl: clampStr(game.sourceUrl, 1000),
    accentColor: sanitizeHexColor(game.accentColor),
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    return {
      ...base,
      createdAt: serverTimestamp(),
    };
  }
  return base;
}

function fromTimestamp(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

export function loadLocalGames(): Ps4Game[] | null {
  try {
    const raw = localStorage.getItem(LOCAL_GAMES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocalGames(games: Ps4Game[]): void {
  try {
    localStorage.setItem(LOCAL_GAMES_KEY, JSON.stringify(games));
  } catch {
    // localStorage quota (~5 MB) reached due to high-res cover images.
    // Full images are safely persisted in IndexedDB (coverStore.ts); keep lightweight metadata here.
    try {
      const lightweight = games.map((g) => ({
        ...g,
        coverUrl: g.coverUrl && g.coverUrl.startsWith('data:') && g.coverUrl.length > 900 ? '' : g.coverUrl,
        backCoverUrl:
          g.backCoverUrl && g.backCoverUrl.startsWith('data:') && g.backCoverUrl.length > 900
            ? ''
            : g.backCoverUrl,
      }));
      localStorage.setItem(LOCAL_GAMES_KEY, JSON.stringify(lightweight));
    } catch {
      // Ignore if still unable to write
    }
  }
}

export function loadLocalDrives(): StorageDrive[] | null {
  try {
    const raw = localStorage.getItem(LOCAL_DRIVES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocalDrives(drives: StorageDrive[]): void {
  try {
    localStorage.setItem(LOCAL_DRIVES_KEY, JSON.stringify(drives));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchFirestoreGames(uid: string): Promise<Ps4Game[]> {
  const path = `users/${uid}/games`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(250)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        title: String(data.title ?? ''),
        cusaId: String(data.cusaId ?? ''),
        contentType: (data.contentType as ContentType) || 'Spiel',
        genre: String(data.genre ?? ''),
        releaseYear: String(data.releaseYear ?? ''),
        developer: String(data.developer ?? ''),
        publisher: String(data.publisher ?? ''),
        description: String(data.description ?? ''),
        coverUrl: String(data.coverUrl ?? ''),
        backCoverNote: String(data.backCoverNote ?? ''),
        region: String(data.region ?? 'EUR'),
        version: String(data.version ?? ''),
        firmware: String(data.firmware ?? ''),
        fileName: String(data.fileName ?? ''),
        filePath: String(data.filePath ?? ''),
        driveLabel: String(data.driveLabel ?? ''),
        fileSizeBytes: Number(data.fileSizeBytes ?? 0),
        uskRating: String(data.uskRating ?? ''),
        ratingScore: Number(data.ratingScore ?? 0),
        playStatus: (data.playStatus as PlayStatus) || 'Offen',
        favorite: Boolean(data.favorite),
        notes: String(data.notes ?? ''),
        metadataLoaded: Boolean(data.metadataLoaded),
        sourceUrl: String(data.sourceUrl ?? ''),
        accentColor: sanitizeHexColor(data.accentColor),
        createdAtMs: fromTimestamp(data.createdAt),
        updatedAtMs: fromTimestamp(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchFirestoreDrives(uid: string): Promise<StorageDrive[]> {
  const path = `users/${uid}/drives`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('lastScannedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        label: String(data.label ?? 'Laufwerk'),
        totalFiles: Number(data.totalFiles ?? 0),
        totalBytes: Number(data.totalBytes ?? 0),
        lastScannedAtMs: fromTimestamp(data.lastScannedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createFirestoreGame(uid: string, game: Ps4Game): Promise<void> {
  const gameId = sanitizeId(game.id);
  const path = `users/${uid}/games/${gameId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'games', gameId), toFirestoreGamePayload(game, uid, true));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function batchCreateFirestoreGames(uid: string, games: Ps4Game[]): Promise<void> {
  if (games.length === 0) return;
  const path = `users/${uid}/games`;
  try {
    const chunkSize = 200;
    for (let i = 0; i < games.length; i += chunkSize) {
      const chunk = games.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const game of chunk) {
        const gameId = sanitizeId(game.id);
        batch.set(
          doc(db, 'users', uid, 'games', gameId),
          toFirestoreGamePayload(game, uid, true)
        );
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateFirestoreGamePersonal(
  uid: string,
  gameId: string,
  fields: { playStatus: PlayStatus; favorite: boolean; notes: string }
): Promise<void> {
  const safeId = sanitizeId(gameId);
  const path = `users/${uid}/games/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'games', safeId), {
      playStatus: VALID_PLAY_STATUSES.includes(fields.playStatus) ? fields.playStatus : 'Offen',
      favorite: Boolean(fields.favorite),
      notes: clampStr(fields.notes, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateFirestoreGameMetadata(uid: string, game: Ps4Game): Promise<void> {
  const safeId = sanitizeId(game.id);
  const path = `users/${uid}/games/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'games', safeId), {
      title: clampStr(game.title, 160, 'Unbenanntes PS4-Spiel'),
      cusaId: sanitizeCusa(game.cusaId),
      contentType: VALID_CONTENT_TYPES.includes(game.contentType) ? game.contentType : 'Spiel',
      genre: clampStr(game.genre, 60),
      releaseYear: clampStr(game.releaseYear, 10),
      developer: clampStr(game.developer, 100),
      publisher: clampStr(game.publisher, 100),
      description: clampStr(game.description, 2000),
      coverUrl: sanitizeCoverUrl(game.coverUrl),
      backCoverNote: clampStr(game.backCoverNote, 500),
      region: clampStr(game.region, 20, 'EUR'),
      version: clampStr(game.version, 30),
      firmware: clampStr(game.firmware, 20),
      fileName: clampStr(game.fileName, 300),
      filePath: clampStr(game.filePath, 600),
      driveLabel: clampStr(game.driveLabel, 80, 'Lokale Festplatte'),
      fileSizeBytes: Math.max(0, Math.min(2_000_000_000_000, Math.round(Number(game.fileSizeBytes) || 0))),
      uskRating: clampStr(game.uskRating, 20),
      ratingScore: Math.max(0, Math.min(100, Math.round(Number(game.ratingScore) || 0))),
      playStatus: VALID_PLAY_STATUSES.includes(game.playStatus) ? game.playStatus : 'Offen',
      favorite: Boolean(game.favorite),
      notes: clampStr(game.notes, 1000),
      metadataLoaded: Boolean(game.metadataLoaded),
      sourceUrl: clampStr(game.sourceUrl, 1000),
      accentColor: sanitizeHexColor(game.accentColor),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreGame(uid: string, gameId: string): Promise<void> {
  const safeId = sanitizeId(gameId);
  const path = `users/${uid}/games/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'games', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertFirestoreDrive(
  uid: string,
  drive: StorageDrive,
  existsAlready: boolean
): Promise<void> {
  const safeId = sanitizeId(drive.id);
  const path = `users/${uid}/drives/${safeId}`;
  try {
    if (existsAlready) {
      await updateDoc(doc(db, 'users', uid, 'drives', safeId), {
        label: clampStr(drive.label, 80, 'Lokale Festplatte'),
        totalFiles: Math.max(0, Math.min(100_000, Math.round(drive.totalFiles))),
        totalBytes: Math.max(0, Math.min(50_000_000_000_000, Math.round(drive.totalBytes))),
        lastScannedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', uid, 'drives', safeId), {
        ownerId: uid,
        label: clampStr(drive.label, 80, 'Lokale Festplatte'),
        totalFiles: Math.max(0, Math.min(100_000, Math.round(drive.totalFiles))),
        totalBytes: Math.max(0, Math.min(50_000_000_000_000, Math.round(drive.totalBytes))),
        lastScannedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreDrive(uid: string, driveId: string): Promise<void> {
  const safeId = sanitizeId(driveId);
  const path = `users/${uid}/drives/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'drives', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
