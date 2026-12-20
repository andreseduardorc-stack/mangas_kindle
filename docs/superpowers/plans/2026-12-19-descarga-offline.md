# Descarga de capítulos sin conexión — plan de implementación

> **Para quien lo ejecute:** usar `superpowers:subagent-driven-development` o
> `superpowers:executing-plans` para ir tarea a tarea. Los pasos llevan casilla (`- [ ]`).

**Objetivo:** que se pueda elegir capítulos, descargarlos al dispositivo y leerlos con la web
abierta sin conexión.

**Arquitectura:** el worker gana una ruta que devuelve las imágenes del CDN de Olympus con CORS
(hoy el CDN no las manda y el navegador no puede leer sus bytes). La app las baja como `Blob` y las
guarda en IndexedDB con el **id del capítulo** por clave, nunca la URL, para que una mudanza del CDN
no invalide lo descargado. El lector mira primero ese almacén. Un Service Worker cachea la propia
app para que la página abra sin red.

**Pila:** React 19 + Vite 8 + TypeScript, `lucide-react` para iconos, Cloudflare Workers.
**Sin dependencias nuevas**: IndexedDB a pelo y `node --test` (ya viene en Node 24) para lo que se
puede probar fuera del navegador.

**Diseño:** `docs/superpowers/specs/2026-12-19-descarga-offline-design.md`

## Restricciones globales

- **Nada de librerías nuevas.** Ni para IndexedDB, ni para el Service Worker, ni para probar.
- **El proyecto original (`…\Escritorio\mangas`) no se toca.** Ni un archivo.
- **El worker de v2 se llama `olympus-proxy-v2`**, para no pisar al que sirve al sitio publicado.
- **Todo tiene que poder probarse con `npm run dev` / `npm run preview`**, sin desplegar nada.
- **No vuelve la PWA:** Service Worker sí, `manifest.json` e iconos de instalación no.
- Textos de interfaz **en español**, con el tono que ya tiene la app.
- Un capítulo al que le falte **una sola página** no se marca como descargado.
- Este proyecto **no tiene arnés de pruebas de navegador**. Lo que no se pueda probar con
  `node --test` se verifica a mano, y cada paso dice qué hay que ver exactamente.

## Foco de revisión

Cinco casos que el diseño da por supuestos y que ninguna tarea probaría si no se dice aquí. Cada
uno tiene su prueba en la tarea que lo posee:

1. **Capítulo sin páginas** (Olympus devuelve 404 o lista vacía): la descarga falla con motivo
   `vacio` y no deja un capítulo fantasma marcado. → Tarea 4.
2. **Cuota llena a mitad de descarga** (`QuotaExceededError`): aborta, borra lo escrito a medias y
   devuelve motivo `cuota`. → Tarea 4.
3. **429 del worker durante una tanda**: espera y reintenta esa página en vez de dar el capítulo
   entero por perdido. → Tarea 4.
4. **Navegador sin IndexedDB o en modo privado** (`indexedDB.open` lanza): la app conectada sigue
   funcionando igual y el botón de descarga se desactiva con su aviso. → Tarea 3 y Tarea 6.
5. **Cerrar la ficha a mitad de descarga**: `AbortController` corta, no quedan escrituras huérfanas
   ni `blob:` sin revocar. → Tarea 4 y Tarea 5.

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `worker/olympus-proxy.js` *(modificar)* | ruta `/olympus-img` con lista blanca de hosts |
| `worker/wrangler.toml` *(modificar)* | nombre `olympus-proxy-v2` y `ALLOWED_IMG_HOSTS` |
| `vite.config.ts` *(modificar)* | la misma ruta en dev y preview, vía middleware |
| `tests/proxy-imagen.test.mjs` *(crear)* | prueba de la lista blanca del worker |
| `src/services/offlineStore.ts` *(crear)* | IndexedDB: páginas, metadatos, espacio |
| `src/services/chapterDownloader.ts` *(crear)* | cola, reintentos, regla del todo-o-nada |
| `src/services/proxyImage.ts` *(crear)* | URL y `fetch` de una imagen vía proxy |
| `tests/descargador.test.ts` *(crear)* | prueba del descargador con dependencias falsas |
| `src/components/KindleReader.tsx` *(modificar ~186-225)* | leer del almacén antes que de la red |
| `src/components/MangaDetailModal.tsx` *(modificar ~276-340)* | botón por capítulo y «los 5 siguientes» |
| `src/components/LibraryView.tsx` *(modificar ~35, ~174, ~257)* | filtro «Descargados» con datos reales |
| `src/components/KindleQuickSettingsDrawer.tsx` *(modificar)* | espacio usado y «Liberar espacio» |
| `public/sw.js` *(crear)* | caché de la app para abrir sin red |
| `src/main.tsx` *(modificar)* | registro del Service Worker, solo en producción |

