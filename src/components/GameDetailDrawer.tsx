import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent } from 'react';
import {
  Disc,
  ExternalLink,
  Heart,
  ImagePlus,
  Pencil,
  RefreshCw,
  RotateCw,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ContentType, PlayStatus, Ps4Game } from '../types/ps4';
import { readAndResizeCoverFile, resolveRenderableCoverUrl } from '../utils/coverTexture';
import { formatBytes } from '../utils/ps4Parser';
import CoverEditorModal from './CoverEditorModal';

interface GameDetailDrawerProps {
  game: Ps4Game | null;
  inspectBack: boolean;
  onToggleInspectBack: () => void;
  onClose: () => void;
  onEnrichSingle: (
    game: Ps4Game,
    override?: { amazonUrl?: string; cusaId?: string }
  ) => Promise<void>;
  isEnrichingId: string | null;
  onUpdatePersonal: (
    gameId: string,
    updates: { playStatus: PlayStatus; favorite: boolean; notes: string }
  ) => Promise<void>;
  onUpdateMetadata: (updatedGame: Ps4Game) => Promise<void>;
  onDelete: (gameId: string) => Promise<void>;
}

const PLAY_STATUSES: PlayStatus[] = ['Offen', 'Spiele ich', 'Durchgespielt', 'Archiviert'];
const CONTENT_TYPES: ContentType[] = ['Spiel', 'Update', 'DLC', 'Theme', 'App'];

