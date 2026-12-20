// La lista blanca de hosts de la ruta /olympus-img.
//
// Es lo único del worker que separa "un proxy para las imágenes de Olympus" de
// "un proxy abierto para cualquier URL de internet", así que es lo que más
// merece una prueba.
//
//   node --test tests/proxy-imagen.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imagenPermitida } from '../worker/olympus-proxy.js';

test('acepta un host del CDN de Olympus', () => {
  const u = imagenPermitida('https://img.imolbl1.site/comics/15/47342/0.webp', {});
  assert.equal(u?.hostname, 'img.imolbl1.site');
});

test('acepta el CDN antiguo, que aún aparece en los volcados empaquetados', () => {
  assert.ok(imagenPermitida('https://media.imagesolymp.xyz/comics/covers/4/x.webp', {}));
});

test('acepta un subdominio de un host permitido', () => {
  assert.ok(imagenPermitida('https://cdn2.img.imolbl1.site/comics/1/0.webp', {}));
});

test('rechaza cualquier otro host: esto no es un proxy abierto', () => {
  assert.equal(imagenPermitida('https://ejemplo.com/foto.jpg', {}), null);
});

test('rechaza un dominio ajeno que ACABA en el permitido', () => {
  // Este es el caso que obliga a comparar por segmentos y no con un endsWith
  // pelado: "evilimg.imolbl1.site" termina en "img.imolbl1.site" sin ser un
  // subdominio suyo, así que a nadie le cuesta registrarlo y colarse. Con el
  // punto delante ("…acaba en .img.imolbl1.site") deja de colar.
  assert.equal(imagenPermitida('https://evilimg.imolbl1.site/x.webp', {}), null);
  assert.equal(imagenPermitida('https://xmedia.imagesolymp.xyz/x.webp', {}), null);
});

test('rechaza un host que solo empieza pareciéndose', () => {
  assert.equal(imagenPermitida('https://imolbl1.site.malo.com/x.webp', {}), null);
});

test('rechaza lo que no sea https, y lo que no sea una URL', () => {
  assert.equal(imagenPermitida('http://img.imolbl1.site/x.webp', {}), null);
  assert.equal(imagenPermitida('no-una-url', {}), null);
  assert.equal(imagenPermitida('', {}), null);
  assert.equal(imagenPermitida(null, {}), null);
});

test('ALLOWED_IMG_HOSTS manda sobre la lista del código', () => {
  // Es la vía para arreglar la próxima mudanza de CDN sin tocar el código:
  // se cambia la variable del worker y se vuelve a desplegar.
  const env = { ALLOWED_IMG_HOSTS: 'cdn.nuevo.test' };
  assert.ok(imagenPermitida('https://cdn.nuevo.test/x.webp', env));
  assert.equal(imagenPermitida('https://img.imolbl1.site/x.webp', env), null);
});

test('ALLOWED_IMG_HOSTS admite varios, con espacios y mayúsculas de por medio', () => {
  const env = { ALLOWED_IMG_HOSTS: ' Cdn.Uno.test , cdn.dos.test ' };
  assert.ok(imagenPermitida('https://cdn.uno.test/x.webp', env));
  assert.ok(imagenPermitida('https://CDN.DOS.test/x.webp', env));
  assert.equal(imagenPermitida('https://cdn.tres.test/x.webp', env), null);
});