---

### Tarea 1: Arrancar v2 y dejarlo compilando

**Archivos:**
- Modificar: `worker/wrangler.toml:1`
- Modificar: `README.md` (encabezado)

- [ ] **Paso 1: Instalar dependencias**

Ejecutar: `npm install`
Esperado: termina sin errores; aparece `node_modules/`.

- [ ] **Paso 2: Comprobar que la copia compila igual que el original**

Ejecutar: `npm run build && npm run lint`
Esperado: build en verde y `oxlint` sin avisos. Si algo falla aquí, falla antes de tocar nada.

- [ ] **Paso 3: Renombrar el worker**

En `worker/wrangler.toml:1`, `name = "olympus-proxy-v2"`. Añadir sobre la línea un comentario de
una frase diciendo por qué no puede llamarse igual que el desplegado.

- [ ] **Paso 4: Avisar en el README**

Añadir al principio de `README.md` un bloque corto: esto es `Mangas_v2`, copia del proyecto que
funciona, con la descarga sin conexión en construcción; el original no se toca; el worker es otro.

- [ ] **Paso 5: Commit**

```bash
git add -A
git commit -m "Copia de trabajo v2, con worker propio"
```

---

### Tarea 2: La ruta de imágenes del proxy

**Archivos:**
- Modificar: `worker/olympus-proxy.js`
- Modificar: `worker/wrangler.toml` (`[vars]`)
- Modificar: `vite.config.ts`
- Crear: `tests/proxy-imagen.test.mjs`

**Interfaces:**
- Produce: `GET /olympus-img?u=<url del CDN codificada>` → la imagen con CORS, o `400` si el host
  no está permitido. Y desde el worker, `export function imagenPermitida(raw, env)` →
  `URL | null`, exportada aparte del `default` para poder probarla.

- [ ] **Paso 1: Escribir la prueba que falla**

En `tests/proxy-imagen.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imagenPermitida } from '../worker/olympus-proxy.js';

test('acepta un host del CDN de Olympus', () => {
  const u = imagenPermitida('https://img.imolbl1.site/comics/15/47342/0.webp', {});
  assert.equal(u?.hostname, 'img.imolbl1.site');
});

test('acepta el CDN antiguo, que aún aparece en los volcados', () => {
  assert.ok(imagenPermitida('https://media.imagesolymp.xyz/comics/covers/4/x.webp', {}));
});

test('rechaza cualquier otro host: esto no es un proxy abierto', () => {
  assert.equal(imagenPermitida('https://ejemplo.com/foto.jpg', {}), null);
});

test('rechaza un host que solo termina pareciéndose', () => {
  assert.equal(imagenPermitida('https://imolbl1.site.malo.com/x.webp', {}), null);
});

test('rechaza lo que no sea https ni una URL', () => {
  assert.equal(imagenPermitida('http://img.imolbl1.site/x.webp', {}), null);
  assert.equal(imagenPermitida('no-una-url', {}), null);
  assert.equal(imagenPermitida('', {}), null);
});

test('ALLOWED_IMG_HOSTS manda sobre la lista del código', () => {
  const env = { ALLOWED_IMG_HOSTS: 'cdn.nuevo.test' };
  assert.ok(imagenPermitida('https://cdn.nuevo.test/x.webp', env));
  assert.equal(imagenPermitida('https://img.imolbl1.site/x.webp', env), null);
});
```

- [ ] **Paso 2: Ver que falla**

Ejecutar: `node --test tests/proxy-imagen.test.mjs`
Esperado: FALLA — `imagenPermitida` no existe.

