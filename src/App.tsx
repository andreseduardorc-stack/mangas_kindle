import React, { useState, useEffect, useMemo } from 'react';
import type { Manga, Chapter, Bookmark, ReaderSettings, KindleSystemSettings } from './types';
import {
  loadLibrary,
  saveLibrary,
  loadBookmarks,
  saveBookmarks,
  loadReaderSettings,
  saveReaderSettings,
  loadSystemSettings,
  saveSystemSettings,
  loadChapters,
} from './services/storage';
import { KindleStatusBar } from './components/KindleStatusBar';
import { KindleTopBar } from './components/KindleTopBar';
import { KindleBottomNav } from './components/KindleBottomNav';
import type { TabType } from './components/KindleBottomNav';
import { parsearRuta, rutaDe, resolverRutaMuerta, tocaUsarBack } from './services/rutas';
import type { Ruta, EstadoNavegacion } from './services/rutas';
import { KindleQuickSettingsDrawer } from './components/KindleQuickSettingsDrawer';
import { HomeView } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { DiscoverView } from './components/DiscoverView';
import { ImportView } from './components/ImportView';
import { MangaDetailModal } from './components/MangaDetailModal';
import { KindleReader } from './components/KindleReader';
import { BookmarksModal } from './components/BookmarksModal';
import { AdminView } from './components/AdminView';
import { ensureFreshOlympusCatalog } from './services/olympusService';
import { currentProfile } from './services/profiles';
import { Smartphone, Monitor } from 'lucide-react';

// Fuera del componente, y siempre la misma referencia: así el `useEffect` de
// más abajo que sincroniza la URL con `rutaViva` (y el linter de hooks) lo
// tratan como estable, igual que la constante equivalente dentro de
// `resolverRutaMuerta` (rutas.ts). Un objeto nuevo en cada render dispararía
// ese efecto de más y, aquí, el aviso de "dependencia inestable" del linter.
const INICIO_SIN_ADMIN: Ruta = { vista: 'tab', tab: 'home' };

// `resolverRutaMuerta` no sabe de roles —solo compara ids contra la
// biblioteca—; esta función cierra ese hueco para `#/admin`. Con cualquier
// rol que no sea `admin`, cae a Inicio igual que una ruta muerta: no se
// enseña ningún error, esto no es seguridad (las claves están en claro, ver
// `profiles.ts`), es solo que no tiene sentido enseñar el panel a quien no
// puede usarlo. Devuelve la misma referencia de `ruta` cuando no hace falta
// corregir nada, por el mismo motivo que `INICIO_SIN_ADMIN` es constante.
function conGuardaDeAdmin(ruta: Ruta, esAdmin: boolean): Ruta {
  return ruta.vista === 'admin' && !esAdmin ? INICIO_SIN_ADMIN : ruta;
}

