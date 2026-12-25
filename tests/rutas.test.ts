// La posición de la app (pestaña, ficha abierta, página del lector) vive en
// el ancla de la URL para que recargar no devuelva siempre a Inicio. Estas
// pruebas fijan el contrato de `parsearRuta` / `rutaDe`: el viaje de ida y
// vuelta por cada forma de ruta, y que un hash que no se entiende cae a
// Inicio sin lanzar.
//
//   node --import ./tests/resolver-ts.mjs --test tests/rutas.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsearRuta, rutaDe, resolverRutaMuerta, tocaUsarBack } from '../src/services/rutas';
import type { EstadoNavegacion } from '../src/services/rutas';

test('cada pestaña va y vuelve', () => {
  for (const [hash, tab] of [['#/inicio','home'],['#/biblioteca','library'],
                             ['#/descubrir','discover'],['#/importar','import']] as const) {
    assert.deepEqual(parsearRuta(hash), { vista: 'tab', tab });
    assert.equal(rutaDe({ vista: 'tab', tab }), hash);
  }
});

test('una serie y un capítulo con su página', () => {
  assert.deepEqual(parsearRuta('#/serie/olympus-abc'), { vista:'serie', mangaId:'olympus-abc' });
  assert.deepEqual(parsearRuta('#/leer/olympus-abc/12/p/7'),
    { vista:'leer', mangaId:'olympus-abc', capitulo:'12', pagina:7 });
});

test('un id con caracteres raros sobrevive al viaje', () => {
  const r = { vista:'serie', mangaId:'olympus-a b/c#d' } as const;
  assert.deepEqual(parsearRuta(rutaDe(r)), r);
});

test('lo que no se entiende cae a Inicio, sin lanzar', () => {
  for (const h of ['', '#', '#/', '#/loquesea', '#/leer/solo-serie', '#/leer/a/1/p/no'])
    assert.deepEqual(parsearRuta(h), { vista: 'tab', tab:'home' });
});

test('una página menor que 1 se corrige a 1', () => {
  assert.equal((parsearRuta('#/leer/a/1/p/0') as any).pagina, 1);
});

test('la ruta del panel de administración va y vuelve', () => {
  assert.deepEqual(parsearRuta('#/admin'), { vista: 'admin' });
  assert.equal(rutaDe({ vista: 'admin' }), '#/admin');
});

// Una ruta muerta no puede atrapar (punto 2 del foco de revisión): el manga o
// el capítulo de la URL pueden haber desaparecido de la biblioteca entre que
// se guardó el enlace y que se abre. `resolverRutaMuerta` es la decisión pura
// —solo compara ids contra las listas que trae quien la llama—, separada de
// `App.tsx`, que es quien hace el `history.replaceState` con el resultado.

test('ruta muerta: capítulo ausente cae a la serie', () => {
  const ruta = { vista: 'leer', mangaId: 'a', capitulo: '9', pagina: 1 } as const;
  assert.deepEqual(resolverRutaMuerta(ruta, ['a', 'b'], ['1', '2']), { vista: 'serie', mangaId: 'a' });
});

test('ruta muerta: manga ausente cae a Inicio', () => {
  const serie = { vista: 'serie', mangaId: 'fantasma' } as const;
  assert.deepEqual(resolverRutaMuerta(serie, ['a', 'b'], []), { vista: 'tab', tab: 'home' });

  const leer = { vista: 'leer', mangaId: 'fantasma', capitulo: '1', pagina: 1 } as const;
  assert.deepEqual(resolverRutaMuerta(leer, ['a', 'b'], ['1']), { vista: 'tab', tab: 'home' });
});

test('ruta muerta: una ruta válida se devuelve intacta', () => {
  const serie = { vista: 'serie', mangaId: 'a' } as const;
  assert.equal(resolverRutaMuerta(serie, ['a'], []), serie);

  const leer = { vista: 'leer', mangaId: 'a', capitulo: '1', pagina: 3 } as const;
  assert.equal(resolverRutaMuerta(leer, ['a'], ['1', '2']), leer);
});

test('ruta muerta: las variantes tab y admin no se tocan nunca', () => {
  const tab = { vista: 'tab', tab: 'library' } as const;
  assert.equal(resolverRutaMuerta(tab, [], []), tab);

  const admin = { vista: 'admin' } as const;
  assert.equal(resolverRutaMuerta(admin, [], []), admin);
});

// -----------------------------------------------------------------------
// IMPORTANTE 7 — «volver a la biblioteca» tiene que salir del lector de un
// solo toque, aunque se hayan encadenado varios capítulos seguidos. Antes
// del arreglo, `cerrarCapa` (App.tsx) hacía `history.back()` en cuanto había
// alguna entrada propia (`profundidad > 0`), sin mirar a dónde aterrizaba:
// tras leer capítulo 1 y pasar al 2, esa entrada anterior era el capítulo 1
// —todavía dentro del lector—, no la ficha. `tocaUsarBack` es la decisión
// pura que lo corrige: solo dice que sí cuando la entrada anterior es
// EXACTAMENTE la ruta padre que se pide cerrar.
// -----------------------------------------------------------------------

test('tocaUsarBack: sin ninguna entrada propia (enlace directo), nunca usa back', () => {
  const padre = { vista: 'serie', mangaId: 'a' } as const;
  assert.equal(tocaUsarBack(null, padre), false);
  assert.equal(tocaUsarBack({ profundidad: 0, rutaAnterior: '#/serie/a' }, padre), false);
});

test('tocaUsarBack: la entrada anterior es la ficha de la serie, un back basta', () => {
  const padre = { vista: 'serie', mangaId: 'a' } as const;
  const estado: EstadoNavegacion = { profundidad: 1, rutaAnterior: rutaDe(padre) };
  assert.equal(tocaUsarBack(estado, padre), true);
});

test('tocaUsarBack: tras encadenar un segundo capítulo, la entrada anterior ya no es la ficha', () => {
  // Simula exactamente el hallazgo: ficha → capítulo 1 (rutaAnterior = la
  // ficha) → capítulo 2 (rutaAnterior = el capítulo 1, no la ficha). Un back
  // desde aquí aterrizaría en el capítulo 1, todavía dentro del lector.
  const ficha = { vista: 'serie', mangaId: 'a' } as const;
  const capitulo1 = { vista: 'leer', mangaId: 'a', capitulo: '1', pagina: 1 } as const;
  const estadoEnCapitulo2: EstadoNavegacion = { profundidad: 2, rutaAnterior: rutaDe(capitulo1) };

  assert.equal(
    tocaUsarBack(estadoEnCapitulo2, ficha),
    false,
    'un back aterrizaría en el capítulo anterior, no en la ficha: hay que navegar directo'
  );
});
