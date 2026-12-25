// ---------------------------------------------------------------------------
// Dónde viven los capítulos descargados
//
// IndexedDB, y no la Cache API, por dos motivos que importan en un avión:
//
//   1. Aquí se guardan Blobs de verdad, que se pueden contar, verificar y
//      borrar uno a uno. Lo que devuelve el CDN sin CORS es una respuesta
//      "opaca": el navegador no deja mirarla, así que no hay forma de
//      distinguir una página bajada de un error de 2 KB.
//   2. La clave es el ID DEL CAPÍTULO, nunca la URL. Olympus ya mudó su CDN
//      una vez y dejó la web en blanco; con las URLs por clave, lo descargado
//      se habría quedado en blanco también, justo cuando no hay red para
//      arreglarlo.
//
// Nada de este módulo toca IndexedDB al importarse: solo dentro de las
// funciones. Así se puede importar desde Node, y desde un navegador en modo
// privado que lance al abrirla.
//
// Los bytes de un capítulo son del aparato y se comparten entre perfiles; lo
// que no se comparte es la decisión de tenerlo descargado. `owners` es esa
// lista de perfiles, y la regla de qué hacer con ella —añadir, soltar, mirar
// si es de alguien— vive en `duenos.ts`, pura y sin IndexedDB. Este módulo se
// limita a abrir la transacción, llamar a esa regla y escribir lo que
// decida: es el puerto, no la decisión.
// ---------------------------------------------------------------------------

import { conDueno, sinDueno, esDe, esHuerfano } from './duenos';

export interface DownloadedChapterMeta {
  chapterId: string;
  mangaId: string;
  chapterNumber: string;
  title: string;
  pagesCount: number;
  bytes: number;
  savedAt: number;
  owners: string[];
}

/** Lo que el descargador necesita de aquí. Se pasa como dependencia. */
export interface OfflineStore {
  savePage(chapterId: string, index: number, blob: Blob): Promise<void>;
  commitChapter(meta: DownloadedChapterMeta, perfil: string): Promise<void>;
  /**
   * Devuelve el `pagesCount` vigente si el capítulo SOBREVIVE por tener
   * otro dueño —sus páginas no se tocan—, o `null` si no sobrevive nadie
   * (sus páginas sí se borraron, todas). Residuo 3: `chapterDownloader` lo
   * usa para saber qué índices de un intento fallido son de verdad basura
   * —los que escribió ÉL y caen por encima de ese `pagesCount`— sin
   * arriesgarse a borrar una página que el dueño que queda sigue
   * necesitando.
   */
  deleteChapter(chapterId: string, perfil: string): Promise<number | null>;
  /**
   * Borra páginas sueltas por índice, sin mirar metadatos ni dueños: es
   * responsabilidad de quien llama no pedir un índice que alguien todavía
   * necesite (ver el `pagesCount` que devuelve `deleteChapter`).
   */
  deletePaginasSueltas(chapterId: string, indices: number[]): Promise<void>;
}

const DB_NAME = 'mangas-offline';
// v2: aparece `owners` en los metadatos de un capítulo. La migración en sí no
// asigna dueños —en `onupgradeneeded` no hay forma de saber quién entró—, así
// que un registro de la v1 llega aquí sin ese campo. `duenos.ts` ya trata
// `owners` ausente como lista vacía, y `adoptarCapitulosSinDueno` es quien de
// verdad reparte esos capítulos al primer perfil que entra después del alza.
const DB_VERSION = 2;
const PAGES = 'pages';
const CHAPTERS = 'chapters';

