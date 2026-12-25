# Perfiles, portadas del catálogo y volver donde estabas

**Proyecto:** `Mangas_v2`. Continúa sobre lo entregado el 2026-12-20 (descarga sin conexión,
`olympus-proxy-v2`, Service Worker de la app).

Tres encargos que llegaron juntos y se construyen juntos, aunque solo dos se tocan entre sí.

## Para qué

1. **El catálogo salió sin portadas.** Entras en «Descubrir» y ves ~900 recuadros vacíos.
2. **Comparto el lector.** Cada persona que lo use quiere su biblioteca, sus marcadores y su
   progreso, sin pisar los de los demás. Y quiero un perfil de administrador que pueda poner orden.
3. **Recargar te echa al principio.** Da igual dónde estés —una ficha, el catálogo, un capítulo—:
   F5 y vuelves a Inicio. Pasa constantemente y obliga a rehacer el camino a mano.

## Objetivos

- Las portadas del catálogo en vivo vuelven a verse.
- Varios perfiles en el mismo navegador, cada uno con **su** biblioteca, marcadores, ajustes y
  progreso de lectura.
- Un perfil **administrador** que pueda gestionar los perfiles y ver y liberar el espacio de todos.
- Recargar la página **te deja donde estabas**, incluida la página concreta de un capítulo.
- El botón «atrás» del navegador empieza a significar algo.
- Lo que hay guardado hoy —biblioteca, marcadores, capítulos descargados— **pasa al primer perfil
  sin perderse**.

## No objetivos

- Cuentas de verdad, con servidor, correo o recuperación de contraseña. No hay servidor.
- Sincronizar nada entre dispositivos. Un perfil vive en el navegador donde se creó.
- Que el administrador pueda curar el catálogo (destacar u ocultar series). Se consideró y queda
  fuera: obliga a mantener una capa de catálogo aparte, y no es lo que se pidió.
- Que el administrador pueda entrar como otro perfil. Se consideró y queda fuera.
- Enlaces compartibles hacia fuera. Las URLs serán legibles y funcionarán, pero el objetivo es
  volver donde estabas, no publicar enlaces.

## Anti objetivos

Sería un fracaso, aunque técnicamente funcione, si:

- Al estrenar los perfiles, la biblioteca y los capítulos descargados de hoy **desaparecen**.
- Borrar un perfil se lleva por delante bytes que otro perfil sigue usando.
- La pantalla de entrada **impide leer sin conexión**. El caso de uso original era un avión: si
  para entrar hace falta red, todo lo del 2026-12-19 queda inservible.
- Recargar en una pantalla rota te deja **atrapado** en ella, recarga tras recarga.
- El inicio de sesión se presenta como seguridad. No lo es, y decirlo a medias es peor que no
  tenerlo.

## Restricciones

1. **No hay servidor.** La web es estática en GitHub Pages. Lo único con lógica propia es el
   worker de Cloudflare, que hace de proxy y no guarda nada de nadie.
2. **Por tanto, el inicio de sesión no protege nada.** Las contraseñas viven en `localStorage`:
   quien abra las herramientas del navegador las lee, o se asciende a administrador editando una
   clave. Es el caso de [[Una credencial pública no se protege escondiéndola]] de la bóveda: sirve
   para **separar** perfiles, no para guardar secretos. Se dirá así en la propia pantalla.
3. **`localStorage` tiene cuota, y aquí va justa.** Una biblioteca son ~900 series; la lista de
   capítulos de una serie puede pasar del millar. Multiplicar eso por perfil llena la cuota.
4. **Los bytes descargados son el recurso escaso.** 6,41 MB por capítulo, medido. Duplicarlos por
   perfil no es aceptable.
5. **Lo publicado no puede dejar de abrirse sin red.** El Service Worker y la base de datos de
   descargas ya están en producción y en uso.
6. **GitHub Pages no enruta.** Una ruta como `/descubrir` da 404 salvo que se monte el apaño del
   `404.html`.

## El hallazgo que origina el punto 1

