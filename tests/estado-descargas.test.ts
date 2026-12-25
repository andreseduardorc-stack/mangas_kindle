// Qué botón enseña cada capítulo, cuáles hace falta bajar de verdad, y qué
// queda tras soltar uno.
//
// El caso que de verdad importa, en los dos sentidos: un capítulo «ajeno»
// —bytes de otro perfil ya en el aparato— nunca debe acabar en la lista de
// "hace falta bajar esto" (`pendientesDeDescargaReal`), ni tampoco debe
// confundirse con "no descargado" justo después de que YO lo suelte
// (`estadoTrasSoltar`): en los dos casos, si se cuela, se vuelve a pedir por
// red 6,41 MB que ya están en el disco — el anti objetivo del diseño.
//
//   node --import ./tests/resolver-ts.mjs --test tests/estado-descargas.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  estadosPorCapitulo,
  pendientesDeDescargaReal,
  estadoTrasSoltar,
} from '../src/services/estadoDescargas.ts';

test('un capítulo mío se marca "si", aunque también esté en "ajenos"', () => {
  const estados = estadosPorCapitulo(['a', 'b'], new Set(['a']), new Set(['a', 'b']));
  assert.deepEqual(estados, { a: 'si', b: 'ajeno' });
});

test('un capítulo que no está en ningún conjunto no aparece en el resultado', () => {
  const estados = estadosPorCapitulo(['a', 'b', 'c'], new Set(['a']), new Set(['b']));
  assert.deepEqual(estados, { a: 'si', b: 'ajeno' });
  assert.equal('c' in estados, false);
});

test('estadosPorCapitulo con todo vacío no marca nada', () => {
  assert.deepEqual(estadosPorCapitulo(['a'], new Set(), new Set()), {});
});

const cap = (id: string) => ({ id });

test('un capítulo "ajeno" no entra en lo pendiente de bajar: ya está en el aparato', () => {
  const capitulos = [cap('1'), cap('2'), cap('3')];
  const estadoDe = (id: string) => ({ '1': 'ajeno', '2': 'no', '3': 'no' })[id];
  const pendientes = pendientesDeDescargaReal(capitulos, estadoDe, 0, 5);
  assert.deepEqual(pendientes.map((c) => c.id), ['2', '3']);
});

test('un capítulo "si" tampoco entra: ya es mío', () => {
  const capitulos = [cap('1'), cap('2')];
  const estadoDe = (id: string) => ({ '1': 'si', '2': 'no' })[id];
  assert.deepEqual(
    pendientesDeDescargaReal(capitulos, estadoDe, 0, 5).map((c) => c.id),
    ['2']
  );
});

test('respeta el límite y el punto de partida', () => {
  const capitulos = [cap('1'), cap('2'), cap('3'), cap('4')];
  const estadoDe = () => undefined;
  assert.deepEqual(
    pendientesDeDescargaReal(capitulos, estadoDe, 1, 2).map((c) => c.id),
    ['2', '3']
  );
});

test('un índice de partida negativo no revienta: se trata como 0', () => {
  const capitulos = [cap('1'), cap('2')];
  const estadoDe = () => undefined;
  assert.deepEqual(
    pendientesDeDescargaReal(capitulos, estadoDe, -1, 5).map((c) => c.id),
    ['1', '2']
  );
});

// Residuo 5: «Los 5 siguientes» tiene la misma ventana que ya se cerró en el
// botón individual (MENOR 13): mientras el efecto que consulta el almacén no
// ha terminado, el estado real de un capítulo puede ser "si" o "ajeno" —no
// se sabe todavía—, y encolarlo igual bajaría de nuevo por red algo que ya
// está en el disco. 'desconocido' tiene que quedar fuera de lo pendiente,
// igual que 'si' y 'ajeno', no caer del lado de "hay que bajarlo".
test('un capítulo "desconocido" no entra en lo pendiente: todavía no se sabe si ya está en el aparato', () => {
  const capitulos = [cap('1'), cap('2'), cap('3')];
  const estadoDe = (id: string) => ({ '1': 'desconocido', '2': 'no', '3': 'no' })[id];
  const pendientes = pendientesDeDescargaReal(capitulos, estadoDe, 0, 5);
  assert.deepEqual(pendientes.map((c) => c.id), ['2', '3']);
});

// El hallazgo de la ronda 1: soltar un capítulo que otro perfil conserva no
// lo deja "no descargado" —los bytes siguen en el disco—, así que el estado
// que queda es "ajeno", no "no". Confundirlos deja que un "Descargar"
// posterior vuelva a pedir por red lo que nunca se fue.
test('si siguen los bytes tras soltar, el estado es "ajeno"', () => {
  assert.equal(estadoTrasSoltar(true), 'ajeno');
});

test('si no quedan bytes tras soltar, el estado es "no"', () => {
  assert.equal(estadoTrasSoltar(false), 'no');
});