- [ ] **Paso 3: Implementar `imagenPermitida(raw, env)` en `worker/olympus-proxy.js`**

Lista por defecto `DEFAULT_IMG_HOSTS = ['img.imolbl1.site', 'media.imagesolymp.xyz']`, sustituible
por `env.ALLOWED_IMG_HOSTS` separada por comas. Se acepta el host exacto o un subdominio suyo
(comparar por segmentos, no con `endsWith` sobre la cadena entera). Solo `https:`.

Escribir encima el comentario que explique **por qué hay lista blanca**: sin ella el worker se
convierte en un proxy abierto a internet entero; y que **cuando Olympus mude el CDN otra vez**, la
descarga devolverá 400 con el host en el cuerpo, que es el aviso de que hay que añadirlo aquí.

- [ ] **Paso 4: Ver que pasa**

Ejecutar: `node --test tests/proxy-imagen.test.mjs`
Esperado: 6 pruebas en verde.

- [ ] **Paso 5: Enganchar la ruta en el `fetch` del worker**

Dentro del `export default`, **después** de los tres filtros existentes (origen, clave, límite) y
**antes** del reenvío a `/olympus-api`: si `url.pathname` acaba en `/olympus-img`, resolver
`imagenPermitida(url.searchParams.get('u'), env)`; si es `null`, responder `400` con
`Host de imagen no permitido: <host>` y las cabeceras CORS. Si vale, `fetch` a esa URL con el
mismo `User-Agent` y `Referer` que ya usa el proxy, y devolver el cuerpo con CORS,
`Content-Type` de origen y `Cache-Control: public, max-age=31536000, immutable`.

- [ ] **Paso 6: Declarar la variable en `wrangler.toml`**

En `[vars]`, `ALLOWED_IMG_HOSTS` con los dos hosts por defecto y un comentario de una línea: se
cambia aquí y se redespliega cuando Olympus mude el CDN.

- [ ] **Paso 7: La misma ruta en desarrollo**

En `vite.config.ts`, añadir un plugin con `configureServer` y `configurePreviewServer` que atienda
`/olympus-img`: mismas reglas de host, mismo `User-Agent`, y vuelca la respuesta. Reutilizar la
constante `BROWSER_UA` que ya está en el archivo.

- [ ] **Paso 8: Probarlo de punta a punta**

Ejecutar: `npm run dev` y, en otra terminal,
`curl -s -o /dev/null -w "%{http_code} %{content_type}\n" "http://localhost:5173/olympus-img?u=https%3A%2F%2Fimg.imolbl1.site%2Fcomics%2Fcovers%2F4%2Fbj-archimago-lg.webp"`
Esperado: `200 image/webp`. Y con `u=https%3A%2F%2Fejemplo.com%2Fx.jpg` → `400`.

- [ ] **Paso 9: Commit**

```bash
git add worker vite.config.ts tests
git commit -m "Ruta de imagenes en el proxy, con lista blanca de hosts"
```

---

### Tarea 3: El almacén local

**Archivos:**
- Crear: `src/services/offlineStore.ts`

**Interfaces:**
- Produce:

```ts
export interface DownloadedChapterMeta {
  chapterId: string; mangaId: string; chapterNumber: string; title: string;
  pagesCount: number; bytes: number; savedAt: number;
}
export interface OfflineStore {
  savePage(chapterId: string, index: number, blob: Blob): Promise<void>;
  commitChapter(meta: DownloadedChapterMeta): Promise<void>;
  deleteChapter(chapterId: string): Promise<void>;
}
export function offlineAvailable(): boolean;
export async function getChapterPageBlobs(chapterId: string): Promise<Blob[] | null>;
export async function listDownloadedChapters(): Promise<DownloadedChapterMeta[]>;
export async function deleteAllChapters(): Promise<void>;
export async function storageUsage(): Promise<{ usedBytes: number; quotaBytes: number; persisted: boolean }>;
export async function requestPersistence(): Promise<boolean>;
export const offlineStore: OfflineStore;
```

Base `mangas-offline`, versión 1. Almacén `pages` con clave `${chapterId}#${index}` e índice por
`chapterId`; almacén `chapters` con clave `chapterId`.

