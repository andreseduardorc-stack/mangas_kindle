// ---------------------------------------------------------------------------
// Revisión final — importante 3: una pestaña vieja puede envenenar IndexedDB
// para toda la sesión.
//
// `openDb()` en `offlineStore.ts` cachea `dbPromise ??= new Promise(...)`. Si
// la apertura se bloquea (`onblocked`, otra pestaña con la v1 todavía
// abierta) o falla (`onerror`), esa promesa RECHAZADA quedaba cacheada para
// siempre: todas las operaciones offline de esa pestaña fallaban hasta
// recargar la página, aunque la causa ya hubiera pasado. Y sin
// `onversionchange` en la conexión ya abierta, una pestaña vieja nunca
// soltaba la v1, así que el bloqueo era indefinido en vez de un tropiezo de
// un instante.
//
// No hay `indexedDB` real bajo `node --test`, y el proyecto no trae (ni debe
// traer: «nada de librerías nuevas») una IndexedDB de mentira empaquetada.
// Estos dobles son el mínimo a mano que hace falta para ver caer el bug: un
// `indexedDB.open()` que puede bloquearse o fallar una vez y luego abrir
// bien, y una conexión que sabe «cerrarse» y avisar de un cambio de versión.
// Todas las funciones públicas de `offlineStore.ts` atrapan sus propios
// fallos y devuelven `false`/`[]`/`null` en vez de lanzar —por diseño, para
// que un fallo de almacenamiento no tire la app abajo—, así que el bug no se
// ve en lo que devuelven: se ve en CUÁNTAS VECES `indexedDB.open()` llega a
// llamarse. Por eso el doble lleva su propio contador.
//
//   node --import ./tests/resolver-ts.mjs --test tests/offline-store.test.ts
// ---------------------------------------------------------------------------

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  chapterExists,
  listarIdsDescargados,
  liberarCapitulosSinDueno,
  offlineStore,
  _resetOfflineDbParaPruebas,
} from '../src/services/offlineStore';
import type { DownloadedChapterMeta } from '../src/services/offlineStore';

// `dbPromise` es un singleton de módulo: sin resetearlo, la conexión que deja
// cacheada un test contamina al siguiente (que vería su propio doble de
// `indexedDB` ignorado, porque `openDb()` ni siquiera llega a llamarlo).
beforeEach(() => {
  _resetOfflineDbParaPruebas();
});

/** Una petición `get()` que siempre encuentra "nada" (capítulo inexistente). */
function peticionGetVacia(): IDBRequest {
  const req = { onsuccess: null, onerror: null, result: undefined } as unknown as IDBRequest;
  queueMicrotask(() => {
    (req as { result: unknown }).result = undefined;
    req.onsuccess?.(new Event('success'));
  });
  return req;
}

function dbDeMentira() {
  const db = {
    cerrada: false,
    onversionchange: null as (() => void) | null,
    close() {
      db.cerrada = true;
    },
    transaction() {
      return {
        objectStore() {
          return { get: () => peticionGetVacia() };
        },
      };
    },
  };
  return db;
}

/**
 * `comportamientos` describe qué hace cada llamada sucesiva a `open()`, en
 * orden; la última se repite si se llama más veces de las que tiene la lista.
 */
function indexedDBDeMentira(comportamientos: Array<'ok' | 'bloqueado' | 'error'>) {
  let aperturas = 0;
  const conexiones: ReturnType<typeof dbDeMentira>[] = [];

  const api = {
    get aperturas() {
      return aperturas;
    },
    conexiones,
    open() {
      const comportamiento = comportamientos[Math.min(aperturas, comportamientos.length - 1)];
      aperturas++;
      const req = { onsuccess: null, onerror: null, onblocked: null, result: undefined, error: undefined } as unknown as IDBOpenDBRequest;

      queueMicrotask(() => {
        if (comportamiento === 'bloqueado') {
          (req as { onblocked?: () => void }).onblocked?.();
          return;
        }
        if (comportamiento === 'error') {
          (req as { error: unknown }).error = new Error('fallo simulado al abrir IndexedDB');
          req.onerror?.(new Event('error'));
          return;
        }
        const db = dbDeMentira();
        conexiones.push(db);
        (req as { result: unknown }).result = db;
        req.onsuccess?.(new Event('success'));
      });

      return req;
    },
  };

  return api;
}

