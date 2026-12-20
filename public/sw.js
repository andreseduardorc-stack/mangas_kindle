/**
 * Caché de la propia aplicación, para que la página abra sin conexión.
 *
 * ESTO NO DEVUELVE LA PWA. No hay manifest.json ni iconos de instalación: eso
 * se quitó a propósito y sigue fuera. Lo único que hace este Service Worker es
 * guardarse el HTML, el JS y el CSS de la app en cuanto se instala, para que
 * la página siga abriendo cuando no hay red. Las páginas de los capítulos no
 * pasan por aquí: esas viven en IndexedDB (ver src/services/offlineStore.ts).
 *
 * Hace falta haber abierto la web UNA VEZ con conexión. Se cumple solo: nadie
 * descarga capítulos sin red.
 */

const CACHE = 'mangas-v2-shell-v2'; // v2: la v1 llegó a guardar respuestas de la API

/**
 * Lo que NO pasa por aquí, pase lo que pase.
 *
 * El catálogo de Olympus va por /olympus-api, y en `npm run dev` y
 * `npm run preview` eso es el MISMO ORIGEN que la página, así que el filtro de
 * origen no lo excluye. Cachearlo sería grave: los slugs de Olympus caducan
 * cada pocos días, y servir el catálogo guardado dejaría una de cada cuatro
 * series muerta aun habiendo conexión. Que es exactamente el fallo que este
 * proyecto ya tuvo.
 *
 * /olympus-img tampoco: esas imágenes se guardan en IndexedDB al descargar un
 * capítulo, y cachearlas aquí sería guardarlas dos veces.
 */
function esDeLaApi(url) {
  return url.pathname.includes('/olympus-api') || url.pathname.includes('/olympus-img');
}

/**
 * Guardar la app ENTERA al instalar, no según se vaya usando.
 *
 * El Service Worker entra en servicio después de que la página haya pedido su
 * JS y su CSS, así que esperar a verlos pasar significaría que la primera
 * visita no guarda nada y harían falta DOS visitas con red antes de poder
 * volar. Como los nombres llevan huella y cambian en cada build, se leen del
 * propio index.html en vez de escribirlos a mano.
 */
async function guardarLaApp() {
  const cache = await caches.open(CACHE);

  const res = await fetch('./index.html', { cache: 'reload' });
  await cache.put('./index.html', res.clone());

  const html = await res.text();
  const rutas = new Set();
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ruta = m[1];
    if (!ruta.startsWith('http') && !ruta.startsWith('data:')) rutas.add(ruta);
  }

  await Promise.all(
    [...rutas].map((r) => cache.add(new Request(r, { cache: 'reload' })).catch(() => {}))
  );
}

self.addEventListener('install', (event) => {
  // Entrar en servicio sin esperar a que se cierren las pestañas viejas.
  event.waitUntil(guardarLaApp().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const nombres = await caches.keys();
      await Promise.all(nombres.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Lo de fuera de casa se deja en paz: el CDN de las imágenes y el proxy de
  // Olympus cuando vive en Cloudflare.
  if (url.origin !== self.location.origin) return;

  // Y lo de Olympus también cuando cae en nuestro origen, que es lo que pasa
  // en `npm run dev` y `npm run preview`.
  if (esDeLaApi(url)) return;

  // Navegar: primero la red, porque si hay conexión queremos la versión nueva.
  // Sin red, el index.html guardado, que es lo que hace que la app arranque.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          const cache = await caches.open(CACHE);
          cache.put(req, res.clone());
          return res;
        } catch {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match(req)) ||
            (await cache.match('index.html')) ||
            (await cache.match('./')) ||
            Response.error()
          );
        }
      })()
    );
    return;
  }

  // El resto (JS, CSS, fuentes, iconos): lo guardado primero, porque lleva
  // huella en el nombre y no cambia; y se revalida por detrás por si acaso.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const guardado = await cache.match(req);

      const red = fetch(req)
        .then((res) => {
          if (res && res.status === 200) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);

      return guardado || (await red) || Response.error();
    })()
  );
});