- [ ] **Paso 1: Escribir el módulo**

Reglas que no se deducen de las firmas:

- **Nada de IndexedDB en el cuerpo del módulo**, solo dentro de las funciones. Así el módulo se
  puede importar desde Node y desde un navegador que lo tenga capado.
- `offlineAvailable()` devuelve `false` si `indexedDB` no existe o si abrirlo lanza — modo privado
  incluido. Las demás funciones, en ese caso, no lanzan: `getChapterPageBlobs` devuelve `null`,
  las listas vacías, los contadores a cero. *(Foco de revisión 4: la app conectada no se entera.)*
- `getChapterPageBlobs` devuelve `null` si **no hay metadatos** del capítulo, aunque queden páginas
  sueltas. Los metadatos son lo que dice «esto está completo», y solo los escribe `commitChapter`.
- `deleteChapter` borra primero los metadatos y después las páginas: si se corta a medias, queda
  como no descargado, nunca como descargado y vacío.
- `storageUsage` tira de `navigator.storage.estimate()`; si no existe, suma los `bytes` de los
  metadatos.

- [ ] **Paso 2: Comprobar tipos**

Ejecutar: `npx tsc -b`
Esperado: sin errores.

- [ ] **Paso 3: Probarlo en el navegador**

Ejecutar `npm run dev`, abrir la consola y pegar:

```js
const s = await import('/src/services/offlineStore.ts');
console.log('disponible', s.offlineAvailable());
await s.offlineStore.savePage('demo', 0, new Blob([new Uint8Array(1024)]));
console.log('sin commit ->', await s.getChapterPageBlobs('demo'));   // null
await s.offlineStore.commitChapter({ chapterId:'demo', mangaId:'m', chapterNumber:'1', title:'t', pagesCount:1, bytes:1024, savedAt:Date.now() });
console.log('con commit ->', (await s.getChapterPageBlobs('demo'))?.length);  // 1
console.log('lista ->', (await s.listDownloadedChapters()).length);           // 1
await s.deleteAllChapters();
console.log('tras borrar ->', await s.getChapterPageBlobs('demo'));           // null
```

Esperado: `true`, `null`, `1`, `1`, `null`, en ese orden.

- [ ] **Paso 4: Commit**

```bash
git add src/services/offlineStore.ts
git commit -m "Almacen local de capitulos en IndexedDB"
```

---

### Tarea 4: El descargador

**Archivos:**
- Crear: `src/services/chapterDownloader.ts`
- Crear: `src/services/proxyImage.ts`
- Crear: `tests/descargador.test.ts`

**Interfaces:**
- Consume: `OfflineStore` y `offlineStore` de la Tarea 3.
- Produce:

```ts
// proxyImage.ts
export function proxiedImageUrl(url: string): string;
export function fetchImageBlob(url: string, signal: AbortSignal): Promise<Blob>;

// chapterDownloader.ts
export type DownloadReason = 'vacio' | 'cuota' | 'red' | 'cancelado' | 'host';
export interface DownloadProgress { done: number; total: number; failed: number }
export interface DownloadResult { ok: boolean; failed: number[]; bytes: number; reason?: DownloadReason }
export const CONCURRENCIA = 3;
export const REINTENTOS = 2;
export async function downloadChapter(args: {
  manga: Manga;
  chapter: Chapter;
  pageUrls: string[];
  fetchImage: (url: string, signal: AbortSignal) => Promise<Blob>;
  store?: OfflineStore;
  onProgress?: (p: DownloadProgress) => void;
  signal?: AbortSignal;
}): Promise<DownloadResult>;
```

`fetchImage` entra como parámetro, no se importa: es lo que hace que el descargador se pueda probar
fuera del navegador y lo que mantiene a `import.meta.env` fuera de este módulo.

- [ ] **Paso 1: Escribir las pruebas que fallan**

En `tests/descargador.test.ts`, con una `OfflineStore` falsa que apunte lo escrito:

