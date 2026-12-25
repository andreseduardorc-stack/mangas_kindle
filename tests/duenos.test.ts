// Quién tiene cada capítulo.
//
// Los bytes de un capítulo son del aparato y se comparten entre perfiles —no
// tiene sentido que dos perfiles con el mismo capítulo paguen 6,41 MB cada
// uno—, pero cada perfil decide por su cuenta qué descargó. `owners` es esa
// lista de perfiles, y estas tres funciones son toda la regla: sin tocar
// IndexedDB, para que se puedan probar bajo `node --test` (que no la tiene) y
// falsar de forma dirigida, igual que `urlImagen.ts` y `rutas.ts`.
//
//   node --import ./tests/resolver-ts.mjs --test tests/duenos.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conDueno, sinDueno, esDe, esHuerfano } from '../src/services/duenos.ts';
import type { DownloadedChapterMeta } from '../src/services/offlineStore.ts';

const meta = (owners: string[]): DownloadedChapterMeta => ({
  chapterId: 'c1',
  mangaId: 'm1',
  chapterNumber: '1',
  title: 'Capítulo 1',
  pagesCount: 3,
  bytes: 100,
  savedAt: 0,
  owners,
});

test('añadir un dueño no duplica', () => {
  assert.deepEqual(conDueno(conDueno(meta([]), 'a'), 'a').owners, ['a']);
});

test('con dos dueños, que uno lo suelte no borra las páginas', () => {
  const r = sinDueno(meta(['a', 'b']), 'a');
  assert.deepEqual(r.meta.owners, ['b']);
  assert.equal(r.borrarPaginas, false);
});

test('cuando lo suelta el último, se borran las páginas', () => {
  assert.equal(sinDueno(meta(['a']), 'a').borrarPaginas, true);
});

test('que lo suelte quien no lo tenía no cambia nada', () => {
  const r = sinDueno(meta(['a']), 'z');
  assert.deepEqual(r.meta.owners, ['a']);
  assert.equal(r.borrarPaginas, false);
});

// El punto 3 del foco de revisión: la migración de IndexedDB a v2 no asigna
// dueños (en `onupgradeneeded` no se sabe quién es nadie), así que un
// registro con `owners` ausente tiene que comportarse como «todavía sin
// dueño», no reventar.
test('unos metadatos sin owners son de nadie, y no revientan', () => {
  const viejo = { ...meta([]), owners: undefined } as unknown as DownloadedChapterMeta;
  assert.equal(esDe(viejo, 'a'), false);
  assert.equal(sinDueno(viejo, 'a').borrarPaginas, true);
});

test('esDe dice si el perfil está en la lista de dueños', () => {
  assert.equal(esDe(meta(['a', 'b']), 'a'), true);
  assert.equal(esDe(meta(['a', 'b']), 'z'), false);
});

test('conDueno no muta los metadatos originales', () => {
  const original = meta(['a']);
  conDueno(original, 'b');
  assert.deepEqual(original.owners, ['a']);
});

test('sinDueno no muta los metadatos originales', () => {
  const original = meta(['a', 'b']);
  sinDueno(original, 'a');
  assert.deepEqual(original.owners, ['a', 'b']);
});

// Residuo 2: el panel de administración necesita distinguir "sin dueño vivo"
// (owners vacío, o solo ids de perfiles ya borrados) de lo que sí es de
// alguien, para poder enseñarlo y liberarlo aparte.
test('esHuerfano: sin owners, es huérfano', () => {
  assert.equal(esHuerfano(meta([]), new Set(['a', 'b'])), true);
});

test('esHuerfano: con un dueño que ya no está entre los perfiles vivos, es huérfano', () => {
  assert.equal(esHuerfano(meta(['perfil-borrado']), new Set(['a', 'b'])), true);
});

test('esHuerfano: con un dueño vivo, NO es huérfano, aunque la lista también tenga dueños borrados', () => {
  assert.equal(esHuerfano(meta(['a', 'perfil-borrado']), new Set(['a', 'b'])), false);
});

test('esHuerfano: owners ausente se trata igual que vacío', () => {
  const viejo = { ...meta([]), owners: undefined } as unknown as DownloadedChapterMeta;
  assert.equal(esHuerfano(viejo, new Set(['a'])), true);
});
