import { Ps4Game, StorageDrive } from '../types/ps4';

const DB_NAME = 'ps4_vault_storage_v1';
const DB_VERSION = 1;
const COVERS_STORE = 'covers';
const STATE_STORE = 'state';

export interface StoredGameCovers {
  coverUrl?: string;
  backCoverUrl?: string;
  updatedAtMs: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(COVERS_STORE)) {
          db.createObjectStore(COVERS_STORE);
        }
        if (!db.objectStoreNames.contains(STATE_STORE)) {
          db.createObjectStore(STATE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('IndexedDB open failed'));
      };
    });
  }
  return dbPromise;
}

function isLocalDataUrl(url: string | undefined): boolean {
  return Boolean(url && url.startsWith('data:'));
}

export async function saveGameCovers(
  gameId: string,
  coverUrl?: string,
  backCoverUrl?: string
): Promise<void> {
  if (!gameId) return;
  try {
    const db = await openDb();
    const tx = db.transaction(COVERS_STORE, 'readwrite');
    const store = tx.objectStore(COVERS_STORE);
    const hasFront = isLocalDataUrl(coverUrl) || Boolean(coverUrl && coverUrl.trim());
    const hasBack = Boolean(backCoverUrl && backCoverUrl.trim());
    if (!hasFront && !hasBack) {
      store.delete(gameId);
    } else {
      const entry: StoredGameCovers = {
        coverUrl: coverUrl?.trim() || '',
        backCoverUrl: backCoverUrl?.trim() || '',
        updatedAtMs: Date.now(),
      };
      store.put(entry, gameId);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op if browser blocks IndexedDB
  }
}

export async function syncGameCoversBatch(games: Ps4Game[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(COVERS_STORE, 'readwrite');
    const store = tx.objectStore(COVERS_STORE);
    const now = Date.now();
    for (const g of games) {
      // Persist any custom/local front cover or any non-empty back cover (which Firestore omits)
      const keepFront = isLocalDataUrl(g.coverUrl) || (g.coverUrl && g.coverUrl.length > 900);
      const keepBack = Boolean(g.backCoverUrl && g.backCoverUrl.trim());
      if (keepFront || keepBack) {
        const entry: StoredGameCovers = {
          coverUrl: keepFront ? g.coverUrl : undefined,
          backCoverUrl: keepBack ? g.backCoverUrl : undefined,
          updatedAtMs: g.updatedAtMs || now,
        };
        store.put(entry, g.id);
      }
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op if browser blocks IndexedDB
  }
}

export async function deleteGameCovers(gameIds: string[]): Promise<void> {
  if (gameIds.length === 0) return;
  try {
    const db = await openDb();
    const tx = db.transaction(COVERS_STORE, 'readwrite');
    const store = tx.objectStore(COVERS_STORE);
    for (const id of gameIds) {
      store.delete(id);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export async function loadAllStoredCovers(): Promise<Map<string, StoredGameCovers>> {
  const map = new Map<string, StoredGameCovers>();
  try {
    const db = await openDb();
    const tx = db.transaction(COVERS_STORE, 'readonly');
    const store = tx.objectStore(COVERS_STORE);
    const req = store.openCursor();
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          map.set(String(cursor.key), cursor.value as StoredGameCovers);
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Return empty map if unavailable
  }
  return map;
}

export function mergeStoredCoversIntoGames(
  games: Ps4Game[],
  coverMap: Map<string, StoredGameCovers>
): Ps4Game[] {
  if (coverMap.size === 0) return games;
  let changed = false;
  const merged = games.map((g) => {
    const stored = coverMap.get(g.id);
    if (!stored) return g;
    const nextCover =
      !g.coverUrl && stored.coverUrl
        ? stored.coverUrl
        : isLocalDataUrl(stored.coverUrl) && !isLocalDataUrl(g.coverUrl)
          ? stored.coverUrl!
          : g.coverUrl;
    const nextBack = !g.backCoverUrl && stored.backCoverUrl ? stored.backCoverUrl : g.backCoverUrl;
    if (nextCover !== g.coverUrl || nextBack !== g.backCoverUrl) {
      changed = true;
      return {
        ...g,
        coverUrl: nextCover,
        backCoverUrl: nextBack,
        metadataLoaded: g.metadataLoaded || Boolean(nextCover || nextBack),
      };
    }
    return g;
  });
  return changed ? merged : games;
}

export async function saveIdbGames(games: Ps4Game[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STATE_STORE, 'readwrite');
    tx.objectStore(STATE_STORE).put(games, 'games');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function loadIdbGames(): Promise<Ps4Game[] | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STATE_STORE, 'readonly');
    const req = tx.objectStore(STATE_STORE).get('games');
    const result = await new Promise<unknown>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return Array.isArray(result) ? (result as Ps4Game[]) : null;
  } catch {
    return null;
  }
}

export async function saveIdbDrives(drives: StorageDrive[]): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STATE_STORE, 'readwrite');
    tx.objectStore(STATE_STORE).put(drives, 'drives');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}
