/**
 * ¿Sigue reconociendo la app lo que sirve Olympus hoy?
 *
 *   node scratch/comprobar-en-vivo.mjs
 *
 * Habla con Olympus DIRECTAMENTE, sin pasar por el worker: desde Node se puede
 * poner el User-Agent a mano, que es lo único que el sitio mira. Así la
 * comprobación no necesita claves ni que el proxy esté levantado, y aísla el
 * problema: si esto va y la web no, el fallo está en el proxy, no en Olympus.
 *
 * Es lo que hay que ejecutar el día que la página vuelva a quedarse en blanco.
 * Lo normal es que Olympus haya mudado el CDN de imágenes otra vez.
 */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const ORIGIN = 'https://olympusxyz.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CDN_MUERTO = 'media.imagesolymp.xyz';
const FUENTE = 'src/services/olympusService.ts';

/** Recorta del servicio la función real, sin importar el módulo entero. */
function cargar(nombre) {
  const src = readFileSync(FUENTE, 'utf8');
  const re = new RegExp(String.raw`export function ${nombre}[\s\S]*?` + String.fromCharCode(10) + '}');
  const m = src.match(re);
  if (!m) throw new Error(`No se encontró ${nombre} en ${FUENTE}`);
  return new Function(
    stripTypeScriptTypes(m[0].replace('export function', 'function')) +
      String.fromCharCode(10) +
      `return ${nombre};`
  )();
}

async function pedir(ruta, accept) {
  const res = await fetch(ORIGIN + ruta, {
    headers: { 'User-Agent': UA, Referer: ORIGIN + '/', Accept: accept },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`${ruta} -> HTTP ${res.status}`);
  return accept.includes('json') ? res.json() : res.text();
}

const extraer = cargar('extractPagesFromChapterHtml');

console.log(`Olympus: ${ORIGIN}`);

// 1. El catálogo, que es de donde la app aprende el CDN vigente.
const catalogo = await pedir('/api/series?page=1&type=comic', 'application/json');
const series = catalogo.data.series.data;
const primera = series[0];
const cdn = new URL(primera.cover).origin;

console.log(`\nCatálogo: ${series.length} series en la página 1, ${catalogo.data.series.last_page} páginas`);
console.log(`CDN que anuncia hoy: ${cdn}`);
if (cdn.includes(CDN_MUERTO)) {
  console.log('  (!) es el host que se daba por muerto; algo no cuadra');
}

// 2. Un capítulo real, que es lo que se le da al extractor.
const slug = primera.slug;
const html = await pedir(`/series/comic-${encodeURIComponent(slug)}/capitulo/1`, 'text/html');
const paginas = extraer(html);

console.log(`\nSerie de muestra: ${primera.name}`);
console.log(`  slug de hoy: ${slug}`);
console.log(`  HTML del capítulo 1: ${html.length} bytes`);
console.log(`  páginas que extrae la app: ${paginas.length}`);

const declaradas = html.match(/1 \/ (\d+)/);
if (declaradas) console.log(`  páginas que declara la página: ${declaradas[1]}`);

const hosts = [...new Set(paginas.map((u) => new URL(u).origin))];
console.log(`  hosts de las páginas: ${hosts.join(', ') || '(ninguno)'}`);

// 3. Que una página de verdad se descargue, no solo que la URL exista.
let imagen = 'no se probó';
if (paginas.length > 0) {
  const res = await fetch(paginas[0], { headers: { 'User-Agent': UA, Referer: ORIGIN + '/' } });
  const bytes = res.ok ? (await res.arrayBuffer()).byteLength : 0;
  imagen = `HTTP ${res.status}, ${bytes} bytes, ${res.headers.get('content-type')}`;
}
console.log(`  primera página descargada: ${imagen}`);

const bien = paginas.length > 0 && !paginas.some((u) => u.includes(CDN_MUERTO));
console.log(`\n${bien ? 'La app reconoce lo que sirve Olympus hoy.' : 'NO lo reconoce: cero páginas o host muerto.'}`);
process.exit(bien ? 0 : 1);