Olympus cambió el formato del campo `cover` de su API. Comprobado el 2026-12-21 contra
`https://olympusxyz.com/api/series?page=1&type=comic`:

```json
"cover": "/img/240/oW9vqYZMNQ2dWne2pYBG-…webp"
```

Antes era una URL absoluta (`https://img.imolbl1.site/comics/covers/…`). Hoy es una **ruta
relativa** con otro esquema, servida por el propio sitio de Olympus
(`https://olympusxyz.com/img/240/…` → 200 `image/webp`).

`swapCdnHost()` solo reescribe URLs que contengan `/comics/`, así que esa ruta pasa de largo intacta
y el navegador la resuelve contra el origen de la web: `andreseduardorc-stack.github.io/img/240/…`
→ 404. De ahí los recuadros vacíos.

Confirmado en el sitio publicado el 2026-12-21: **23 de 24 imágenes rotas** en «Descubrir»; la única
que carga es el SVG de reserva. Y comprobado desde ese mismo origen que las dos formas —la nueva de
`olympusxyz.com` y la vieja de `img.imolbl1.site`— **cargan sin problema**: no hay bloqueo por enlace
externo. El arreglo está validado antes de escribirlo.

Dos cosas medidas que acotan el daño, y dos que lo amplían:

- **Las páginas de los capítulos no han cambiado.** Siguen en `img.imolbl1.site/comics/…`. Ni el
  lector ni la descarga sin conexión están afectados.
- **Las portadas del volcado empaquetado siguen vivas.** `img.imolbl1.site/comics/covers/86/…webp`
  → 200. Por eso la biblioteca se ve bien y el catálogo no.
- **La ficha de serie está rota igual.** `/api/series/<slug>` devuelve el mismo `/img/240/…`
  relativo, y `fetchOlympusSeriesDetails()` (`olympusService.ts:446`) asigna
  `coverUrl: d.cover` **sin pasar por `withCurrentCdn`**. El modal pinta ese valor encima del de la
  biblioteca, así que arreglar solo el catálogo dejaría la ficha en blanco. Hay que envolver también
  esa llamada.
- **Y el aprendizaje automático del CDN se ha quedado mudo.** `rememberCdn()` aprendía el host
  vigente mirando la primera portada del catálogo. Ahora esa portada ya no trae host, así que el
  mecanismo que debía sobrevivir sin despliegue a la próxima mudanza de Olympus está roto **en
  silencio**: no falla, simplemente no aprende nunca. Esto no se pidió, y se arregla igualmente
  porque es el seguro del que depende todo lo demás.

**Tamaños disponibles**, medidos uno a uno: `/img/120`, `/240`, `/360`, `/480` y `/720` responden
200; `/img/1000` y `/img/original` dan 404. El número de la ruta es intercambiable.

## Caminos considerados

### Portadas

| Camino | Por qué sí / por qué no |
|---|---|
| **Componer el host al leer** ✅ | Donde ya vive esa regla. Dos líneas y una constante. |
| Reescribir el volcado empaquetado | Caduca en la próxima mudanza: la trampa que este proyecto ya documentó. |
| Pasar las portadas por el worker | ~900 peticiones por vista del catálogo contra un límite de 300/60 s, para algo que el navegador pide directo: pintar una imagen no necesita CORS. |

El único punto discutible es que se **clava** `https://olympusxyz.com`. La API ya no manda ningún
host que aprender, y el worker lleva ese mismo dominio clavado en `ORIGIN` desde el principio: no
añade fragilidad nueva.

### Perfiles

| Camino | Por qué sí / por qué no |
|---|---|
| **Prefijo del perfil en la clave** ✅ | Es lo que hizo TaskFlow Pro con `taskflow_tasks_${userId}`, el precedente que eligió el encargo. Cambio localizado en `storage.ts`. |
| Un único objeto con todos los perfiles dentro | Más cómodo de exportar, pero cada guardado reescribe los datos de todos y la cuota se llena antes (restricción 3). |
| Cuentas con servidor | Sin servidor (restricción 1). |

### Descargas entre perfiles