```ts
test('descarga completa: escribe todas las paginas y hace commit', ...)
  // 5 páginas, ok:true, failed:[], una sola llamada a commitChapter con pagesCount 5

test('una pagina que no baja deja el capitulo sin commit', ...)
  // la 3ª falla siempre → ok:false, failed:[2], commitChapter NO se llama

test('reintenta antes de rendirse', ...)
  // la 2ª falla una vez y luego va → ok:true, y el contador de intentos de esa página es 2

test('capitulo sin paginas: motivo vacio y sin commit', ...)
  // pageUrls: [] → ok:false, reason:'vacio', commitChapter NO se llama

test('cuota llena: motivo cuota y limpia lo escrito a medias', ...)
  // savePage lanza DOMException('','QuotaExceededError') en la 3ª
  // → ok:false, reason:'cuota', deleteChapter llamado una vez

test('un 429 se espera y se reintenta, no tumba el capitulo', ...)
  // fetchImage lanza Error('429') la 1ª vez de una página y luego va → ok:true

test('cancelar a mitad: motivo cancelado y sin commit', ...)
  // abort tras la 2ª página → ok:false, reason:'cancelado', commitChapter NO se llama

test('onProgress llega a total', ...)
  // el último progreso recibido es { done: 5, total: 5, failed: 0 }
```

- [ ] **Paso 2: Ver que fallan**

Ejecutar: `node --test tests/descargador.test.ts`
Esperado: FALLAN — el módulo no existe.

- [ ] **Paso 3: Implementar `chapterDownloader.ts`**

Tandas de `CONCURRENCIA` páginas con una pausa corta entre tandas, `REINTENTOS` por página con
espera creciente, y la regla dura: `commitChapter` **solo** si `failed` está vacío. Un
`QuotaExceededError` corta la descarga entera (reintentar no va a arreglar un disco lleno), llama a
`deleteChapter` y devuelve `reason:'cuota'`. Un error cuyo mensaje contenga `429` cuenta como
reintentable con espera más larga. `signal.aborted` corta entre páginas y devuelve `'cancelado'`.

- [ ] **Paso 4: Ver que pasan**

Ejecutar: `node --test tests/descargador.test.ts`
Esperado: 8 pruebas en verde.

- [ ] **Paso 5: Implementar `proxyImage.ts`**

`proxiedImageUrl` monta `${PROXY_IMG}?u=${encodeURIComponent(url)}`, donde `PROXY_IMG` sale de
`import.meta.env.VITE_OLYMPUS_PROXY` cambiándole el sufijo `/olympus-api` por `/olympus-img` (por
defecto, `/olympus-img`). `fetchImageBlob` hace el `fetch` con la cabecera `X-Proxy-Key` cuando
`VITE_OLYMPUS_PROXY_KEY` no está vacía, y lanza `Error` con el código de estado en el mensaje si la
respuesta no es `ok` — así el `429` llega al descargador tal como lo espera.

- [ ] **Paso 6: Comprobar tipos y estilo**

Ejecutar: `npx tsc -b && npm run lint`
Esperado: ambos en verde.

- [ ] **Paso 7: Commit**

```bash
git add src/services/chapterDownloader.ts src/services/proxyImage.ts tests/descargador.test.ts
git commit -m "Descargador de capitulos con cola, reintentos y todo-o-nada"
```

---

### Tarea 5: Que el lector lea de local

**Archivos:**
- Modificar: `src/components/KindleReader.tsx:186-225`

**Interfaces:**
- Consume: `getChapterPageBlobs` de la Tarea 3.

- [ ] **Paso 1: Mirar primero el almacén**

En el `useEffect` que carga las páginas, antes de cualquier `fetch`: pedir
`getChapterPageBlobs(chapter.id)`. Si devuelve un array, construir los `URL.createObjectURL` y
`setPages` con ellos. Si devuelve `null`, seguir el camino de hoy sin cambios.

- [ ] **Paso 2: Revocar al salir**

Guardar los `blob:` creados en un `useRef` y revocarlos en la función de limpieza del efecto, al
cambiar de capítulo y al desmontar. *(Foco de revisión 5.)*

- [ ] **Paso 3: Decirlo en pantalla**

Cuando las páginas vengan del almacén, mostrar en la barra del lector un indicio de una palabra —
«Sin conexión» o equivalente— para que se note de dónde salen. Estilo, el que ya hay.

- [ ] **Paso 4: Comprobar**

