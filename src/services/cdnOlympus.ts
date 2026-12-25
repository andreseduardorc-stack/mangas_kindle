import { componerUrlDeImagen } from './urlImagen';

// ---------------------------------------------------------------------------
// El CDN de las imágenes
//
// Olympus muda su CDN cada cierto tiempo. `media.imagesolymp.xyz` dejó de
// resolver y todo pasó a `img.imolbl1.site`, con las rutas idénticas. Eso dejó
// inservibles de golpe las ~54.000 URLs del volcado empaquetado, que además se
// devuelven ANTES que la carga en vivo: el lector se quedaba en blanco pidiendo
// imágenes a un host que ya no existe, y daba igual que Olympus funcionase.
//
// El arreglo no es reescribir el volcado, que volvería a caducar en la próxima
// mudanza. Es quedarse con la ruta, que no cambia, y ponerle delante el host que
// Olympus use hoy. Ese host se aprende solo: la primera página de capítulo que
// llegue en vivo (`rememberCdn` en `fetchOlympusChapterPages`, en
// `olympusService.ts`) trae la URL buena, porque es el único sitio donde
// Olympus sigue mandando un host absoluto — las portadas del catálogo ya
// vienen como ruta relativa.
//
// Vive en su propio archivo, aparte de `olympusService.ts`, porque ese
// servicio importa JSON grande y `import.meta.env`: bajo `node --test` ninguno
// de los dos carga. `storage.ts` solo necesita `withCurrentCdn` para recomponer
// portadas y páginas guardadas, así que se le corta esa única arista en vez de
// arrastrar `storage.ts` entero a intestable. Movimiento puro: ningún
// comportamiento cambia, solo dónde vive el código.
// ---------------------------------------------------------------------------

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Cuota llena o almacenamiento bloqueado: la app sigue, solo pierde caché.
  }
}

/** El último host conocido. Solo manda hasta que el catálogo diga otro. */
const CDN_FALLBACK = 'https://img.imolbl1.site';
const CDN_CACHE_KEY = 'olympus.cdn.v1';

/**
 * El sitio que sirve las portadas cuando Olympus manda una ruta relativa
 * (`/img/<ancho>/<hash>.webp`), en vez de la URL absoluta de antes. No muda
 * con el CDN de las páginas: es el propio dominio de Olympus.
 */
const OLYMPUS_SITE = 'https://olympusxyz.com';

let cdnOrigin: string | null = null;

/** El host del CDN que Olympus usa ahora mismo. */
export function currentCdn(): string {
  cdnOrigin ??= readLocal(CDN_CACHE_KEY) || CDN_FALLBACK;
  return cdnOrigin;
}

/**
 * Recompone la URL de una imagen de Olympus con el host vigente: el CDN para
 * lo que cuelga de `/comics/`, el sitio de Olympus para una ruta relativa. Lo
 * que no es ninguna de las dos cosas —un data URI, una imagen ajena— se
 * devuelve tal cual. La lógica vive en `componerUrlDeImagen`, que es pura y
 * tiene las pruebas; esto solo le pasa el host que toca ahora mismo.
 */
export function withCurrentCdn(url: string, ancho?: number): string {
  return componerUrlDeImagen(url, currentCdn(), OLYMPUS_SITE, ancho);
}

/**
 * Aprende el host mirando una URL absoluta recién llegada en vivo.
 *
 * Ya no desde el catálogo: las portadas de Olympus llegan hoy como ruta
 * relativa (ver la cabecera del archivo), así que un intento de aprender de
 * ahí no lanza —`new URL` falla con una ruta relativa— pero tampoco aprende
 * nada. La fuente fiable de verdad son las páginas de un capítulo
 * (`fetchOlympusChapterPages`, en `olympusService.ts`): siguen llegando con
 * host absoluto, así que el día que Olympus vuelva a mudar el CDN, la
 * primera página que se pida ya trae el host nuevo, y todo lo guardado se
 * reescribe solo, sin tocar el código ni volver a desplegar.
 */
export function rememberCdn(sampleUrl: string | undefined): void {
  if (!sampleUrl) return;
  try {
    const { origin } = new URL(sampleUrl);
    if (origin === currentCdn()) return;
    cdnOrigin = origin;
    writeLocal(CDN_CACHE_KEY, origin);
  } catch {
    // No era una URL absoluta: se ignora y sigue valiendo el host que había.
  }
}