export const App: React.FC = () => {
  const [library, setLibrary] = useState<Manga[]>(() => loadLibrary());
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => loadBookmarks());
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(() => loadReaderSettings());
  const [systemSettings, setSystemSettings] = useState<KindleSystemSettings>(() => loadSystemSettings());

  // La posición (pestaña, ficha abierta, capítulo y página) vive en el ancla
  // de la URL, no en useState: así una recarga o un «atrás» del navegador
  // devuelven a donde estabas en vez de siempre a Inicio. `ruta` es la lectura
  // en crudo del hash; `rutaViva` (más abajo) es `ruta` ya corregida contra la
  // biblioteca, y es de `rutaViva` —no de `ruta`— de donde salen `activeTab`,
  // `selectedManga` y `activeReader`.
  const [ruta, setRuta] = useState<Ruta>(() => parsearRuta(window.location.hash));

  // La pestaña de fondo no está en la URL cuando se abre una ficha o el
  // lector por encima (`#/serie/…`, `#/leer/…` no llevan pestaña): se
  // recuerda la última vista para que esas capas no dejen la pantalla en
  // blanco detrás.
  const [ultimaPestaña, setUltimaPestaña] = useState<TabType>(() =>
    ruta.vista === 'tab' ? ruta.tab : 'home'
  );

  const [isQuickSettingsOpen, setIsQuickSettingsOpen] = useState(false);
  const [isBookmarksOpen, setIsBookmarksOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Kindle Frame Bezel simulation toggle (Kindle Paperwhite frame)
  const [showKindleBezel, setShowKindleBezel] = useState<boolean>(false);

  // El ancla no dispara ningún evento de React: hay que escuchar `hashchange`
  // a mano para enterarse de que «atrás», «adelante» o un enlace cambiaron
  // de ruta.
  useEffect(() => {
    const onHashChange = () => setRuta(parsearRuta(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Una ruta muerta no puede atrapar: si el manga o el capítulo de la URL ya
  // no existen (se borraron, o alguien guardó el enlace y cambió de serie),
  // hay que pintar la vista más cercana que sí exista **en este mismo
  // render** — no basta con reescribir la URL en un efecto y esperar a que
  // llegue un `hashchange` que `history.replaceState` no dispara. `rutaViva`
  // es justo eso: el resultado de `resolverRutaMuerta` (pura, con sus
  // propias pruebas), calculado aquí para que `activeTab`, `selectedManga` y
  // `activeReader` lean de él en vez de leer `ruta` a secas.
  const idsDeManga = library.map((m) => m.id);

  // IMPORTANTE 4 — memoizado por `mangaId`, no recalculado en cada render.
  // `loadChapters` hace un `JSON.parse` del mapa ENTERO de
  // `kindle_manga_chapters_v2` —todas las series abiertas alguna vez, no solo
  // esta— y encima reescribe capítulo a capítulo la URL de cada página con el
  // CDN vigente. Antes de esta rama solo había una lectura (la de
  // `allChapters`, más abajo); ahora hay tres —aquí, en `activeReader` y la de
  // `allChapters`— y las tres comparten el mismo `mangaId` cuando
  // `rutaViva.vista === 'leer'` (`resolverRutaMuerta` nunca cambia el
  // `mangaId` de una ruta «leer»: solo la degrada a «serie» o a Inicio). Un
  // solo cálculo basta para las tres, y pasar de página ya no dispara tres
  // parseos por cada `setLibrary` de `handleUpdateProgress`.
  //
  // Estabilizar la referencia importa además para quien la recibe:
  // `KindleReader.tsx` dispara una petición de red al CDN cada vez que
  // cambia la referencia de `allChapters` (su efecto de sincronización),
  // así que sin memo esa petición se repetía en cada render de aquí arriba,
  // no solo al cambiar de capítulo de verdad.
  const mangaIdDeLectura = ruta.vista === 'leer' ? ruta.mangaId : null;
  const allChapters = useMemo(
    () => (mangaIdDeLectura ? loadChapters(mangaIdDeLectura) : []),
    [mangaIdDeLectura]
  );
  const idsDeCapitulo = allChapters.map((c) => c.chapterNumber);
  const rutaCorregida = resolverRutaMuerta(ruta, idsDeManga, idsDeCapitulo);
  const rutaViva = conGuardaDeAdmin(rutaCorregida, currentProfile()?.role === 'admin');

  // Ajustes durante el render, no en un efecto: no hay ningún sistema externo
  // de por medio, solo recordar el último valor de `rutaViva.tab` entre un
  // render y el siguiente, que es justo el caso que React documenta resolver
  // así en vez de con un `useEffect` que dispararía una pasada de más.
  if (rutaViva.vista === 'tab' && rutaViva.tab !== ultimaPestaña) {
    setUltimaPestaña(rutaViva.tab);
  }

  // El único efecto secundario de verdad es este: mantener la URL alineada
  // con `rutaViva` (un sistema externo, el único motivo legítimo para que
  // esto sea un `useEffect`). Si `resolverRutaMuerta` no corrigió nada,
  // devuelve la misma referencia que `ruta` y la comparación es gratis.
  useEffect(() => {
    if (rutaViva !== ruta) {
      history.replaceState(history.state, '', rutaDe(rutaViva));
    }
  }, [ruta, rutaViva]);

  // Olympus rota los slugs de sus series cada pocos días y los viejos dan 404.
  // El refresco del catálogo es lo que devuelve los slugs actuales, así que se
  // lanza al arrancar: si esperásemos a que alguien entre en «Descubrir», las
  // series abiertas desde Inicio o Biblioteca no cargarían.
  useEffect(() => {
    void ensureFreshOlympusCatalog();
  }, []);

  // Persist library
  useEffect(() => {
    saveLibrary(library);
  }, [library]);

  // Persist bookmarks
  useEffect(() => {
    saveBookmarks(bookmarks);
  }, [bookmarks]);

  // Persist reader settings
  useEffect(() => {
    saveReaderSettings(readerSettings);
  }, [readerSettings]);

  // Persist system settings
  useEffect(() => {
    saveSystemSettings(systemSettings);
  }, [systemSettings]);

  // La vista que se pinta: se deriva de `rutaViva` —la versión ya corregida
  // de `ruta`— en este mismo render, cruzándola con la biblioteca actual.
  // Leer `ruta` a secas aquí sería el bug que ya se coló una vez: la pantalla
  // seguiría un render por detrás de la URL mientras no llegara una
  // navegación real. Con `rutaViva`, pantalla y ancla quedan sincronizadas
  // ya en este render; el efecto de arriba solo pone la URL al día.
  const activeTab: TabType = rutaViva.vista === 'tab' ? rutaViva.tab : ultimaPestaña;

  const selectedManga: Manga | null =
    rutaViva.vista === 'serie' ? (library.find((m) => m.id === rutaViva.mangaId) ?? null) : null;

  const activeReader: { manga: Manga; chapter: Chapter; page: number } | null = (() => {
    if (rutaViva.vista !== 'leer') return null;
    const manga = library.find((m) => m.id === rutaViva.mangaId);
    if (!manga) return null;
    // La ruta en «leer» implica la ruta cruda también en «leer», con el
    // mismo id de manga (ver el comentario de `allChapters`, arriba): no hace
    // falta volver a leer `localStorage` con otro `loadChapters`.
    const chapter = allChapters.find((c) => c.chapterNumber === rutaViva.capitulo);
    if (!chapter) return null;
    return { manga, chapter, page: rutaViva.pagina };
  })();

  // Cambiar de pestaña, abrir una ficha o un capítulo son saltos de
  // navegación: se apilan en el historial para que «atrás» los deshaga uno a
  // uno. Cada entrada que apilamos nosotros queda marcada con una
  // profundidad creciente en `history.state`: es lo que permite distinguir
  // «hay un paso propio al que volver» de «se entró aquí por un enlace
  // directo o una pestaña nueva», sin depender de `history.length` (que
  // arrastra también la navegación de antes de abrir la app).
  const estadoNavegacionActual = (): EstadoNavegacion | null => {
    const estado = history.state as Partial<EstadoNavegacion> | null;
    return estado && typeof estado.profundidad === 'number' && typeof estado.rutaAnterior === 'string'
      ? { profundidad: estado.profundidad, rutaAnterior: estado.rutaAnterior }
      : null;
  };

  const irA = (r: Ruta) => {
    const profundidad = (estadoNavegacionActual()?.profundidad ?? 0) + 1;
    // El hash tal cual estaba ANTES de este salto: es a donde aterriza un
    // `history.back()` hecho desde la entrada que se va a crear ahora mismo.
    // Guardarlo es lo que permite a `cerrarCapa` (más abajo) saber si ese
    // back basta, o si hace falta navegar directo (IMPORTANTE 7).
    const rutaAnterior = location.hash;
    location.hash = rutaDe(r);
    history.replaceState({ profundidad, rutaAnterior } satisfies EstadoNavegacion, '', location.href);
  };

  // Cerrar una ficha o salir del lector imita el botón «atrás» del navegador
  // solo cuando ese back aterriza EXACTAMENTE en la ruta padre que se pide
  // (ver `tocaUsarBack`, rutas.ts). Si la capa se abrió de un salto —enlace
  // directo, pestaña nueva— o si se encadenaron varios capítulos seguidos sin
  // volver a la ficha entre medias, un back() aterrizaría dentro de la propia
  // capa (en el capítulo anterior, p. ej.), así que se navega a la ruta padre
  // en su lugar: «atrás» sale de un solo toque siempre, no solo a veces.
  const cerrarCapa = (padre: Ruta) => {
    if (tocaUsarBack(estadoNavegacionActual(), padre)) {
      history.back();
    } else {
      irA(padre);
    }
  };

  // Handlers
  const handleToggleLibrary = (manga: Manga) => {
    // `selectedManga` sale de buscar el id en `library`: en cuanto esta
    // actualización llegue, el siguiente render ya lo ve con el flag al día,
    // sin tocar nada aparte.
    setLibrary((prev) => {
      const exists = prev.find((m) => m.id === manga.id);
      if (exists) {
        return prev.map((m) =>
          m.id === manga.id ? { ...m, inLibrary: !m.inLibrary } : m
        );
      } else {
        return [{ ...manga, inLibrary: true, addedAt: Date.now() }, ...prev];
      }
    });
  };

  const handleStartReading = (manga: Manga, chapter: Chapter, page = 1) => {
    // If manga isn't in library yet, auto-add it so user doesn't lose reading history
    setLibrary((prev) => {
      const exists = prev.find((m) => m.id === manga.id);
      if (!exists) {
        return [{ ...manga, inLibrary: true, lastReadAt: Date.now() }, ...prev];
      }
      return prev.map((m) =>
        m.id === manga.id ? { ...m, inLibrary: true, lastReadAt: Date.now() } : m
      );
    });

    // Auto set reading mode based on manga type if default
    if (manga.type === 'manhwa' && readerSettings.readingMode !== 'webtoon-vertical') {
      setReaderSettings((prev) => ({ ...prev, readingMode: 'webtoon-vertical' }));
    } else if (manga.type === 'manga' && readerSettings.readingMode === 'webtoon-vertical') {
      setReaderSettings((prev) => ({ ...prev, readingMode: 'manga-rtl' }));
    }

    // Entrar al lector es abrir un capítulo: se apila, y de paso cierra la
    // ficha (`selectedManga` sale de `rutaViva.vista === 'serie'`, que deja
    // de ser cierto en cuanto esto cambia la ruta).
    irA({ vista: 'leer', mangaId: manga.id, capitulo: chapter.chapterNumber, pagina: page });
  };

  const handleUpdateProgress = (
    mangaId: string,
    chapterId: string,
    page: number,
    total: number
  ) => {
    const percent = Math.min(100, Math.round((page / (total || 1)) * 100));

    setLibrary((prev) =>
      prev.map((m) => {
        if (m.id === mangaId) {
          return {
            ...m,
            currentChapterId: chapterId,
            currentPage: page,
            totalPagesInCurrentChapter: total,
            progressPercent: percent,
            lastReadAt: Date.now(),
          };
        }
        return m;
      })
    );

    // Pasar de página se sustituye, no se apila: un capítulo de 45 páginas no
    // puede dejar 45 entradas que «atrás» tenga que destejer una a una. Se
    // conserva `history.state` (la profundidad que marcó `irA` al entrar al
    // lector): sigue siendo la misma entrada, solo cambia qué página señala.
    if (activeReader && activeReader.manga.id === mangaId && activeReader.chapter.id === chapterId) {
      history.replaceState(
        history.state,
        '',
        rutaDe({ vista: 'leer', mangaId, capitulo: activeReader.chapter.chapterNumber, pagina: page })
      );
    }
  };

  const handleToggleBookmark = (bm: Bookmark) => {
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.id === bm.id);
      if (exists) {
        return prev.filter((b) => b.id !== bm.id);
      } else {
        return [bm, ...prev];
      }
    });
  };

  const handleDeleteBookmark = (id: string) => {
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  };

  const handleJumpToBookmark = (bm: Bookmark) => {
    const manga = library.find((m) => m.id === bm.mangaId);
    if (!manga) return;

    const chapters = loadChapters(manga.id);
    const chapter = chapters.find((c) => c.id === bm.chapterId) || chapters[0];

    if (chapter) {
      handleStartReading(manga, chapter, bm.pageIndex);
    }
  };

  const handleImportSuccess = (manga: Manga, _chapter: Chapter) => {
    setLibrary((prev) => [manga, ...prev]);
  };

  // Search filtered library if search query is active
  const filteredLibrary = searchQuery
    ? library.filter(
        (m) =>
          m.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          m.author.toLowerCase().includes(searchQuery.toLowerCase()) ||
          m.genres.some((g) => g.toLowerCase().includes(searchQuery.toLowerCase()))
      )
    : library;

  return (
    <div className="min-h-screen bg-[#2c2b29] flex flex-col items-center justify-center sm:p-4 select-none">
      {/* Kindle Frame Bezel Container */}
      <div
        className={`w-full transition-all duration-300 ${
          showKindleBezel
            ? 'max-w-[850px] bg-[#1a1918] p-5 sm:p-8 rounded-[36px] shadow-2xl border-4 border-[#3a3936]'
            : 'max-w-5xl bg-[#f7f4ed] shadow-xl'
        }`}
      >
        {/* Bezel Kindle Top Brand */}
        {showKindleBezel && (
          <div className="w-full flex justify-between items-center px-4 pb-3 text-[#78746a] text-xs font-serif">
            <span className="tracking-widest uppercase font-semibold text-[10px]">
              KINDLE PAPERWHITE SIGNATURE
            </span>
            <button
              onClick={() => setShowKindleBezel(false)}
              className="hover:text-white transition-colors flex items-center space-x-1 font-sans text-[11px]"
              title="Modo pantalla completa"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Modo Pantalla Completa</span>
            </button>
          </div>
        )}

        {/* Inner Screen Display (Paper / E-Ink texture) */}
        <div
          className={`w-full min-h-[90vh] flex flex-col justify-between bg-[#fbf9f4] text-[#1a1918] overflow-hidden ${
            showKindleBezel ? 'rounded-2xl border border-[#d6cfbd]' : ''
          }`}
        >
          {/* Kindle Top Status Bar */}
          <KindleStatusBar
            settings={systemSettings}
            onToggleDrawer={() => setIsQuickSettingsOpen((prev) => !prev)}
            isDrawerOpen={isQuickSettingsOpen}
          />

          {/* Kindle Top Action Bar */}
          <KindleTopBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenBookmarks={() => setIsBookmarksOpen(true)}
            bookmarksCount={bookmarks.length}
            onOpenQuickSettings={() => setIsQuickSettingsOpen(true)}
          />

          {/* Main App Body */}
          <div className="flex-1 overflow-y-auto">
            {activeTab === 'home' && (
              <HomeView
                library={filteredLibrary}
                onOpenManga={(m) => irA({ vista: 'serie', mangaId: m.id })}
                onNavigateToTab={(tab) => irA({ vista: 'tab', tab })}
              />
            )}

            {activeTab === 'library' && (
              <LibraryView
                library={filteredLibrary}
                onOpenManga={(m) => irA({ vista: 'serie', mangaId: m.id })}
                onNavigateToDiscover={() => irA({ vista: 'tab', tab: 'discover' })}
              />
            )}

            {activeTab === 'discover' && (
              <DiscoverView
                library={library}
                onAddToLibrary={handleToggleLibrary}
                onOpenManga={(m) => irA({ vista: 'serie', mangaId: m.id })}
              />
            )}

            {activeTab === 'import' && (
              <ImportView
                onImportSuccess={handleImportSuccess}
                onOpenReader={(m, c) => handleStartReading(m, c, 1)}
              />
            )}
          </div>

          {/* Kindle Bottom Navigation Bar */}
          <KindleBottomNav
            activeTab={activeTab}
            onTabChange={(tab) => {
              irA({ vista: 'tab', tab });
              setSearchQuery('');
            }}
            libraryCount={library.filter((m) => m.inLibrary).length}
          />
        </div>

        {/* Bezel Bottom Brand Logo */}
        {showKindleBezel && (
          <div className="w-full text-center pt-4 text-[#8a8579] font-serif tracking-widest text-sm font-semibold select-none">
            kindle
          </div>
        )}
      </div>

      {/* Floating Toggle for Kindle Bezel Simulation */}
      {!showKindleBezel && (
        <button
          onClick={() => setShowKindleBezel(true)}
          className="fixed bottom-4 right-4 bg-[#1a1918]/90 backdrop-blur-sm text-white px-3.5 py-2 rounded-full text-xs font-sans font-medium flex items-center space-x-2 shadow-xl hover:bg-black transition-all z-40 border border-[#444]"
          title="Ver en marco físico de Kindle Paperwhite"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>Ver con Marco Kindle</span>
        </button>
      )}

      {/* Kindle Quick Settings Top Drawer */}
      <KindleQuickSettingsDrawer
        isOpen={isQuickSettingsOpen}
        onClose={() => setIsQuickSettingsOpen(false)}
        systemSettings={systemSettings}
        onUpdateSystemSettings={(upd) =>
          setSystemSettings((prev) => ({ ...prev, ...upd }))
        }
        readerSettings={readerSettings}
        onUpdateReaderSettings={(upd) =>
          setReaderSettings((prev) => ({ ...prev, ...upd }))
        }
      />

      {/* Manga Detail Modal */}
      <MangaDetailModal
        manga={selectedManga}
        isOpen={!!selectedManga}
        onClose={() => cerrarCapa({ vista: 'tab', tab: ultimaPestaña })}
        onStartReading={handleStartReading}
        onToggleLibrary={handleToggleLibrary}
        isInLibrary={!!selectedManga && library.some((m) => m.id === selectedManga.id && m.inLibrary)}
      />

      {/* Bookmarks Modal */}
      <BookmarksModal
        isOpen={isBookmarksOpen}
        onClose={() => setIsBookmarksOpen(false)}
        bookmarks={bookmarks}
        onDeleteBookmark={handleDeleteBookmark}
        onJumpToBookmark={handleJumpToBookmark}
      />

      {/* Fullscreen Kindle Reader */}
      {activeReader && (
        <KindleReader
          manga={activeReader.manga}
          chapter={activeReader.chapter}
          initialPage={activeReader.page}
          allChapters={allChapters}
          onBackToLibrary={() => cerrarCapa({ vista: 'serie', mangaId: activeReader.manga.id })}
          onUpdateProgress={handleUpdateProgress}
          onToggleBookmark={handleToggleBookmark}
          bookmarks={bookmarks}
          readerSettings={readerSettings}
          onUpdateReaderSettings={(upd) =>
            setReaderSettings((prev) => ({ ...prev, ...upd }))
          }
          onSelectChapter={(nextCh) =>
            irA({
              vista: 'leer',
              mangaId: activeReader.manga.id,
              capitulo: nextCh.chapterNumber,
              pagina: 1,
            })
          }
        />
      )}

      {/* Panel de administración */}
      {rutaViva.vista === 'admin' && (
        <AdminView onVolver={() => cerrarCapa({ vista: 'tab', tab: ultimaPestaña })} />
      )}
    </div>
  );
};

export default App;
