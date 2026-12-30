import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  Check,
  ImagePlus,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { resolveRenderableCoverUrl } from '../utils/coverTexture';

type CoverSide = 'front' | 'back';

interface CoverEditorState {
  sourceUrl: string;
  dirty: boolean;
  zoom: number;
  offsetX: number; // fraction of canvas width
  offsetY: number; // fraction of canvas height
  baseRotation: number; // 0, 90, 180, 270
  tiltDeg: number; // -15..15
  brightness: number; // 60..140
  contrast: number; // 60..140
  showPs4Header: boolean;
}

export interface CoverEditorModalProps {
  isOpen: boolean;
  gameTitle: string;
  regionLabel?: string;
  initialFrontUrl: string;
  initialBackUrl?: string;
  initialSide?: CoverSide;
  onClose: () => void;
  onSave: (result: { coverUrl: string; backCoverUrl: string }) => void | Promise<void>;
}

const EXPORT_W = 512;
const EXPORT_H = 682;

function defaultSideState(url: string, side: CoverSide): CoverEditorState {
  return {
    sourceUrl: (url || '').trim(),
    dirty: false,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    baseRotation: 0,
    tiltDeg: 0,
    brightness: 100,
    contrast: 100,
    showPs4Header: side === 'front',
  };
}

function drawPs4HeaderPreview(
  ctx: CanvasRenderingContext2D,
  width: number,
  regionLabel: string
) {
  const headerH = 52;
  const grad = ctx.createLinearGradient(0, 0, width, headerH);
  grad.addColorStop(0, '#003791');
  grad.addColorStop(0.6, '#0055C4');
  grad.addColorStop(1, '#0070D1');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, headerH);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.fillRect(0, headerH - 2, width, 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 23px "Outfit", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('PS4', 22, headerH / 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.font = '500 12px "IBM Plex Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(regionLabel || 'EUR', width - 20, headerH / 2);
  ctx.textAlign = 'left';
}

function drawCroppedToCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  state: CoverEditorState,
  regionLabel: string,
  includeGuides: boolean,
  bakeHeader: boolean
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#090D15';
  ctx.fillRect(0, 0, w, h);

  const isRotated90 = Math.abs(state.baseRotation % 180) === 90;
  const effW = isRotated90 ? img.naturalHeight : img.naturalWidth;
  const effH = isRotated90 ? img.naturalWidth : img.naturalHeight;

  const coverScale = Math.max(w / Math.max(1, effW), h / Math.max(1, effH));
  const scale = coverScale * state.zoom;

  ctx.save();
  ctx.filter = `brightness(${state.brightness}%) contrast(${state.contrast}%)`;
  ctx.translate(w / 2 + state.offsetX * w, h / 2 + state.offsetY * h);
  ctx.rotate(((state.baseRotation + state.tiltDeg) * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();

  if (bakeHeader && state.showPs4Header) {
    drawPs4HeaderPreview(ctx, w, regionLabel);
  } else if (includeGuides && state.showPs4Header) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    drawPs4HeaderPreview(ctx, w, regionLabel);
    ctx.restore();
  }

  if (includeGuides) {
    // Subtle rule-of-thirds crop guides
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    [w / 3, (w * 2) / 3].forEach((x) => {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    });
    [h / 3, (h * 2) / 3].forEach((y) => {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    });
    ctx.restore();
  }
}

export default function CoverEditorModal({
  isOpen,
  gameTitle,
  regionLabel = 'EUR',
  initialFrontUrl,
  initialBackUrl = '',
  initialSide = 'front',
  onClose,
  onSave,
}: CoverEditorModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImgsRef = useRef<{ front: HTMLImageElement | null; back: HTMLImageElement | null }>({
    front: null,
    back: null,
  });
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const [activeSide, setActiveSide] = useState<CoverSide>(initialSide);
  const [frontState, setFrontState] = useState<CoverEditorState>(() =>
    defaultSideState(initialFrontUrl, 'front')
  );
  const [backState, setBackState] = useState<CoverEditorState>(() =>
    defaultSideState(initialBackUrl, 'back')
  );
  const [urlInput, setUrlInput] = useState('');
  const [loadStatus, setLoadStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showGuides, setShowGuides] = useState(true);
  const [dragOverStage, setDragOverStage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [imgVersion, setImgVersion] = useState(0);

  // Reset state each time the modal opens
  useEffect(() => {
    if (!isOpen) return;
    loadedImgsRef.current = { front: null, back: null };
    setActiveSide(initialSide);
    setFrontState(defaultSideState(initialFrontUrl, 'front'));
    setBackState(defaultSideState(initialBackUrl, 'back'));
    setErrorMsg(null);
    setSaving(false);
    setImgVersion((v) => v + 1);
  }, [isOpen, initialFrontUrl, initialBackUrl, initialSide]);

  const currentState = activeSide === 'front' ? frontState : backState;
  const setCurrentState = useCallback(
    (updater: (prev: CoverEditorState) => CoverEditorState) => {
      if (activeSide === 'front') {
        setFrontState(updater);
      } else {
        setBackState(updater);
      }
    },
    [activeSide]
  );

  // Sync URL field when switching side
  useEffect(() => {
    if (!isOpen) return;
    const url = currentState.sourceUrl;
    setUrlInput(url.startsWith('data:image/') ? '' : url);
    setErrorMsg(null);
  }, [activeSide, isOpen, currentState.sourceUrl]);

  // Load current image for CORS-safe canvas manipulation
  useEffect(() => {
    if (!isOpen) return;
    const raw = currentState.sourceUrl.trim();
    if (!raw) {
      loadedImgsRef.current[activeSide] = null;
      setLoadStatus('idle');
      setImgVersion((v) => v + 1);
      return;
    }

    let cancelled = false;
    setLoadStatus('loading');
    setErrorMsg(null);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (cancelled) return;
      loadedImgsRef.current[activeSide] = img;
      setLoadStatus('ready');
      setImgVersion((v) => v + 1);
    };
    img.onerror = () => {
      if (cancelled) return;
      loadedImgsRef.current[activeSide] = null;
      setLoadStatus('error');
      setErrorMsg('Bild konnte nicht geladen werden. Bitte Datei hochladen oder andere URL prüfen.');
      setImgVersion((v) => v + 1);
    };
    img.src = resolveRenderableCoverUrl(raw);

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeSide, currentState.sourceUrl]);

  // Also preload the opposite side silently if it has an URL and isn't loaded yet
  useEffect(() => {
    if (!isOpen) return;
    const otherSide: CoverSide = activeSide === 'front' ? 'back' : 'front';
    const otherUrl = (otherSide === 'front' ? frontState : backState).sourceUrl.trim();
    if (!otherUrl || loadedImgsRef.current[otherSide]) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      loadedImgsRef.current[otherSide] = img;
    };
    img.src = resolveRenderableCoverUrl(otherUrl);
  }, [isOpen, activeSide, frontState, backState]);

  // Redraw interactive preview canvas
  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const img = loadedImgsRef.current[activeSide];
    if (!img) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#090D15';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }
    drawCroppedToCanvas(canvas, img, currentState, regionLabel, showGuides, false);
  }, [isOpen, activeSide, currentState, regionLabel, showGuides, imgVersion]);

  if (!isOpen) return null;

  const loadLocalFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Bitte wähle eine Bilddatei (.jpg, .png, .webp).');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setErrorMsg('Bilddatei ist größer als 20 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCurrentState(() => ({
          ...defaultSideState(reader.result as string, activeSide),
          dirty: true,
        }));
        setUrlInput('');
        setErrorMsg(null);
      }
    };
    reader.onerror = () => setErrorMsg('Datei konnte nicht gelesen werden.');
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) loadLocalFile(file);
  };

  const handleStageDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOverStage(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) loadLocalFile(file);
  };

  const handleUrlPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          loadLocalFile(file);
          return;
        }
      }
    }
  };

  const handleApplyUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setCurrentState(() => ({
      ...defaultSideState(trimmed, activeSide),
      dirty: true,
    }));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!loadedImgsRef.current[activeSide]) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      ox: currentState.offsetX,
      oy: currentState.offsetY,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const dx = (e.clientX - dragStartRef.current.x) / Math.max(1, rect.width);
    const dy = (e.clientY - dragStartRef.current.y) / Math.max(1, rect.height);
    setCurrentState((prev) => ({
      ...prev,
      dirty: true,
      offsetX: Math.max(-1.6, Math.min(1.6, dragStartRef.current!.ox + dx)),
      offsetY: Math.max(-1.6, Math.min(1.6, dragStartRef.current!.oy + dy)),
    }));
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    if (!loadedImgsRef.current[activeSide]) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 0.08 : -0.08;
    setCurrentState((prev) => ({
      ...prev,
      dirty: true,
      zoom: Math.max(0.5, Math.min(4.5, Number((prev.zoom + factor).toFixed(2)))),
    }));
  };

  // One-click preset for cropping a wrap-around retail PS4 scan (Back | Spine | Front)
  const applyHalfPreset = (half: 'full' | 'left' | 'right') => {
    const img = loadedImgsRef.current[activeSide];
    if (!img) return;
    const isRotated90 = Math.abs(currentState.baseRotation % 180) === 90;
    const effW = isRotated90 ? img.naturalHeight : img.naturalWidth;
    const effH = isRotated90 ? img.naturalWidth : img.naturalHeight;
    const imgAspect = effW / Math.max(1, effH);
    const targetAspect = EXPORT_W / EXPORT_H;

    if (half === 'full') {
      setCurrentState((prev) => ({
        ...prev,
        dirty: true,
        zoom: 1,
        offsetX: 0,
        offsetY: 0,
      }));
      return;
    }

    // Zoom so the crop shows the left (back) or right (front) half cleanly
    const targetShift = imgAspect > targetAspect ? (imgAspect / targetAspect - 1) * 0.48 : 0.42;
    setCurrentState((prev) => ({
      ...prev,
      dirty: true,
      zoom: imgAspect > 1.25 ? 1.0 : 1.9,
      offsetX: half === 'left' ? targetShift : -targetShift,
      offsetY: 0,
    }));
  };

  const exportSide = (side: CoverSide, state: CoverEditorState, fallbackUrl: string): string => {
    if (!state.sourceUrl.trim()) return '';
    if (!state.dirty) return fallbackUrl;
    const img = loadedImgsRef.current[side];
    if (!img) return state.sourceUrl.trim();
    const out = document.createElement('canvas');
    out.width = EXPORT_W;
    out.height = EXPORT_H;
    drawCroppedToCanvas(out, img, state, regionLabel, false, side === 'front' && state.showPs4Header);
    return out.toDataURL('image/jpeg', 0.85);
  };

  const handleConfirmSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const coverUrl = exportSide('front', frontState, initialFrontUrl);
      const backCoverUrl = exportSide('back', backState, initialBackUrl);
      await onSave({ coverUrl, backCoverUrl });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Cover konnte nicht exportiert werden (evtl. CORS).'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/82 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Cover-Editor"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92vh] rounded-xl bg-[#0d1320] border border-white/15 flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-white flex items-center gap-2">
              <Scissors className="w-4 h-4 text-[#3395FF]" />
              Cover-Editor
            </h2>
            <p className="text-xs text-slate-400 truncate mt-0.5">{gameTitle}</p>
          </div>

          {/* Front / Back Switcher */}
          <div className="flex items-center p-1 rounded-lg bg-[#090D15] border border-white/10">
            <button
              type="button"
              onClick={() => setActiveSide('front')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                activeSide === 'front'
                  ? 'bg-[#0070D1] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Vorderseite
            </button>
            <button
              type="button"
              onClick={() => setActiveSide('back')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                activeSide === 'back'
                  ? 'bg-[#0070D1] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Rückseite
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cover-Editor schließen"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 md:grid-cols-[360px_1fr] gap-6 items-start">
          {/* Interactive Crop Canvas Stage */}
          <div className="flex flex-col items-center gap-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverStage(true);
              }}
              onDragLeave={() => setDragOverStage(false)}
              onDrop={handleStageDrop}
              className={`relative w-[300px] sm:w-[324px] aspect-[3/4] rounded-lg overflow-hidden border bg-[#090D15] shadow-xl transition-colors ${
                dragOverStage ? 'border-[#3395FF] ring-2 ring-[#3395FF]/40' : 'border-white/20'
              }`}
            >
              <canvas
                ref={canvasRef}
                width={EXPORT_W}
                height={EXPORT_H}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheel}
                className={`w-full h-full block touch-none ${
                  loadStatus === 'ready' ? 'cursor-grab active:cursor-grabbing' : ''
                }`}
              />

              {loadStatus === 'idle' && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-400 hover:text-white hover:bg-white/[0.03] transition-colors"
                >
                  <ImagePlus className="w-10 h-10 mb-2.5 text-[#3395FF]" />
                  <p className="text-sm font-medium text-slate-200">
                    {activeSide === 'front'
                      ? 'Vorderseite hochladen oder hierher ziehen'
                      : 'Rückseite hochladen oder hierher ziehen'}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {activeSide === 'back'
                      ? 'Ohne eigenes Bild wird die automatische Info-Rückseite genutzt.'
                      : 'JPG, PNG oder WebP'}
                  </p>
                </button>
              )}

              {loadStatus === 'loading' && (
                <div className="absolute inset-0 bg-[#090D15]/80 flex items-center justify-center text-xs text-slate-300">
                  Lade Bild…
                </div>
              )}
            </div>

            <p className="text-xs text-slate-400 text-center">
              Im Bild ziehen zum Verschieben · Mausrad zum Zoomen (3:4 PS4-Format)
            </p>
          </div>

          {/* Controls Panel */}
          <div className="space-y-5">
            {/* Source Controls */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Bild hochladen
                </button>
                {currentState.sourceUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      loadedImgsRef.current[activeSide] = null;
                      setCurrentState((prev) => ({
                        ...defaultSideState('', activeSide),
                        dirty: true,
                        showPs4Header: prev.showPs4Header,
                      }));
                      setUrlInput('');
                    }}
                    className="px-3 py-2 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 text-xs text-slate-300 hover:text-rose-200 flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Seite entfernen
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onPaste={handleUrlPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyUrl();
                    }
                  }}
                  placeholder="Cover-URL (https://…) oder Bild per Strg+V einfügen"
                  className="flex-1 px-3 py-2 rounded-lg bg-[#090D15] border border-white/12 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-[#3395FF]"
                />
                <button
                  type="button"
                  onClick={handleApplyUrl}
                  className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white whitespace-nowrap"
                >
                  Laden
                </button>
              </div>

              {errorMsg && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                  {errorMsg}
                </p>
              )}
            </div>

            {/* Crop Presets (handy for full wrap-around scans!) */}
            <div className="pt-4 border-t border-white/10 space-y-2.5">
              <span className="block text-xs font-medium text-slate-300">
                Ausschnitt-Schnellwahl (z.B. für Gesamt-Scans)
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={loadStatus !== 'ready'}
                  onClick={() => applyHalfPreset('full')}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-white/10 text-xs text-slate-200"
                >
                  Zentriert füllen
                </button>
                <button
                  type="button"
                  disabled={loadStatus !== 'ready'}
                  onClick={() => applyHalfPreset('left')}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-white/10 text-xs text-slate-200"
                >
                  Linke Hälfte (Rückseite)
                </button>
                <button
                  type="button"
                  disabled={loadStatus !== 'ready'}
                  onClick={() => applyHalfPreset('right')}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-white/10 text-xs text-slate-200"
                >
                  Rechte Hälfte (Vorderseite)
                </button>
              </div>
            </div>

            {/* Transform Sliders */}
            <div className="pt-4 border-t border-white/10 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">Zoom</span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {Math.round(currentState.zoom * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={400}
                  step={2}
                  value={Math.round(currentState.zoom * 100)}
                  onChange={(e) =>
                    setCurrentState((prev) => ({
                      ...prev,
                      dirty: true,
                      zoom: Number(e.target.value) / 100,
                    }))
                  }
                  className="w-full accent-[#0070D1]"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">Drehung & Begradigen</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentState((prev) => ({
                          ...prev,
                          dirty: true,
                          baseRotation: (prev.baseRotation - 90 + 360) % 360,
                        }))
                      }
                      className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-200 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      90°
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentState((prev) => ({
                          ...prev,
                          dirty: true,
                          baseRotation: (prev.baseRotation + 90) % 360,
                        }))
                      }
                      className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-200 flex items-center gap-1"
                    >
                      <RotateCw className="w-3 h-3" />
                      90°
                    </button>
                    <span className="font-mono text-slate-400 tabular-nums ml-1">
                      {currentState.tiltDeg > 0 ? `+${currentState.tiltDeg}°` : `${currentState.tiltDeg}°`}
                    </span>
                  </div>
                </div>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  step={0.5}
                  value={currentState.tiltDeg}
                  onChange={(e) =>
                    setCurrentState((prev) => ({
                      ...prev,
                      dirty: true,
                      tiltDeg: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-[#0070D1]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Helligkeit</span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {currentState.brightness}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={140}
                    step={2}
                    value={currentState.brightness}
                    onChange={(e) =>
                      setCurrentState((prev) => ({
                        ...prev,
                        dirty: true,
                        brightness: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#0070D1]"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Kontrast</span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {currentState.contrast}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={140}
                    step={2}
                    value={currentState.contrast}
                    onChange={(e) =>
                      setCurrentState((prev) => ({
                        ...prev,
                        dirty: true,
                        contrast: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-[#0070D1]"
                  />
                </div>
              </div>
            </div>

            {/* Overlay Toggles & Reset */}
            <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showGuides}
                    onChange={(e) => setShowGuides(e.target.checked)}
                    className="rounded border-white/25 bg-slate-900 text-[#0070D1]"
                  />
                  Hilfslinien
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={currentState.showPs4Header}
                    onChange={(e) =>
                      setCurrentState((prev) => ({
                        ...prev,
                        dirty: true,
                        showPs4Header: e.target.checked,
                      }))
                    }
                    className="rounded border-white/25 bg-slate-900 text-[#0070D1]"
                  />
                  PS4-Balken oben
                </label>
              </div>

              <button
                type="button"
                onClick={() =>
                  setCurrentState((prev) => ({
                    ...defaultSideState(prev.sourceUrl, activeSide),
                    dirty: true,
                  }))
                }
                className="text-xs text-slate-400 hover:text-white underline"
              >
                Anpassung zurücksetzen
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/10 bg-[#090D15] flex items-center justify-between gap-4">
          <span className="text-xs text-slate-400">
            Beide Seiten werden als scharfes 3:4-Cover (512×682) in der 3D-Hülle gespeichert.
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs sm:text-sm font-medium text-slate-300 hover:text-white hover:bg-white/5"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleConfirmSave}
              className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] disabled:opacity-50 text-white text-xs sm:text-sm font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Speichere…' : 'Cover übernehmen'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
