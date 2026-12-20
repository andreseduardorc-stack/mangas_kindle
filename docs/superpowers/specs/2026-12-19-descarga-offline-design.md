# Descarga de capítulos para leer sin conexión

**Proyecto:** `Mangas_v2` — copia de `…\Escritorio\mangas` del 2026-12-19, con git propio y sin
remoto. El proyecto original **no se toca**: sigue siendo el que funciona y el que está publicado.

## Para qué

Para leer en un avión. Antes de salir de casa elijo unos capítulos, les doy a descargar, y en el
vuelo abro la misma web sin red y los leo.

Hoy eso no se puede de ninguna de las dos maneras: ni la web se abre sin conexión, ni las páginas
quedan guardadas en el dispositivo.

## Objetivos

- Un botón de descarga **por capítulo**, en la ficha de la serie.
- Descarga **verificable**: progreso visible, páginas que fallan señaladas, reintento.
- La web **se abre sin red** y enseña lo que hay descargado.
- Lo descargado **sobrevive** a recargar, a cerrar el navegador y a que Olympus mude su CDN.
- Poder ver cuánto espacio ocupa y liberarlo.

## No objetivos

- Descargar una serie entera de 200 capítulos de un tirón.
- Sincronizar descargas entre dispositivos.
- Descargar solo el siguiente capítulo automáticamente al terminar uno. Cabe después.
- Volver a convertir la web en una PWA instalable: eso se quitó a propósito y sigue fuera.
- Tocar el proyecto actual o el worker que ya está desplegado sirviéndolo.

## Anti objetivos

Sería un fracaso, aunque técnicamente funcione, si:

- Un capítulo dice «descargado» y en pleno vuelo sale en blanco.
- La app conectada de hoy se vuelve más lenta o más frágil por cargar con esto.
- La descarga dispara el 429 del worker y deja al usuario sin catálogo.

## Restricciones

1. **El CDN de Olympus no manda CORS.** Comprobado el 2026-12-19 contra `img.imolbl1.site`:
   responde 200 a una petición con `Origin`, pero sin `Access-Control-Allow-Origin`. El navegador
   puede pintar esas imágenes en un `<img>` y **no** puede leer sus bytes. Sin un proxy propio no
   hay descarga posible.
2. **GitHub Pages es estático**: no hay servidor donde hacer de intermediario, solo el worker.
3. **El worker va en el plan gratuito de Cloudflare** y limita a 300 peticiones por minuto y por
   IP. Una tanda de descargas lo revienta si no se le pone freno.
4. **El worker actual sirve al sitio en producción.** Añadirle una ruta y redesplegarlo tocaría lo
   que funciona, así que v2 lleva el suyo, con otro nombre.
5. **Los slugs y el CDN de Olympus rotan.** Ya dejaron la web en blanco una vez (2026-12-04).
   Cualquier cosa que se guarde apuntando a un host concreto nace con fecha de caducidad.

## Caminos considerados

**A. Service Worker con caché de respuestas opacas.** Pedir cada página con `mode:'no-cors'` y
guardarla en la Cache API; el Service Worker intercepta las `<img>` y las sirve de ahí.
A favor: el lector no se toca, y las imágenes van del CDN al navegador sin pasar por el worker —
cero gasto de proxy. En contra: una respuesta opaca no se puede inspeccionar (no se distingue una
página bajada de un error de 2 KB), Chrome la cobra en la cuota muy por encima de su tamaño real,
y la caché va **por URL**: en cuanto Olympus mude el CDN, el capítulo descargado se queda en
blanco justo cuando no hay red para arreglarlo.

**B. Proxy de imágenes en el worker y bytes en IndexedDB.** *(elegido)* El worker gana una ruta que
devuelve las imágenes con CORS; la app las baja como `Blob` y las guarda en IndexedDB con el id del
capítulo por clave. El lector, al abrir un capítulo descargado, usa `URL.createObjectURL` en vez
del CDN — el mismo truco que ya hace `localFileManager` con los CBZ importados.
A favor: se sabe qué página falló y se reintenta, se cuenta el espacio real, y una mudanza de CDN
da igual porque los bytes ya están en casa. En contra: hay que tocar el worker, desplegar uno
nuevo y poner freno a las peticiones.

**C. Exportar a CBZ y reimportar.** Descartado: sigue necesitando el proxy de imágenes para leer
los bytes, son dos pasos manuales, y lo que se importa hoy **no sobrevive a un refresco** —
`localFileManager` guarda `blob:` que mueren al recargar la página.

