import type { Manga, Chapter, Bookmark, ReaderSettings, KindleSystemSettings } from '../types';
import { DEMO_MANGAS, DEMO_CHAPTERS } from './sampleData';
import { OLYMPUS_MANGAS, OLYMPUS_CHAPTERS } from '../data/olympusMangaData';
// De `cdnOlympus.ts`, no de `olympusService.ts`: ese servicio importa JSON
// grande y `import.meta.env`, y con eso este archivo no cargaría bajo
// `node --test` (R12: solo esta arista rompía el grafo de `storage.ts`).
import { withCurrentCdn } from './cdnOlympus';
import { currentProfile } from './profiles';

const STORAGE_KEYS = {
  LIBRARY: 'kindle_manga_library_v2', // bumped to v2 so Olympus takes immediate priority
  CHAPTERS: 'kindle_manga_chapters_v2',
  BOOKMARKS: 'kindle_manga_bookmarks_v1',
  READER_SETTINGS: 'kindle_manga_reader_settings_v1',
  SYSTEM_SETTINGS: 'kindle_manga_sys_settings_v1',
};

/**
 * Marca el estado de la adopción de lo que había sin prefijo. Ver
 * `adoptarDatosSinPrefijo`.
 *
 * R14: no basta con «ya se intentó» — hace falta saber **de quién** es ese
 * intento. Si la adopción quedó a medias (`completo: false`), el reintento
 * que dispare la creación de un perfil *distinto* tiene que seguir
 * repartiendo esos datos al `ownerId` registrado aquí, no a quien acaba de
 * crearse: ese perfil nuevo no pidió nada de esto, y repartírselo sería
 * dárselo a quien no le corresponde, en silencio.
 */
const ADOPTED_FLAG = 'kindle_adopted_v1';

interface EstadoAdopcion {
  ownerId: string;
  completo: boolean;
}