test('un bloqueo al abrir IndexedDB no deja la conexión cacheada en rechazo para siempre', async () => {
  const fake = indexedDBDeMentira(['bloqueado', 'ok']);
  (globalThis as { indexedDB: unknown }).indexedDB = fake;

  await chapterExists('cualquiera'); // primer intento: se bloquea
  await chapterExists('cualquiera'); // segundo intento: debería reabrir, no reusar el rechazo

  assert.equal(
    fake.aperturas,
    2,
    'sin resetear dbPromise tras el bloqueo, la segunda llamada nunca vuelve a intentar abrir la base'
  );
});

test('un error al abrir IndexedDB no deja la conexión cacheada en rechazo para siempre', async () => {
  const fake = indexedDBDeMentira(['error', 'ok']);
  (globalThis as { indexedDB: unknown }).indexedDB = fake;

  await chapterExists('cualquiera');
  await chapterExists('cualquiera');

  assert.equal(
    fake.aperturas,
    2,
    'sin resetear dbPromise tras el error, la segunda llamada nunca vuelve a intentar abrir la base'
  );
});

test('un cambio de versión en otra pestaña cierra la conexión y hace que el siguiente uso reabra', async () => {
  const fake = indexedDBDeMentira(['ok', 'ok']);
  (globalThis as { indexedDB: unknown }).indexedDB = fake;

  await chapterExists('x'); // abre y cachea la primera conexión
  const primeraConexion = fake.conexiones[0];
  assert.ok(primeraConexion, 'la primera llamada debía abrir una conexión');

  // Otra pestaña sube de versión: el navegador dispara esto sobre CUALQUIER
  // conexión que siga abierta con la versión vieja.
  primeraConexion.onversionchange?.();

  await chapterExists('y'); // sin el arreglo, reutilizaría la conexión ya obsoleta sin reabrir

  assert.equal(
    fake.aperturas,
    2,
    'sin `onversionchange`, la pestaña se queda con la conexión vieja en vez de reabrir'
  );
  assert.ok(primeraConexion.cerrada, 'la conexión vieja debe cerrarse al saber que hay una versión nueva');
});

// ---------------------------------------------------------------------------
// Residuo 1: abrir la ficha de una serie larga no puede abrir una
// transacción de solo lectura POR CAPÍTULO (`chapterExists` llamado mil
// veces). `listarIdsDescargados` resuelve con una ÚNICA consulta
// `getAllKeys()` sobre el almacén de capítulos, y quien llama interseca en
// memoria contra los ids que le interesan.
//
// El doble de aquí es independiente del de arriba (ese simula bloqueos y
// cambios de versión; este solo necesita una base que abra bien y conteste
// `getAllKeys()`), así que monta su propia `indexedDB` de mentira en vez de
// reusar `indexedDBDeMentira`.
// ---------------------------------------------------------------------------