export default function GameDetailDrawer({
  game,
  inspectBack,
  onToggleInspectBack,
  onClose,
  onEnrichSingle,
  isEnrichingId,
  onUpdatePersonal,
  onUpdateMetadata,
  onDelete,
}: GameDetailDrawerProps) {
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverDropActive, setCoverDropActive] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [coverEditorOpen, setCoverEditorOpen] = useState(false);
  const [previewSide, setPreviewSide] = useState<'front' | 'back'>('front');
  const [quickLookupInput, setQuickLookupInput] = useState('');

  // Edit form fields
  const [titleDraft, setTitleDraft] = useState('');
  const [cusaDraft, setCusaDraft] = useState('');
  const [typeDraft, setTypeDraft] = useState<ContentType>('Spiel');
  const [genreDraft, setGenreDraft] = useState('');
  const [yearDraft, setYearDraft] = useState('');
  const [devDraft, setDevDraft] = useState('');
  const [pubDraft, setPubDraft] = useState('');
  const [coverDraft, setCoverDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [uskDraft, setUskDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (!game) return;
    setEditing(false);
    setConfirmDelete(false);
    setCoverError(null);
    setCoverEditorOpen(false);
    setPreviewSide('front');
    setQuickLookupInput('');
    setNotesDraft(game.notes || '');
    setTitleDraft(game.title);
    setCusaDraft(game.cusaId);
    setTypeDraft(game.contentType);
    setGenreDraft(game.genre);
    setYearDraft(game.releaseYear);
    setDevDraft(game.developer);
    setPubDraft(game.publisher);
    setCoverDraft(game.coverUrl);
    setDescDraft(game.description);
    setUskDraft(game.uskRating);
  }, [game]);

  useEffect(() => {
    setPreviewSide(inspectBack ? 'back' : 'front');
  }, [inspectBack]);

  if (!game) return null;

  const enrichingThis = isEnrichingId === game.id;

  const applyCoverFile = async (file: File, saveImmediately: boolean) => {
    if (!file.type.startsWith('image/')) {
      setCoverError('Bitte wähle eine Bilddatei (.jpg, .png, .webp).');
      return;
    }
    setUploadingCover(true);
    setCoverError(null);
    try {
      const dataUrl = await readAndResizeCoverFile(file);
      setCoverDraft(dataUrl);
      if (saveImmediately) {
        await onUpdateMetadata({
          ...game,
          coverUrl: dataUrl,
          metadataLoaded: true,
        });
      }
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : 'Cover konnte nicht geladen werden.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleCoverFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await applyCoverFile(file, !editing);
  };

  const handleCoverDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setCoverDropActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await applyCoverFile(file, !editing);
    }
  };

  const handleCoverInputPaste = async (e: ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          await applyCoverFile(file, false);
          return;
        }
      }
    }
  };

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      await onUpdatePersonal(game.id, {
        playStatus: game.playStatus,
        favorite: game.favorite,
        notes: notesDraft,
      });
    } finally {
      setSavingNotes(false);
    }
  };

  const handleSaveEdit = async () => {
    setSavingEdit(true);
    try {
      const cleanCover = coverDraft.trim();
      await onUpdateMetadata({
        ...game,
        title: titleDraft.trim() || game.title,
        cusaId: cusaDraft.trim().toUpperCase(),
        contentType: typeDraft,
        genre: genreDraft.trim(),
        releaseYear: yearDraft.trim(),
        developer: devDraft.trim(),
        publisher: pubDraft.trim(),
        coverUrl: cleanCover,
        description: descDraft.trim(),
        uskRating: uskDraft.trim(),
        metadataLoaded: game.metadataLoaded || Boolean(cleanCover || descDraft.trim()),
      });
      setEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const activePreviewUrl =
    previewSide === 'back' && game.backCoverUrl ? game.backCoverUrl : game.coverUrl;
  const previewCoverSrc = resolveRenderableCoverUrl(activePreviewUrl);

  const handleQuickLookup = async () => {
    const raw = quickLookupInput.trim();
    if (!raw || enrichingThis) return;
    if (/^https?:\/\/|amazon\.|amzn\.|a\.co/i.test(raw)) {
      await onEnrichSingle(game, { amazonUrl: raw });
    } else {
      await onEnrichSingle(game, { cusaId: raw });
    }
    setQuickLookupInput('');
  };

  return (
    <aside
      className="fixed top-[61px] right-0 bottom-0 w-full sm:w-[440px] z-30 bg-[#0d1320] border-l border-white/10 flex flex-col shadow-2xl"
      aria-label="Spieledetails"
    >
      {/* Hidden image upload input */}
      <input
        ref={coverFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        onChange={handleCoverFileChange}
        className="hidden"
      />

      {/* Top Bar of Drawer */}
      <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-mono text-slate-400 truncate tabular-nums">
            {[game.cusaId || 'PS4', game.contentType, game.region, formatBytes(game.fileSizeBytes)]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              onUpdatePersonal(game.id, {
                playStatus: game.playStatus,
                favorite: !game.favorite,
                notes: notesDraft,
              })
            }
            className={`p-2 rounded-lg transition-colors ${
              game.favorite
                ? 'text-rose-400 bg-rose-500/15'
                : 'text-slate-400 hover:text-white hover:bg-white/10'
            }`}
            aria-label={game.favorite ? 'Aus Favoriten entfernen' : 'Als Favorit markieren'}
          >
            <Heart className={`w-4 h-4 ${game.favorite ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className={`p-2 rounded-lg transition-colors ${
              editing
                ? 'text-[#3395FF] bg-[#0070D1]/15'
                : 'text-slate-400 hover:text-white hover:bg-white/10'
            }`}
            aria-label="Eintrag bearbeiten"
          >
            <Pencil className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Detailansicht schließen"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {!editing ? (
          <>
            {/* Cover + Core Header */}
            <div className="flex gap-4">
              <div className="shrink-0 w-28 space-y-1.5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setCoverDropActive(true);
                  }}
                  onDragLeave={() => setCoverDropActive(false)}
                  onDrop={handleCoverDrop}
                  onClick={() => coverFileInputRef.current?.click()}
                  title="Klicken oder Bild hierher ziehen, um eigenes Cover einzufügen"
                  className={`group relative w-28 aspect-[3/4] rounded-lg overflow-hidden bg-slate-950 border cursor-pointer transition-colors ${
                    coverDropActive
                      ? 'border-[#3395FF] ring-2 ring-[#3395FF]/40'
                      : 'border-white/12 hover:border-[#3395FF]'
                  }`}
                >
                  {previewCoverSrc ? (
                    <img
                      src={previewCoverSrc}
                      alt={game.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center bg-gradient-to-b from-slate-900 to-slate-950">
                      <Disc className="w-7 h-7 text-slate-500 mb-1.5" />
                      <span className="text-[11px] text-slate-400 leading-tight line-clamp-3">
                        {game.title}
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 py-1 px-1.5 bg-black/75 text-[10px] font-medium text-slate-100 flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <ImagePlus className="w-3 h-3" />
                    <span>{uploadingCover ? 'Lädt…' : 'Cover ändern'}</span>
                  </div>
                </div>
                {game.backCoverUrl && (
                  <div className="grid grid-cols-2 rounded-md bg-black/40 border border-white/10 p-0.5 text-[10px] font-medium">
                    <button
                      type="button"
                      onClick={() => setPreviewSide('front')}
                      className={`py-0.5 rounded transition-colors ${
                        previewSide === 'front' ? 'bg-[#0070D1] text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Vorne
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewSide('back')}
                      className={`py-0.5 rounded transition-colors ${
                        previewSide === 'back' ? 'bg-[#0070D1] text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Hinten
                    </button>
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 flex flex-col justify-between">
                <div>
                  <h2 className="font-display text-xl font-semibold text-white leading-snug text-balance">
                    {game.title}
                  </h2>
                  <p className="mt-1.5 text-xs text-slate-300">
                    {[game.genre, game.releaseYear, game.uskRating].filter(Boolean).join(' · ') ||
                      'PlayStation 4 Titel'}
                  </p>
                  {game.developer && (
                    <p className="mt-1 text-xs text-slate-400 truncate">
                      {game.developer}
                      {game.publisher && game.publisher !== game.developer
                        ? ` / ${game.publisher}`
                        : ''}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onEnrichSingle(game)}
                    disabled={enrichingThis}
                    className="px-3 py-1.5 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${enrichingThis ? 'animate-spin' : ''}`} />
                    {enrichingThis ? 'Lade…' : 'Cover & Text laden'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoverEditorOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#0070D1]/20 hover:bg-[#0070D1]/35 border border-[#3395FF]/35 text-[#93c5fd] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    Cover-Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => coverFileInputRef.current?.click()}
                    disabled={uploadingCover}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    Cover einfügen
                  </button>
                  <button
                    type="button"
                    onClick={onToggleInspectBack}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    {inspectBack ? 'Vorderseite' : 'Rückseite 3D'}
                  </button>
                </div>
              </div>
            </div>

            {/* Quick Amazon-Link / CUSA-ID Update Bar */}
            <div className="rounded-lg bg-[#090D15] border border-white/10 p-2.5 flex items-center gap-2">
              <input
                type="text"
                value={quickLookupInput}
                onChange={(e) => setQuickLookupInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickLookup();
                  }
                }}
                placeholder="CUSA-ID oder Amazon-Link einfügen…"
                className="flex-1 min-w-0 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none px-1.5"
              />
              <button
                type="button"
                disabled={!quickLookupInput.trim() || enrichingThis}
                onClick={() => void handleQuickLookup()}
                className="px-2.5 py-1.5 rounded-md bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap"
              >
                <Sparkles className={`w-3.5 h-3.5 ${enrichingThis ? 'animate-spin' : ''}`} />
                {enrichingThis ? 'Lädt…' : 'Laden'}
              </button>
            </div>

            {coverError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                {coverError}
              </p>
            )}

            {/* Synopsis */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="font-medium text-slate-300">Beschreibung</span>
                {game.ratingScore > 0 && (
                  <span className="font-mono tabular-nums text-slate-200">
                    Bewertung: {game.ratingScore}/100
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-200 leading-relaxed">
                {game.description ||
                  'Noch keine Spielbeschreibung vorhanden. Klicke oben auf „Cover & Text laden“, um passende Metadaten und das Cover abzurufen.'}
              </p>
              {game.sourceUrl && (
                <a
                  href={game.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[#3395FF] hover:underline"
                >
                  Quelle ansehen
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {/* Personal Status & Notes */}
            <div className="pt-4 border-t border-white/10 space-y-3">
              <span className="block text-xs font-medium text-slate-300">Sammlungs-Status</span>
              <div className="grid grid-cols-2 gap-1.5">
                {PLAY_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() =>
                      onUpdatePersonal(game.id, {
                        playStatus: st,
                        favorite: game.favorite,
                        notes: notesDraft,
                      })
                    }
                    className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-colors text-center ${
                      game.playStatus === st
                        ? 'bg-[#0070D1] text-white'
                        : 'bg-white/5 hover:bg-white/10 text-slate-300'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="personal-notes" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Persönliche Notiz
                </label>
                <textarea
                  id="personal-notes"
                  rows={2}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  maxLength={1000}
                  placeholder="z.B. Backport getestet, DLC installiert…"
                  className="w-full rounded-lg bg-[#090D15] border border-white/10 p-2.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-[#3395FF]"
                />
                {notesDraft !== (game.notes || '') && (
                  <button
                    type="button"
                    onClick={handleSaveNotes}
                    disabled={savingNotes}
                    className="mt-2 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingNotes ? 'Speichere…' : 'Notiz speichern'}
                  </button>
                )}
              </div>
            </div>

            {/* File / Hard Drive Details */}
            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <span className="block text-xs font-medium text-slate-300">
                Festplatten- & Paketdaten
              </span>
              <dl className="grid grid-cols-[105px_1fr] gap-y-2 gap-x-3 text-xs">
                <dt className="text-slate-400">Laufwerk</dt>
                <dd className="text-slate-200 truncate">{game.driveLabel || 'Lokal'}</dd>
                <dt className="text-slate-400">Dateiname</dt>
                <dd className="text-slate-200 font-mono break-all">{game.fileName || '—'}</dd>
                <dt className="text-slate-400">Pfad</dt>
                <dd className="text-slate-400 font-mono break-all">{game.filePath || '—'}</dd>
                <dt className="text-slate-400">Größe</dt>
                <dd className="text-slate-200 font-mono tabular-nums">
                  {formatBytes(game.fileSizeBytes)}
                </dd>
                <dt className="text-slate-400">Version / FW</dt>
                <dd className="text-slate-200 font-mono tabular-nums">
                  {[game.version || 'v01.00', game.firmware].filter(Boolean).join(' · ')}
                </dd>
              </dl>
            </div>
          </>
        ) : (
          /* Edit Form */
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Spieltitel</label>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-sm text-white focus:outline-none focus:border-[#3395FF]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">CUSA-ID</label>
                <input
                  type="text"
                  value={cusaDraft}
                  onChange={(e) => setCusaDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-sm font-mono text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Paket-Typ</label>
                <select
                  value={typeDraft}
                  onChange={(e) => setTypeDraft(e.target.value as ContentType)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-sm text-white focus:outline-none focus:border-[#3395FF]"
                >
                  {CONTENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Genre</label>
                <input
                  type="text"
                  value={genreDraft}
                  onChange={(e) => setGenreDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Jahr</label>
                <input
                  type="text"
                  value={yearDraft}
                  onChange={(e) => setYearDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs font-mono text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">USK</label>
                <input
                  type="text"
                  value={uskDraft}
                  onChange={(e) => setUskDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Entwickler</label>
                <input
                  type="text"
                  value={devDraft}
                  onChange={(e) => setDevDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Publisher</label>
                <input
                  type="text"
                  value={pubDraft}
                  onChange={(e) => setPubDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs text-white focus:outline-none focus:border-[#3395FF]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs text-slate-400">
                  Cover-Bild (URL, Bilddatei oder Strg+V)
                </label>
                <button
                  type="button"
                  onClick={() => coverFileInputRef.current?.click()}
                  disabled={uploadingCover}
                  className="text-xs text-[#3395FF] hover:underline flex items-center gap-1"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {uploadingCover ? 'Lädt…' : 'Bilddatei wählen'}
                </button>
              </div>
              <input
                type="text"
                value={coverDraft.startsWith('data:image/') ? '' : coverDraft}
                onChange={(e) => setCoverDraft(e.target.value)}
                onPaste={handleCoverInputPaste}
                placeholder={
                  coverDraft.startsWith('data:image/')
                    ? 'Lokales Cover-Bild hinterlegt (neue URL oder Bild einfügen zum Ersetzen)'
                    : 'https://… oder Bild per Strg+V einfügen'
                }
                className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs font-mono text-white focus:outline-none focus:border-[#3395FF]"
              />
              {coverDraft && (
                <div className="mt-2 flex items-center gap-3">
                  <img
                    src={resolveRenderableCoverUrl(coverDraft)}
                    alt="Cover-Vorschau"
                    referrerPolicy="no-referrer"
                    className="w-12 h-16 object-cover rounded border border-white/15 bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={() => setCoverDraft('')}
                    className="text-xs text-slate-400 hover:text-rose-300"
                  >
                    Cover entfernen
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Beschreibung</label>
              <textarea
                rows={4}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs text-white focus:outline-none focus:border-[#3395FF]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-white/5"
              >
                Abbrechen
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={savingEdit}
                className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-xs font-medium flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                {savingEdit ? 'Speichere…' : 'Änderungen speichern'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Footer Delete Action */}
      <div className="px-5 py-3 border-t border-white/10 flex items-center justify-between gap-3 bg-[#090D15]/70">
        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="text-xs text-slate-400 hover:text-rose-400 flex items-center gap-1.5 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Aus Sammlung entfernen
          </button>
        ) : (
          <div className="flex items-center justify-between w-full gap-2">
            <span className="text-xs text-rose-300">Wirklich löschen?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-1 rounded text-xs text-slate-300 hover:bg-white/10"
              >
                Nein
              </button>
              <button
                type="button"
                onClick={() => onDelete(game.id)}
                className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white"
              >
                Ja, löschen
              </button>
            </div>
          </div>
        )}
      </div>

      <CoverEditorModal
        isOpen={coverEditorOpen}
        gameTitle={game.title}
        regionLabel={game.region}
        initialFrontUrl={game.coverUrl}
        initialBackUrl={game.backCoverUrl || ''}
        initialSide={inspectBack ? 'back' : 'front'}
        onClose={() => setCoverEditorOpen(false)}
        onSave={async ({ coverUrl, backCoverUrl }) => {
          await onUpdateMetadata({
            ...game,
            coverUrl,
            backCoverUrl,
            metadataLoaded: game.metadataLoaded || Boolean(coverUrl || backCoverUrl),
          });
        }}
      />
    </aside>
  );
}
