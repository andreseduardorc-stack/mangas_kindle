// `App.tsx` no se puede importar bajo `node --test`: trae React, JSX y
// `lucide-react`, que no cargan sin DOM (el mismo muro, documentado en
// `rutas.test.ts`, que obligó a que `TabType` entrara con `import type`). No
// hay jsdom ni React Testing Library en el proyecto —«nada de librerías
// nuevas»— así que renderizar `<App />` de verdad y comprobar lo que pinta en
// pantalla queda fuera de lo que este arnés puede hacer. Esa comprobación de
// comportamiento se hizo a mano en el navegador (ver el informe de la tarea).
//
// Lo que SÍ se puede cazar aquí, en texto, es la clase exacta de bug que se
// coló en la ronda de arreglos 1: `activeTab`, `selectedManga` y
// `activeReader` tienen que derivarse de `rutaViva` —`ruta` ya corregida
// contra la biblioteca por `resolverRutaMuerta`— y no de `ruta` a secas. Leer
// `ruta` ahí deja la pantalla un render por detrás de lo que ya dice la URL:
// la ficha o el lector no se pintan aunque el ancla ya apunte a la vista
// correcta.
//
// Por eso el archivo no se llama como una prueba de comportamiento:
// inspecciona texto fuente a propósito, y eso es justo lo que una prueba
// normal no hace. No sustituye a mirar el navegador ni demuestra que la
// pantalla funcione: es una ALARMA barata —no una red— para que un futuro
// refactor no vuelva a desconectar la pantalla de `rutaViva` sin que algo
// chille, al menos en el texto. Que se quede en verde no es prueba de que el
// comportamiento esté bien: es solo que nadie tocó esa forma concreta del
// código.
//
//   node --import ./tests/resolver-ts.mjs --test tests/app-rutaviva-alarma-texto-fuente.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_TSX = fileURLToPath(new URL('../src/App.tsx', import.meta.url));

/** El bloque que decide qué se pinta: desde `activeTab` hasta el cierre del IIFE de `activeReader`. */
function bloqueDeDerivacion(): string {
  const src = readFileSync(APP_TSX, 'utf8');
  const inicio = src.indexOf('const activeTab: TabType =');
  assert.notEqual(inicio, -1, 'no encontré la declaración de activeTab en App.tsx');

  const marcaDeCierre = '})();';
  const finMarca = src.indexOf(marcaDeCierre, inicio);
  assert.notEqual(finMarca, -1, 'no encontré el cierre del IIFE de activeReader tras activeTab');

  return src.slice(inicio, finMarca + marcaDeCierre.length);
}

test('activeTab, selectedManga y activeReader leen rutaViva, no ruta a secas', () => {
  const bloque = bloqueDeDerivacion();

  // Las tres vistas tienen que consultar rutaViva en algún punto.
  for (const campo of ['vista', 'mangaId', 'capitulo', 'pagina']) {
    // `pagina` solo aparece en activeReader; los demás, en más de un sitio.
    if (campo === 'pagina') {
      assert.match(bloque, new RegExp(`rutaViva\\.${campo}\\b`), `rutaViva.${campo} no aparece`);
    } else {
      assert.match(bloque, new RegExp(`rutaViva\\.${campo}\\b`), `rutaViva.${campo} no aparece`);
    }
  }

  // Y ninguna debe leer `ruta` directamente: ese es exactamente el bug que
  // se coló (la pantalla seguía la ruta cruda, no la corregida).
  assert.doesNotMatch(
    bloque,
    /\bruta\.(vista|mangaId|capitulo|pagina)\b/,
    'el bloque que decide qué se pinta está leyendo `ruta` en vez de `rutaViva`'
  );
});
