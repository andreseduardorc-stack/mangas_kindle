// ---------------------------------------------------------------------------
// Cómo compone Olympus la URL de una imagen, aislado en su propio archivo.
//
// `olympusService.ts` importa 1,6 MB de JSON al cargarse, y Node exige
// `with { type: 'json' }` para eso: bajo `node --test` ese módulo no llega a
// cargar (`ERR_IMPORT_ATTRIBUTE_MISSING`), así que nada que viva dentro se
// puede probar sin arrastrar ese problema. La regla de aquí es pura y no
// importa nada —ni tipos del proyecto—, que es justo lo que la deja probable
// fuera del navegador.
//
// Olympus manda la portada de dos formas, según el endpoint:
//
// - Ruta relativa: `/img/<ancho>/<hash>.webp`, servida por el propio sitio de
//   Olympus (`olympusxyz.com`). Es el formato nuevo, el que rompió las
//   portadas: antes de esto solo se reescribía lo que colgaba de `/comics/`,
//   así que la ruta pasaba intacta y el navegador la resolvía contra el
//   origen de la web.
// - URL con `/comics/`: servida por el CDN de las páginas de los capítulos
//   (`img.imolbl1.site` hoy), que Olympus también muda de tanto en tanto.
//
// Cualquier otra cosa —un data URI, una imagen de otro sitio— no es de
// Olympus y se devuelve tal cual.
// ---------------------------------------------------------------------------

/** Anchos medidos contra Olympus el 2026-12-21: `/img/1000` y `/img/original` dan 404. */
const ANCHOS = [120, 240, 360, 480, 720];

/**
 * Compone la URL final de una imagen de Olympus.
 *
 * `cdn` es el host vigente para las URLs con `/comics/`; `sitio` es el origen
 * que sirve las rutas relativas nuevas (`/img/...`). Los dos se inyectan en
 * vez de estar clavados aquí dentro, que es lo que mantiene esta función pura.
 */
export function componerUrlDeImagen(url: string, cdn: string, sitio: string, ancho?: number): string {
  if (url.startsWith('/')) {
    const conAncho =
      ancho !== undefined && ANCHOS.includes(ancho) ? url.replace(/^\/img\/\d+\//, `/img/${ancho}/`) : url;
    return sitio + conAncho;
  }

  const i = url.indexOf('/comics/');
  return i < 0 ? url : cdn + url.slice(i);
}