Ejecutar: `npx tsc -b && npm run lint`
Esperado: verde. (La prueba de verdad llega en la Tarea 6, cuando ya se pueda descargar algo.)

- [ ] **Paso 5: Commit**

```bash
git add src/components/KindleReader.tsx
git commit -m "El lector sirve las paginas descargadas antes que la red"
```

---

### Tarea 6: El botón de descarga

**Archivos:**
- Modificar: `src/components/MangaDetailModal.tsx:276-340`

**Interfaces:**
- Consume: `downloadChapter` (Tarea 4), `fetchImageBlob` (Tarea 4), `getChapterPageBlobs`,
  `listDownloadedChapters`, `offlineStore.deleteChapter`, `offlineAvailable`,
  `requestPersistence` (Tarea 3),
  `fetchOlympusChapterPages(mangaId, chapterNumber, slug)` (ya existe en `olympusService`).

- [ ] **Paso 1: Estado de descarga por capítulo**

En el modal, un `Map<chapterId, { estado: 'no' | 'bajando' | 'si' | 'incompleto', pct: number }>`,
poblado al abrir con `listDownloadedChapters()`.

- [ ] **Paso 2: El botón en cada fila**

En la fila de capítulo (dentro del bloque de la derecha, junto a la fecha y la etiqueta `ES`), un
botón con los cuatro estados: descargar, porcentaje mientras baja, descargado (y al pulsarlo,
borrar previa confirmación), reintentar si quedó incompleto. `aria-label` en cada estado, y
`stopPropagation` para que pulsar el botón no abra el capítulo.

- [ ] **Paso 3: Engancharlo**

Al pulsar descargar: `requestPersistence()` la primera vez, `fetchOlympusChapterPages(...)` para la
lista de URLs, y `downloadChapter({ ..., fetchImage: fetchImageBlob, onProgress, signal })`. El
`AbortController` se aborta al cerrar el modal. *(Foco de revisión 5.)*

- [ ] **Paso 4: Decir qué pasó cuando falla**

Un mensaje por motivo, en la propia fila: `vacio` → «Olympus no publica imágenes de este
capítulo»; `cuota` → «No queda espacio en el dispositivo»; `host` → «El proxy no reconoce el
servidor de imágenes» (con la pista de `ALLOWED_IMG_HOSTS`); `red` → «No se pudo completar, vuelve
a intentarlo». Nunca un «error» a secas.

- [ ] **Paso 5: Sin IndexedDB, sin botón**

Si `offlineAvailable()` es `false`, los botones salen desactivados con un `title` que diga que este
navegador no deja guardar sin conexión. *(Foco de revisión 4.)*

- [ ] **Paso 6: Probarlo de verdad**

Ejecutar `npm run dev`, abrir una serie de Olympus y descargar un capítulo.
Esperado: el porcentaje sube hasta 100 y el botón queda en «descargado». Luego, en DevTools →
Network → **Offline**, abrir ese capítulo: se lee entero. Y con Network en *Offline* pulsar
descargar en otro capítulo: falla con el aviso de red, y **no** queda marcado.

- [ ] **Paso 7: Commit**

```bash
git add src/components/MangaDetailModal.tsx
git commit -m "Boton de descarga por capitulo en la ficha de la serie"
```

---

### Tarea 7: «Los 5 siguientes», la biblioteca y el espacio

**Archivos:**
- Modificar: `src/components/MangaDetailModal.tsx` (cabecera de la lista)
- Modificar: `src/components/LibraryView.tsx:35,174,257`
- Modificar: `src/components/KindleQuickSettingsDrawer.tsx`

**Interfaces:**
- Consume: `listDownloadedChapters`, `storageUsage`, `deleteAllChapters` (Tarea 3); la cola de la
  Tarea 6.

- [ ] **Paso 1: Descargar los 5 siguientes**

Botón en la cabecera de la lista de capítulos: encola los 5 primeros capítulos no descargados a
partir del que se está leyendo, **de uno en uno** (no cinco a la vez: el límite del worker es por
minuto y por IP). Mientras corre, el botón cuenta («3 de 5») y permite cancelar.

- [ ] **Paso 2: El filtro «Descargados», con datos reales**