/** Devuelve `null` si no hay un intento previo reconocible: datos corruptos o ausentes cuentan igual. */
function leerEstadoAdopcion(): EstadoAdopcion | null {
  let crudo: string | null;
  try {
    crudo = localStorage.getItem(ADOPTED_FLAG);
  } catch {
    return null;
  }
  if (!crudo) return null;

  // Migración: antes de R14 la bandera era el string plano `'1'`, sin dueño.
  // `JSON.parse('1')` no lanza —da el número `1`— así que sin este caso por
  // delante caería al `typeof !== 'object'` de abajo y se leería como «nunca
  // se intentó». Eso reabriría justo lo que R14 cierra: una clave que
  // reaparezca (una pestaña con código viejo, una copia de seguridad
  // restaurada a medias) dejaría de descartarse como hacía el código
  // anterior y se adoptaría en silencio a quien esté creando un perfil en
  // ese momento. No hay un `ownerId` fiable que rescatar de un `'1'` —el
  // código viejo nunca lo guardó—, pero no hace falta: en el camino
  // `completo === true`, `adoptarDatosSinPrefijo` nunca lo lee.
  if (crudo === '1') {
    return { ownerId: '', completo: true };
  }

  try {
    const parseado = JSON.parse(crudo);
    if (
      parseado &&
      typeof parseado === 'object' &&
      typeof parseado.ownerId === 'string' &&
      typeof parseado.completo === 'boolean'
    ) {
      return parseado as EstadoAdopcion;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Las cuatro claves que son de una persona, no del aparato: por eso llevan
 * el perfil como sufijo. `CHAPTERS` queda fuera a propósito —es caché de
 * capítulos de Olympus, pública y pesada— y también las de `cdnOlympus.ts`:
 * multiplicarlas por perfil no protege nada y sí llena la cuota.
 */
const CLAVES_PERSONALES = [
  STORAGE_KEYS.LIBRARY,
  STORAGE_KEYS.BOOKMARKS,
  STORAGE_KEYS.READER_SETTINGS,
  STORAGE_KEYS.SYSTEM_SETTINGS,
] as const;

/**
 * La clave personal del perfil que tiene la sesión abierta, o `null` si no
 * hay sesión.
 *
 * Sin sesión no hay a quién asignarle una clave con sufijo, y tocar la clave
 * SIN sufijo sería peor: es justo la que `adoptarDatosSinPrefijo` necesita
 * intacta para repartirla al crear el primer perfil. Que esta función
 * devuelva `null` es lo que deja a cada lectura de más abajo caer al valor
 * por defecto sin llegar a tocar `localStorage` — así no se siembra ni se
 * pisa esa clave antes de que la adopción tenga ocasión de correr.
 */
function clavePersonal(base: string): string | null {
  const id = currentProfile()?.id;
  return id ? `${base}:${id}` : null;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  readingMode: 'webtoon-vertical',
  theme: 'paperwhite',
  fitMode: 'width',
  brightness: 100,
  warmth: 0,
  contrast: 100,
  eInkFilter: false,
  showPageNumbers: true,
  invertColors: false,
};

export const DEFAULT_SYSTEM_SETTINGS: KindleSystemSettings = {
  airplaneMode: false,
  wifiEnabled: true,
  battery: 96,
  bluetoothEnabled: false,
  deviceSyncTime: 'Sincronizado hoy a las ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
};

// Las portadas y las páginas guardadas apuntan al CDN que Olympus usaba cuando
// se hizo el volcado, o cuando el usuario visitó por última vez. Esos hosts
// caducan (ver el bloque del CDN en olympusService.ts), así que se les pone el
// vigente AL LEER, que es el único momento en que se sabe cuál es. Hacerlo aquí
// y no en cada componente que pinte una imagen evita que la próxima mudanza
// vuelva a dejarlo todo en blanco.
function conPortadaVigente(m: Manga): Manga {
  return m.coverUrl ? { ...m, coverUrl: withCurrentCdn(m.coverUrl) } : m;
}

function conPaginasVigentes(c: Chapter): Chapter {
  return c.pages?.length ? { ...c, pages: c.pages.map((u) => withCurrentCdn(u)) } : c;
}

export function loadLibrary(): Manga[] {
  return leerBiblioteca().map(conPortadaVigente);
}

function leerBiblioteca(): Manga[] {
  const clave = clavePersonal(STORAGE_KEYS.LIBRARY);
  if (!clave) return [...OLYMPUS_MANGAS, ...DEMO_MANGAS]; // sin sesión: ver clavePersonal

  try {
    const raw = localStorage.getItem(clave);
    if (!raw) {
      // Prioritize real Olympus series, with demo items appended
      const initial = [...OLYMPUS_MANGAS, ...DEMO_MANGAS];
      localStorage.setItem(clave, JSON.stringify(initial));
      return initial;
    }
    const stored: Manga[] = JSON.parse(raw);

    // Ensure all Olympus mangas are present in the library
    const existingIds = new Set(stored.map((m) => m.id));
    const missingOlympus = OLYMPUS_MANGAS.filter((m) => !existingIds.has(m.id));

    if (missingOlympus.length > 0) {
      const merged = [...missingOlympus, ...stored];
      localStorage.setItem(clave, JSON.stringify(merged));
      return merged;
    }

    return stored;
  } catch {
    return [...OLYMPUS_MANGAS, ...DEMO_MANGAS];
  }
}

export function saveLibrary(mangas: Manga[]): void {
  const clave = clavePersonal(STORAGE_KEYS.LIBRARY);
  if (!clave) return; // sin sesión no hay perfil al que guardarle nada
  try {
    localStorage.setItem(clave, JSON.stringify(mangas));
  } catch (err) {
    console.warn('Error saving library to localStorage', err);
  }
}

export function loadChapters(mangaId: string): Chapter[] {
  return leerCapitulos(mangaId).map(conPaginasVigentes);
}

function leerCapitulos(mangaId: string): Chapter[] {
  try {
    // 1. Check localStorage cache first (stores full chapters list including ch 2, 3, etc.)
    const raw = localStorage.getItem(STORAGE_KEYS.CHAPTERS);
    const map: Record<string, Chapter[]> = raw ? JSON.parse(raw) : {};
    if (map[mangaId] && map[mangaId].length > 0) {
      return map[mangaId];
    }

    // 2. Check bundled Olympus chapters
    if (OLYMPUS_CHAPTERS[mangaId] && OLYMPUS_CHAPTERS[mangaId].length > 0) {
      return OLYMPUS_CHAPTERS[mangaId];
    }

    // 3. Check demo chapters
    if (DEMO_CHAPTERS[mangaId]) {
      return DEMO_CHAPTERS[mangaId];
    }
    return [];
  } catch {
    return OLYMPUS_CHAPTERS[mangaId] || DEMO_CHAPTERS[mangaId] || [];
  }
}

export function saveChapters(mangaId: string, chapters: Chapter[]): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CHAPTERS);
    const map: Record<string, Chapter[]> = raw ? JSON.parse(raw) : {};
    map[mangaId] = chapters;
    try {
      localStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(map));
    } catch {
      // Una serie de Olympus puede traer más de mil capítulos y, con sus
      // páginas dentro, reventar la cuota. Las páginas ya se cachean aparte
      // capítulo a capítulo, así que la lista se guarda sin ellas.
      map[mangaId] = chapters.map((c) => ({ ...c, pages: [] }));
      localStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(map));
    }
  } catch (err) {
    console.warn('Error saving chapters to localStorage', err);
  }
}