| Camino | Por qué sí / por qué no |
|---|---|
| **Bytes compartidos + lista por perfil** ✅ | Elegido. Un capítulo que dos perfiles tengan ocupa 6,41 MB, no 12,8. |
| Copia completa por perfil | Aislamiento perfecto, duplicando el recurso escaso (restricción 4). |
| Descargas globales sin dueño | Lo más barato, pero entonces borrar un perfil no sabe qué llevarse. |

### Volver donde estabas

| Camino | Por qué sí / por qué no |
|---|---|
| **El ancla de la URL** ✅ | F5 vuelve exactamente ahí, «atrás» empieza a funcionar, el ancla ni llega al servidor: nada que configurar en Pages ni en el Service Worker. |
| Guardarlo en `localStorage` | Lo más corto, pero «atrás» sigue muerto y una pantalla rota te atrapa en cada recarga (anti objetivo). |
| Rutas de verdad con `history.pushState` | Obliga al `404.html` de Pages y a enseñar al Service Worker a devolver `index.html` para cualquier ruta. Más piezas para el mismo resultado visible. |

Sin `react-router`: son unas 80 líneas para cuatro pestañas y dos superposiciones, y el proyecto ya
escribió a mano su envoltorio de IndexedDB por el mismo motivo.

## Cómo se hace

### 1. Las portadas

En `olympusService.ts`, junto a `CDN_FALLBACK`:

```ts
/** El sitio de Olympus, que desde 2026-12-21 sirve él mismo las portadas. */
const OLYMPUS_SITE = 'https://olympusxyz.com';
```

La regla nueva va en `withCurrentCdn()`, no en `swapCdnHost()`: aquella compone la URL final, esta
cambia el host del CDN, y son dos hosts distintos. Una ruta **relativa** (empieza por `/`) se
resuelve contra `OLYMPUS_SITE`; lo demás sigue el camino de siempre.

Tres remates, todos obligatorios para que «ninguna portada rota» sea cierto:

- **Envolver también `fetchOlympusSeriesDetails()`**, que hoy asigna `d.cover` crudo. Sin esto, la
  ficha sigue rota aunque el catálogo se arregle.
- **Elegir el tamaño.** Lo que manda la API es la miniatura de 240 px, que en una rejilla se ve
  blanda. El segmento del tamaño se sustituye: **360** para las rejillas del catálogo y la
  biblioteca, **480** para la ficha. Si la ruta no tiene la forma esperada, se deja como vino: una
  portada algo blanda es un defecto, una rota es un fallo. *(Decisión del diseño, no pedida.)*
- **Devolverle el oído a `rememberCdn()`.** Ya que el catálogo no trae host, se aprende de las
  páginas de capítulo, que sí lo traen absoluto: una llamada en `fetchOlympusChapterPages()` con la
  primera página extraída, en cuanto hay alguna.

### 2. Perfiles — `src/services/profiles.ts` (nuevo)

```ts
export interface Profile {
  id: string;          // 'u_' + aleatorio
  name: string;        // único, sin distinguir mayúsculas
  password: string;    // en claro, y la pantalla lo dice
  role: 'admin' | 'lector';
  createdAt: number;
}
```

Claves: `kindle_profiles_v1` (la lista) y `kindle_session_v1` (`{ userId, startedAt }`).

**Sin correo.** TaskFlow usaba correo porque simulaba una app de cuentas; aquí no hay a quién
escribir. Nombre y clave. *(Decisión del diseño, no pedida.)*

Operaciones: `listProfiles`, `createProfile` (nombre ≥ 2, clave ≥ 4, nombre no repetido),
`login(name, password)`, `logout`, `currentProfile`, `renameProfile`, `setPassword`,
`deleteProfile`. La lista nunca se queda sin ningún administrador: el último no se puede borrar ni
degradar.

**La sesión no caduca.** `startedAt` es informativo y nada lo mira para expirar nada. Sale del anti
objetivo del avión: una sesión que vence por tiempo deja a alguien sin red fuera de sus propias
descargas a mitad de vuelo. Solo se cierra pulsando «Cerrar sesión», que vive en el **cajón de
ajustes rápidos**, junto a «Liberar espacio», que es donde ya están las cosas del aparato.
*(Decisión del diseño, no pedida.)*