En `LibraryView`, calcular los `mangaId` que tienen capítulos en el almacén y usar eso en el filtro
y en la insignia, en lugar del campo `manga.downloaded`, que hoy no refleja nada. En la ficha,
cambiar «Disponible sin conexión» por el número de capítulos y los MB que ocupan.

- [ ] **Paso 3: Espacio y liberar**

En el cajón de ajustes rápidos, una línea con lo usado y lo disponible (`storageUsage()`) y un
«Liberar espacio» que llama a `deleteAllChapters()` **tras confirmación**, con el mismo criterio
que ya usa la app para restaurar cosas.

- [ ] **Paso 4: Comprobar**

Ejecutar: `npx tsc -b && npm run lint`, y en el navegador: descargar 5 capítulos seguidos, ver la
biblioteca marcarlos, ver los MB subir, liberar espacio y verlos desaparecer.
Esperado: lo anterior, y ningún `429` en la pestaña Network.

- [ ] **Paso 5: Commit**

```bash
git add src/components
git commit -m "Descarga en tanda, biblioteca real y gestion del espacio"
```

---

### Tarea 8: Que la web abra sin red

**Archivos:**
- Crear: `public/sw.js`
- Modificar: `src/main.tsx`

- [ ] **Paso 1: Escribir el Service Worker**

`public/sw.js`, caché `mangas-v2-shell-v1`:

- `install`: `skipWaiting()`. `activate`: `clients.claim()` y borrar cachés con otro nombre.
- `fetch`, **solo** peticiones `GET` del mismo origen: navegación → red primero con vuelta al
  `index.html` cacheado; lo demás → caché primero, revalidando por detrás.
- Todo lo de otros orígenes (el CDN, el worker) **pasa de largo sin tocarse**: las imágenes
  descargadas ya viven en IndexedDB y no se cachean dos veces.

- [ ] **Paso 2: Registrarlo solo en producción**

En `src/main.tsx`, registrar `${import.meta.env.BASE_URL}sw.js` dentro de un `if
(import.meta.env.PROD)`, en el `load` de la ventana, tragándose el error si falla. En desarrollo no
se registra: un Service Worker cacheando durante `npm run dev` da más guerra que ayuda.

- [ ] **Paso 3: Probar el ciclo completo**

Ejecutar: `npm run build && npm run preview`, abrir `http://localhost:4173`, descargar un capítulo,
y entonces **parar el servidor de preview** y recargar la página.
Esperado: la web abre, la biblioteca sale, y el capítulo descargado se lee entero. Esta es la
prueba del avión: si esto no pasa, la funcionalidad no existe.

- [ ] **Paso 4: Commit**

```bash
git add public/sw.js src/main.tsx
git commit -m "Service Worker para abrir la web sin conexion"
```

---

### Tarea 9: Dejarlo contado

**Archivos:**
- Modificar: `README.md`
- Crear/actualizar: nota en la bóveda de Obsidian, en `1 Proyectos/Lector Kindle de mangas/`

- [ ] **Paso 1: README**

Sección nueva: qué hace la descarga, qué ruta añadió el worker y por qué hay lista blanca de hosts,
dónde se guardan los bytes y por qué con el id del capítulo por clave, qué significa «incompleto»,
y la advertencia de que hay que abrir la web una vez con red antes de volar. Actualizar la frase
del README que dice que ya no hay Service Worker: ahora hay, y no es una PWA.

- [ ] **Paso 2: La bóveda**

Dejar el porqué en Obsidian siguiendo las convenciones del `CLAUDE.md` de la bóveda: por qué
IndexedDB y no la Cache API, por qué un worker aparte, y qué pasará la próxima vez que Olympus mude
el CDN (lo descargado aguanta, lo nuevo da 400 hasta tocar `ALLOWED_IMG_HOSTS`).

- [ ] **Paso 3: Comprobación final**

Ejecutar: `node --test tests/ && npx tsc -b && npm run lint && npm run build`
Esperado: todo en verde. Y `git status` limpio en `…\Escritorio\mangas`: el original, intacto.

- [ ] **Paso 4: Commit**

```bash
git add README.md
git commit -m "Documenta la descarga sin conexion"
```
