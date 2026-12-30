import { useState } from 'react';
import { FolderPlus, HardDrive, Trash2, ArrowRight } from 'lucide-react';
import { Ps4Game, StorageDrive } from '../types/ps4';
import { formatBytes } from '../utils/ps4Parser';

interface DrivesViewProps {
  drives: StorageDrive[];
  games: Ps4Game[];
  onOpenScanModal: () => void;
  onViewDriveInGallery: (driveLabel: string) => void;
  onDeleteDrive: (driveId: string, driveLabel: string) => Promise<void>;
}

export default function DrivesView({
  drives,
  games,
  onOpenScanModal,
  onViewDriveInGallery,
  onDeleteDrive,
}: DrivesViewProps) {
  const [confirmDriveId, setConfirmDriveId] = useState<string | null>(null);

  const totalBytesAll = games.reduce((acc, g) => acc + g.fileSizeBytes, 0);

  return (
    <div className="h-full overflow-y-auto bg-[#090D15] px-6 lg:px-10 py-8">
      <div className="max-w-[1200px] mx-auto space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-white/10 pb-6">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Eingelesene Laufwerke & Ordner
            </h1>
            <p className="mt-1.5 text-sm text-slate-400 tabular-nums">
              {drives.length} Laufwerk{drives.length === 1 ? '' : 'e'} · {games.length} Pakete ·{' '}
              {formatBytes(totalBytesAll)} belegt
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenScanModal}
            className="px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            Neues Laufwerk scannen
          </button>
        </div>

        {drives.length === 0 ? (
          <div className="rounded-xl bg-[#111827] border border-white/10 p-10 text-center">
            <HardDrive className="w-10 h-10 text-slate-500 mx-auto mb-3" />
            <h2 className="font-display text-lg font-semibold text-white">
              Noch keine externen Laufwerke eingelesen
            </h2>
            <p className="mt-2 text-sm text-slate-400 max-w-md mx-auto">
              Wähle deinen USB-Datenträger oder Download-Ordner aus, um alle PS4-Spiele automatisch zu erfassen.
            </p>
            <button
              type="button"
              onClick={onOpenScanModal}
              className="mt-5 px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-sm font-medium"
            >
              Jetzt Ordner scannen
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {drives.map((drive) => {
              const driveGames = games.filter((g) => g.driveLabel === drive.label);
              const bytes = driveGames.reduce((acc, g) => acc + g.fileSizeBytes, 0) || drive.totalBytes;
              const enrichedCount = driveGames.filter((g) => g.metadataLoaded).length;
              const pct = totalBytesAll > 0 ? Math.round((bytes / totalBytesAll) * 100) : 0;

              return (
                <article
                  key={drive.id}
                  className="rounded-xl bg-[#111827] border border-white/10 p-6 flex flex-col justify-between gap-5"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-[#0070D1]/15 border border-[#0070D1]/30 flex items-center justify-center shrink-0">
                          <HardDrive className="w-5 h-5 text-[#3395FF]" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="font-display text-lg font-semibold text-white truncate">
                            {drive.label}
                          </h2>
                          <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                            Zuletzt gescannt:{' '}
                            {new Date(drive.lastScannedAtMs).toLocaleDateString('de-DE', {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        </div>
                      </div>

                      <span className="font-mono text-sm font-semibold text-white tabular-nums shrink-0">
                        {formatBytes(bytes)}
                      </span>
                    </div>

                    {/* Storage Share Bar */}
                    <div className="space-y-1.5">
                      <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
                        <div
                          className="h-full bg-[#0070D1] rounded-full"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
                        <span>
                          {driveGames.length} Spiele/Pakete · {enrichedCount} mit Cover & Text
                        </span>
                        <span>{pct}% vom Archiv</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-white/10 flex items-center justify-between gap-3">
                    {confirmDriveId === drive.id ? (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-rose-300">Laufwerk + Einträge löschen?</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDriveId(null)}
                          className="px-2 py-1 rounded text-slate-300 hover:bg-white/10"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteDrive(drive.id, drive.label);
                            setConfirmDriveId(null);
                          }}
                          className="px-2.5 py-1 rounded bg-rose-600 text-white font-medium"
                        >
                          Löschen
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDriveId(drive.id)}
                        className="text-xs text-slate-400 hover:text-rose-400 flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Entfernen
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onViewDriveInGallery(drive.label)}
                      className="px-3.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      In 3D-Galerie öffnen
                      <ArrowRight className="w-3.5 h-3.5 text-[#3395FF]" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
