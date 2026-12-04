/**
 * Comprobaciones del servicio de Olympus.
 *
 *   node scratch/pruebas-olympus.mjs
 *
 * No prueba una copia del código: recorta las funciones reales de
 * src/services/olympusService.ts, les quita los tipos y las ejecuta. El módulo
 * entero no se puede importar desde Node —trae JSON e `import.meta.env`, que
 * son cosa de Vite—, así que se recortan las funciones, que son puras.
 *
 * El fixture es HTML real de Olympus descargado el 2026-12-04 a través del
 * worker. Ver scratch/fixtures/capitulo-real.html.
 */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const FUENTE = 'src/services/olympusService.ts';
const FIXTURE = 'scratch/fixtures/capitulo-real.html';
const CDN_MUERTO = 'media.imagesolymp.xyz';

const src = readFileSync(FUENTE, 'utf8');

/** Recorta una función exportada del servicio y la devuelve ejecutable. */
function cargar(nombre) {
  const re = new RegExp(String.raw`export function ${nombre}[\s\S]*?` + String.fromCharCode(10) + "}");
  const m = src.match(re);
  if (!m) throw new Error(`No se encontró ${nombre} en ${FUENTE}`);
  const js = stripTypeScriptTypes(m[0].replace('export function', 'function'));
  return new Function(`${js}\nreturn ${nombre};`)();
}

let fallos = 0;
function check(nombre, condicion, detalle = '') {
  const ok = Boolean(condicion);
  if (!ok) fallos++;
  console.log(`${ok ? 'OK  ' : 'FALLA'} ${nombre}${ok || !detalle ? '' : `\n       ${detalle}`}`);
}
function titulo(t) {
  console.log(`\n--- ${t} ---`);
}

// ===========================================================================
titulo('Extraer las páginas de un capítulo');
// ===========================================================================
const extraer = cargar('extractPagesFromChapterHtml');
const html = readFileSync(FIXTURE, 'utf8');
const paginas = extraer(html);

check('extrae páginas del capítulo real', paginas.length > 0,
  `devolvió ${paginas.length}. Si es 0, no reconoce el HTML que sirve Olympus hoy.`);
check('encuentra al menos las 5 páginas del fixture', paginas.length >= 5,
  `devolvió ${paginas.length}`);
check('descarta las portadas de series recomendadas',
  !paginas.some((u) => /\/comics\/covers\//i.test(u)),
  paginas.filter((u) => /\/comics\/covers\//i.test(u)).join(', '));
check('no repite páginas', new Set(paginas).size === paginas.length,
  `${paginas.length} devueltas, ${new Set(paginas).size} distintas`);
check('devuelve URLs absolutas https', paginas.every((u) => u.startsWith('https://')));
check('desescapa las barras del payload de Nuxt',
  !paginas.some((u) => u.includes(String.fromCharCode(92))));

// Olympus ya cambió de CDN una vez. Tiene que seguir funcionando la siguiente.
const otroCdn = html.replace(/img\.imolbl1\.site/g, 'cdn.otro-host-cualquiera.test');
check('sobrevive a un cambio de CDN', extraer(otroCdn).length >= 5,
  `con otro host devolvió ${extraer(otroCdn).length}: el extractor depende del dominio.`);
check('un HTML vacío devuelve lista vacía', extraer('<html><body>nada</body></html>').length === 0);

// ===========================================================================
titulo('Reescribir el CDN de las URLs guardadas');
// ===========================================================================
const swap = cargar('swapCdnHost');
const VIGENTE = 'https://img.imolbl1.site';

check('cambia el host de una página del volcado viejo',
  swap(`https://${CDN_MUERTO}/comics/86/41126/1_01.webp`, VIGENTE) ===
    `${VIGENTE}/comics/86/41126/1_01.webp`);
check('cambia el host de una portada',
  swap(`https://${CDN_MUERTO}/comics/covers/86/tmpizpqgl2f-xl.webp`, VIGENTE) ===
    `${VIGENTE}/comics/covers/86/tmpizpqgl2f-xl.webp`);
check('es idempotente',
  swap(swap(`https://${CDN_MUERTO}/comics/11/1/1.webp`, VIGENTE), VIGENTE) ===
    `${VIGENTE}/comics/11/1/1.webp`);
check('acepta una ruta suelta, sin host',
  swap('/comics/covers/default.webp', VIGENTE) === `${VIGENTE}/comics/covers/default.webp`);
check('no toca lo que no es de Olympus',
  swap('data:image/svg+xml,abc', VIGENTE) === 'data:image/svg+xml,abc');
check('no toca una URL ajena',
  swap('https://ejemplo.test/otra/cosa.webp', VIGENTE) === 'https://ejemplo.test/otra/cosa.webp');

// ===========================================================================
titulo('Ningún host muerto clavado en el código');
// ===========================================================================
// El volcado de datos (src/data/) sí lo lleva, y da igual: se reescribe al
// leerlo. Lo que no puede quedar es una URL al host muerto en el código.
const sinComentarios = src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(`${FUENTE} no usa ${CDN_MUERTO}`, !sinComentarios.includes(CDN_MUERTO),
  (sinComentarios.split('\n').find((l) => l.includes(CDN_MUERTO)) || '').trim());

const storage = readFileSync('src/services/storage.ts', 'utf8');
check('storage.ts reescribe el CDN de las portadas empaquetadas',
  /swapCdnHost|withCurrentCdn|currentCdn/.test(storage),
  'las 10 portadas de OLYMPUS_MANGAS saldrían con el host muerto');

console.log(`\n${fallos === 0 ? 'Todo en verde' : `${fallos} comprobacion(es) en FALLA`}`);
process.exit(fallos === 0 ? 0 : 1);