interface PageRecord {
  key: string;
  chapterId: string;
  index: number;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase> | null = null;

/** ¿Este navegador deja guardar nada? En modo privado, a veces no. */
export function offlineAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PAGES)) {
        const store = db.createObjectStore(PAGES, { keyPath: 'key' });
        store.createIndex('chapterId', 'chapterId', { unique: false });
      }
      if (!db.objectStoreNames.contains(CHAPTERS)) {
        db.createObjectStore(CHAPTERS, { keyPath: 'chapterId' });
      }
      // De v1 a v2 no hay nada que migrar aquí: `owners` es un campo nuevo
      // sobre el mismo almacén, no un cambio de forma, y aquí no se sabe
      // quién es nadie para repartirlo. Los registros existentes llegan sin
      // `owners` y `adoptarCapitulosSinDueno` los adopta cuando alguien entra.
    };

    req.onsuccess = () => {
      const db = req.result;
      // Si OTRA pestaña sube de versión (`DB_VERSION` cambió y esa pestaña ya
      // recargó), esta conexión se queda abierta con la versión vieja y es
      // justo lo que dispara `onblocked` en la pestaña nueva — indefinidamente,
      // porque nada le pide a ESTA que suelte la v1. Cerrarla aquí dejar que la
      // próxima llamada de esta misma pestaña reabra limpio, con la versión al
      // día, en vez de quedar bloqueando a cualquier otra para siempre.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      // Sin este reset, un fallo puntual (cuota, un error transitorio del
      // navegador) deja `dbPromise` cacheando el RECHAZO para siempre: toda
      // operación offline de esta pestaña fallaría hasta recargar la página,
      // aunque la causa ya hubiera pasado hace rato.
      dbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      // Con `DB_VERSION = 2` esto pasó de ser un caso de laboratorio a uno
      // probable: cualquier pestaña vieja con la v1 todavía abierta bloquea
      // la subida de esta. Sin soltar la caché aquí, esta pestaña se queda sin
      // IndexedDB para siempre —hasta que alguien la recargue a mano—, aunque
      // la pestaña vieja se cierre un segundo después.
      dbPromise = null;
      reject(new Error('IndexedDB bloqueada por otra pestaña'));
    };
  });

  return dbPromise;
}

/**
 * Solo para pruebas: olvida la conexión (o el intento de abrirla) cacheada.
 * `dbPromise` es un singleton de módulo a propósito —una sola conexión por
 * pestaña, igual que haría el código real—, pero eso mismo deja a un arnés de
 * pruebas que abra IndexedDB con un doble contaminando al siguiente test si
 * no hay forma de empezar de cero.
 */