**Entrar y salir recargan la página** (`location.reload()`). No es pereza: `App.tsx` mantiene
biblioteca, marcadores y los dos ajustes en `useState` con un `useEffect` de escritura cada uno
(líneas 57-73). Si se cambia de perfil sin remontar el árbol, esos efectos **escriben el estado en
memoria del perfil anterior sobre las claves del nuevo**, y lo corrompen en silencio. Recargar es
una línea y lo cierra entero. *(Decisión del diseño, no pedida.)*

### 3. Qué es personal y qué es del aparato

Esta es la decisión que evita reventar la cuota, y no es obvia:

| Clave | Ámbito | Por qué |
|---|---|---|
| `kindle_manga_library_v2` | **por perfil** | Es la biblioteca de cada uno. |
| `kindle_manga_bookmarks_v1` | **por perfil** | Marcadores. |
| `kindle_manga_reader_settings_v1` | **por perfil** | Cómo le gusta leer a cada uno. |
| `kindle_manga_sys_settings_v1` | **por perfil** | Va con los anteriores. |
| `kindle_manga_chapters_v2` | del aparato | Caché de listas de capítulos de Olympus: dato público, pesado, idéntico para todos. |
| `olympus.catalog.*`, `olympus.pages.*`, `olympus.cdn.v1` | del aparato | Lo mismo. |

En `storage.ts`, las cuatro primeras pasan por una función que les añade `:${profileId}`. Las demás
no se tocan.

**Sin sesión no se lee ni se escribe nada personal, y esto es una condición dura.** Hoy
`leerBiblioteca()` (`storage.ts:52-60`) **escribe** la clave sin prefijo la primera vez que alguien
la lee, sembrándola con `OLYMPUS_MANGAS + DEMO_MANGAS`; y `App.tsx` persiste sus cuatro estados nada
más montar. Si cualquiera de las dos cosas corre antes de la adopción, lo adoptado son datos recién
inventados, o se pisan los del usuario. De ahí que **`App` no se monte hasta que hay sesión**: la
pantalla de entrada y la de creación de perfil son un árbol aparte, que no toca `storage.ts`.

### 4. Arranque y adopción de lo que ya hay

La primera vez que se abre sin perfiles:

1. Pantalla de **«crea tu perfil»**: nombre y clave. Ese primer perfil es **administrador**.
2. **Adopción**: las cuatro claves personales sin prefijo que existan hoy se renombran a las del
   perfil nuevo. La biblioteca, los marcadores y el progreso de hoy aparecen dentro, intactos.
3. **Adopción de las descargas**: todo capítulo en IndexedDB sin dueño pasa a ser suyo (ver 5).

Después, la pantalla de entrada muestra la lista de perfiles, pide la clave del elegido, y deja
crear otro. Es **local y funciona sin red**, que es la condición que no se puede romper.

**La adopción ocurre una sola vez**, con una marca propia (`kindle_adopted_v1`). A partir de ahí,
una clave sin prefijo que reaparezca —una pestaña vieja abierta con la versión anterior, por
ejemplo— se **ignora y se borra**, nunca se vuelve a adoptar: readoptarla metería los datos de
cualquiera dentro del perfil que entre primero.

### 5. Descargas compartidas — IndexedDB v1 → v2

`DownloadedChapterMeta` gana un campo:

```ts
owners: string[];   // ids de los perfiles que lo tienen descargado
```

- `commitChapter(meta, profileId)`: si el capítulo ya existe, **añade** el perfil a `owners` en vez
  de sustituir el registro.
- `deleteChapter(chapterId, profileId)`: quita ese perfil de `owners`. Solo cuando `owners` queda
  vacío se borran los metadatos y las páginas. **Primero los metadatos, después las páginas**, como
  hoy: si se corta por medio, el capítulo queda «no descargado», nunca «descargado y vacío».
