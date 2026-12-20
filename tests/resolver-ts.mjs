// Deja que Node encuentre `./loQueSea` cuando el archivo es `./loQueSea.ts`.
//
// En el navegador esto lo resuelve Vite, y en el editor TypeScript, así que el
// código fuente escribe los imports sin extensión como es costumbre. Node, en
// cambio, exige la extensión exacta. Antes que retorcer el código de la app
// para contentar al runner de pruebas, se le enseña a Node a buscarla.
//
// Se carga con:  node --import ./tests/resolver-ts.mjs --test tests/

import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(especificador, contexto, siguiente) {
    const esRelativo = especificador.startsWith('./') || especificador.startsWith('../');
    const yaTieneExtension = /\.[a-z0-9]+$/i.test(especificador);

    if (esRelativo && !yaTieneExtension && contexto.parentURL) {
      for (const ext of ['.ts', '.tsx']) {
        const candidato = new URL(especificador + ext, contexto.parentURL);
        if (existsSync(fileURLToPath(candidato))) {
          return { url: candidato.href, shortCircuit: true };
        }
      }
    }

    return siguiente(especificador, contexto);
  },
});