export function _resetOfflineDbParaPruebas(): void {
  dbPromise = null;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

function pedir<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function savePage(chapterId: string, index: number, blob: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(PAGES, 'readwrite');
  const record: PageRecord = { key: `${chapterId}#${index}`, chapterId, index, blob };
  tx.objectStore(PAGES).put(record);
  await done(tx);
}

/**
 * Lo que marca un capítulo como descargado, y lo último que se escribe.
 *
 * Mientras no estén estos metadatos, las páginas sueltas no cuentan: un
 * capítulo a medias tiene que leerse como "no descargado", nunca como
 * "descargado y vacío".
 *
 * Si ya había un registro para este capítulo —otro perfil lo tiene, o es un
 * reintento— sus dueños se conservan: `conDueno` solo añade a `perfil`, nunca
 * pisa a quien ya estaba. El resto de los campos los manda `meta`, que es
 * quien tiene la versión fresca.
 */
async function commitChapter(meta: DownloadedChapterMeta, perfil: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(CHAPTERS, 'readwrite');
  const store = tx.objectStore(CHAPTERS);
  const existente = await pedir<DownloadedChapterMeta | undefined>(store.get(meta.chapterId));
  const base: DownloadedChapterMeta = existente ? { ...meta, owners: existente.owners } : meta;
  store.put(conDueno(base, perfil));
  await done(tx);
}

/**
 * Primero los metadatos, después las páginas: si se corta, queda sin
 * descargar. Lo que cambia con los perfiles es qué significa "los
 * metadatos": `sinDueno` quita a `perfil` de la lista y solo cuando no queda
 * nadie se borra el registro de verdad y se pasa a limpiar las páginas.
 *
 * Un capítulo sin metadatos —una descarga que nunca llegó a comprometerse,
 * limpiada por `chapterDownloader.ts` tras un fallo a medias— no tiene
 * dueños que gestionar: se borra sin más, que es lo que hacía esta función
 * antes de que existieran los perfiles.
 *
 * El valor de vuelta (ver `OfflineStore`) es el `pagesCount` vigente si
 * sobrevive otro dueño, o `null` si no sobrevive nadie.
 */
async function deleteChapter(chapterId: string, perfil: string): Promise<number | null> {
  if (!offlineAvailable()) return null;

  const db = await openDb();

  const metaTx = db.transaction(CHAPTERS, 'readwrite');
  const metaStore = metaTx.objectStore(CHAPTERS);
  const existente = await pedir<DownloadedChapterMeta | undefined>(metaStore.get(chapterId));

  let borrarPaginas = true;
  let pagesCountSuperviviente: number | null = null;
  if (existente) {
    const resultado = sinDueno(existente, perfil);
    borrarPaginas = resultado.borrarPaginas;
    if (borrarPaginas) {
      metaStore.delete(chapterId);
    } else {
      metaStore.put(resultado.meta);
      pagesCountSuperviviente = resultado.meta.pagesCount;
    }
  } else {
    metaStore.delete(chapterId);
  }

  await done(metaTx);

  if (!borrarPaginas) return pagesCountSuperviviente; // sigue teniendo dueños: sus páginas se quedan

  const tx = db.transaction(PAGES, 'readwrite');
  const store = tx.objectStore(PAGES);
  const claves = await pedir<IDBValidKey[]>(store.index('chapterId').getAllKeys(chapterId));
  for (const clave of claves) store.delete(clave);
  await done(tx);

  return null;
}

/**
 * Borra páginas sueltas por índice, sin tocar metadatos ni mirar dueños.
 * Residuo 3: es lo que usa `chapterDownloader` para limpiar, de un intento
 * fallido que sobrevivió por tener otro dueño, justo los índices que ESE
 * intento escribió y que caen por encima del `pagesCount` que devolvió
 * `deleteChapter` —los que de verdad no necesita nadie—. Quien llama es
 * quien decide qué índices son seguros de borrar; este puerto no vuelve a
 * mirar quién es dueño de nada, igual que `savePage` no decide si hace
 * falta guardar.
 */
async function deletePaginasSueltas(chapterId: string, indices: number[]): Promise<void> {
  if (!offlineAvailable() || indices.length === 0) return;

  const db = await openDb();
  const tx = db.transaction(PAGES, 'readwrite');
  const store = tx.objectStore(PAGES);
  for (const index of indices) store.delete(`${chapterId}#${index}`);
  await done(tx);
}

export const offlineStore: OfflineStore = { savePage, commitChapter, deleteChapter, deletePaginasSueltas };

/**
 * Las páginas de un capítulo descargado, en orden, o null si no lo está.
 *
 * Nunca lanza: un navegador que no deje guardar tiene que poder seguir leyendo
 * en línea como si esto no existiera.
 */
export async function getChapterPageBlobs(chapterId: string): Promise<Blob[] | null> {
  if (!offlineAvailable()) return null;

  try {
    const db = await openDb();

    const meta = await pedir<DownloadedChapterMeta | undefined>(
      db.transaction(CHAPTERS, 'readonly').objectStore(CHAPTERS).get(chapterId)
    );
    if (!meta) return null;

    const registros = await pedir<PageRecord[]>(
      db.transaction(PAGES, 'readonly').objectStore(PAGES).index('chapterId').getAll(chapterId)
    );

    if (registros.length < meta.pagesCount) return null;

    return registros.sort((a, b) => a.index - b.index).map((r) => r.blob);
  } catch {
    return null;
  }
}

/**
 * Los capítulos descargados. Con `perfil`, solo los suyos —lo que usan la
 * ficha y la biblioteca, que no tienen por qué enseñar lo que bajó otro
 * perfil que comparte el mismo aparato—. Sin él, todos, dueño o no: lo que
 * necesita el panel de administración para separar lo exclusivo de un perfil
 * de lo que comparte con otros.
 */
export async function listDownloadedChapters(perfil?: string): Promise<DownloadedChapterMeta[]> {
  if (!offlineAvailable()) return [];

  try {
    const db = await openDb();
    const metas = await pedir<DownloadedChapterMeta[]>(
      db.transaction(CHAPTERS, 'readonly').objectStore(CHAPTERS).getAll()
    );
    const propias = perfil === undefined ? metas : metas.filter((m) => esDe(m, perfil));
    return propias.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

/**
 * ¿Hay bytes de este capítulo en el aparato? A propósito, **no** filtra por
 * dueño: es la pregunta de "¿hace falta bajar esto de la red?", y la
 * respuesta es la misma lo descargara quien lo descargara. La ficha la usa
 * para distinguir "ya en el aparato" (de otro perfil) de "no descargado".
 */
export async function chapterExists(chapterId: string): Promise<boolean> {
  if (!offlineAvailable()) return false;

  try {
    const db = await openDb();
    const meta = await pedir<DownloadedChapterMeta | undefined>(
      db.transaction(CHAPTERS, 'readonly').objectStore(CHAPTERS).get(chapterId)
    );
    return meta !== undefined;
  } catch {
    return false;
  }
}

/**
 * Los IDS de TODOS los capítulos con metadatos guardados, de cualquier
 * perfil o de ninguno, con una ÚNICA consulta `getAllKeys()` sobre el
 * almacén de capítulos —`chapterId` es su `keyPath`, así que las claves YA
 * son los ids, sin ningún índice de por medio—.
 *
 * Residuo 1: antes de esto, la ficha de una serie comprobaba capítulo por
 * capítulo con `chapterExists`, que abre su propia transacción de solo
 * lectura POR LLAMADA — con mil capítulos, mil transacciones. Quien llama
 * interseca este conjunto en memoria contra los ids que de verdad le
 * interesan; a propósito **no** filtra por dueño, igual que `chapterExists`:
 * es la misma pregunta de "¿hay bytes de esto en el aparato?", solo que para
 * todos los capítulos de golpe en vez de uno.
 */
export async function listarIdsDescargados(): Promise<Set<string>> {
  if (!offlineAvailable()) return new Set();

  try {
    const db = await openDb();
    const claves = await pedir<IDBValidKey[]>(
      db.transaction(CHAPTERS, 'readonly').objectStore(CHAPTERS).getAllKeys()
    );
    return new Set(claves as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Reparte al primer perfil que entra los capítulos que la subida de
 * IndexedDB a v2 dejó sin dueño (ver `onupgradeneeded`): sin esto, lo que el
 * usuario ya tenía descargado antes de que existieran los perfiles se queda
 * huérfano para siempre, y el primer «liberar espacio» se lo lleva por
 * delante.
 *
 * Asíncrona y aparte de `adoptarDatosSinPrefijo` (storage.ts, tarea 4): esa
 * es síncrona y solo toca `localStorage`; esta solo toca IndexedDB — por eso
 * se llama **sin condicionarla** al resultado de esa otra (ver
 * `EntrarView.tsx`): que una falle no es motivo para no intentar la otra, son
 * almacenes distintos. Segura de llamar siempre —un capítulo que ya tiene
 * dueño no se vuelve a tocar.
 *
 * A diferencia de `adoptarDatosSinPrefijo`, aquí no hace falta recordar quién
 * fue el primer dueño: no hay una bandera global de "ya se adoptó" que
 * pueda quedar a medias y repartirse después a quien no toca. Cada capítulo
 * lleva su propio estado —tiene dueños, o no—, así que un capítulo ya
 * adoptado (por quien sea) simplemente no vuelve a tocarse en una llamada
 * posterior, la dispare el perfil que la dispare.
 *
 * Devuelve cuántos capítulos adoptó, o `null` si no se pudo ni intentar (la
 * base no abrió, la transacción se abortó). `0` y `null` significan cosas
 * distintas a propósito —nada que adoptar, frente a un fallo real— porque en
 * un aparato de un solo perfil no hay una segunda oportunidad automática:
 * confundirlos sería tratar un fallo real como si no hubiera pasado nada.
 */
export async function adoptarCapitulosSinDueno(profileId: string): Promise<number | null> {
  if (!offlineAvailable()) return 0;

  try {
    const db = await openDb();
    const tx = db.transaction(CHAPTERS, 'readwrite');
    const store = tx.objectStore(CHAPTERS);
    const metas = await pedir<DownloadedChapterMeta[]>(store.getAll());

    let adoptados = 0;
    for (const meta of metas) {
      if (meta.owners && meta.owners.length > 0) continue;
      store.put(conDueno(meta, profileId));
      adoptados++;
    }

    await done(tx);
    return adoptados;
  } catch (err) {
    console.warn('adoptarCapitulosSinDueno: no se pudo adoptar', err);
    return null;
  }
}

/**
 * Añade a `perfil` como dueño de un capítulo que YA tiene bytes en el
 * aparato —los bajó otro perfil—. No toca páginas ni genera tráfico: solo
 * entra en `owners`. Es la otra cara de `chapterExists`: esa pregunta si
 * hay bytes, esta los reclama para `perfil` sin gastar ni una petición de
 * red. Es lo que hace el botón «Ya en el aparato» → «Añadir a mis
 * descargas» de la ficha.
 *
 * Devuelve `false` si no había nada que reclamar —no debería pasar si antes
 * se comprobó con `chapterExists`, pero una llamada suelta no revienta.
 */
export async function reclamarCapitulo(chapterId: string, perfil: string): Promise<boolean> {
  if (!offlineAvailable()) return false;

  try {
    const db = await openDb();
    const tx = db.transaction(CHAPTERS, 'readwrite');
    const store = tx.objectStore(CHAPTERS);
    const existente = await pedir<DownloadedChapterMeta | undefined>(store.get(chapterId));
    if (!existente) return false;
    store.put(conDueno(existente, perfil));
    await done(tx);
    return true;
  } catch {
    return false;
  }
}

/**
 * Suelta TODOS los capítulos de `perfil` —lo que hace «Liberar espacio» en
 * el cajón de ajustes de cada lector—. A diferencia de `deleteAllChapters`,
 * no toca lo de otro perfil: cada capítulo pasa por `deleteChapter`, que
 * solo libera sus páginas cuando no le queda ningún dueño (`sinDueno` en
 * `duenos.ts`). Vaciar el almacén entero —todos los perfiles de una vez— es
 * cosa del panel de administración, no de un lector cualquiera.
 *
 * Devuelve cuántos capítulos tenía `perfil` —y soltó—, para refrescar el
 * contador sin una segunda consulta.
 */
export async function liberarCapitulosDelPerfil(perfil: string): Promise<number> {
  const propios = await listDownloadedChapters(perfil);
  for (const m of propios) {
    await deleteChapter(m.chapterId, perfil);
  }
  return propios.length;
}

/**
 * Borra un capítulo ENTERO —metadatos y páginas— sin pasar por `owners`.
 * Solo para `liberarCapitulosSinDueno`, más abajo: ahí la lista de dueños,
 * si la hay, apunta a perfiles que ya no existen, así que "soltarlo"
 * (quitar un perfil de la lista, como hace `deleteChapter`) no tiene
 * sentido —no hay a quién quitar—. Igual que `deleteAllChapters`, pero de
 * un capítulo, no de todos.
 */
async function borrarCapituloEntero(chapterId: string): Promise<void> {
  const db = await openDb();

  const metaTx = db.transaction(CHAPTERS, 'readwrite');
  metaTx.objectStore(CHAPTERS).delete(chapterId);
  await done(metaTx);

  const tx = db.transaction(PAGES, 'readwrite');
  const store = tx.objectStore(PAGES);
  const claves = await pedir<IDBValidKey[]>(store.index('chapterId').getAllKeys(chapterId));
  for (const clave of claves) store.delete(clave);
  await done(tx);
}

/**
 * Libera los capítulos sin ningún dueño vivo —`owners` vacío, o con ids que
 * ya no corresponden a ningún perfil de `perfilesVivos` (residuo 2, ver
 * `esHuerfano` en `duenos.ts`)—. Es el botón «Liberar» de la fila «Sin
 * dueño / de perfiles borrados» del panel de administración: esos bytes no
 * aparecen en ninguna columna de ningún perfil, así que no hay «soltar»
 * posible más que borrarlos del todo.
 *
 * Devuelve cuántos capítulos liberó, para refrescar el panel sin una
 * segunda consulta. `0` tanto si no había ninguno como si falló: a
 * diferencia de `adoptarCapitulosSinDueno`, aquí no hace falta distinguir
 * los dos casos —no hay un reintento automático que dependa de saberlo—,
 * así que se sigue el mismo criterio que `liberarCapitulosDelPerfil`.
 */
export async function liberarCapitulosSinDueno(perfilesVivos: ReadonlySet<string>): Promise<number> {
  if (!offlineAvailable()) return 0;

  try {
    const metas = await listDownloadedChapters();
    const huerfanos = metas.filter((m) => esHuerfano(m, perfilesVivos));
    for (const m of huerfanos) {
      await borrarCapituloEntero(m.chapterId);
    }
    return huerfanos.length;
  } catch (err) {
    console.warn('liberarCapitulosSinDueno: no se pudo liberar', err);
    return 0;
  }
}

export async function deleteAllChapters(): Promise<void> {
  if (!offlineAvailable()) return;

  try {
    const db = await openDb();
    const tx = db.transaction([CHAPTERS, PAGES], 'readwrite');
    tx.objectStore(CHAPTERS).clear();
    tx.objectStore(PAGES).clear();
    await done(tx);
  } catch {
    // Si no se puede borrar, no hay nada que hacer aquí: lo que no debe pasar
    // es que la app se caiga por intentarlo.
  }
}

export async function storageUsage(): Promise<{
  usedBytes: number;
  quotaBytes: number;
  persisted: boolean;
}> {
  let usedBytes = 0;
  let quotaBytes = 0;
  let persisted = false;

  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usedBytes = est.usage || 0;
      quotaBytes = est.quota || 0;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Sin estimate(), se cuenta lo nuestro y ya.
  }

  if (usedBytes === 0) {
    const metas = await listDownloadedChapters();
    usedBytes = metas.reduce((suma, m) => suma + m.bytes, 0);
  }

  return { usedBytes, quotaBytes, persisted };
}

/**
 * Pide al navegador que no borre esto a la primera de cambio.
 *
 * Sin permiso persistente, lo guardado es "best effort": el navegador puede
 * tirarlo cuando ande justo de espacio, que es precisamente lo que no quieres
 * que pase mientras estás volando.
 */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // Nada que hacer: se sigue sin permiso persistente.
  }
  return false;
}