- `listDownloadedChapters(profileId)`: filtra por `owners`.
- La migración de esquema **no** asigna dueños: en `onupgradeneeded` no se sabe quién es nadie. Un
  registro sin `owners` significa «todavía sin dueño», y lo adopta el primer perfil que se crea
  (paso 4.3).

**Qué ve un perfil sobre lo que descargó otro.** Son tres estados, no dos, y hace falta una consulta
más que la lista: `chapterExists(chapterId)`, que mira si los bytes están ahí **sin filtrar por
dueño**.

| Estado | Qué se enseña | Qué hace el botón |
|---|---|---|
| Sin bytes | «Descargar» | Descarga de verdad, con su barra de progreso |
| Bytes de otro perfil | «Ya en el aparato» | **Añadir a mis descargas**: instantáneo, 0 bytes de red, solo entra en `owners` |
| Bytes míos | «Descargado» | Quitar de mis descargas |

Esto resuelve una contradicción de la primera versión de este documento, que decía a la vez que la
insignia salía de la lista filtrada y que un perfil vería «Descargado» en lo de otro. Las dos cosas
no podían ser. Se elige esta porque las alternativas son peores: o B se baja otra vez 6,41 MB que ya
están en el disco, o B ve «Descargado» y su botón de borrar es un no-op silencioso. *(Decisión del
diseño, no pedida.)*

Leer sí es libre: si los bytes están, cualquier perfil abre ese capítulo sin conexión. Lo privado de
cada uno es su **lista** y lo que se lleva al borrarlo.

**Y el botón «Liberar espacio» que ya existe** (`KindleQuickSettingsDrawer.tsx:67`) llama hoy a
`deleteAllChapters()`, que vacía los almacenes enteros. Con perfiles, eso convierte a cualquier
lector en una bomba sobre las descargas de los demás: el anti objetivo, literal. Pasa a borrar
**solo las suyas**, liberando los bytes que queden sin dueño. Vaciarlo todo queda únicamente en el
panel de administración.

### 6. Panel de administración

Pestaña o pantalla accesible solo con `role === 'admin'`; a cualquier otro se le devuelve a Inicio.

- **Perfiles**: lista, crear, renombrar, cambiar la clave, borrar. Borrar un perfil se lleva sus
  cuatro claves personales y lo quita de los `owners` de sus capítulos, liberando los bytes que
  queden sin dueño. Pide confirmación y dice cuántos megas va a liberar.
- **Espacio**: por perfil, **dos columnas — exclusivo y compartido**, y un botón para vaciar las
  descargas de cualquiera. Exclusivo es lo que tiene un solo dueño, o sea **lo que se liberaría de
  verdad** al borrar ese perfil; compartido es lo que también tienen otros. Repartir los bytes entre
  dueños daría cifras que no corresponden a nada que el usuario pueda borrar, y contar el capítulo
  entero a cada uno haría que los perfiles sumaran más que el aparato. *(Decisión del diseño, no
  pedida.)*

  El desglose suma **siempre** `meta.bytes`, no `storageUsage()`: esa función mide el aparato con
  `navigator.storage.estimate()` y solo cae a sumar metadatos si no hay estimación. Los dos números
  no van a coincidir —el del aparato incluye `localStorage`, la caché del Service Worker y lo que el
  navegador tenga por ahí—, así que se enseñan con etiquetas distintas en vez de fingir que cuadran.

### 7. La navegación en el ancla — `src/services/rutas.ts` (nuevo)

```
#/inicio  #/biblioteca  #/descubrir  #/importar
#/serie/<mangaId>
#/leer/<mangaId>/<capítulo>/p/<página>
#/admin
```

Dos funciones puras —`parsearRuta(hash)` y `rutaDe(estado)`— y un hook que escucha `hashchange`.
`App.tsx` deja de ser la única fuente de `activeTab`, `selectedManga` y `activeReader`: los deriva
de la ruta.

Tres detalles que deciden si esto se vive como un acierto o como una molestia:

- **Pasar de página usa `history.replaceState`**, no un ancla nueva. Si no, leer un capítulo de 45
  páginas deja 45 entradas en el historial y «atrás» tarda un minuto en salir.
