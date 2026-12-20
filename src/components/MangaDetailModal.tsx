import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Play,
  BookmarkPlus,
  BookmarkCheck,
  BookOpen,
  Layers,
  ArrowRightLeft,
  ArrowDownUp,
  Loader2,
  Calendar,
  User,
  Download,
  Check,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { Manga, Chapter, ReadingMode } from '../types';
import { loadChapters, saveChapters } from '../services/storage';
import { fetchMangaDexChapters } from '../services/mangaDexApi';
import {
  fetchOlympusSeriesDetails,
  fetchOlympusChapters,
  fetchOlympusChapterPages,
} from '../services/olympusService';
import {
  offlineAvailable,
  listDownloadedChapters,
  offlineStore,
  requestPersistence,
} from '../services/offlineStore';
import { downloadChapter, type DownloadReason } from '../services/chapterDownloader';
import { fetchImageBlob } from '../services/proxyImage';

/** Cada motivo de fallo dice qué hacer. Un "error" a secas no ayuda a nadie. */
const AVISOS: Record<DownloadReason, string> = {
  vacio: 'Olympus no publica imágenes de este capítulo.',
  cuota: 'No queda espacio en el dispositivo.',
  host: 'El proxy no reconoce el servidor de imágenes. Hay que añadirlo a ALLOWED_IMG_HOSTS.',
  red: 'No se pudo completar la descarga. Vuelve a intentarlo.',
  cancelado: 'Descarga cancelada.',
};

type EstadoDescarga = {
  estado: 'no' | 'bajando' | 'si' | 'incompleto';
  pct: number;
  aviso?: string;
};

const BotonDescarga: React.FC<{
  estado: EstadoDescarga;
  disponible: boolean;
  titulo: string;
  onDescargar: () => void;
  onBorrar: () => void;
}> = ({ estado, disponible, titulo, onDescargar, onBorrar }) => {
  // Pulsar aquí no debe abrir el capítulo: el clic es de la fila entera.
  const sinPropagar = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  const base =
    'flex items-center justify-center w-7 h-7 rounded-lg transition-colors shrink-0';

  if (!disponible) {
    return (
      <span
        className={`${base} text-[#b3ad9e]`}
        title="Este navegador no permite guardar capítulos para leer sin conexión"
      >
        <Download className="w-4 h-4" />
      </span>
    );
  }

  if (estado.estado === 'bajando') {
    return (
      <span
        className={`${base} text-[#33312c] text-[9px] font-bold font-sans`}
        aria-label={`Descargando ${titulo}, ${estado.pct} por ciento`}
      >
        {estado.pct > 0 ? `${estado.pct}%` : <Loader2 className="w-4 h-4 animate-spin" />}
      </span>
    );
  }

  if (estado.estado === 'si') {
    return (
      <button
        onClick={sinPropagar(onBorrar)}
        aria-label={`Borrar ${titulo} del dispositivo`}
        title="Descargado. Pulsa para borrarlo del dispositivo"
        className={`${base} text-[#2f6b3f] hover:bg-[#e0dacb] group`}
      >
        <Check className="w-4 h-4 group-hover:hidden" />
        <Trash2 className="w-4 h-4 hidden group-hover:block" />
      </button>
    );
  }

  if (estado.estado === 'incompleto') {
    return (
      <button
        onClick={sinPropagar(onDescargar)}
        aria-label={`Reintentar la descarga de ${titulo}`}
        title="Quedó incompleto. Pulsa para reintentarlo"
        className={`${base} text-[#9a4b2f] hover:bg-[#e0dacb]`}
      >
        <RotateCcw className="w-4 h-4" />
      </button>
    );
  }

  return (
    <button
      onClick={sinPropagar(onDescargar)}
      aria-label={`Descargar ${titulo} para leer sin conexión`}
      title="Descargar para leer sin conexión"
      className={`${base} text-[#635f56] hover:bg-[#e0dacb] hover:text-[#1a1918]`}
    >
      <Download className="w-4 h-4" />
    </button>
  );
};

