// Cuánto espacio libera de verdad borrar un perfil.
//
// El panel de administración (tarea 8) tiene que enseñar el espacio en dos
// columnas: EXCLUSIVO (lo que tiene un solo dueño, o sea lo que de verdad se
// liberaría al borrar ese perfil) y COMPARTIDO (lo que también tienen otros).
// Repartir los bytes de un capítulo entre sus dueños daría una cifra que no
// corresponde a nada que el usuario pueda borrar, y contar el capítulo
// entero a cada dueño haría que los perfiles sumaran más que el aparato.
//
// Puro a propósito, igual que `duenos.ts`: no toca IndexedDB, así que carga y
// se prueba bajo `node --test`, que no la tiene.
//
//   node --import ./tests/resolver-ts.mjs --test tests/espacio-por-perfil.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desglosarEspacioPorPerfil, bytesSinDueno } from '../src/services/espacioPorPerfil.ts';
import type { DownloadedChapterMeta } from '../src/services/offlineStore.ts';

const meta = (bytes: number, owners: string[]): DownloadedChapterMeta => ({
  chapterId: `c-${Math.random()}`,
  mangaId: 'm1',
  chapterNumber: '1',
  title: 'Capítulo',
  pagesCount: 3,
  bytes,
  savedAt: 0,
  owners,
});

test('un capítulo con un solo dueño es exclusivo suyo', () => {
  const r = desglosarEspacioPorPerfil([meta(100, ['a'])], 'a');
  assert.equal(r.exclusivoBytes, 100);
  assert.equal(r.compartidoBytes, 0);
});

test('un capítulo con dos dueños es compartido para ambos', () => {
  const r = desglosarEspacioPorPerfil([meta(100, ['a', 'b'])], 'a');
  assert.equal(r.exclusivoBytes, 0);
  assert.equal(r.compartidoBytes, 100);

  const rb = desglosarEspacioPorPerfil([meta(100, ['a', 'b'])], 'b');
  assert.equal(rb.exclusivoBytes, 0);
  assert.equal(rb.compartidoBytes, 100);
});

test('un perfil sin ningún capítulo da cero en las dos columnas', () => {
  const r = desglosarEspacioPorPerfil([meta(100, ['a'])], 'z');
  assert.equal(r.exclusivoBytes, 0);
  assert.equal(r.compartidoBytes, 0);
});

test('un capítulo sin owners no es de nadie: no cuenta ni como exclusivo ni como compartido', () => {
  const sinDuenos = { ...meta(100, []), owners: undefined } as unknown as DownloadedChapterMeta;
  const r = desglosarEspacioPorPerfil([sinDuenos], 'a');
  assert.equal(r.exclusivoBytes, 0);
  assert.equal(r.compartidoBytes, 0);
});

test('suma varios capítulos: exclusivos y compartidos por separado', () => {
  const metas = [
    meta(100, ['a']), // exclusivo de a
    meta(50, ['a', 'b']), // compartido entre a y b
    meta(30, ['b']), // exclusivo de b, no cuenta para a
    meta(10, ['a', 'b', 'c']), // compartido entre tres, cuenta para a
  ];
  const r = desglosarEspacioPorPerfil(metas, 'a');
  assert.equal(r.exclusivoBytes, 100);
  assert.equal(r.compartidoBytes, 60);
});

test('no cuenta dos veces: un capítulo exclusivo de otro perfil no aparece aquí', () => {
  const metas = [meta(100, ['b'])];
  const r = desglosarEspacioPorPerfil(metas, 'a');
  assert.equal(r.exclusivoBytes, 0);
  assert.equal(r.compartidoBytes, 0);
});

test('no muta la lista de metadatos original', () => {
  const metas = [meta(100, ['a'])];
  const copia = JSON.parse(JSON.stringify(metas));
  desglosarEspacioPorPerfil(metas, 'a');
  assert.deepEqual(metas, copia);
});

// ---------------------------------------------------------------------------
// Residuo 2: el panel reparte el espacio en «exclusivo» y «compartido» POR
// PERFIL VIVO. Un capítulo con `owners: []` (una adopción que falló, una
// base importada) o cuyos dueños ya no están en la lista de perfiles
// (se borraron, y borrar un perfil no pasa por `sinDueno`) no aparece en
// ninguna de las dos columnas, pero sí suma en el total del aparato —el
// panel enseñaba ceros en todos los perfiles y un total de cientos de MB,
// sin más salida que «Vaciar todas las descargas». `bytesSinDueno` es la
// tercera cifra que le falta al panel para poder enseñar (y liberar) justo
// eso.
// ---------------------------------------------------------------------------

test('un capítulo sin owners no es de nadie vivo: cuenta como sin dueño', () => {
  const sinDuenos = { ...meta(100, []), owners: undefined } as unknown as DownloadedChapterMeta;
  const bytes = bytesSinDueno([sinDuenos], new Set(['a', 'b']));
  assert.equal(bytes, 100);
});

test('un capítulo con owners: [] cuenta como sin dueño', () => {
  const bytes = bytesSinDueno([meta(100, [])], new Set(['a', 'b']));
  assert.equal(bytes, 100);
});

test('un capítulo cuyo único dueño ya no es un perfil vivo cuenta como sin dueño', () => {
  const bytes = bytesSinDueno([meta(100, ['perfil-borrado'])], new Set(['a', 'b']));
  assert.equal(bytes, 100);
});

test('un capítulo con un dueño vivo no cuenta como sin dueño, aunque la lista también tenga dueños borrados', () => {
  const bytes = bytesSinDueno([meta(100, ['a', 'perfil-borrado'])], new Set(['a', 'b']));
  assert.equal(bytes, 0);
});

test('bytesSinDueno no se solapa con exclusivo ni compartido: cada capítulo cuenta en una sola categoría', () => {
  const metas = [
    meta(100, ['a']), // exclusivo de a
    meta(50, ['a', 'b']), // compartido entre a y b
    meta(30, []), // sin dueño
    meta(10, ['perfil-borrado']), // sin dueño: ese perfil ya no existe
  ];
  const perfilesVivos = new Set(['a', 'b']);

  const deA = desglosarEspacioPorPerfil(metas, 'a');
  const deB = desglosarEspacioPorPerfil(metas, 'b');
  const sinDueno = bytesSinDueno(metas, perfilesVivos);

  assert.equal(deA.exclusivoBytes, 100);
  assert.equal(deA.compartidoBytes, 50);
  assert.equal(deB.exclusivoBytes, 0);
  assert.equal(deB.compartidoBytes, 50);
  assert.equal(sinDueno, 40);

  // Ni un byte se cuenta dos veces, ni ninguno se pierde: lo repartido entre
  // perfiles más lo sin dueño tiene que dar exactamente el total real.
  const totalReal = metas.reduce((s, m) => s + m.bytes, 0);
  assert.equal(deA.exclusivoBytes + deB.exclusivoBytes + deA.compartidoBytes + sinDueno, totalReal);
});

test('bytesSinDueno con todo vivo da cero', () => {
  const metas = [meta(100, ['a']), meta(50, ['a', 'b'])];
  assert.equal(bytesSinDueno(metas, new Set(['a', 'b'])), 0);
});
