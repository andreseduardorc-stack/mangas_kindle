// El descargador de capítulos, con las dependencias fingidas.
//
// Se puede probar fuera de un navegador precisamente porque `fetchImage` entra
// como parámetro y el almacén también: aquí no hay ni red ni IndexedDB.
//
//   node --test tests/descargador.test.ts
//
// Node 24 ejecuta TypeScript quitándole los tipos, así que no hace falta
// compilar nada ni instalar un runner.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadChapter, CONCURRENCIA } from '../src/services/chapterDownloader.ts';
import type { DownloadedChapterMeta, OfflineStore } from '../src/services/offlineStore.ts';

const manga = { id: 'serie-1' } as never;
const chapter = { id: 'cap-1', chapterNumber: '7', title: 'Capítulo 7' } as never;

const paginas = (n: number) =>
  Array.from({ length: n }, (_, i) => `https://img.imolbl1.site/comics/1/${i}.webp`);

/** Quién descarga en estas pruebas. Que llegue hasta el almacén es justo lo que se comprueba. */
const PERFIL = 'ana';

/**
 * Un almacén de mentira que apunta todo lo que le piden.
 *
 * `pagesCountSuperviviente` simula lo que `deleteChapter` devuelve de
 * verdad (residuo 3): `null` —el valor por defecto— es "nadie sobrevive,
 * ya se borró todo"; un número simula que otro perfil conserva el
 * capítulo con ESE `pagesCount` vigente, y entonces `downloadChapter`
 * tiene que decidir qué páginas sueltas de ESTE intento son basura.
 */
function almacenFalso(pagesCountSuperviviente: number | null = null) {
  const guardadas: number[] = [];
  const commits: DownloadedChapterMeta[] = [];
  const perfilesCommit: string[] = [];
  const perfilesBorrado: string[] = [];
  const sueltasBorradas: { chapterId: string; indices: number[] }[] = [];
  let borrados = 0;

  const store: OfflineStore = {
    async savePage(_id, index) {
      guardadas.push(index);
    },
    async commitChapter(meta, perfil) {
      commits.push(meta);
      perfilesCommit.push(perfil);
    },
    async deleteChapter(_id, perfil) {
      borrados++;
      perfilesBorrado.push(perfil);
      return pagesCountSuperviviente;
    },
    async deletePaginasSueltas(chapterId, indices) {
      sueltasBorradas.push({ chapterId, indices: [...indices] });
    },
  };

  return {
    store,
    guardadas,
    commits,
    perfilesCommit,
    perfilesBorrado,
    sueltasBorradas,
    get borrados() {
      return borrados;
    },
  };
}

const unaImagen = (bytes = 1000) => new Blob([new Uint8Array(bytes)]);

test('descarga completa: guarda todas las páginas y hace commit', async () => {
  const a = almacenFalso();

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(5),
    fetchImage: async () => unaImagen(100),
    store: a.store,
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.failed, []);
  assert.equal(res.bytes, 500);
  assert.deepEqual(a.guardadas.sort((x, y) => x - y), [0, 1, 2, 3, 4]);
  assert.equal(a.commits.length, 1);
  assert.equal(a.commits[0].pagesCount, 5);
  assert.equal(a.commits[0].chapterId, 'cap-1');
  assert.equal(a.commits[0].mangaId, 'serie-1');
  assert.equal(a.perfilesCommit[0], PERFIL, 'el perfil que descarga llega al almacén');
});

test('una página que no baja deja el capítulo SIN marcar y sin basura', async () => {
  // La regla que da sentido a todo esto: en un avión, un capítulo marcado
  // como descargado al que le falta una página es peor que no tenerlo.
  const a = almacenFalso();

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(4),
    fetchImage: async (url) => {
      if (url.endsWith('2.webp')) throw new Error('404 no existe');
      return unaImagen(100);
    },
    store: a.store,
  });

  assert.equal(res.ok, false);
  assert.deepEqual(res.failed, [2]);
  assert.equal(res.reason, 'red');
  assert.equal(a.commits.length, 0, 'no debe hacer commit');
  assert.equal(a.borrados, 1, 'debe limpiar las páginas que sí bajaron');
  assert.equal(a.perfilesBorrado[0], PERFIL, 'el perfil que limpia llega al almacén');
});

test('reintenta una página antes de rendirse', async () => {
  const a = almacenFalso();
  let intentosDeLa1 = 0;

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(3),
    fetchImage: async (url) => {
      if (url.endsWith('1.webp')) {
        intentosDeLa1++;
        if (intentosDeLa1 === 1) throw new Error('fallo pasajero');
      }
      return unaImagen(100);
    },
    store: a.store,
  });

  assert.equal(res.ok, true);
  assert.equal(intentosDeLa1, 2, 'debe reintentar una vez y conseguirlo');
  assert.equal(a.commits.length, 1);
});

test('capítulo sin páginas: motivo «vacio» y sin commit', async () => {
  const a = almacenFalso();

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: [],
    fetchImage: async () => unaImagen(),
    store: a.store,
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'vacio');
  assert.equal(a.commits.length, 0);
});

test('cuota llena: corta, limpia lo escrito y dice «cuota»', async () => {
  const a = almacenFalso();
  let escrituras = 0;

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(9),
    fetchImage: async () => unaImagen(100),
    store: {
      ...a.store,
      async savePage(id, index, blob) {
        escrituras++;
        if (escrituras === 3) throw new DOMException('lleno', 'QuotaExceededError');
        return a.store.savePage(id, index, blob);
      },
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'cuota');
  assert.equal(a.commits.length, 0);
  assert.equal(a.borrados, 1, 'lo escrito a medias se borra');
  // Reintentar no arregla un disco lleno: tiene que cortar, no insistir.
  assert.ok(escrituras < 9, `no debe seguir escribiendo (fueron ${escrituras})`);
});

