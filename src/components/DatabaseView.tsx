import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  Cloud,
  Download,
  Heart,
  LogIn,
  LogOut,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { ContentType, PlayStatus, Ps4Game, SortKey } from '../types/ps4';
import { resolveRenderableCoverUrl } from '../utils/coverTexture';
import { SORT_OPTIONS, sortGames } from '../utils/gameSort';
import { exportGamesToCsv, exportGamesToJson, parseImportFile } from '../utils/importExport';
import { formatBytes } from '../utils/ps4Parser';

interface DatabaseViewProps {
  games: Ps4Game[];
  allDrives: string[];
  onSelectAndOpen3D: (gameId: string) => void;
  onSelectDetail: (gameId: string) => void;
  onEnrichSingle: (game: Ps4Game) => Promise<void>;
  onEnrichAllMissing: () => void;
  isEnrichingBatch: boolean;
  enrichProgress: { done: number; total: number } | null;
  isEnrichingId: string | null;
  userEmail: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncLocalToCloud: () => void;
  hasUnsyncedLocal: boolean;
  syncBusy: boolean;
  selectedGameIds: string[];
  onToggleSelectGame: (gameId: string) => void;
  onSetSelectedGames: (ids: string[]) => void;
  onClearSelection: () => void;
  onBulkDeleteGames: (ids: string[]) => Promise<void>;
  onBulkUpdateStatus: (ids: string[], status: PlayStatus) => Promise<void>;
  onBulkSetFavorite: (ids: string[], favorite: boolean) => Promise<void>;
  onBulkEnrichGames: (ids: string[]) => void;
  onImportGames: (
    drafts: Array<Omit<Ps4Game, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs'>>,
    format: 'csv' | 'json'
  ) => Promise<void>;
  onOpenImportWithCovers: () => void;
  sortBy: SortKey;
  onSortChange: (sort: SortKey) => void;
}

const PLAY_STATUSES: PlayStatus[] = ['Offen', 'Spiele ich', 'Durchgespielt', 'Archiviert'];