interface MangaDetailModalProps {
  manga: Manga | null;
  isOpen: boolean;
  onClose: () => void;
  onStartReading: (manga: Manga, chapter: Chapter, page?: number) => void;
  onToggleLibrary: (manga: Manga) => void;
  isInLibrary: boolean;
  onUpdateReadingMode?: (mangaId: string, mode: ReadingMode) => void;
}

export const MangaDetailModal: React.FC<MangaDetailModalProps> = ({
  manga,
  isOpen,
  onClose,
  onStartReading,
  onToggleLibrary,
  isInLibrary,
}) => {
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [loading, setLoading] = useState(false);
  const [displayManga, setDisplayManga] = useState<Manga | null>(manga);

  useEffect(() => {
    setDisplayManga(manga);
    if (!manga) return;
    setLoading(true);

    const slug = manga.olympusSlug || manga.id.replace('olympus-', '');

    // If Olympus series, enrich details (synopsis, genres, chapters) in real-time
    if (manga.source === 'olympus') {
      fetchOlympusSeriesDetails(slug).then((details) => {
        if (details) {
          setDisplayManga((prev) => (prev ? { ...prev, ...details } : null));
        }
      });

      fetchOlympusChapters(manga.id, slug)
        .then((chs) => {
          if (chs.length > 0) {
            setChapters(chs);
            saveChapters(manga.id, chs);
          } else {
            const localList = loadChapters(manga.id);
            if (localList && localList.length > 0) {
              setChapters(localList);
            }
          }
        })
        .catch((err) => {
          console.error(err);
          const localList = loadChapters(manga.id);
          if (localList && localList.length > 0) {
            setChapters(localList);
          }
        })
        .finally(() => setLoading(false));
      return;
    }

    const localList = loadChapters(manga.id);
    if (localList && localList.length > 0) {
      setChapters(localList);
      setLoading(false);
      return;
    }

    if (manga.source === 'mangadex') {
      fetchMangaDexChapters(manga.id)
        .then((chs) => {
          setChapters(chs);
        })
        .catch((err) => {
          console.error(err);
        })
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, [manga]);

  // -------------------------------------------------------------------------
  // Descargas
  // -------------------------------------------------------------------------
  const [descargas, setDescargas] = useState<Record<string, EstadoDescarga>>({});
  const [tanda, setTanda] = useState<{ hechos: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const persistenciaPedida = useRef(false);
  const puedeDescargar = offlineAvailable();

  // Qué hay ya guardado de esta serie.
  useEffect(() => {
    if (!manga) return;
    let vivo = true;

    listDownloadedChapters().then((metas) => {
      if (!vivo) return;
      const mios: Record<string, EstadoDescarga> = {};
      for (const m of metas) {
        if (m.mangaId === manga.id) mios[m.chapterId] = { estado: 'si', pct: 100 };
      }
      setDescargas(mios);
    });

    return () => {
      vivo = false;
    };
  }, [manga]);

  // Cerrar la ficha cancela lo que esté bajando: nadie espera que siga por
  // detrás, y dejarlo correr escribiría páginas de un capítulo que ya nadie
  // va a terminar.
  useEffect(() => {
    if (!isOpen) abortRef.current?.abort();
  }, [isOpen]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const marcar = (chapterId: string, estado: EstadoDescarga) =>
    setDescargas((prev) => ({ ...prev, [chapterId]: estado }));

  async function urlsDelCapitulo(ch: Chapter): Promise<string[]> {
    if (ch.pages && ch.pages.length > 0) return ch.pages;
    if (!displayManga) return [];
    if (displayManga.source !== 'olympus' && !displayManga.id.startsWith('olympus-')) return [];
    return await fetchOlympusChapterPages(
      displayManga.id,
      ch.chapterNumber,
      displayManga.olympusSlug
    );
  }

  async function descargarCapitulo(ch: Chapter): Promise<boolean> {
    if (!displayManga || !puedeDescargar) return false;

    if (!persistenciaPedida.current) {
      persistenciaPedida.current = true;
      await requestPersistence();
    }

    marcar(ch.id, { estado: 'bajando', pct: 0 });

    const control = new AbortController();
    abortRef.current = control;

    try {
      const pageUrls = await urlsDelCapitulo(ch);

      const res = await downloadChapter({
        manga: displayManga,
        chapter: ch,
        pageUrls,
        fetchImage: fetchImageBlob,
        signal: control.signal,
        onProgress: (p) =>
          marcar(ch.id, {
            estado: 'bajando',
            pct: p.total ? Math.round((p.done / p.total) * 100) : 0,
          }),
      });

      if (res.ok) {
        marcar(ch.id, { estado: 'si', pct: 100 });
        return true;
      }

      marcar(ch.id, {
        estado: res.reason === 'cancelado' ? 'no' : 'incompleto',
        pct: 0,
        aviso: AVISOS[res.reason || 'red'],
      });
      return false;
    } catch (err) {
      console.error(err);
      marcar(ch.id, {
        estado: 'incompleto',
        pct: 0,
        aviso:
          err instanceof Error && err.message
            ? `No se pudo descargar: ${err.message}`
            : AVISOS.red,
      });
      return false;
    }
  }

  async function borrarCapitulo(ch: Chapter) {
    if (!window.confirm(`¿Borrar «${ch.title}» del dispositivo?`)) return;
    await offlineStore.deleteChapter(ch.id);
    marcar(ch.id, { estado: 'no', pct: 0 });
  }

  /**
   * Los cinco siguientes, DE UNO EN UNO.
   *
   * No en paralelo: el límite del proxy es por minuto y por IP, y cinco
   * capítulos a la vez son cientos de imágenes de golpe. Lo que se gana en
   * velocidad se pierde en 429.
   */
  async function descargarSiguientes() {
    if (!displayManga) return;

    const desde = Math.max(
      0,
      chapters.findIndex((c) => c.id === displayManga.currentChapterId)
    );
    const pendientes = chapters
      .slice(desde)
      .filter((c) => descargas[c.id]?.estado !== 'si')
      .slice(0, 5);

    if (pendientes.length === 0) return;

    setTanda({ hechos: 0, total: pendientes.length });

    for (let i = 0; i < pendientes.length; i++) {
      const seguir = await descargarCapitulo(pendientes[i]);
      setTanda({ hechos: i + 1, total: pendientes.length });
      if (!seguir && abortRef.current?.signal.aborted) break;
    }

    setTanda(null);
  }

  if (!isOpen || !displayManga) return null;

  const currentChapter =
    chapters.find((c) => c.id === displayManga.currentChapterId) || chapters[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs font-serif text-[#1e1d1b]">
      {/* Backdrop */}
      <div className="absolute inset-0" onClick={onClose} />

      {/* Modal Container Kindle styled */}
      <div className="relative z-10 w-full max-w-3xl max-h-[92vh] bg-[#fbf9f4] border-2 border-[#d6cfbd] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header bar */}
        <div className="px-5 py-3 border-b border-[#ded8c7] bg-[#f4f1e8] flex items-center justify-between">
          <div className="flex items-center space-x-2 text-xs font-sans text-[#635f56]">
            <span className="font-bold uppercase tracking-wider text-[#1a1918]">
              Detalles del libro Kindle
            </span>
            <span>•</span>
            <span className="uppercase">{displayManga.type}</span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[#e2ddd0] transition-colors"
          >
            <X className="w-5 h-5 text-[#4a4740]" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* Top section: Cover & metadata */}
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            {/* Book Cover */}
            <div className="w-36 sm:w-44 h-52 sm:h-64 rounded-xl overflow-hidden bg-[#e4ded0] shadow-md border border-[#c4bdae] shrink-0 mx-auto sm:mx-0">
              <img
                src={displayManga.coverUrl}
                alt={displayManga.title}
                className="w-full h-full object-cover"
              />
            </div>

            {/* Info */}
            <div className="flex-1 flex flex-col justify-between self-stretch">
              <div>
                <h2 className="text-2xl sm:text-3xl font-black font-serif text-[#1a1918] tracking-tight leading-snug">
                  {displayManga.title}
                </h2>
                {displayManga.altTitle && (
                  <p className="text-xs text-[#78746a] font-sans mt-0.5 italic">
                    {displayManga.altTitle}
                  </p>
                )}

                <div className="flex items-center space-x-4 mt-2.5 text-xs font-sans text-[#524f47]">
                  <span className="flex items-center space-x-1">
                    <User className="w-3.5 h-3.5" />
                    <span>{displayManga.author}</span>
                  </span>
                  <span className="capitalize bg-[#eeeae0] px-2 py-0.5 rounded text-[#4a4740]">
                    {displayManga.status === 'completed' ? 'Finalizado' : 'En publicación'}
                  </span>
                </div>

                {/* Genre tags */}
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {displayManga.genres.map((g) => (
                    <span
                      key={g}
                      className="text-[11px] font-sans bg-[#eeeae0] text-[#4a4740] px-2 py-0.5 rounded-md border border-[#ded8c7]"
                    >
                      {g}
                    </span>
                  ))}
                </div>

                {/* Kindle Progress (if any) */}
                {displayManga.progressPercent ? (
                  <div className="mt-4 p-3 bg-[#ede8dc] rounded-xl border border-[#d6cfbd] text-xs font-sans">
                    <div className="flex justify-between text-[#3d3b37] mb-1 font-semibold">
                      <span>Progreso de lectura</span>
                      <span>{displayManga.progressPercent}%</span>
                    </div>
                    <div className="w-full bg-[#d6cfbd] h-1.5 rounded-full overflow-hidden">
                      <div
                        className="bg-[#2c2b29] h-full rounded-full"
                        style={{ width: `${displayManga.progressPercent}%` }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-3 mt-5 pt-4 border-t border-[#ded8c7]">
                {currentChapter ? (
                  <button
                    onClick={() =>
                      onStartReading(displayManga, currentChapter, displayManga.currentPage || 1)
                    }
                    className="flex-1 min-w-[160px] bg-[#2c2b29] text-white py-2.5 px-4 rounded-xl text-xs font-sans font-bold hover:bg-[#1a1918] transition-all flex items-center justify-center space-x-2 shadow-sm cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>
                      {displayManga.progressPercent
                        ? `Continuar (Cap. ${currentChapter.chapterNumber})`
                        : `Comenzar Lectura`}
                    </span>
                  </button>
                ) : (
                  <button
                    disabled
                    className="flex-1 py-2.5 px-4 rounded-xl text-xs font-sans font-bold bg-[#ded8c7] text-[#78746a] cursor-not-allowed"
                  >
                    Sin capítulos disponibles
                  </button>
                )}

                <button
                  onClick={() => onToggleLibrary(displayManga)}
                  className={`py-2.5 px-4 rounded-xl text-xs font-sans font-bold flex items-center space-x-2 border transition-all cursor-pointer ${
                    isInLibrary
                      ? 'bg-[#ded8c7] text-[#2c2b29] border-[#b8b09d]'
                      : 'bg-transparent text-[#2c2b29] border-[#2c2b29] hover:bg-[#eae5d8]'
                  }`}
                >
                  {isInLibrary ? (
                    <>
                      <BookmarkCheck className="w-4 h-4 text-emerald-800" />
                      <span>En tu Biblioteca</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="w-4 h-4" />
                      <span>Añadir a Biblioteca</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Description */}
          <div>
            <h4 className="font-serif font-bold text-base text-[#1a1918] mb-1.5">
              Sinopsis
            </h4>
            <p className="text-xs font-sans text-[#4a4740] leading-relaxed whitespace-pre-line bg-[#f5f2e9] p-4 rounded-xl border border-[#ded8c7]">
              {displayManga.description}
            </p>
          </div>

          {/* Reading Mode Guide */}
          <div className="bg-[#ede8dc] border border-[#d6cfbd] rounded-xl p-3.5 flex items-center justify-between text-xs font-sans text-[#4a4740]">
            <div className="flex items-center space-x-2.5">
              {displayManga.defaultReadingMode === 'webtoon-vertical' ? (
                <ArrowDownUp className="w-5 h-5 text-[#0284c7]" />
              ) : (
                <ArrowRightLeft className="w-5 h-5 text-[#2c2b29]" />
              )}
              <div>
                <span className="font-bold text-[#1a1918] block">
                  {displayManga.defaultReadingMode === 'webtoon-vertical'
                    ? 'Modo Recomendado: Webtoon Continuo'
                    : 'Modo Recomendado: Manga RTL (Derecha a Izquierda)'}
                </span>
                <span className="text-[11px] text-[#635f56]">
                  {displayManga.defaultReadingMode === 'webtoon-vertical'
                    ? 'Desplazamiento vertical fluido en cascada'
                    : 'Paso de página estilo libro japonés tradicional'}
                </span>
              </div>
            </div>
          </div>

          {/* Chapters List */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="font-serif font-bold text-base text-[#1a1918] flex items-center space-x-2">
                <Layers className="w-4 h-4" />
                <span>Capítulos disponibles ({chapters.length})</span>
              </h4>
              <div className="flex items-center space-x-2">
                {puedeDescargar && chapters.length > 0 && (
                  <button
                    onClick={descargarSiguientes}
                    disabled={tanda !== null}
                    aria-label="Descargar los cinco capítulos siguientes para leer sin conexión"
                    className="flex items-center space-x-1 px-2 py-1 rounded-lg bg-[#e0dacb] hover:bg-[#d6cfbd] disabled:opacity-60 text-[11px] font-sans font-semibold text-[#33312c] transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    <span>
                      {tanda ? `Descargando ${tanda.hechos} de ${tanda.total}` : 'Los 5 siguientes'}
                    </span>
                  </button>
                )}
                <span className="text-[11px] font-sans text-[#78746a]">
                  Idioma: Español [ES]
                </span>
              </div>
            </div>

            {loading ? (
              <div className="py-8 flex flex-col items-center justify-center text-xs font-sans text-[#635f56]">
                <Loader2 className="w-6 h-6 animate-spin mb-2" />
                <span>Cargando lista de capítulos...</span>
              </div>
            ) : chapters.length === 0 ? (
              <div className="text-center py-6 bg-[#f5f2e9] border border-dashed border-[#ded8c7] rounded-xl text-xs font-sans text-[#635f56]">
                No se encontraron capítulos en español para este título.
              </div>
            ) : (
              <div className="divide-y divide-[#ded8c7] bg-[#f5f2e9] border border-[#ded8c7] rounded-xl max-h-60 overflow-y-auto">
                {chapters.map((ch) => {
                  const isCurrent = ch.id === displayManga.currentChapterId;
                  return (
                    <div
                      key={ch.id}
                      onClick={() => onStartReading(displayManga, ch, 1)}
                      className={`p-3 flex items-center justify-between hover:bg-[#ede8dc] cursor-pointer transition-colors ${
                        isCurrent ? 'bg-[#e7e1d2] font-semibold' : ''
                      }`}
                    >
                      <div className="flex items-center space-x-3">
                        <BookOpen
                          className={`w-4 h-4 ${
                            isCurrent ? 'text-[#1a1918]' : 'text-[#8c8577]'
                          }`}
                        />
                        <div>
                          <p className="font-sans text-xs text-[#1a1918]">
                            {ch.title}
                          </p>
                          <p className="font-sans text-[10px] text-[#78746a]">
                            {descargas[ch.id]?.aviso || ch.scanlationGroup || 'Fansub Español'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center space-x-3 text-xs font-sans text-[#635f56]">
                        <BotonDescarga
                          estado={descargas[ch.id] || { estado: 'no', pct: 0 }}
                          disponible={puedeDescargar}
                          titulo={ch.title}
                          onDescargar={() => descargarCapitulo(ch)}
                          onBorrar={() => borrarCapitulo(ch)}
                        />
                        {ch.publishDate && (
                          <span className="flex items-center space-x-1 text-[11px]">
                            <Calendar className="w-3 h-3" />
                            <span>{ch.publishDate}</span>
                          </span>
                        )}
                        <span className="bg-[#e0dacb] text-[#33312c] px-2 py-0.5 rounded text-[10px] font-bold">
                          ES
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
