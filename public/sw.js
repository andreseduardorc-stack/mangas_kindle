/**
 * Caché de la propia aplicación, para que la página abra sin conexión.
 *
 * ESTO NO DEVUELVE LA PWA. No hay manifest.json ni iconos de instalación: eso
 * se quitó a propósito y sigue fuera. Lo único que hace este Service Worker es
 * guardarse el HTML, el JS y el CSS de la app a medida que se usan, para que
 * la página siga abriendo cuando no hay red. Las páginas de los capítulos no
 * pasan por aquí: esas viven en IndexedDB (ver src/services/offlineStore.ts).
 *
 * Hace falta haber abierto la web UNA VEZ con conexión. Se cumple solo: nadie
 * descarga capítulos sin red.
 */

const CACHE = 'mangas-v2-shell-v1';

self.addEventListener('install', (event) => {
  // Entrar en servicio sin esperar a que se cierren las pestañas viejas.
  event.waitUntil(self.skipWaiting());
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
  // Olympus. Cachearlos aquí sería guardar dos veces lo que ya está en
  // IndexedDB, y encima sin saber si lo guardado sirve.
  if (url.origin !== self.location.origin) return;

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