export default function DatabaseView({
  games,
  allDrives,
  onSelectAndOpen3D,
  onSelectDetail,
  onEnrichSingle,
  onEnrichAllMissing,
  isEnrichingBatch,
  enrichProgress,
  isEnrichingId,
  userEmail,
  onSignIn,
  onSignOut,
  onSyncLocalToCloud,
  hasUnsyncedLocal,
  syncBusy,
  selectedGameIds,
  onToggleSelectGame,
  onSetSelectedGames,
  onClearSelection,
  onBulkDeleteGames,
  onBulkUpdateStatus,
  onBulkSetFavorite,
  onBulkEnrichGames,
  onImportGames,
  onOpenImportWithCovers,
  sortBy,
  onSortChange,
}: DatabaseViewProps) {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ContentType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlayStatus | 'FAVORITES'>('ALL');
  const [driveFilter, setDriveFilter] = useState('ALL');
  const [genreFilter, setGenreFilter] = useState('ALL');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const allGenres = useMemo(() => {
    const set = new Set<string>();
    games.forEach((g) => {
      const cleaned = (g.genre || '').trim();
      if (cleaned) set.add(cleaned);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'de'));
  }, [games]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = games.filter((g) => {
      if (typeFilter !== 'ALL' && g.contentType !== typeFilter) return false;
      if (driveFilter !== 'ALL' && g.driveLabel !== driveFilter) return false;
      if (genreFilter !== 'ALL' && (g.genre || '').trim() !== genreFilter) return false;
      if (statusFilter === 'FAVORITES' && !g.favorite) return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'FAVORITES' && g.playStatus !== statusFilter)
        return false;
      if (q) {
        const hay = `${g.title} ${g.cusaId} ${g.genre} ${g.developer} ${g.fileName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortGames(list, sortBy);
  }, [games, search, typeFilter, statusFilter, driveFilter, genreFilter, sortBy]);

  const totalStorage = useMemo(
    () => filtered.reduce((acc, g) => acc + g.fileSizeBytes, 0),
    [filtered]
  );
  const missingCount = useMemo(() => games.filter((g) => !g.metadataLoaded).length, [games]);
  const selectedSet = useMemo(() => new Set(selectedGameIds), [selectedGameIds]);
  const filteredIds = useMemo(() => filtered.map((g) => g.id), [filtered]);
  const allFilteredSelected =
    filteredIds.length > 0 && filteredIds.every((id) => selectedSet.has(id));
  const selectedCount = selectedGameIds.length;
  const selectedTotalBytes = useMemo(
    () => games.filter((g) => selectedSet.has(g.id)).reduce((acc, g) => acc + g.fileSizeBytes, 0),
    [games, selectedSet]
  );

  const handleExportJson = () => exportGamesToJson(games);
  const handleExportCsv = () => exportGamesToCsv(games);

  const handleImportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    try {
      const parsed = await parseImportFile(file);
      if (parsed.games.length === 0) {
        setImportError(
          parsed.lookupLines.length > 0
            ? 'Diese Datei enthält reine Links/IDs ohne Spaltenköpfe — nutze dafür „Ordner scannen → CUSA / Amazon“.'
            : 'Keine gültigen Spiele-Einträge in der Datei gefunden.'
        );
        return;
      }
      await onImportGames(parsed.games, parsed.format);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Datei konnte nicht importiert werden.');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#090D15] px-6 lg:px-10 py-8">
      <div className="max-w-[1360px] mx-auto space-y-6">
        {/* Header & Cloud Sync Strip */}
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-white/10 pb-6">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Spiele-Datenbank
            </h1>
            <p className="mt-1.5 text-sm text-slate-400 tabular-nums">
              {filtered.length} Einträge · Gesamtgröße {formatBytes(totalStorage)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {userEmail ? (
              <div className="flex items-center gap-3 text-xs text-slate-300 bg-[#111827] border border-white/10 rounded-lg px-3.5 py-2">
                <Cloud className="w-4 h-4 text-[#3395FF]" />
                <span className="truncate max-w-[200px]">{userEmail}</span>
                {hasUnsyncedLocal && (
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={onSyncLocalToCloud}
                    className="text-[#3395FF] hover:underline font-medium flex items-center gap-1 whitespace-nowrap"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    {syncBusy ? 'Sichere…' : 'In Cloud sichern'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSignOut}
                  className="text-slate-400 hover:text-white flex items-center gap-1 whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Abmelden
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="px-3.5 py-2 rounded-lg bg-[#111827] hover:bg-[#172033] border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5 text-[#3395FF]" />
                Mit Google anmelden (Cloud-Vault)
              </button>
            )}

            {missingCount > 0 && (
              <button
                type="button"
                disabled={isEnrichingBatch}
                onClick={onEnrichAllMissing}
                className="px-3.5 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-50 text-xs font-medium text-white flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <Sparkles className={`w-3.5 h-3.5 ${isEnrichingBatch ? 'animate-spin' : ''}`} />
                {isEnrichingBatch && enrichProgress
                  ? `Lade ${enrichProgress.done}/${enrichProgress.total}`
                  : `${missingCount} fehlende Cover laden`}
              </button>
            )}

            <input
              ref={importInputRef}
              type="file"
              accept=".csv,.json,.tsv,.txt"
              onChange={(e) => void handleImportFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={onOpenImportWithCovers}
              className="px-3.5 py-2 rounded-lg bg-[#0070D1]/18 hover:bg-[#0070D1]/28 border border-[#3395FF]/40 text-xs font-medium text-[#dbeafe] flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-[#60A5FA]" />
              CSV / JSON + Cover-Ordner
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              JSON
            </button>
          </div>
        </div>

        {importError && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3">
            <span>{importError}</span>
            <button
              type="button"
              onClick={() => setImportError(null)}
              className="text-rose-300 hover:text-white"
              aria-label="Hinweis schließen"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Titel, CUSA-ID, Studio oder Dateiname…"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#111827] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#3395FF]"
            />
          </div>

          <div className="flex items-center p-1 rounded-lg bg-[#111827] border border-white/10">
            {(['ALL', 'Spiel', 'Update', 'DLC'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  typeFilter === t ? 'bg-[#0070D1] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t === 'ALL' ? 'Alle Typen' : t}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="Nach Status filtern"
            className="px-3 py-2 rounded-lg bg-[#111827] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-[#3395FF]"
          >
            <option value="ALL">Alle Status</option>
            <option value="FAVORITES">Nur Favoriten</option>
            <option value="Offen">Offen</option>
            <option value="Spiele ich">Spiele ich</option>
            <option value="Durchgespielt">Durchgespielt</option>
            <option value="Archiviert">Archiviert</option>
          </select>

          {allDrives.length > 0 && (
            <select
              value={driveFilter}
              onChange={(e) => setDriveFilter(e.target.value)}
              aria-label="Nach Laufwerk filtern"
              className="px-3 py-2 rounded-lg bg-[#111827] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-[#3395FF]"
            >
              <option value="ALL">Alle Laufwerke</option>
              {allDrives.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}

          {allGenres.length > 0 && (
            <select
              value={genreFilter}
              onChange={(e) => setGenreFilter(e.target.value)}
              aria-label="Nach Genre filtern"
              className="px-3 py-2 rounded-lg bg-[#111827] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-[#3395FF]"
            >
              <option value="ALL">Alle Genres</option>
              {allGenres.map((genre) => (
                <option key={genre} value={genre}>
                  {genre}
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortKey)}
            aria-label="Sortierung"
            className="px-3 py-2 rounded-lg bg-[#111827] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-[#3395FF]"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Bulk Actions Toolbar */}
        {selectedCount > 0 && (
          <div className="rounded-xl bg-[#0e1b30] border border-[#3395FF]/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
              <span className="font-semibold text-white tabular-nums">
                {selectedCount} ausgewählt
              </span>
              <span className="text-xs font-mono text-slate-300 tabular-nums">
                {formatBytes(selectedTotalBytes)}
              </span>
              <button
                type="button"
                onClick={() =>
                  allFilteredSelected
                    ? onClearSelection()
                    : onSetSelectedGames(Array.from(new Set([...selectedGameIds, ...filteredIds])))
                }
                className="text-xs text-[#60A5FA] hover:underline whitespace-nowrap"
              >
                {allFilteredSelected
                  ? 'Auswahl aufheben'
                  : `Alle ${filteredIds.length} gefilterten auswählen`}
              </button>
            </div>

            {!confirmBulkDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  defaultValue=""
                  aria-label="Status für Auswahl setzen"
                  onChange={(e) => {
                    const val = e.target.value as PlayStatus | '';
                    if (val) {
                      void onBulkUpdateStatus(selectedGameIds, val);
                      e.target.value = '';
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#090D15] border border-white/15 text-xs text-slate-200 focus:outline-none focus:border-[#3395FF]"
                >
                  <option value="">Status ändern…</option>
                  {PLAY_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => void onBulkSetFavorite(selectedGameIds, true)}
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/12 text-xs text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Heart className="w-3.5 h-3.5 text-rose-400" />
                  Favorit
                </button>

                <button
                  type="button"
                  disabled={isEnrichingBatch}
                  onClick={() => onBulkEnrichGames(selectedGameIds)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#0070D1]/25 hover:bg-[#0070D1]/40 disabled:opacity-50 border border-[#3395FF]/30 text-xs text-[#93c5fd] flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isEnrichingBatch ? 'animate-spin' : ''}`} />
                  Cover laden
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(true)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-xs font-medium text-rose-200 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Sammlung entfernen
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setConfirmBulkDelete(false);
                    onClearSelection();
                  }}
                  aria-label="Auswahl schließen"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-rose-200 font-medium">
                  {selectedCount === 1
                    ? '1 Spiel wirklich entfernen?'
                    : `${selectedCount} Spiele wirklich entfernen?`}
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-slate-200"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onBulkDeleteGames(selectedGameIds);
                    setConfirmBulkDelete(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white"
                >
                  Ja, löschen
                </button>
              </div>
            )}
          </div>
        )}

        {/* Table */}
        <div className="rounded-xl bg-[#111827] border border-white/10 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-xs font-medium text-slate-400">
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Alle gefilterten Spiele auswählen"
                      checked={allFilteredSelected}
                      onChange={() => {
                        setConfirmBulkDelete(false);
                        if (allFilteredSelected) {
                          const filteredSet = new Set(filteredIds);
                          onSetSelectedGames(selectedGameIds.filter((id) => !filteredSet.has(id)));
                        } else {
                          onSetSelectedGames(Array.from(new Set([...selectedGameIds, ...filteredIds])));
                        }
                      }}
                      className="rounded border-white/25 bg-slate-900 text-[#0070D1] cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() =>
                        onSortChange(sortBy === 'title_asc' ? 'title_desc' : 'title_asc')
                      }
                      className="inline-flex items-center gap-1 hover:text-white transition-colors"
                    >
                      Spiel
                      {sortBy === 'title_asc' && <ArrowUp className="w-3 h-3 text-[#3395FF]" />}
                      {sortBy === 'title_desc' && <ArrowDown className="w-3 h-3 text-[#3395FF]" />}
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => onSortChange('cusa_asc')}
                      className="inline-flex items-center gap-1 hover:text-white transition-colors"
                    >
                      CUSA-ID
                      {sortBy === 'cusa_asc' && <ArrowUp className="w-3 h-3 text-[#3395FF]" />}
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => onSortChange('genre_asc')}
                      className="inline-flex items-center gap-1 hover:text-white transition-colors"
                    >
                      Genre & Studio
                      {sortBy === 'genre_asc' && <ArrowUp className="w-3 h-3 text-[#3395FF]" />}
                    </button>
                  </th>
                  <th className="py-3 px-4">Laufwerk</th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => onSortChange('size_desc')}
                      className="inline-flex items-center gap-1 hover:text-white transition-colors"
                    >
                      Größe
                      {sortBy === 'size_desc' && <ArrowDown className="w-3 h-3 text-[#3395FF]" />}
                    </button>
                  </th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aktionen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8 text-sm">
                {filtered.map((game) => {
                  const isSelected = selectedSet.has(game.id);
                  return (
                  <tr
                    key={game.id}
                    onClick={() => onSelectDetail(game.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#0070D1]/12 hover:bg-[#0070D1]/18' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td
                      className="py-3 pl-4 pr-2 w-10"
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label={`${game.title} auswählen`}
                        checked={isSelected}
                        onChange={() => {
                          setConfirmBulkDelete(false);
                          onToggleSelectGame(game.id);
                        }}
                        className="rounded border-white/25 bg-slate-900 text-[#0070D1] cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3 min-w-[240px]">
                        <div className="w-10 h-14 rounded overflow-hidden bg-slate-950 border border-white/10 shrink-0">
                          {game.coverUrl ? (
                            <img
                              src={resolveRenderableCoverUrl(game.coverUrl)}
                              alt={game.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-slate-500">
                              PS4
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-white truncate max-w-[260px]">
                              {game.title}
                            </span>
                            {game.favorite && (
                              <Heart className="w-3.5 h-3.5 text-rose-400 fill-current shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5 truncate max-w-[280px]">
                            {game.contentType} · {game.version || 'v01.00'}
                            {game.releaseYear ? ` · ${game.releaseYear}` : ''}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {game.cusaId || '—'}
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-300">
                      <p className="truncate max-w-[190px]">{game.genre || '—'}</p>
                      <p className="text-slate-500 truncate max-w-[190px]">{game.developer || ''}</p>
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-300 truncate max-w-[180px]">
                      {game.driveLabel || 'Lokal'}
                    </td>

                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-200 tabular-nums whitespace-nowrap">
                      {formatBytes(game.fileSizeBytes)}
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                      {game.playStatus}
                    </td>

                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        {!game.metadataLoaded && (
                          <button
                            type="button"
                            disabled={isEnrichingId === game.id}
                            onClick={() => onEnrichSingle(game)}
                            className="px-2.5 py-1.5 rounded-md bg-[#0070D1]/20 hover:bg-[#0070D1]/35 text-[#60A5FA] text-xs font-medium transition-colors"
                          >
                            {isEnrichingId === game.id ? 'Lade…' : 'Cover laden'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectAndOpen3D(game.id)}
                          className="px-2.5 py-1.5 rounded-md bg-white/5 hover:bg-white/10 text-slate-200 text-xs font-medium inline-flex items-center gap-1 transition-colors"
                          title="In der 3D-Galerie fokussieren"
                        >
                          <Box className="w-3.5 h-3.5 text-[#3395FF]" />
                          3D
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}

                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-sm text-slate-400">
                      Keine PS4-Spiele entsprechen den aktuellen Filtern.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