export function loadBookmarks(): Bookmark[] {
  const clave = clavePersonal(STORAGE_KEYS.BOOKMARKS);
  if (!clave) return [];
  try {
    const raw = localStorage.getItem(clave);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveBookmarks(bookmarks: Bookmark[]): void {
  const clave = clavePersonal(STORAGE_KEYS.BOOKMARKS);
  if (!clave) return;
  try {
    localStorage.setItem(clave, JSON.stringify(bookmarks));
  } catch (err) {
    console.warn('Error saving bookmarks', err);
  }
}

export function loadReaderSettings(): ReaderSettings {
  const clave = clavePersonal(STORAGE_KEYS.READER_SETTINGS);
  if (!clave) return DEFAULT_READER_SETTINGS;
  try {
    const raw = localStorage.getItem(clave);
    return raw ? { ...DEFAULT_READER_SETTINGS, ...JSON.parse(raw) } : DEFAULT_READER_SETTINGS;
  } catch {
    return DEFAULT_READER_SETTINGS;
  }
}

export function saveReaderSettings(settings: ReaderSettings): void {
  const clave = clavePersonal(STORAGE_KEYS.READER_SETTINGS);
  if (!clave) return;
  try {
    localStorage.setItem(clave, JSON.stringify(settings));
  } catch (err) {
    console.warn('Error saving reader settings', err);
  }
}

export function loadSystemSettings(): KindleSystemSettings {
  const clave = clavePersonal(STORAGE_KEYS.SYSTEM_SETTINGS);
  if (!clave) return DEFAULT_SYSTEM_SETTINGS;
  try {
    const raw = localStorage.getItem(clave);
    return raw ? { ...DEFAULT_SYSTEM_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SYSTEM_SETTINGS;
  } catch {
    return DEFAULT_SYSTEM_SETTINGS;
  }
}

export function saveSystemSettings(settings: KindleSystemSettings): void {
  const clave = clavePersonal(STORAGE_KEYS.SYSTEM_SETTINGS);
  if (!clave) return;
  try {
    localStorage.setItem(clave, JSON.stringify(settings));
  } catch (err) {
    console.warn('Error saving system settings', err);
  }
}

// ---------------------------------------------------------------------------
// Adopción y borrado por perfil
// ---------------------------------------------------------------------------

/**
 * Lo que había guardado antes de que existieran los perfiles se reparte al
 * primero que se cree: sin esto, estrenar perfiles le haría desaparecer a
 * quien ya tenía biblioteca y progreso guardados — el anti objetivo de todo
 * este diseño.
 *
 * Se adopta **una vez por dueño** (`kindle_adopted_v1` guarda su id, no un
 * simple sí/no). Si la clave sin prefijo reaparece después de una adopción ya
 * completa —una pestaña con código viejo, una copia de seguridad restaurada a
 * medias—, no hay forma fiable de saber de quién es: repartirla a quien llame
 * esto ahora sería adivinar. Se descarta en vez de adivinar, y de paso no se
 * deja una clave huérfana ocupando cuota para siempre.
 *
 * Devuelve si la adopción quedó completa. `false` no es un error: es la señal
 * de que algo se quedó sin copiar (cuota llena, un bloqueo puntual) y de que
 * hará falta reintentarlo — quien llama decide qué avisar con eso.
 */
export function adoptarDatosSinPrefijo(profileId: string): boolean {
  const estado = leerEstadoAdopcion();

  if (estado?.completo) {
    // Ya completada: lo que reaparezca no se adopta, se descarta. Esto no
    // depende de `profileId` — pasa igual sin importar quién dispare la
    // llamada, porque ya no hay ningún dueño legítimo al que repartírselo.
    for (const base of CLAVES_PERSONALES) {
      try {
        localStorage.removeItem(base);
      } catch {
        // Sin esto no hay nada más que intentar: no es una adopción, es
        // solo limpieza de una clave que ya no tiene dueño posible.
      }
    }
    return true;
  }

  // R14 — el dueño de ESTA adopción es el registrado, si lo hay, nunca quien
  // llama ahora mismo. Sin esto, crear un segundo perfil cualquiera mientras
  // la adopción del primero sigue a medias le repartiría a ESE segundo
  // perfil los datos que le tocaban al primero, en silencio: exactamente el
  // hallazgo que esta regla cierra. Solo cuando no hay ningún intento previo
  // (`estado === null`) el dueño es quien llama ahora — es, por definición,
  // el primer perfil que existe.
  const dueño = estado?.ownerId ?? profileId;

  // Cerrojo 1 (R13): si una sola clave falla al copiarse, la adopción entera
  // queda incompleta y NO se marca como hecha. Si se marcara igual, el
  // siguiente arranque daría la clave huérfana por repartida y la borraría
  // sin haberla copiado a nadie: la biblioteca real desaparecería sin dejar
  // rastro. Con el estado sin `completo`, el siguiente arranque reintenta —
  // y ahora, además, lo reintenta para el mismo `dueño`, nunca para quien
  // dispare esa llamada.
  let huboFallo = false;

  for (const base of CLAVES_PERSONALES) {
    try {
      const valor = localStorage.getItem(base);
      if (valor === null) continue;

      localStorage.setItem(`${base}:${dueño}`, valor);

      // Cerrojo 2 (R13): no basta con que `setItem` no haya lanzado. Se
      // comprueba que la copia quedó de verdad en su sitio antes de tocar
      // el original —así, aunque el cerrojo 1 falle por un camino que
      // nadie previó, nunca se borra el único ejemplar que queda.
      if (localStorage.getItem(`${base}:${dueño}`) === null) {
        throw new Error(`la copia de "${base}" no quedó escrita`);
      }

      localStorage.removeItem(base);
    } catch (err) {
      // Esta clave concreta no se adoptó: se deja donde está, sin borrar,
      // para que una llamada futura la reintente. Una clave bloqueada no
      // debe impedir que se intenten las demás.
      huboFallo = true;
      console.warn(`adoptarDatosSinPrefijo: no se pudo adoptar "${base}"`, err);
    }
  }

  const completo = !huboFallo;
  try {
    localStorage.setItem(ADOPTED_FLAG, JSON.stringify({ ownerId: dueño, completo } satisfies EstadoAdopcion));
  } catch (err) {
    // No se pudo guardar el estado: los datos ya movidos siguen movidos —no
    // se deshace nada—, y una llamada futura simplemente lo reintenta todo
    // de nuevo con el mismo `dueño` (las claves ya adoptadas no vuelven a
    // aparecer sin prefijo, así que reintentar de más es seguro).
    console.warn('adoptarDatosSinPrefijo: no se pudo guardar el estado de la adopción', err);
  }

  return completo;
}

/**
 * Reintenta una adopción que quedó a medias, en el arranque de una sesión ya
 * abierta (CRÍTICO 2 de la revisión final). `adoptarDatosSinPrefijo` tiene un
 * único llamador en todo el proyecto —`EntrarView.handleCrear`—, y en un
 * aparato de un solo perfil (el caso normal del estreno) crear OTRO perfil no
 * pasa nunca: el aviso de la pantalla de entrada prometía un reintento
 * automático que no llegaba jamás, y el dato real se quedaba invisible en la
 * clave sin prefijo, ocupando cuota para siempre.
 *
 * No recibe el perfil de la sesión que entra, a propósito: si la adopción
 * quedó incompleta, `leerEstadoAdopcion` ya tiene registrado DE QUIÉN es ese
 * intento (R14), y el reintento tiene que repartirse siempre a ese dueño,
 * nunca a quien dispare este arranque. Aceptar aquí el perfil de la sesión
 * reabriría el mismo agujero que R14 cierra en el otro llamador: los datos
 * de una persona acabando en el perfil de otra.
 *
 * No hace nada si no hay un intento previo, o si ya quedó completo —llamarlo
 * en todo arranque con sesión abierta es seguro siempre, igual que
 * `adoptarDatosSinPrefijo`.
 */
export function reintentarAdopcionPendiente(): void {
  const estado = leerEstadoAdopcion();
  if (!estado || estado.completo) return;
  adoptarDatosSinPrefijo(estado.ownerId);
}

/**
 * Quita las cuatro claves personales de un perfil. La usa el panel de
 * administración al borrar un perfil (tarea 8): sin esto, su biblioteca y su
 * progreso quedarían huérfanos ocupando cuota para siempre.
 */
export function borrarDatosDePerfil(profileId: string): void {
  for (const base of CLAVES_PERSONALES) {
    try {
      localStorage.removeItem(`${base}:${profileId}`);
    } catch {
      // Sigue con las demás: un fallo en una no debe impedir el resto.
    }
  }
}
