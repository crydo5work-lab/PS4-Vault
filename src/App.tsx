import { useState } from 'react';
import { Maximize2, X, Check } from 'lucide-react';

interface DesignProposal {
  id: 'obsidian' | 'walnut' | 'gallery';
  number: string;
  title: string;
  subtitle: string;
  palette: string[];
  description: string;
  imagePath: string;
}

const PROPOSALS: DesignProposal[] = [
  {
    id: 'obsidian',
    number: '01',
    title: 'Obsidian Studio',
    subtitle: 'Dunkel & Edel',
    palette: ['#090D15', '#111827', '#0070D1'],
    description:
      'Tiefes Mitternachtsblau, reflektierender Obsidian-Boden, PlayStation-Kobaltakzente, 3D-Bogen-Karussell und ruhige Bottom-Dock-Steuerung.',
    imagePath: '/src/assets/images/design_obsidian_studio_1798585918545.jpg',
  },
  {
    id: 'walnut',
    number: '02',
    title: 'Walnuss & Messing',
    subtitle: 'Warmes Sammler-Regal',
    palette: ['#14110F', '#4A3426', '#C5A059'],
    description:
      'Physische Holzregal-Optik mit warmen Deckenspots, espressofarbenem Rahmen, Messing-Akzent und Fokus auf Spine- & Frontpräsentation.',
    imagePath: '/src/assets/images/design_walnut_library_1798585920109.jpg',
  },
  {
    id: 'gallery',
    number: '03',
    title: 'Galerie-Weiß',
    subtitle: 'Minimalistisches Museum',
    palette: ['#F3F4F6', '#FFFFFF', '#00439C'],
    description:
      'Heller Schweizer Galerie-Look auf mattem Lichtgrau mit weichen Kontaktschatten, viel Weißraum und gestochen scharfen Farbkontrasten.',
    imagePath: '/src/assets/images/design_light_museum_1798585918459.jpg',
  },
];

export default function App() {
  const [zoomed, setZoomed] = useState<DesignProposal | null>(null);
  const [selectedId, setSelectedId] = useState<DesignProposal['id'] | null>(null);

  return (
    <div className="min-h-screen bg-[#090D15] text-slate-100 flex flex-col">
      <header className="border-b border-white/10 px-6 lg:px-10 py-4 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
          PS4 Vault
        </span>
        <span className="text-sm text-slate-400 truncate">
          Designvorschläge zur Auswahl — Klicke auf einen Entwurf zum Vergrößern
        </span>
        <span className="text-xs font-mono text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
          3 Entwürfe
        </span>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 lg:px-10 py-8 flex flex-col gap-8">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white text-balance">
            Wähle den visuellen Stil für deine 3D-PS4-Sammlung
          </h1>
          <p className="mt-2.5 text-sm sm:text-base text-slate-300 leading-relaxed">
            Sobald du mir deinen Favoriten im Chat nennst (01, 02 oder 03), baue ich die komplette App mit Festplatten-Scanner, automatischem Cover- & Text-Download, Firebase-Datenbank und interaktiver 3D-Galerie in diesem Design.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {PROPOSALS.map((item) => {
            const isSelected = selectedId === item.id;
            return (
              <article
                key={item.id}
                className={`rounded-xl bg-[#111827] border transition-colors flex flex-col overflow-hidden ${
                  isSelected ? 'border-[#3395FF]' : 'border-white/10 hover:border-white/20'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setZoomed(item)}
                  className="group relative aspect-video w-full overflow-hidden bg-slate-950 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3395FF]"
                  aria-label={`${item.title} vergrößern`}
                >
                  <img
                    src={item.imagePath}
                    alt={`${item.title} — ${item.subtitle}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-between p-4">
                    <span className="text-xs font-medium text-white flex items-center gap-1.5">
                      <Maximize2 className="w-3.5 h-3.5" />
                      Vollbild ansehen
                    </span>
                  </div>
                </button>

                <div className="p-5 flex-1 flex flex-col justify-between gap-5">
                  <div>
                    <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
                      <span className="font-mono tabular-nums">
                        {item.number} / {item.subtitle}
                      </span>
                      <div className="flex items-center gap-1.5" aria-label="Farbpalette">
                        {item.palette.map((hex) => (
                          <span
                            key={hex}
                            className="w-3.5 h-3.5 rounded-sm border border-white/15"
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                      </div>
                    </div>

                    <h2 className="mt-2 font-display text-xl font-semibold text-white">
                      {item.title}
                    </h2>
                    <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-colors whitespace-nowrap flex items-center justify-center gap-2 ${
                        isSelected
                          ? 'bg-[#0070D1] text-white'
                          : 'bg-white/5 hover:bg-white/10 text-slate-100'
                      }`}
                    >
                      {isSelected && <Check className="w-4 h-4" />}
                      {isSelected ? `Ausgewählt (${item.number})` : `Entwurf ${item.number} vormerken`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomed(item)}
                      className="py-2 px-3 rounded-lg text-sm font-medium bg-white/5 hover:bg-white/10 text-slate-200 transition-colors whitespace-nowrap"
                    >
                      Groß
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {selectedId && (
          <div className="rounded-xl bg-[#111827] border border-[#0070D1]/40 px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-sm text-slate-200">
            <span>
              Vorgemerkt:{' '}
              <strong className="text-white">
                {PROPOSALS.find((p) => p.id === selectedId)?.title}
              </strong>{' '}
              — Schreibe mir einfach im Chat „Design {PROPOSALS.find((p) => p.id === selectedId)?.number}“ (oder deinen Wunsch), damit ich loslege.
            </span>
          </div>
        )}
      </main>

      {zoomed && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 sm:p-8"
          onClick={() => setZoomed(null)}
          role="dialog"
          aria-modal="true"
          aria-label={zoomed.title}
        >
          <div
            className="max-w-6xl w-full bg-[#111827] border border-white/15 rounded-xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-sm">
                <span className="font-mono text-slate-400 tabular-nums">{zoomed.number}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-display font-semibold text-white">{zoomed.title}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-slate-400">{zoomed.subtitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setZoomed(null)}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                aria-label="Schließen"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center">
              <img
                src={zoomed.imagePath}
                alt={zoomed.title}
                referrerPolicy="no-referrer"
                className="w-full max-h-[78vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