- **Cambiar de pestaña, abrir una ficha o un capítulo sí apila**, que es lo que hace útil al botón
  «atrás».
- **Una ruta que no se puede resolver no atrapa**: si la serie o el capítulo ya no existen, se cae a
  la ficha de la serie, y si tampoco, a Inicio. Nunca a una pantalla sin salida.

Sin sesión abierta, se enseña la pantalla de entrada **sin tocar el ancla**: al entrar, aterrizas
donde estabas.

El buscador y el marco del Kindle no van a la URL: son estado pasajero.

## Lo que queda a quien lo construya

- Cómo se ve la pantalla de entrada y el panel de administración. El proyecto tiene una estética
  muy marcada (tinta electrónica, `#fbf9f4`, serif) y lo nuevo tiene que parecer de la misma casa.
- Si los perfiles llevan avatar. TaskFlow tenía el campo y no hace falta aquí; una inicial sobre un
  círculo basta.
- El reparto exacto entre componentes nuevos y existentes.

## Cómo se comprueba que funciona

Pruebas automáticas (`npm test`), siguiendo la regla de la casa: **ninguna cuenta hasta que se la
vea fallar contra el código roto a propósito**.

1. **Composición de URLs de imagen**: ruta relativa nueva, URL absoluta del esquema viejo, data URI,
   una ruta que no es de Olympus, y la sustitución del tamaño.
2. **Perfiles**: prefijo correcto por perfil, adopción de lo que había sin prefijo, adopción que no
   se repite, nombres repetidos rechazados, y que no se pueda quedar sin administrador. Con un
   `localStorage` de mentira en `globalThis`, sin dependencias.
3. **Dueños de un capítulo**: dos perfiles lo tienen → unos bytes; uno lo suelta → el otro lo sigue
   teniendo; lo suelta el segundo → toca borrar las páginas.
4. **Rutas**: `parsearRuta` y `rutaDe` de ida y vuelta, y anclas inválidas que caen a Inicio.

> [!important] La prueba 3 obliga a una decisión de estructura
> `npm test` es `node --test` sobre el código fuente, sin DOM: no hay `indexedDB`. Y la regla que
> fijó el plan del 2026-12-19 sigue en pie — **nada de librerías nuevas, tampoco para probar**—, así
> que `fake-indexeddb` queda descartado.
>
> La salida es la que ya usa `chapterDownloader`: **sacar la lógica a funciones puras**.
> `añadirDueño(meta, perfil)` y `quitarDueño(meta, perfil)` devuelven los metadatos nuevos y si
> procede borrar las páginas; `offlineStore` queda como un puerto fino que abre transacciones y no
> decide nada. Lo probado es la regla; lo verificado a mano, el cableado. *(Decisión del diseño, no
> pedida.)*

A mano, en el navegador, que es lo único que ve lo que importa:

- Catálogo **y ficha** con portadas, contadas: ninguna rota. Hoy son 23 de 24 rotas.
- Crear el primer perfil **sobre los datos de hoy** y comprobar que la biblioteca, los marcadores y
  los capítulos ya descargados siguen ahí.
- Un segundo perfil: biblioteca vacía, y la del primero intacta al volver.
- Con el segundo perfil, un capítulo que bajó el primero: sale «Ya en el aparato», añadirlo es
  instantáneo y **no genera tráfico** (pestaña de red a cero).
- Soltarlo desde uno de los dos y comprobar que el otro lo conserva; soltarlo del segundo y ver los
  megas bajar.
- Panel de administración: borrar un perfil de prueba y comprobar que libera lo exclusivo y respeta
  lo compartido.
- Recargar en cada pestaña, en una ficha y en la página 7 de un capítulo.
- **Sin red**: entrar con un perfil y abrir un capítulo descargado.

> [!warning] Al verificar las rutas con el navegador automatizado
> Navegar a una URL que solo cambia en el ancla **no recarga la página**: el estado anterior sigue
> ahí y la medición miente. Hay que forzar `reload()`. Está documentado en
> [[Cambiar solo el ancla no recarga la página]], y en este trabajo es justo la trampa que más fácil
> se pisa.
