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

/**
 * NO HACE FALTA SUBIRLE EL NÚMERO EN CADA DESPLIEGUE. De eso se encarga
 * `tirarLasVersionesViejas()`, más abajo.
 *
 * Súbelo solo si cambia la FORMA de lo guardado y quieres empezar de cero:
 * `activate` borra toda caché que no se llame como esta.
 *
 * Historial: v1 llegó a guardar respuestas de la API; v2 arregló eso y el
 * `Vary`; v3 nació para barrer los bundles acumulados, cosa que desde el
 * 2026-12-21 se hace sola.
 */
const CACHE = 'mangas-v2-shell-v3';

/**
 * IGNORAR `Vary` AL BUSCAR EN LA CACHÉ. No es un atajo: sin esto, la web no
 * abre sin conexión aunque todo esté guardado.
 *
 * Vite marca el JS y el CSS compilados con `crossorigin`, así que el navegador
 * los pide en modo CORS y les pone cabecera `Origin`. El servidor contesta con
 * `Vary: Origin`. Pero aquí las guardamos nosotros, con peticiones creadas
 * dentro del Service Worker, que no llevan `Origin`. Al comparar, `Vary` las
 * declara distintas, la caché dice que no tiene nada, se va a la red, y sin
 * red eso es un error.
 *
 * Lo desesperante del síntoma es que la caché SÍ tiene el archivo y
 * `cache.match()` lo encuentra si preguntas a mano: solo falla cuando pregunta
 * el navegador, que es el único que manda `Origin`.
 *
 * Son archivos estáticos del mismo origen y con huella en el nombre: la
 * respuesta no depende de quién pregunte, así que `Vary` aquí no aporta nada.
 */
const OPCIONES = { ignoreVary: true };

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
  const rutas = loQueUsaLaPagina(html, self.registration.scope);

  await Promise.all(
    [...rutas].map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {}))
  );

  await tirarLasVersionesViejas(cache, rutas);
}

/** Las URLs absolutas del mismo origen a las que apunta un index.html. */
function loQueUsaLaPagina(html, base) {
  const urls = new Set();
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ruta = m[1];
    if (ruta.startsWith('http') || ruta.startsWith('data:')) continue;
    try {
      urls.add(new URL(ruta, base).href);
    } catch {
      // Una ruta que no se puede resolver no se guarda, y ya está.
    }
  }
  return urls;
}

/**
 * La «familia» de un archivo con huella: todo menos la huella.
 *
 *   /assets/index-D36kogxY.js  ->  /assets/index.js
 *   /assets/index-DQwCq1Qk.js  ->  /assets/index.js   (la misma)
 */
function familia(url) {
  const { origin, pathname } = new URL(url);
  const punto = pathname.lastIndexOf('.');
  const ext = punto < 0 ? '' : pathname.slice(punto);
  const cuerpo = punto < 0 ? pathname : pathname.slice(0, punto);
  const guion = cuerpo.lastIndexOf('-');
  return origin + (guion < 0 ? cuerpo : cuerpo.slice(0, guion)) + ext;
}

/**
 * TIRAR LOS BUNDLES VIEJOS, SIN QUE NADIE TENGA QUE ACORDARSE.
 *
 * El problema: este archivo precarga la app al instalarse, y solo se reinstala
 * cuando sus propios bytes cambian. Un despliegue que cambie el bundle pero no
 * toque este archivo no provoca reinstalación, así que el bundle nuevo entra
 * por uso normal y el viejo se queda dentro para siempre. Medido en producción
 * el 2026-12-20: dos bundles conviviendo tras el segundo despliegue. La salida
 * manual era subirle el número al nombre del caché en cada despliegue, y eso
 * depende de acordarse, que es la clase de arreglo que falla sin avisar.
 *
 * Esto corre en cada visita CON red, al traer el index.html, y borra solo lo
 * que es una versión superada de algo que la página usa AHORA: misma familia,
 * huella distinta.
 *
 * Por qué por familia y no «borra lo que no esté en el index.html»: hay
 * archivos que la página carga sola, más tarde (el volcado de páginas va en un
 * import diferido), y esos no aparecen ahí. Borrarlos cada vez los condenaría
 * a volver a descargarse sin motivo.
 */
async function tirarLasVersionesViejas(cache, vigentes) {
  if (vigentes.size === 0) return;

  const familiasVivas = new Set([...vigentes].map(familia));

  for (const req of await cache.keys()) {
    if (vigentes.has(req.url)) continue;
    try {
      if (familiasVivas.has(familia(req.url))) await cache.delete(req);
    } catch {
      // Una entrada cuya URL no se puede analizar se queda donde está.
    }
  }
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
          await cache.put(req, res.clone());

          // Aquí es donde la limpieza deja de depender de acordarse: esto
          // corre en cada visita con red, haya habido reinstalación o no.
          event.waitUntil(
            res
              .clone()
              .text()
              .then((html) => tirarLasVersionesViejas(cache, loQueUsaLaPagina(html, req.url)))
              .catch(() => {})
          );

          return res;
        } catch {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match(req, OPCIONES)) ||
            (await cache.match('index.html', OPCIONES)) ||
            (await cache.match('./', OPCIONES)) ||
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
      const guardado = await cache.match(req, OPCIONES);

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
