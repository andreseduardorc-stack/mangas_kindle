# Kindle Manga & Manhwa Reader (Español) — v2

> **Esto es `Mangas_v2`**, copia del proyecto que funciona (`…\Escritorio\mangas`) con la
> **descarga de capítulos para leer sin conexión** añadida. El original no se toca y sigue
> siendo el que está publicado. Este tiene git propio sin remoto, y su propio worker
> (`olympus-proxy-v2`), para que nada de aquí pueda pisar al sitio bueno.
>
> Lo nuevo está en «[Leer sin conexión](#leer-sin-conexión)», al final.

Página web para leer **mangas** y **manhwas** en español del catálogo de **Olympus
Scanlation** (`https://olympusxyz.com/`), con la interfaz, los menús, la estética de tinta
electrónica (E-Ink) y la ergonomía de un **Amazon Kindle Paperwhite / Oasis**.

Es una página web normal. **No es una PWA instalable**: no hay `manifest.json`, ni iconos, ni
capturas para tiendas, y eso no ha vuelto. Lo que sí hay ahora es un Service Worker, y para una
sola cosa: que la página abra cuando no hay red.

---

## Cómo se arranca

```powershell
npm install
npm run dev          # http://localhost:5173
```

Para verla desde el móvil en la misma red Wi-Fi:

```powershell
npm run dev -- --host
```

Y para probar la versión compilada:

```powershell
npm run build
npm run preview
```

---

## Por qué hace falta un proxy

Esta es la parte importante del proyecto, y la que se rompe si se toca sin saberlo.

**Olympus no se puede pedir desde el navegador.** Hay tres obstáculos, no uno:

1. **Filtra por User-Agent.** A un cliente que no se identifique como navegador le devuelve
   páginas señuelo (`/cp/cp-1.jpg` … `/cp/cp-9.jpg`) en lugar de las reales. Por eso los
   proxys CORS públicos tipo `allorigins` **no sirven**: mandan su propio User-Agent de
   servidor y reciben el señuelo.
2. **`olympusxyz.com` responde 302** hacia otro dominio, que va cambiando.
3. **Ese dominio final no manda cabeceras CORS**, así que el navegador bloquea la respuesta.

El proxy de `vite.config.ts` resuelve los tres: pone el User-Agent, sigue la redirección y
deja la respuesta en el mismo origen que la página. Está montado tanto en `npm run dev` como
en `npm run preview`, bajo la ruta `/olympus-api`.

**Si la página se sirve sin ese proxy, no carga capítulos nuevos**: se queda con lo que trae
empaquetado y avisa en pantalla.

### Las páginas no están en etiquetas `<img>`

Las URLs reales de las páginas viven dentro del payload de Nuxt (`window.__NUXT__`) del HTML
del capítulo, con las barras escapadas como `/`. Eso lo desenreda
`extractPagesFromChapterHtml()` en `src/services/olympusService.ts`. Buscar `<img>` no
devuelve nada útil.

### Los slugs caducan

Olympus **rota los slugs de sus series cada pocos días**: `academia-de-la-ascension-20261107-…`
pasa a `academia-de-la-ascension-20261114-…`, y el viejo responde 404. Los ids numéricos de
serie, en cambio, no cambian.

Por eso la app refresca el catálogo en vivo al arrancar (`ensureFreshOlympusCatalog()`): barre
las ~60 páginas de `/api/series` en unos 4 segundos, lo guarda en `localStorage` durante 12 h
y usa ese mapa `id → slug actual`. **Sin ese refresco, una de cada cuatro series del volcado
empaquetado está muerta.**

---

## Publicarla en internet

Un hospedaje estático (GitHub Pages, Netlify Drop…) no puede hacer de proxy, así que hay que
desplegar uno aparte. En `worker/` hay uno listo para Cloudflare Workers, con su configuración
en `worker/wrangler.toml`:

```powershell
npx wrangler deploy -c worker/wrangler.toml
```

Y luego se compila la app apuntando ahí:

```powershell
$env:VITE_OLYMPUS_PROXY = "https://olympus-proxy.<tu-cuenta>.workers.dev/olympus-api"
npm run build
```

El workflow de `.github/workflows/deploy.yml` lee esa misma variable del repositorio
(*Settings → Secrets and variables → Actions → Variables*, con el nombre
`VITE_OLYMPUS_PROXY`). Si no está puesta, el sitio se publica igual pero solo mostrará los
capítulos que vienen empaquetados.

### Quién puede usar el proxy

Hay dos filtros, y conviene saber qué frena cada uno porque no son lo mismo.

**1. Lista de orígenes.** El worker solo responde a los orígenes de su lista: el dominio de
Pages del proyecto y unos cuantos `localhost` para probar el build estático. A cualquier otra
web le devuelve **403**. La lista está en `ALLOWED_ORIGINS`, dentro de `worker/wrangler.toml`.

Esto lo aplica el navegador, así que frena a otras *páginas web*, pero no a `curl` ni a un
script: una petición sin cabecera `Origin` lo esquiva.

**2. Clave compartida.** Si el worker tiene `PROXY_KEY`, exige la cabecera `X-Proxy-Key` con
ese valor y devuelve **401** a quien no la mande. Esto sí frena a `curl` y a los robots que
barren `*.workers.dev`, que es el abuso realista.

```powershell
npx wrangler secret put PROXY_KEY -c worker/wrangler.toml
```

Y la app se compila con la misma clave, en `VITE_OLYMPUS_PROXY_KEY`. En el workflow va como
*secret* del repositorio con ese nombre. Si el worker no tiene `PROXY_KEY`, no se exige nada
y todo sigue funcionando igual.

> **La clave no es un secreto y no puede serlo.** La app es un sitio estático: la clave viaja
> dentro del JS que descarga cualquiera y se lee abriendo el inspector. Sirve contra el uso
> automático, no contra alguien que mire tu bundle.

**3. Límite por IP.** Para cuando alguien saque la clave del bundle. Son 300 peticiones por
minuto y por IP, configuradas en `worker/wrangler.toml`, y a partir de ahí devuelve **429**.

El número no es al azar. Medido sobre la app real, el peor caso legítimo —arranque en frío,
abrir una serie de 201 capítulos y leer uno— gasta **68 peticiones**: 60 del barrido del
catálogo, 7 de la lista de capítulos y 1 de las páginas. Con 300 caben tres o cuatro personas
detrás de la misma IP haciendo todo eso a la vez. Para cambiarlo hay que editar el `.toml` y
volver a desplegar: el límite se fija al crear el binding y no se puede leer de una variable.

> **Tampoco esto es una cuota estricta.** Cloudflare lo cuenta **por centro de datos**, así que
> quien reparta las peticiones entre regiones multiplica su cupo, y los contadores son
> aproximados: una ráfaga puede pasarse antes de que se sincronicen. Cloudflare además
> desaconseja usar la IP como llave porque hay muchas compartidas; aquí no hay alternativa,
> porque no existen usuarios ni sesiones de los que tirar. Para un límite estricto haría falta
> un Durable Object.

Los tres filtros van en ese orden —origen, clave, límite— para que un rechazo barato no le
gaste cuota a nadie. Y los tres responden **con** cabeceras CORS, incluso el 403 a un origen
no autorizado: sin ellas el navegador convierte la respuesta en un error opaco y la app solo
podría decir «no se pudo contactar», que manda a buscar el problema donde no está. Así el
lector dice cuál de los tres saltó («El proxy rechazó la clave…», «El proxy no autoriza a
este dominio…», «Demasiadas peticiones desde tu conexión…») y la lista de capítulos cae al
volcado empaquetado en lugar de quedarse vacía.

---

## Qué trae empaquetado y para qué

| Archivo | Tamaño | Para qué sirve hoy |
|---|---|---|
| `src/data/olympusAllSeries.json` | 218 KB | Catálogo de arranque, hasta que llega el refresco en vivo |
| `src/data/olympusSeriesChapters.json` | 1,4 MB | Lista de capítulos de reserva si Olympus no responde (40 por serie como mucho) |
| `src/data/olympusPreloadedPages.json` | 3,1 MB | Caché de páginas de algunos capítulos. **Se carga aparte y solo al abrir un capítulo**, para no pagarlo en cada visita |

Nada de eso es la fuente de verdad: lo bueno viene de la API. Son red de seguridad.

---

## Estructura

```
src/
  components/      vistas y lector (KindleReader es el grueso)
  services/
    olympusService.ts   todo el trato con Olympus: catálogo, capítulos y páginas
    storage.ts          localStorage (biblioteca, marcadores, ajustes)
    localFileManager.ts importación de CBZ
    mangaDexApi.ts      fuente alternativa
  data/            volcados de Olympus (ver tabla de arriba)
worker/
  olympus-proxy.js  proxy para despliegues estáticos
  wrangler.toml     su configuración: orígenes permitidos y límite por IP
tests/
  proxy-imagen.test.mjs   la lista blanca de hosts del worker
  descargador.test.ts     la cola, los reintentos y el todo o nada
  resolver-ts.mjs         utillaje: imports sin extensión para Node
```

---

## Comandos

```powershell
npm run dev       # servidor de desarrollo, con el proxy montado
npm run build     # comprueba tipos y compila a dist/
npm run preview   # sirve dist/, también con el proxy
npm run lint      # oxlint
npm test          # 18 comprobaciones; imprime OK/FALLA
```

### Qué cubren las pruebas y qué no

`npm test` no instala nada: usa el runner que ya trae Node 24, que además ejecuta TypeScript
quitándole los tipos. Son dos archivos, y los dos prueban lo que de verdad duele si se rompe:

- `tests/proxy-imagen.test.mjs` — la **lista blanca de hosts** del worker. Es lo único que separa
  «un proxy para las imágenes de Olympus» de «un proxy abierto a internet entero». Incluye el caso
  que obliga a comparar por segmentos: `evilimg.imolbl1.site` *acaba* en `img.imolbl1.site` sin ser
  suyo, y con un `endsWith` pelado se colaría.
- `tests/descargador.test.ts` — la cola, los reintentos y **la regla del todo o nada**: capítulo
  incompleto, cuota llena, 429, host desconocido, cancelación y capítulo vacío.

`tests/resolver-ts.mjs` solo existe para que Node encuentre los imports sin extensión que Vite y
TypeScript sí resuelven. No es parte de la app.

**Lo que las pruebas NO cubren, y hay que mirar en el navegador:** que IndexedDB guarde y devuelva
de verdad, que el lector pinte desde `blob:`, y —la que importa— que la página **abra sin red**
(`npm run preview`, descargar un capítulo, DevTools → Network → *Offline*, recargar).

---

## Leer sin conexión

Para leer en un avión: antes de salir, se eligen capítulos, se descargan, y en el vuelo se abre
la misma web sin red y se leen.

**Dónde está el botón.** En la ficha de una serie, uno por capítulo, y un «Los 5 siguientes» en
la cabecera de la lista. La biblioteca marca las series que tienen capítulos guardados, y los
ajustes rápidos dicen cuánto ocupan y dejan borrarlo todo.

### Por qué hizo falta tocar el proxy

El CDN de Olympus **no manda cabeceras CORS**. El navegador puede PINTAR sus imágenes en un
`<img>` —por eso el lector en línea funciona— pero no puede LEER sus bytes, y sin los bytes no
hay nada que guardar.

De ahí la ruta nueva del worker, `/olympus-img?u=<url>`, que devuelve la imagen con CORS. Solo
se usa al descargar: mostrar un capítulo en línea sigue yendo directo al CDN, sin pasar por el
proxy ni gastar su cuota.

**Esa ruta tiene lista blanca de hosts** (`ALLOWED_IMG_HOSTS` en `worker/wrangler.toml`), y no es
un detalle: sin ella, cualquiera podría usar el worker —y la cuenta de Cloudflare que hay
detrás— para pedir lo que quisiera a cualquier sitio de internet.

La misma ruta está montada en `vite.config.ts`, así que todo esto se prueba con `npm run dev` o
`npm run preview` sin desplegar nada.

### Dónde se guardan las páginas, y por qué así

En **IndexedDB** (`src/services/offlineStore.ts`), base `mangas-offline`, con el **id del
capítulo** por clave. Nunca la URL.

Eso último es la decisión que importa. Olympus mudó su CDN el 2026-12-04 y dejó la web en
blanco; si lo descargado apuntara a un host concreto, se habría quedado en blanco también, justo
cuando no hay red para arreglarlo. Guardando los bytes y encontrándolos por el id del capítulo,
una mudanza del CDN no afecta a lo que ya está descargado. Lo que pase a fallar son las
descargas NUEVAS, y con un aviso claro: el proxy responde 400 diciendo qué host rechazó.

La otra opción era un Service Worker guardando respuestas opacas en la Cache API, sin tocar el
worker. Se descartó por lo mismo: la caché va por URL, y además una respuesta opaca no se puede
inspeccionar, así que no hay forma de distinguir una página bajada de un error de 2 KB.

### La regla del todo o nada

Si falta **una sola página**, el capítulo no queda marcado como descargado: queda incompleto,
con su botón de reintentar, y lo que se hubiera bajado se borra. En un avión no hay segundo
intento, y una etiqueta que miente es peor que no tenerla.

Los motivos de fallo se distinguen en pantalla, porque cada uno se arregla distinto: sin
imágenes publicadas, sin espacio, host de imagen desconocido, o fallo de red.

### Que la página abra sin red

`public/sw.js` se guarda el HTML, el JS y el CSS de la app según se usan. Las páginas de los
capítulos **no** pasan por ahí: esas están en IndexedDB.

Hay que **haber abierto la web al menos una vez con conexión**. Se cumple solo: nadie descarga
capítulos sin red.

El espacio es «best effort» mientras el navegador no conceda `navigator.storage.persist()`. La
app lo pide en la primera descarga y avisa en los ajustes cuando no lo tiene.

---

## Perfiles

Varias personas pueden compartir este navegador sin leerse la biblioteca ni el progreso de las
demás. Al abrir la web sin ninguna sesión aparece «¿Quién está leyendo?»
(`src/components/EntrarView.tsx`): se elige un perfil con su clave, o se crea uno nuevo. El primer
perfil que se crea en el navegador queda como **administrador** sin que nadie lo pida así —no hay
otro momento en que decidirlo sea seguro—, y desde ahí entra al panel de `#/admin` (altas, bajas,
claves, y cuánto espacio ocupa cada uno).

### Qué separa, y qué no protege

Esto reparte lecturas entre quienes comparten el mismo aparato. **No es un sistema de acceso y no
hay que tratarlo como tal.** Las cuatro pantallas de `EntrarView.tsx` lo dicen en la propia web, no
solo aquí (componente `Aviso`, el mismo en las cuatro):

- Las claves se guardan **en claro** en `localStorage` (`kindle_profiles_v1`). Cualquiera que abra
  las herramientas de desarrollo del navegador las lee tal cual.
- No hay hash, ni límite de intentos, ni expiración de sesión (`src/services/profiles.ts`).
  Añadir cualquiera de eso sería teatro de seguridad sobre un sitio estático sin servidor: daría la
  sensación de que algo queda protegido cuando lo único que hay detrás es `localStorage`.
- Ascender a administrador es tan fácil como editar `kindle_profiles_v1` a mano y poner
  `"role":"admin"`. Está permitido a propósito: es la única forma de recuperar el panel si el
  único administrador se corrompiera, y cerrarla sería peor que dejarla.

Si una clave de aquí se reutiliza en un sitio donde sí importa, es esa clave la que queda
comprometida, no solo el perfil de esta web.

### Las claves por ámbito

No todas las claves de `localStorage` son de una persona. Las cuatro que sí lo son llevan el id
del perfil como sufijo (`clavePersonal()` en `src/services/storage.ts`); las demás son del aparato
y las ve cualquier perfil que entre, porque repartirlas por perfil no protegería nada y solo
llenaría antes la cuota.

| Clave | Ámbito | Qué guarda |
|---|---|---|
| `kindle_manga_library_v2:<id>` | Personal | Biblioteca del perfil, con el progreso de lectura dentro de cada `Manga` (`currentChapterId`, `currentPage`, `progressPercent`…) |
| `kindle_manga_bookmarks_v1:<id>` | Personal | Marcadores (el progreso de lectura NO vive aquí: ver la fila de arriba) |
| `kindle_manga_reader_settings_v1:<id>` | Personal | Ajustes del lector (tema, modo, brillo…) |
| `kindle_manga_sys_settings_v1:<id>` | Personal | Ajustes del Kindle simulado (wifi, batería…) |
| `kindle_profiles_v1` | Aparato | La lista de perfiles, con su clave en claro |
| `kindle_session_v1` | Aparato | Qué perfil tiene la sesión abierta ahora mismo |
| `kindle_manga_chapters_v2` | Aparato | Caché de capítulos y páginas de Olympus: pública y pesada, no es de nadie en particular |
| `olympus.cdn.v1` | Aparato | El host del CDN vigente (ver «Los slugs caducan», arriba) |
| `kindle_adopted_v1` | Aparato | Si ya se repartió al primer perfil lo que había guardado antes de que existieran los perfiles, y a quién |
| IndexedDB `mangas-offline` | Aparato, con dueños | Los bytes de los capítulos descargados, una sola vez por capítulo; el campo `owners` de cada registro dice qué perfiles lo pidieron (ver «Leer sin conexión», arriba, y `src/services/duenos.ts`) |

Si algún día una de las cuatro claves personales necesitara cambiar de forma, la convención del
proyecto es subir su versión (`_v2`, `_v3`…) en vez de reinterpretar lo que ya hay guardado con ese
sufijo — igual que ya pasó una vez con `kindle_manga_library_v2`, antes incluso de que existieran
los perfiles.

### Las rutas del ancla

La posición dentro de la app vive en el ancla de la URL, no en memoria: recargar deja donde
estabas, y «atrás» del navegador funciona, porque cada pantalla tiene su propio hash
(`src/services/rutas.ts`). En GitHub Pages el ancla ni siquiera llega al servidor, así que no hace
falta ningún enrutador de verdad, solo saber traducir un hash a un estado y de vuelta.

| Ancla | A dónde lleva |
|---|---|
| `#/inicio` | Pestaña Inicio |
| `#/biblioteca` | Pestaña Biblioteca |
| `#/descubrir` | Pestaña Descubrir |
| `#/importar` | Pestaña Importar |
| `#/serie/<id>` | Ficha de una serie |
| `#/leer/<id>/<capítulo>/p/<página>` | El lector, en esa página exacta |
| `#/admin` | Panel de administración (perfiles y espacio) |

Una ruta que ya no existe —el manga o el capítulo que señalaba se borró entre que alguien guardó
el enlace y lo abre— no deja la app colgada: `resolverRutaMuerta()` cae a la ficha de la serie si
falta el capítulo, o a Inicio si falta el manga. Un hash que no se entiende en absoluto —vacío, mal
formado— también cae a Inicio, sin lanzar.

---

Proyecto personal, sin relación con Olympus Scanlation.
