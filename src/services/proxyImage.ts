// ---------------------------------------------------------------------------
// Pedir los BYTES de una página, que no es lo mismo que mostrarla
//
// Mostrarla es fácil: un <img> apuntando al CDN de Olympus y ya está, y así
// sigue funcionando el lector en línea. Leer sus bytes para guardarlos es otra
// cosa: el CDN no manda cabeceras CORS, así que el navegador deja pintar la
// imagen pero no deja leerla. De ahí esta ruta en el proxy, que solo se usa al
// descargar.
// ---------------------------------------------------------------------------

const PROXY: string = (import.meta.env.VITE_OLYMPUS_PROXY || '/olympus-api').replace(/\/+$/, '');

/** La ruta de imágenes vive junto a la de la API, en el mismo proxy. */
const PROXY_IMG: string = PROXY.endsWith('/olympus-api')
  ? PROXY.replace(/\/olympus-api$/, '/olympus-img')
  : '/olympus-img';

const PROXY_KEY: string = import.meta.env.VITE_OLYMPUS_PROXY_KEY || '';

export function proxiedImageUrl(url: string): string {
  return `${PROXY_IMG}?u=${encodeURIComponent(url)}`;
}

/**
 * El estado va EN EL MENSAJE del error a propósito: el descargador distingue
 * por él un 429 (esperar y reintentar) de un 400 (el proxy no conoce ese CDN,
 * reintentar no va a arreglarlo).
 */
export async function fetchImageBlob(url: string, signal: AbortSignal): Promise<Blob> {
  const headers: Record<string, string> = {};
  if (PROXY_KEY) headers['X-Proxy-Key'] = PROXY_KEY;

  const res = await fetch(proxiedImageUrl(url), { signal, headers });

  if (!res.ok) {
    throw new Error(`${res.status} al pedir la imagen`);
  }

  return await res.blob();
}
