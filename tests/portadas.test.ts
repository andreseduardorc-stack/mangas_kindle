// Olympus dejó de mandar la portada como URL absoluta: ahora manda una ruta
// relativa (/img/240/<hash>.webp) servida por su propio sitio, no por el CDN
// de las páginas de los capítulos. La función que recomponía la URL solo sabía
// de /comics/, así que la ruta nueva pasaba intacta y el navegador la resolvía
// contra el origen de la web: 404. Esta prueba fija las tres formas de entrada
// que `componerUrlDeImagen` tiene que distinguir.
//
// Vive en su propio archivo, sin imports, porque `olympusService.ts` importa
// 1,6 MB de JSON y Node exige `with { type: 'json' }` para eso: bajo
// `node --test` ese módulo no carga, así que no se puede probar nada que viva
// dentro de él.
//
//   node --import ./tests/resolver-ts.mjs --test tests/portadas.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componerUrlDeImagen } from '../src/services/urlImagen';

const CDN = 'https://img.imolbl1.site';
const SITIO = 'https://olympusxyz.com';

test('una ruta relativa se resuelve contra el sitio de Olympus', () => {
  assert.equal(componerUrlDeImagen('/img/240/abc.webp', CDN, SITIO), SITIO + '/img/240/abc.webp');
});

test('el ancho sustituye el tamaño de la ruta', () => {
  assert.equal(componerUrlDeImagen('/img/240/abc.webp', CDN, SITIO, 360), SITIO + '/img/360/abc.webp');
});

test('un ancho no medido se ignora, y la portada sigue cargando', () => {
  assert.equal(componerUrlDeImagen('/img/240/abc.webp', CDN, SITIO, 999), SITIO + '/img/240/abc.webp');
});

test('una ruta relativa que no es /img/ se deja en paz', () => {
  assert.equal(componerUrlDeImagen('/otra/cosa.webp', CDN, SITIO, 360), SITIO + '/otra/cosa.webp');
});

test('una URL del esquema viejo sigue cambiando de CDN', () => {
  assert.equal(
    componerUrlDeImagen('https://viejo.site/comics/covers/86/x.webp', CDN, SITIO),
    CDN + '/comics/covers/86/x.webp'
  );
});

test('el ancho no toca una URL del esquema viejo', () => {
  const u = 'https://viejo.site/comics/covers/86/x.webp';
  assert.equal(componerUrlDeImagen(u, CDN, SITIO, 360), CDN + '/comics/covers/86/x.webp');
});

test('un data URI y una imagen ajena se devuelven intactos', () => {
  assert.equal(componerUrlDeImagen('data:image/svg+xml,x', CDN, SITIO), 'data:image/svg+xml,x');
  assert.equal(componerUrlDeImagen('https://otra.com/foto.jpg', CDN, SITIO), 'https://otra.com/foto.jpg');
});