test('un host no permitido corta a la primera, sin reintentar', async () => {
  const a = almacenFalso();
  let llamadas = 0;

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(3),
    fetchImage: async () => {
      llamadas++;
      throw new Error('400 al pedir la imagen');
    },
    store: a.store,
  });

  assert.equal(res.reason, 'host');
  assert.equal(llamadas, 3, 'una llamada por página de la tanda, ningún reintento');
  assert.equal(a.commits.length, 0);
});

test('un 429 se espera y se reintenta: no tumba el capítulo', async () => {
  const a = almacenFalso();
  let primeraVez = true;

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(3),
    fetchImage: async () => {
      if (primeraVez) {
        primeraVez = false;
        throw new Error('429 al pedir la imagen');
      }
      return unaImagen(100);
    },
    store: a.store,
  });

  assert.equal(res.ok, true);
  assert.equal(a.commits.length, 1);
});

test('cancelar a mitad: motivo «cancelado», sin commit y sin basura', async () => {
  const a = almacenFalso();
  const control = new AbortController();
  let bajadas = 0;

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(9),
    fetchImage: async () => {
      bajadas++;
      if (bajadas === 2) control.abort();
      return unaImagen(100);
    },
    store: a.store,
    signal: control.signal,
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'cancelado');
  assert.equal(a.commits.length, 0);
  assert.equal(a.borrados, 1);
  assert.ok(bajadas < 9, `debe parar, no terminar las nueve (fueron ${bajadas})`);
});

// -----------------------------------------------------------------------
// Residuo 3: una descarga fallida sobre un capítulo que otro perfil
// conserva no puede dejar páginas huérfanas. `deleteChapter` ya hace bien
// en no tocar las páginas del otro dueño —por eso devuelve el
// `pagesCount` vigente en vez de borrar—; lo que faltaba era que ESTE
// intento limpiara, de las páginas que escribió ÉL MISMO, las que caen
// por ENCIMA de ese `pagesCount` —las que escribió de más y que nadie más
// necesita—. Las que SÍ caen dentro del `pagesCount` vigente no se tocan,
// aunque este intento también las haya escrito: son justo las que el otro
// dueño necesita.
// -----------------------------------------------------------------------

test('residuo 3: si el capítulo sobrevive por tener otro dueño, se borran solo las páginas de este intento que sobran del pagesCount vigente', async () => {
  // 9 páginas, CONCURRENCIA = 3: tandas [0,1,2] [3,4,5] [6,7,8]. La página 6
  // falla del todo (sin abortar: no es cuota ni host), así que el bucle
  // sigue y también se escriben 7 y 8. El capítulo sobrevive con
  // pagesCount = 6 (lo que ya tenía el otro dueño): 7 y 8 son de más.
  const a = almacenFalso(6);

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(9),
    fetchImage: async (url) => {
      if (url.endsWith('6.webp')) throw new Error('404 no existe');
      return unaImagen(100);
    },
    store: a.store,
  });

  assert.equal(res.ok, false);
  assert.deepEqual(a.guardadas.sort((x, y) => x - y), [0, 1, 2, 3, 4, 5, 7, 8]);
  assert.equal(a.sueltasBorradas.length, 1);
  assert.equal(a.sueltasBorradas[0].chapterId, 'cap-1');
  assert.deepEqual(a.sueltasBorradas[0].indices.sort((x, y) => x - y), [7, 8]);
});

test('residuo 3: si todo lo escrito por este intento cae dentro del pagesCount vigente, no se borra ninguna página suelta', async () => {
  // El mismo fallo en la página 2, pero el otro dueño ya tenía un
  // pagesCount (10) mayor que cualquier índice que este intento de 4
  // páginas pudiera escribir: nada de lo suyo sobra.
  const a = almacenFalso(10);

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(4),
    fetchImage: async (url) => {
      if (url.endsWith('2.webp')) throw new Error('404 no existe');
      return unaImagen(100);
    },
    store: a.store,
  });

  assert.equal(res.ok, false);
  assert.equal(a.sueltasBorradas.length, 0, 'nada de lo escrito por este intento sobra del pagesCount vigente');
});

test('residuo 3: si nadie sobrevive (deleteChapter devuelve null), no se intenta ninguna limpieza extra', async () => {
  const a = almacenFalso(null);

  const res = await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(CONCURRENCIA + 1),
    fetchImage: async (url) => {
      if (url.endsWith('1.webp')) throw new Error('404 no existe');
      return unaImagen(100);
    },
    store: a.store,
  });

  assert.equal(res.ok, false);
  assert.equal(a.borrados, 1, 'deleteChapter ya se encargó de borrarlo todo');
  assert.equal(a.sueltasBorradas.length, 0, 'sin pagesCount que proteger, no hay nada más que limpiar aquí');
});

test('onProgress acaba contando todas las páginas', async () => {
  const a = almacenFalso();
  const progreso: string[] = [];

  await downloadChapter({
    manga,
    chapter,
    perfil: PERFIL,
    pageUrls: paginas(6),
    fetchImage: async () => unaImagen(100),
    store: a.store,
    onProgress: (p) => progreso.push(`${p.done}/${p.total} (${p.failed} mal)`),
  });

  assert.ok(progreso.length > 0, 'debe informar del progreso');
  assert.equal(progreso.at(-1), '6/6 (0 mal)');
});