/** Una base de mentira cuyo almacén de capítulos ya tiene estos ids. */
function indexedDBConCapitulos(chapterIds: string[]) {
  let aperturasGetAllKeys = 0;

  const db = {
    onversionchange: null as (() => void) | null,
    close() {},
    transaction() {
      const tx = {
        oncomplete: null as (() => void) | null,
        onabort: null as (() => void) | null,
        onerror: null as (() => void) | null,
        objectStore() {
          return {
            getAllKeys() {
              aperturasGetAllKeys++;
              const req = { onsuccess: null, onerror: null, result: undefined } as unknown as IDBRequest;
              queueMicrotask(() => {
                (req as { result: unknown }).result = chapterIds;
                req.onsuccess?.(new Event('success'));
              });
              return req;
            },
          };
        },
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  };

  const api = {
    get consultasGetAllKeys() {
      return aperturasGetAllKeys;
    },
    open() {
      const req = { onsuccess: null, onerror: null, onblocked: null, result: undefined } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => {
        (req as { result: unknown }).result = db;
        req.onsuccess?.(new Event('success'));
      });
      return req;
    },
  };

  return api;
}

test('listarIdsDescargados: trae todos los ids con una sola consulta, sin mirar dueño', async () => {
  const fake = indexedDBConCapitulos(['cap-1', 'cap-2', 'cap-3']);
  (globalThis as { indexedDB: unknown }).indexedDB = fake;

  const ids = await listarIdsDescargados();

  assert.deepEqual([...ids].sort(), ['cap-1', 'cap-2', 'cap-3']);
  assert.equal(fake.consultasGetAllKeys, 1, 'una ficha con mil capítulos no puede costar mil consultas');
});

test('listarIdsDescargados: sin nada guardado, da un conjunto vacío', async () => {
  const fake = indexedDBConCapitulos([]);
  (globalThis as { indexedDB: unknown }).indexedDB = fake;

  const ids = await listarIdsDescargados();

  assert.equal(ids.size, 0);
});

// ---------------------------------------------------------------------------
// Residuo 2: `liberarCapitulosSinDueno` es el botón «Liberar» de la fila
// «Sin dueño / de perfiles borrados» del panel. A diferencia de
// `deleteChapter`, no pasa por `sinDueno` —no hay a quién "quitar" de una
// lista de dueños que ya apunta a nadie vivo—: borra el capítulo ENTERO
// (metadatos y páginas) cuando ningún id de `owners` corresponde a un
// perfil vivo.
//
// El doble simula las dos cosas que toca: el almacén de capítulos
// (`getAll`/`delete`) y el de páginas (`index('chapterId').getAllKeys` /
// `delete`), con estado mutable para poder comprobar qué sobrevivió.
// ---------------------------------------------------------------------------

const metaDePrueba = (chapterId: string, owners: string[]): DownloadedChapterMeta => ({
  chapterId,
  mangaId: 'm1',
  chapterNumber: '1',
  title: 'Capítulo',
  pagesCount: 2,
  bytes: 100,
  savedAt: 0,
  owners,
});

function baseDeMentiraConCapitulos(
  metasIniciales: DownloadedChapterMeta[],
  paginasPorCapitulo: Record<string, number>
) {
  const metas = new Map(metasIniciales.map((m) => [m.chapterId, m]));
  const paginas = new Map<string, string>(); // clave -> chapterId
  for (const [chapterId, n] of Object.entries(paginasPorCapitulo)) {
    for (let i = 0; i < n; i++) paginas.set(`${chapterId}#${i}`, chapterId);
  }

  function peticion<T>(valor: T): IDBRequest<T> {
    const req = { onsuccess: null, onerror: null, result: undefined } as unknown as IDBRequest<T>;
    queueMicrotask(() => {
      (req as { result: unknown }).result = valor;
      req.onsuccess?.(new Event('success'));
    });
    return req;
  }

  const db = {
    onversionchange: null as (() => void) | null,
    close() {},
    transaction(storeNames: string | string[]) {
      const nombres = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx = {
        oncomplete: null as (() => void) | null,
        onabort: null as (() => void) | null,
        onerror: null as (() => void) | null,
        objectStore(name: string) {
          if (name === 'chapters') {
            return {
              get: (id: string) => peticion(metas.get(id)),
              getAll: () => peticion([...metas.values()]),
              put: (m: DownloadedChapterMeta) => {
                metas.set(m.chapterId, m);
                return peticion(undefined);
              },
              delete: (id: string) => {
                metas.delete(id);
                return peticion(undefined);
              },
            };
          }
          return {
            index: (_indexName: string) => ({
              getAllKeys: (chapterId: string) =>
                peticion([...paginas.entries()].filter(([, cid]) => cid === chapterId).map(([clave]) => clave)),
            }),
            delete: (clave: string) => {
              paginas.delete(clave);
              return peticion(undefined);
            },
          };
        },
      };
      // `nombres` no se usa para nada más que documentar qué almacenes toca
      // esta transacción: el doble no distingue readonly de readwrite.
      void nombres;
      // OJO: `setTimeout(…, 0)`, no `queueMicrotask`. `borrarCapituloEntero`
      // hace `await pedir(...)` DENTRO de la transacción (consulta
      // `getAllKeys` antes de borrar) — en IndexedDB de verdad, la
      // transacción sigue viva mientras se sigan encolando peticiones en la
      // misma cadena de microtareas, así que un `oncomplete` que dispara en
      // UNA microtarea fija llegaría antes de que esa consulta intermedia
      // resuelva, con `tx.oncomplete` todavía sin asignar (`done(tx)` no se
      // llama hasta después). Un macrotask sí espera a que la cadena de
      // microtareas en vuelo —incluida esa consulta y el borrado que
      // depende de ella— termine antes de disparar.
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };

  return {
    api: {
      open() {
        const req = { onsuccess: null, onerror: null, onblocked: null, result: undefined } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => {
          (req as { result: unknown }).result = db;
          req.onsuccess?.(new Event('success'));
        });
        return req;
      },
    },
    idsRestantes: () => [...metas.keys()].sort(),
    paginasRestantes: () => [...paginas.keys()].sort(),
  };
}

test('liberarCapitulosSinDueno: borra solo los capítulos sin ningún dueño vivo, metadatos y páginas', async () => {
  const fake = baseDeMentiraConCapitulos(
    [
      metaDePrueba('c1', ['a']), // dueño vivo: sobrevive
      metaDePrueba('c2', []), // sin owners: huérfano
      metaDePrueba('c3', ['perfil-borrado']), // dueño ya no existe: huérfano
      metaDePrueba('c4', ['a', 'perfil-borrado']), // uno vivo, otro no: sobrevive
    ],
    { c1: 2, c2: 2, c3: 3, c4: 2 }
  );
  (globalThis as { indexedDB: unknown }).indexedDB = fake.api;

  const liberados = await liberarCapitulosSinDueno(new Set(['a', 'b']));

  assert.equal(liberados, 2, 'c2 y c3 son los únicos sin dueño vivo');
  assert.deepEqual(fake.idsRestantes(), ['c1', 'c4']);
  assert.deepEqual(
    fake.paginasRestantes(),
    ['c1#0', 'c1#1', 'c4#0', 'c4#1'],
    'las páginas de los huérfanos deben desaparecer con ellos, y ninguna otra'
  );
});

test('liberarCapitulosSinDueno: sin ningún huérfano, no borra nada', async () => {
  const fake = baseDeMentiraConCapitulos([metaDePrueba('c1', ['a'])], { c1: 2 });
  (globalThis as { indexedDB: unknown }).indexedDB = fake.api;

  const liberados = await liberarCapitulosSinDueno(new Set(['a']));

  assert.equal(liberados, 0);
  assert.deepEqual(fake.idsRestantes(), ['c1']);
  assert.deepEqual(fake.paginasRestantes(), ['c1#0', 'c1#1']);
});

// ---------------------------------------------------------------------------
// Residuo 3: `deleteChapter` le dice a quien llama si el capítulo sobrevivió
// por tener otro dueño —y, si es así, el `pagesCount` todavía vigente—, en
// vez de devolver `void` a secas. `chapterDownloader.ts` lo necesita para
// saber qué índices de un intento fallido son de verdad basura (los que
// escribió ÉL y caen por encima de ese `pagesCount`) sin arriesgarse a
// borrar una página que el dueño que queda sigue necesitando.
//
// `deletePaginasSueltas` es el otro lado: borra páginas por índice sin mirar
// dueños ni metadatos — a quien llama le toca no pedir un índice que alguien
// todavía necesite.
// ---------------------------------------------------------------------------

test('deleteChapter: con dos dueños, devuelve el pagesCount vigente y no toca las páginas', async () => {
  const fake = baseDeMentiraConCapitulos([metaDePrueba('c1', ['a', 'b'])], { c1: 2 });
  (globalThis as { indexedDB: unknown }).indexedDB = fake.api;

  const resultado = await offlineStore.deleteChapter('c1', 'a');

  assert.equal(resultado, 2, 'sigue habiendo dueño (b): el pagesCount vigente es el que ya tenía');
  assert.deepEqual(fake.idsRestantes(), ['c1'], 'el capítulo sigue existiendo, solo se quitó a "a" de owners');
  assert.deepEqual(fake.paginasRestantes(), ['c1#0', 'c1#1'], 'sus páginas no se tocan: b las sigue necesitando');
});

test('deleteChapter: con un solo dueño, al soltarlo devuelve null y borra todo', async () => {
  const fake = baseDeMentiraConCapitulos([metaDePrueba('c1', ['a'])], { c1: 2 });
  (globalThis as { indexedDB: unknown }).indexedDB = fake.api;

  const resultado = await offlineStore.deleteChapter('c1', 'a');

  assert.equal(resultado, null, 'nadie sobrevive: no queda pagesCount que proteger');
  assert.deepEqual(fake.idsRestantes(), []);
  assert.deepEqual(fake.paginasRestantes(), []);
});

test('deleteChapter: sin metadatos (descarga nunca comprometida), devuelve null', async () => {
  const fake = baseDeMentiraConCapitulos([], { c1: 3 });
  (globalThis as { indexedDB: unknown }).indexedDB = fake.api;

  const resultado = await offlineStore.deleteChapter('c1', 'quien-sea');

  assert.equal(resultado, null);
  assert.deepEqual(fake.paginasRestantes(), [], 'sin dueño que proteger, se borra todo lo que hubiera');
});

test('deletePaginasSueltas: borra solo los índices pedidos, sin tocar metadatos', async () => {
  const fake = baseDeMentiraConCapitulos([metaDePrueba('c1', ['a'])], { c1: 4 });
  (globalThis as { indexedDB: unknown }).indexedDB = fake.api;

  await offlineStore.deletePaginasSueltas('c1', [2, 3]);

  assert.deepEqual(fake.paginasRestantes(), ['c1#0', 'c1#1']);
  assert.deepEqual(fake.idsRestantes(), ['c1'], 'no toca los metadatos: eso no es asunto suyo');
});
