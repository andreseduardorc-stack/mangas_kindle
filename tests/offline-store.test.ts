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
import { chapterExists, _resetOfflineDbParaPruebas } from '../src/services/offlineStore';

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
