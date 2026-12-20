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
// ---------------------------------------------------------------------------

export interface DownloadedChapterMeta {
  chapterId: string;
  mangaId: string;
  chapterNumber: string;
  title: string;
  pagesCount: number;
  bytes: number;
  savedAt: number;
}

/** Lo que el descargador necesita de aquí. Se pasa como dependencia. */
export interface OfflineStore {
  savePage(chapterId: string, index: number, blob: Blob): Promise<void>;
  commitChapter(meta: DownloadedChapterMeta): Promise<void>;
  deleteChapter(chapterId: string): Promise<void>;
}

const DB_NAME = 'mangas-offline';
const DB_VERSION = 1;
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
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB bloqueada por otra pestaña'));
  });

  return dbPromise;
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
 */
async function commitChapter(meta: DownloadedChapterMeta): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(CHAPTERS, 'readwrite');
  tx.objectStore(CHAPTERS).put(meta);
  await done(tx);
}

/** Primero los metadatos, después las páginas: si se corta, queda sin descargar. */
async function deleteChapter(chapterId: string): Promise<void> {
  if (!offlineAvailable()) return;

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

export const offlineStore: OfflineStore = { savePage, commitChapter, deleteChapter };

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

export async function listDownloadedChapters(): Promise<DownloadedChapterMeta[]> {
  if (!offlineAvailable()) return [];

  try {
    const db = await openDb();
    const metas = await pedir<DownloadedChapterMeta[]>(
      db.transaction(CHAPTERS, 'readonly').objectStore(CHAPTERS).getAll()
    );
    return metas.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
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