**Elegido: B.** En un avión no hay segundo intento, así que la descarga tiene que ser verificable;
y este proyecto ya se quedó en blanco una vez por una mudanza de CDN, que es exactamente lo que A
no sabe sobrevivir. El precio —que el worker lleve también las imágenes— para un uso personal sale
gratis.

## Cómo se hace

### 1. El proxy de imágenes

Ruta nueva `/olympus-img?u=<url del CDN codificada>` en `worker/olympus-proxy.js`, con los **mismos
tres filtros** que ya hay (origen, clave, límite por IP) y una **lista blanca de hosts**: solo
responde a los dominios del CDN de Olympus. Sin esa lista el worker se convertiría en un proxy
abierto para cualquier URL de internet.

Devuelve la imagen con cabeceras CORS y `Cache-Control` largo.

- En `worker/wrangler.toml`, el worker de v2 se llama **`olympus-proxy-v2`**, para no pisar al que
  está sirviendo al sitio actual. *(decisión mía: v2 tiene que poder desplegarse sin que el sitio
  bueno se entere)*
- La misma ruta se monta en `vite.config.ts`, así que **todo se puede probar con `npm run dev` sin
  desplegar nada**. *(decisión mía: quieres verlo antes de decidir, no desplegarlo antes de verlo)*

### 2. Dónde se guarda

`src/services/offlineStore.ts`, un envoltorio propio de IndexedDB (sin librerías nuevas), base
`mangas-offline`:

- almacén `pages`: clave `${chapterId}#${índice}` → `Blob` de la imagen.
- almacén `chapters`: metadatos del capítulo descargado — serie, número, título, nº de páginas,
  bytes, fecha, modo de lectura.

La clave es el **id del capítulo**, no la URL: por eso una mudanza de CDN no invalida nada.
Al primer descargo se pide `navigator.storage.persist()` para que el navegador no lo borre a la
primera de cambio.

### 3. La descarga

`src/services/chapterDownloader.ts`: cola con **3 descargas en paralelo** y un respiro entre
tandas, para no disparar el 429; reintento por página; y una regla dura — **si falta una sola
página, el capítulo no queda marcado como descargado**, queda «incompleto» con su botón de
reintentar. Es la única forma de que la etiqueta signifique algo en un avión.

### 4. El lector

`KindleReader` pregunta primero al almacén: si el capítulo está completo, monta los object URLs y
los revoca al salir; si no, sigue el camino de hoy. El resto del lector no cambia.

### 5. La interfaz

- En `MangaDetailModal`, cada fila de capítulo gana un botón con tres estados: sin descargar,
  descargando (con porcentaje), descargado (con opción de borrar).
- En la cabecera de la lista, un «Descargar los 5 siguientes».
- En `LibraryView`, el filtro **«Descargados» ya existe** y hoy no refleja nada real: pasa a
  mostrar las series que tienen capítulos guardados, con los MB que ocupan.
- En los ajustes rápidos, el espacio usado (`navigator.storage.estimate()`) y un «Liberar espacio».

### 6. Que la web abra sin red

Service Worker propio en `public/sw.js`, registrado desde `main.tsx`. Cachea la propia app a medida
que se usa (cache-first para los archivos del mismo origen, red primero para la API). **Sin
`manifest.json` ni iconos de instalación**: no vuelve la PWA, vuelve solo el caché. *(decisión
mía: el README dejó dicho que lo instalable se quitó a propósito; esto es lo mínimo para que la
página abra sin red.)*

Implica que hay que **haber abierto la web al menos una vez con conexión**, lo cual se cumple solo:
nadie descarga capítulos sin red.

## Lo que queda a quien lo construya

Los iconos concretos de `lucide-react`, los textos exactos de los botones y avisos, y el detalle de
maquetación de la fila de capítulo. El estilo manda el que ya hay.

## Cómo se comprueba que funciona

1. `npm run dev`, abrir una serie, descargar un capítulo y ver el progreso llegar al 100 %.
2. DevTools → Network → *Offline*, recargar la página: debe abrir y dejar leer ese capítulo entero.
3. Cerrar el navegador, volver a abrir sin red: sigue ahí.
4. Borrarlo y comprobar que el espacio baja.
5. `npm run build` y `npm run lint` en verde.
6. El proyecto original, intacto: `git status` limpio en `…\Escritorio\mangas`.
