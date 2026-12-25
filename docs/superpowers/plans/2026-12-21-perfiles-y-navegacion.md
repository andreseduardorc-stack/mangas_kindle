# Perfiles, portadas y volver donde estabas — plan de implementación

> **Para quien lo ejecute:** usar `superpowers:subagent-driven-development` o
> `superpowers:executing-plans` para ir tarea a tarea. Los pasos llevan casilla (`- [ ]`).

**Objetivo:** que el catálogo vuelva a enseñar portadas, que cada persona tenga su biblioteca en el
mismo navegador con un administrador que pueda gestionarlas, y que recargar la página deje donde
estabas.

**Arquitectura:** las portadas se componen al leer, igual que ya se hacía con el CDN, porque Olympus
pasó a mandarlas como ruta relativa. Los perfiles son locales: una lista en `localStorage` y el id
del perfil como sufijo de las claves personales, el patrón de TaskFlow Pro. Los bytes descargados
siguen siendo del aparato y llevan una lista de dueños, para no duplicar 6,41 MB por capítulo y
perfil. La posición vive en el ancla de la URL, que en GitHub Pages no llega al servidor.

**Pila:** React 19 + Vite 8 + TypeScript, `lucide-react` para iconos. Pruebas con `node --test`.

**Diseño:** `docs/superpowers/specs/2026-12-21-perfiles-y-navegacion-design.md`

## Restricciones globales

- **Nada de librerías nuevas.** Ni enrutador, ni `fake-indexeddb`, ni nada para probar.
- **El proyecto original (`…\Escritorio\mangas`) no se toca.** Se trabaja solo en `Mangas_v2`.
- **La web tiene que seguir abriendo y leyendo sin conexión.** Es el objetivo que ya está en
  producción; cualquier cosa que lo rompa es un fallo, no un efecto secundario.
- **El inicio de sesión no es seguridad, y la pantalla lo dice.** Las claves están en claro en
  `localStorage`. No se presenta como protección.
- **La sesión no caduca.** Nada expira por tiempo.
- Textos de interfaz **en español**, con el tono de la app.
- **Ninguna prueba cuenta hasta que se la ve fallar** contra el código roto a propósito.
- Nada de este trabajo accede a `localStorage` ni a `indexedDB` en el cuerpo de un módulo: solo
  dentro de funciones, como ya hace `offlineStore.ts`.

## Foco de revisión

Lo que la especificación da por supuesto y ninguna tarea probaría si no se dice aquí. Cada línea
tiene su prueba en la tarea que posee ese código.

1. **`localStorage` que lanza** (ventana privada, almacenamiento bloqueado): crear perfil, entrar y
   guardar tienen que degradar, no tumbar la app. → Tareas 3 y 4.
2. **Un ancla que apunta a algo que ya no existe** (serie borrada, capítulo retirado): cae a la
   ficha o a Inicio, nunca a una pantalla sin salida que se repita en cada recarga. → Tarea 2.
3. **Metadatos sin `owners`** llegando a la interfaz después de que la adopción ya se marcó hecha
   (base de datos de otra máquina, importación): se tratan como sin dueño, no revientan el panel.
   → Tarea 6.
4. **Cuota llena al escribir la lista de perfiles**: el perfil no se crea y se dice por qué, en vez
   de quedar a medias con la sesión abierta. → Tarea 3.
5. **Dos pestañas con perfiles distintos**: la última en escribir gana, y al recargar manda lo que
   diga la sesión. No se intenta sincronizar; se verifica que no se mezclan datos. → Tarea 5.

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `src/services/olympusService.ts` *(modificar)* | Componer URLs de imagen, con el esquema nuevo y el viejo |
| `src/services/rutas.ts` *(crear)* | Traducir entre el ancla y la posición en la app. Puro |
| `src/services/profiles.ts` *(crear)* | Perfiles y sesión: lista, alta, entrada, roles |
| `src/services/storage.ts` *(modificar)* | Sufijo del perfil en las claves personales, y adopción |
| `src/services/duenos.ts` *(crear)* | Reglas de quién tiene un capítulo. Puras, sin IndexedDB |
| `src/services/offlineStore.ts` *(modificar)* | Puerto a IndexedDB: aplica lo que deciden las puras |
| `src/components/EntrarView.tsx` *(crear)* | Elegir perfil, entrar y crear el primero |
| `src/components/AdminView.tsx` *(crear)* | Gestión de perfiles y espacio |
| `src/App.tsx` *(modificar)* | Deriva su estado de la ruta; no monta sin sesión |
| `src/main.tsx` *(modificar)* | Decide entre la pantalla de entrada y la app |
| `tests/portadas.test.ts`, `tests/rutas.test.ts`, `tests/perfiles.test.ts`, `tests/duenos.test.ts` | Las cuatro piezas puras |

---

### Task 1: Las portadas del catálogo

**Archivos:**
- Crear: `src/services/urlImagen.ts`, `tests/portadas.test.ts`
- Modificar: `src/services/olympusService.ts`, `src/services/storage.ts`

**Interfaces:**
- Produce, en `src/services/urlImagen.ts`:
  `componerUrlDeImagen(url: string, cdn: string, sitio: string, ancho?: number): string`.
- Produce, en `src/services/olympusService.ts`: `withCurrentCdn(url: string, ancho?: number): string`
  (amplía la firma actual de un argumento).

> [!important] Por qué la función vive en su propio archivo
> `olympusService.ts` importa dos JSON de 1,6 MB en total, y Node exige `with { type: 'json' }`
> para eso: bajo `node --test` el módulo **no llega a cargar** (`ERR_IMPORT_ATTRIBUTE_MISSING`), así
> que no se puede probar nada que viva dentro. Comprobado el 2026-12-21.
>
> La salida es la misma que el plan ya usa en la tarea 6 con `duenos.ts`: la regla pura va en un
> módulo propio **sin imports de JSON ni de componentes**, y el servicio grande lo llama. No se
> tocan los imports de JSON existentes: cambiarlos arrastra a `tsc` y a Vite sin necesidad.

- [ ] **Paso 1: Escribir las pruebas que fallan**

```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componerUrlDeImagen } from '../src/services/urlImagen';

const CDN = 'https://img.imolbl1.site';
const SITIO = 'https://olympusxyz.com';

test('una ruta relativa se resuelve contra el sitio de Olympus', () => {
  assert.equal(componerUrlDeImagen('/img/240/abc.webp', CDN, SITIO), SITIO + '/img/240/abc.webp');
});

test('el ancho sustituye el tamaño de la ruta', () => {
  assert.equal(componerUrlDeImagen('/img/240/abc.webp', CDN, SITIO, 360), SITIO + '/img/360/abc.webp');
});

test('un ancho no medido se ignora, y la portada sigue cargando', () => {
  assert.equal(componerUrlDeImagen('/img/240/abc.webp', CDN, SITIO, 999), SITIO + '/img/240/abc.webp');
});

test('una ruta relativa que no es /img/ se deja en paz', () => {
  assert.equal(componerUrlDeImagen('/otra/cosa.webp', CDN, SITIO, 360), SITIO + '/otra/cosa.webp');
});

test('una URL del esquema viejo sigue cambiando de CDN', () => {
  assert.equal(
    componerUrlDeImagen('https://viejo.site/comics/covers/86/x.webp', CDN, SITIO),
    CDN + '/comics/covers/86/x.webp'
  );
});

test('el ancho no toca una URL del esquema viejo', () => {
  const u = 'https://viejo.site/comics/covers/86/x.webp';
  assert.equal(componerUrlDeImagen(u, CDN, SITIO, 360), CDN + '/comics/covers/86/x.webp');
});

test('un data URI y una imagen ajena se devuelven intactos', () => {
  assert.equal(componerUrlDeImagen('data:image/svg+xml,x', CDN, SITIO), 'data:image/svg+xml,x');
  assert.equal(componerUrlDeImagen('https://otra.com/foto.jpg', CDN, SITIO), 'https://otra.com/foto.jpg');
});
```

- [ ] **Paso 2: Verlas fallar**

Run: `node --import ./tests/resolver-ts.mjs --test tests/portadas.test.ts`
Expected: FAIL, módulo `urlImagen` no encontrado.

- [ ] **Paso 3: Implementar `componerUrlDeImagen` en `src/services/urlImagen.ts`**

Archivo nuevo, **sin ningún import**: es la condición que lo hace probable. Dentro,
`const ANCHOS = [120, 240, 360, 480, 720]` (los medidos; `/img/1000` da 404).

Tres ramas en este orden: ruta relativa (empieza por `/`) → `sitio` delante, sustituyendo el tamaño
en `/img/<n>/` solo si `ancho` está en `ANCHOS`; URL que contiene `/comics/` → el host cambiado por
`cdn`, dejando la ruta desde `/comics/`; cualquier otra cosa → tal cual.

En `olympusService.ts`: añadir `const OLYMPUS_SITE = 'https://olympusxyz.com'` junto a
`CDN_FALLBACK`, importar `componerUrlDeImagen`, y que `swapCdnHost` y `withCurrentCdn` deleguen en
ella. La firma pública de `swapCdnHost` no cambia.

- [ ] **Paso 4: Verlas pasar, y falsarlas**

Run: `node --import ./tests/resolver-ts.mjs --test tests/portadas.test.ts`
Expected: PASS. Después, romper a propósito la rama relativa (devolver `url`) y comprobar que fallan
las dos primeras; deshacer.

- [ ] **Paso 5: Enchufarlo en los cuatro sitios**

- `withCurrentCdn(url, ancho?)` pasa `ancho` a `componerUrlDeImagen`.
- `mapOlympusItemToManga` (sobre `olympusService.ts:373`): `withCurrentCdn(item.cover, 360)`.
- `fetchOlympusSeriesDetails` (sobre `olympusService.ts:446` y `:457`): envolver `d.cover` y
  `series.cover` con `withCurrentCdn(…, 480)`. Hoy se asignan crudos y por eso la ficha también
  está rota.
- `fetchOlympusChapterPages`: tras `extractPagesFromChapterHtml`, si hay páginas,
  `rememberCdn(pages[0])`. Es el único sitio que vuelve a traer un host absoluto.

`conPortadaVigente` en `storage.ts` se deja sin `ancho`: lo guardado ya trae su tamaño.

- [ ] **Paso 6: Comprobar en el navegador**

Run: `npm run dev`, abrir «Descubrir», contar imágenes rotas con
`[...document.querySelectorAll('img')].filter(i => i.complete && !i.naturalWidth).length`
Expected: `0`. Hoy son 23 de 24. Abrir también una ficha y ver su portada.

- [ ] **Paso 7: Commit**

```bash
git add src/services/olympusService.ts tests/portadas.test.ts
git commit -m "Las portadas vuelven: Olympus las manda como ruta relativa"
```

---

### Task 2: La posición en el ancla

**Archivos:**
- Crear: `src/services/rutas.ts`, `tests/rutas.test.ts`
- Modificar: `src/App.tsx`

**Interfaces:**
- Produce:
  ```ts
  export type Ruta =
    | { vista: 'tab'; tab: TabType }
    | { vista: 'serie'; mangaId: string }
    | { vista: 'leer'; mangaId: string; capitulo: string; pagina: number }
    | { vista: 'admin' };
  export function parsearRuta(hash: string): Ruta;   // nunca lanza; cae a { vista:'tab', tab:'home' }
  export function rutaDe(r: Ruta): string;           // siempre empieza por '#/'
  ```

- [ ] **Paso 1: Escribir las pruebas que fallan**

```ts
test('cada pestaña va y vuelve', () => {
  for (const [hash, tab] of [['#/inicio','home'],['#/biblioteca','library'],
                             ['#/descubrir','discover'],['#/importar','import']] as const) {
    assert.deepEqual(parsearRuta(hash), { vista: 'tab', tab });
    assert.equal(rutaDe({ vista: 'tab', tab }), hash);
  }
});

test('una serie y un capítulo con su página', () => {
  assert.deepEqual(parsearRuta('#/serie/olympus-abc'), { vista:'serie', mangaId:'olympus-abc' });
  assert.deepEqual(parsearRuta('#/leer/olympus-abc/12/p/7'),
    { vista:'leer', mangaId:'olympus-abc', capitulo:'12', pagina:7 });
});

test('un id con caracteres raros sobrevive al viaje', () => {
  const r = { vista:'serie', mangaId:'olympus-a b/c#d' } as const;
  assert.deepEqual(parsearRuta(rutaDe(r)), r);
});

test('lo que no se entiende cae a Inicio, sin lanzar', () => {
  for (const h of ['', '#', '#/', '#/loquesea', '#/leer/solo-serie', '#/leer/a/1/p/no'])
    assert.deepEqual(parsearRuta(h), { vista:'tab', tab:'home' });
});

test('una página menor que 1 se corrige a 1', () => {
  assert.equal((parsearRuta('#/leer/a/1/p/0') as any).pagina, 1);
});

test('la ruta del panel de administración va y vuelve', () => {
  assert.deepEqual(parsearRuta('#/admin'), { vista: 'admin' });
  assert.equal(rutaDe({ vista: 'admin' }), '#/admin');
});
```

- [ ] **Paso 2: Verlas fallar**

Run: `node --import ./tests/resolver-ts.mjs --test tests/rutas.test.ts`
Expected: FAIL, módulo no encontrado.

- [ ] **Paso 3: Implementar `src/services/rutas.ts`**

`TabType` se importa de `../components/KindleBottomNav` **con `import type`**, no con un import
normal: ese archivo trae React y `lucide-react`, que bajo `node --test` no cargan. `import type` se
borra al compilar, así que la prueba solo ve código puro. Por lo mismo, `rutas.ts` no importa nada
más.

Los ids se codifican con `encodeURIComponent` al escribir y se decodifican al leer: por eso la
prueba del id con `/` y `#`.

- [ ] **Paso 4: Verlas pasar, y falsarlas**

Run: `node --import ./tests/resolver-ts.mjs --test tests/rutas.test.ts`
Expected: PASS. Falsar quitando la codificación del id y comprobar que falla la tercera.

- [ ] **Paso 5: Derivar el estado de `App.tsx` de la ruta**

`activeTab`, `selectedManga` y `activeReader` dejan de ser estado propio y salen de `parsearRuta`,
con un `useEffect` que escucha `hashchange`. Al cambiar de pestaña, abrir una ficha o un capítulo se
**apila** (`location.hash = …`); al pasar de página se **sustituye**
(`history.replaceState(null, '', rutaDe(…))`), o un capítulo de 45 páginas deja 45 entradas en el
historial.

Resolver `#/leer/...` necesita el manga de `loadLibrary()` y el capítulo de `loadChapters()`. Si no
aparece el capítulo, se cae a `#/serie/<mangaId>`; si tampoco el manga, a `#/inicio`. Es el punto 2
del foco de revisión: una ruta muerta no puede atrapar.

**Lo que NO va a la URL:** el buscador (`searchQuery`) y el marco del Kindle (`showKindleBezel`).
Son estado pasajero y meterlos ensucia el historial sin que nadie lo pida.

- [ ] **Paso 6: Comprobar en el navegador**

Run: `npm run build && npm run preview`
Recargar en cada pestaña, en una ficha y en la página 7 de un capítulo; comprobar que «atrás» sale
del capítulo de un solo toque.

> [!warning] Ir a una URL que solo cambia en el ancla **no recarga**. Para medir de verdad hace falta
> `location.reload()`. Es la trampa documentada en la bóveda y aquí se pisa sola.

- [ ] **Paso 7: Commit**

```bash
git add src/services/rutas.ts tests/rutas.test.ts src/App.tsx
git commit -m "Recargar deja donde estabas: la posición vive en el ancla"
```

---

### Task 3: El módulo de perfiles

**Archivos:**
- Crear: `src/services/profiles.ts`, `tests/perfiles.test.ts`

**Interfaces:**
- Produce:
  ```ts
  export interface Profile { id: string; name: string; password: string;
                             role: 'admin' | 'lector'; createdAt: number }
  export interface Session { userId: string; startedAt: number }
  export function listProfiles(): Profile[];
  export function createProfile(name: string, password: string, role?: 'admin'|'lector'): Profile;  // lanza Error con el motivo
  export function login(name: string, password: string): Profile | null;
  export function logout(): void;
  export function currentProfile(): Profile | null;
  export function renameProfile(id: string, name: string): void;
  export function setPassword(id: string, password: string): void;
  export function deleteProfile(id: string): void;   // lanza si es el último admin
  ```
  Claves: `kindle_profiles_v1`, `kindle_session_v1`.

- [ ] **Paso 1: Escribir las pruebas que fallan**

Las pruebas montan un `localStorage` de mentira en `globalThis` (objeto con `getItem`, `setItem`,
`removeItem` sobre un `Map`), que se reinicia en cada prueba.

```ts
test('el primer perfil es administrador', () => {
  const p = createProfile('Andrés', 'clave');
  assert.equal(p.role, 'admin');
});

test('los siguientes son lectores', () => {
  createProfile('Andrés', 'clave');
  assert.equal(createProfile('Invitado', 'clave').role, 'lector');
});

test('el nombre no se repite, sin mirar mayúsculas', () => {
  createProfile('Andrés', 'clave');
  assert.throws(() => createProfile('andrés', 'otra'), /ya existe/i);
});

test('nombre corto y clave corta se rechazan', () => {
  assert.throws(() => createProfile('A', 'clave'));
  assert.throws(() => createProfile('Andrés', '123'));
});

test('entrar con la clave buena abre sesión, con la mala no', () => {
  createProfile('Andrés', 'clave');
  logout(); // createProfile deja sesión abierta: sin esto, el assert de abajo mide otra cosa
  assert.equal(login('Andrés', 'mala'), null);
  assert.equal(currentProfile(), null);
  assert.equal(login('Andrés', 'clave')?.name, 'Andrés');
  assert.equal(currentProfile()?.name, 'Andrés');
});

test('una clave mal tecleada no echa a quien ya estaba dentro', () => {
  createProfile('Ana', 'clave');
  createProfile('Beto', 'clave'); // crear deja a Beto dentro
  logout();
  login('Ana', 'clave');
  assert.equal(login('Beto', 'mala'), null);
  assert.equal(currentProfile()?.name, 'Ana');
});

test('no se puede borrar ni degradar al último administrador', () => {
  const a = createProfile('Andrés', 'clave');
  createProfile('Invitado', 'clave');
  assert.throws(() => deleteProfile(a.id), /administrador/i);
});

test('si localStorage lanza, no se cae: no hay perfiles y no hay sesión', () => {
  // localStorage de mentira cuyo getItem/setItem lanzan
  assert.deepEqual(listProfiles(), []);
  assert.equal(currentProfile(), null);
});

test('si no se puede guardar la lista, el perfil no se crea ni abre sesión', () => {
  // setItem que lanza QuotaExceededError
  assert.throws(() => createProfile('Andrés', 'clave'));
  assert.equal(currentProfile(), null);
});
```

Las dos últimas son los puntos 1 y 4 del foco de revisión.

- [ ] **Paso 2: Verlas fallar**

Run: `node --import ./tests/resolver-ts.mjs --test tests/perfiles.test.ts`
Expected: FAIL, módulo no encontrado.

- [ ] **Paso 3: Implementar `src/services/profiles.ts`**

Validaciones: nombre ≥ 2, clave ≥ 4, nombre único sin distinguir mayúsculas. Id `'u_' + aleatorio`.
Lectura y escritura envueltas en `try/catch` como ya hacen `readLocal`/`writeLocal` en
`olympusService.ts`; en `createProfile`, **primero** se guarda la lista y solo si eso sale bien se
abre la sesión.

- [ ] **Paso 4: Verlas pasar, y falsarlas**

Run: `node --import ./tests/resolver-ts.mjs --test tests/perfiles.test.ts`
Expected: PASS. Falsar comparando nombres con mayúsculas incluidas y comprobar que falla la tercera.

- [ ] **Paso 5: Commit**

```bash
git add src/services/profiles.ts tests/perfiles.test.ts
git commit -m "Perfiles locales: lista, alta, entrada y roles"
```

---

### Task 4: Las claves personales, por perfil

**Archivos:**
- Crear: `src/services/cdnOlympus.ts`
- Modificar: `src/services/storage.ts`, `src/services/olympusService.ts`
- Modificar: `tests/perfiles.test.ts` (se amplía con la adopción)

- [ ] **Paso 0: Romper la dependencia que hace intestable a `storage.ts`**

Hoy `storage.ts` importa `withCurrentCdn` de `olympusService.ts`, y ese módulo trae 1,6 MB de JSON
que Node no carga sin `with { type: 'json' }`. Esa **única** arista es lo que impide probar nada de
`storage.ts`: medido el 2026-12-21, el resto de su grafo —`sampleData`, `olympusMangaData`,
`urlImagen` y los tipos— carga sin problema bajo `node --test`.

Sale a `src/services/cdnOlympus.ts`: `CDN_FALLBACK`, `CDN_CACHE_KEY`, `OLYMPUS_SITE`,
`currentCdn()`, `rememberCdn()` y `withCurrentCdn()`, con sus propios `readLocal`/`writeLocal` en
`try/catch`. Solo importa `componerUrlDeImagen` de `./urlImagen`, que no importa nada.
`olympusService.ts` pasa a importarlas de ahí —y las sigue re-exportando, que hay código que las
usa por ese camino—; `storage.ts` también.

Nada de comportamiento cambia: es mover código de sitio. Las 55 pruebas de hoy son la red.

**Interfaces:**
- Consume: `currentProfile()` de la tarea 3.
- Produce, exportadas desde `storage.ts`: `adoptarDatosSinPrefijo(profileId: string): void` y
  `borrarDatosDePerfil(profileId: string): void` (quita las cuatro claves personales de ese perfil;
  la usa el panel de administración de la tarea 8 al borrar un perfil).

- [ ] **Paso 1: Escribir las pruebas que fallan**

```ts
test('cada perfil lee y escribe su propia biblioteca', () => { /* guardar con A, entrar como B,
  comprobar que B no ve lo de A, y que A lo recupera al volver */ });

test('la adopción se lleva lo que había sin prefijo', () => {
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));
  const p = createProfile('Andrés', 'clave');
  adoptarDatosSinPrefijo(p.id);
  assert.match(localStorage.getItem(`kindle_manga_library_v2:${p.id}`)!, /mío/);
  assert.equal(localStorage.getItem('kindle_manga_library_v2'), null);
});

test('la adopción no se repite: lo que reaparezca se borra, no se adopta', () => {
  /* adoptar una vez, volver a sembrar la clave sin prefijo, adoptar con otro perfil,
     y comprobar que ese perfil NO la recibe y que la huérfana desaparece */
});

test('la caché de capítulos no lleva prefijo: es del aparato', () => {
  saveChapters('m1', [/* un capítulo */]);
  assert.ok(localStorage.getItem('kindle_manga_chapters_v2'));
});

test('borrar los datos de un perfil no toca los de otro ni la caché del aparato', () => {
  /* sembrar las cuatro claves de A y de B, y la caché de capítulos;
     borrarDatosDePerfil(A) deja las de B y la caché intactas */
});
```

- [ ] **Paso 2: Verlas fallar**

Run: `node --import ./tests/resolver-ts.mjs --test tests/perfiles.test.ts`
Expected: FAIL.

- [ ] **Paso 3: Implementar el sufijo y la adopción en `src/services/storage.ts`**

Una función interna añade `:${currentProfile()?.id}` a `LIBRARY`, `BOOKMARKS`, `READER_SETTINGS` y
`SYSTEM_SETTINGS`. `CHAPTERS` y las claves de `olympusService` **no se tocan**: son caché de datos
públicos y multiplicarlas por perfil llena la cuota.

Sin sesión, esas cuatro funciones de lectura devuelven el valor por defecto **sin escribir nada**.
Hoy `leerBiblioteca()` (`storage.ts:52-60`) siembra la clave al leerla por primera vez, y si eso
corre antes de la adopción se adoptan datos inventados.

`adoptarDatosSinPrefijo` renombra las cuatro claves y marca `kindle_adopted_v1`. Con la marca ya
puesta, se limita a borrar las huérfanas.

- [ ] **Paso 4: Verlas pasar, y falsarlas**

Run: `node --import ./tests/resolver-ts.mjs --test tests/perfiles.test.ts`
Expected: PASS. Falsar quitando la marca de adopción y comprobar que falla la tercera.

- [ ] **Paso 5: Commit**

```bash
git add src/services/storage.ts tests/perfiles.test.ts
git commit -m "Cada perfil guarda lo suyo, y lo de hoy se adopta una sola vez"
```

---

### Task 5: La pantalla de entrada

**Archivos:**
- Crear: `src/components/EntrarView.tsx`
- Modificar: `src/main.tsx`, `src/components/KindleQuickSettingsDrawer.tsx`

**Interfaces:**
- Consume: todo lo de las tareas 3 y 4.

- [ ] **Paso 1: Montar la puerta en `src/main.tsx`**

Si `currentProfile()` es `null`, se renderiza `<EntrarView />`; si no, `<App />`. **`App` no se monta
sin sesión**: sus efectos de persistencia (`App.tsx:57-73`) escribirían antes de la adopción.

- [ ] **Paso 2: Escribir `EntrarView`**

Dos modos: con perfiles, la lista con la inicial de cada uno y un campo de clave; sin ninguno,
«crea tu perfil» con nombre y clave, que llama a `createProfile` y después a
`adoptarDatosSinPrefijo(id)`. (La adopción de los capítulos descargados es la otra mitad y la añade
aquí mismo la tarea 6, cuando exista el concepto de dueño.) Estética de la app: `#fbf9f4`, serif,
filetes de 1 px.

Lleva **escrito en la propia pantalla** que esto separa perfiles y no protege nada, porque las
claves se guardan en este navegador en claro. Es una restricción del diseño, no un detalle de copia.

- [ ] **Paso 3: Entrar y salir recargan**

`login()` correcto → `location.reload()`. «Cerrar sesión», nuevo en
`KindleQuickSettingsDrawer.tsx` junto a «Liberar espacio» → `logout()` y `location.reload()`.

Sin esto, los efectos de `App.tsx` escriben el estado en memoria del perfil anterior sobre las
claves del nuevo. No es una optimización: es lo que evita corromper datos.

- [ ] **Paso 4: Comprobar en el navegador**

Run: `npm run build && npm run preview`

1. Primera carga: pedir perfil, crearlo, y comprobar que **la biblioteca y los marcadores de hoy
   siguen ahí** (`loadLibrary()` no devuelve la semilla).
2. Crear un segundo perfil: biblioteca limpia. Volver al primero: intacta.
3. **Dos pestañas, un perfil distinto en cada una** (punto 5 del foco de revisión): escribir en
   ambas, recargar las dos, y comprobar que ninguna biblioteca contiene series de la otra.
4. Con el enlace del ancla ya puesto (`#/descubrir`), cerrar sesión y volver a entrar: se aterriza
   en «Descubrir», no en Inicio.

- [ ] **Paso 5: Commit**

```bash
git add src/components/EntrarView.tsx src/main.tsx src/components/KindleQuickSettingsDrawer.tsx
git commit -m "Pantalla de entrada: se elige perfil antes de montar la app"
```

---

### Task 6: Quién tiene cada capítulo

**Archivos:**
- Crear: `src/services/duenos.ts`, `tests/duenos.test.ts`
- Modificar: `src/services/offlineStore.ts`, `src/services/chapterDownloader.ts`,
  `tests/descargador.test.ts`, `src/components/EntrarView.tsx` (solo para enchufar la adopción)

**Interfaces:**
- Produce:
  ```ts
  export function conDueno(meta: DownloadedChapterMeta, perfil: string): DownloadedChapterMeta;
  export function sinDueno(meta: DownloadedChapterMeta, perfil: string):
    { meta: DownloadedChapterMeta; borrarPaginas: boolean };
  export function esDe(meta: DownloadedChapterMeta, perfil: string): boolean;
  ```
  `DownloadedChapterMeta` gana `owners: string[]`.
- Cambios de firma en `offlineStore.ts`: `commitChapter(meta, perfil)`,
  `deleteChapter(chapterId, perfil)`, y una consulta nueva
  `chapterExists(chapterId): Promise<boolean>` que **no filtra por dueño**.
- `listDownloadedChapters(perfil?: string)`: el argumento es **opcional**. Con perfil, solo lo suyo
  —es lo que usan la ficha y la biblioteca—; sin él, todos los metadatos, que es lo que necesita el
  panel de administración de la tarea 8 para separar exclusivo de compartido. Un componente de
  usuario que lo llame sin perfil enseñaría las descargas de los demás: no hacerlo.

- [ ] **Paso 1: Escribir las pruebas que fallan**

```ts
const meta = (owners: string[]) => ({ chapterId:'c1', mangaId:'m1', chapterNumber:'1',
  title:'Capítulo 1', pagesCount:3, bytes:100, savedAt:0, owners });

test('añadir un dueño no duplica', () => {
  assert.deepEqual(conDueno(conDueno(meta([]), 'a'), 'a').owners, ['a']);
});

test('con dos dueños, que uno lo suelte no borra las páginas', () => {
  const r = sinDueno(meta(['a','b']), 'a');
  assert.deepEqual(r.meta.owners, ['b']);
  assert.equal(r.borrarPaginas, false);
});

test('cuando lo suelta el último, se borran las páginas', () => {
  assert.equal(sinDueno(meta(['a']), 'a').borrarPaginas, true);
});

test('que lo suelte quien no lo tenía no cambia nada', () => {
  const r = sinDueno(meta(['a']), 'z');
  assert.deepEqual(r.meta.owners, ['a']);
  assert.equal(r.borrarPaginas, false);
});

test('unos metadatos sin owners son de nadie, y no revientan', () => {
  const viejo = { ...meta([]), owners: undefined } as any;
  assert.equal(esDe(viejo, 'a'), false);
  assert.equal(sinDueno(viejo, 'a').borrarPaginas, true);
});
```

La última es el punto 3 del foco de revisión.

- [ ] **Paso 2: Verlas fallar**

Run: `node --import ./tests/resolver-ts.mjs --test tests/duenos.test.ts`
Expected: FAIL, módulo no encontrado.

- [ ] **Paso 3: Implementar `src/services/duenos.ts`**

Funciones puras, sin tocar IndexedDB. Tratan `owners` ausente como lista vacía.

- [ ] **Paso 4: Verlas pasar, y falsarlas**

Run: `node --import ./tests/resolver-ts.mjs --test tests/duenos.test.ts`
Expected: PASS. Falsar haciendo que `sinDueno` borre siempre y comprobar que falla la segunda.

- [ ] **Paso 5: Subir IndexedDB a la v2 y aplicar las reglas**

`DB_VERSION = 2`. El `onupgradeneeded` **no asigna dueños**: ahí no se sabe quién es nadie. Un
registro sin `owners` es «todavía sin dueño», y los adopta
`adoptarCapitulosSinDueno(profileId): Promise<number>`, nueva en `offlineStore.ts`, que recorre los
metadatos y aplica `conDueno`. Es asíncrona y va aparte de `adoptarDatosSinPrefijo` (tarea 4), que
es síncrona y solo toca `localStorage`.

**Y hay que enchufarla:** en `EntrarView.tsx` (tarea 5), justo detrás de `adoptarDatosSinPrefijo`,
un `await adoptarCapitulosSinDueno(id)`. Sin eso, los capítulos descargados hoy quedan sin dueño
para siempre y el primer «liberar espacio» se los lleva.

`offlineStore` queda como puerto fino: abre la transacción, llama a la función pura y escribe lo que
decida. `deleteChapter` mantiene el orden de hoy —metadatos primero, páginas después— para que un
corte deje el capítulo como «no descargado», nunca como «descargado y vacío».

`deleteAllChapters()` se conserva para el panel de administración, y pasa a ser la única forma de
vaciarlo todo.

- [ ] **Paso 6: Arrastrar el cambio de firma a quien ya la usaba**

`commitChapter` gana un argumento, así que hay que tocar también:

- `src/services/chapterDownloader.ts`: `downloadChapter` recibe el perfil y se lo pasa al almacén.
  La interfaz `OfflineStore` cambia con él.
- `tests/descargador.test.ts`: su `OfflineStore` falso y las llamadas que comprueba. **Las nueve
  pruebas de ese archivo tienen que seguir en verde**; si alguna cae, es que el cambio de firma se
  llevó por delante la regla del todo o nada.

Run: `node --import ./tests/resolver-ts.mjs --test tests/descargador.test.ts`
Expected: PASS, 9 de 9.

- [ ] **Paso 7: Commit**

```bash
git add src/services/duenos.ts tests/duenos.test.ts src/services/offlineStore.ts \
        src/services/chapterDownloader.ts tests/descargador.test.ts
git commit -m "Los bytes se comparten y los capítulos llevan dueños"
```

---

### Task 7: Los tres estados de la descarga

**Archivos:**
- Modificar: `src/components/MangaDetailModal.tsx`, `src/components/LibraryView.tsx`,
  `src/components/KindleQuickSettingsDrawer.tsx`

**Interfaces:**
- Consume: `chapterExists`, `listDownloadedChapters(perfil)`, `conDueno`, `sinDueno` de la tarea 6.

- [ ] **Paso 1: Tres estados en la ficha**

`EstadoDescarga` gana el valor `'ajeno'`. El efecto de `MangaDetailModal.tsx:219` ya no basta con
`listDownloadedChapters`: lo que esa lista no trae se consulta con `chapterExists`.

| Estado | Texto | Qué hace el botón |
|---|---|---|
| `no` | «Descargar» | Descarga de verdad, con su barra |
| `ajeno` | «Ya en el aparato» | `conDueno` y a la lista: **instantáneo, sin red** |
| `si` | «Descargado» | Quitar de mis descargas |

- [ ] **Paso 2: Borrar es soltar**

`borrarCapitulo` (`MangaDetailModal.tsx:315`) pasa a `offlineStore.deleteChapter(ch.id, perfil)`, y
su confirmación deja de prometer que se borra del aparato cuando otro perfil lo conserva.

- [ ] **Paso 3: La biblioteca cuenta lo del perfil**

`LibraryView.tsx:41` pasa `perfil` a `listDownloadedChapters`.

- [ ] **Paso 4: «Liberar espacio» deja de ser una bomba**

`KindleQuickSettingsDrawer.tsx:59` llama hoy a `deleteAllChapters()`, que vacía los almacenes
enteros: con perfiles, cualquier lector se llevaría por delante lo de los demás. Pasa a soltar **solo
los suyos**, liberando los que queden sin dueño, y el texto de confirmación lo dice.

- [ ] **Paso 5: Comprobar en el navegador**

Run: `npm run build && npm run preview`

Con el perfil A, descargar un capítulo. Con B, abrir esa ficha: «Ya en el aparato»; añadirlo con la
pestaña de red abierta y comprobar **cero peticiones**. Soltarlo desde A y verificar que B lo
conserva y sigue abriéndolo sin conexión; soltarlo desde B y ver bajar los megas.

- [ ] **Paso 6: Commit**

```bash
git add src/components/MangaDetailModal.tsx src/components/LibraryView.tsx src/components/KindleQuickSettingsDrawer.tsx
git commit -m "Lo que bajó otro perfil ya está en el aparato: añadirlo no gasta red"
```

---

### Task 8: El panel de administración

**Archivos:**
- Crear: `src/components/AdminView.tsx`
- Modificar: `src/App.tsx`

**Interfaces:**
- Consume: `listProfiles`, `renameProfile`, `setPassword`, `deleteProfile` (tarea 3);
  `borrarDatosDePerfil` (tarea 4); `listDownloadedChapters()` **sin perfil**, `deleteChapter`,
  `deleteAllChapters` (tarea 6); `parsearRuta`/`rutaDe` con `{ vista: 'admin' }` (tarea 2).

- [ ] **Paso 1: La ruta `#/admin`**

`App.tsx` enseña `AdminView` con `#/admin` y `role === 'admin'`. Con cualquier otro rol, se cambia
el ancla a `#/inicio`: no se enseña un error, se vuelve a casa.

- [ ] **Paso 2: Gestión de perfiles**

Lista, crear, renombrar, cambiar la clave y borrar. Borrar pide confirmación, dice **cuántos megas
va a liberar** y se lleva las cuatro claves personales del perfil además de soltar sus capítulos. Al
último administrador no se le deja borrar ni degradar: el módulo ya lanza, y aquí se enseña el
motivo.

- [ ] **Paso 3: El espacio, en dos columnas**

Por perfil, **exclusivo** (lo que tiene un solo dueño, o sea lo que se liberaría de verdad al
borrarlo) y **compartido**. Se suma siempre `meta.bytes`, no `storageUsage()`: esa función mide el
aparato entero —`localStorage`, caché del Service Worker y lo que el navegador tenga— y los dos
números no van a cuadrar, así que se enseñan con etiquetas distintas en vez de fingir que sí.

Botón para vaciar las descargas de cualquier perfil, y uno aparte para vaciarlo todo
(`deleteAllChapters`), que ya solo vive aquí.

- [ ] **Paso 4: Comprobar en el navegador**

Crear un perfil de prueba, descargar con él un capítulo que ya tenga otro y uno que no, y comprobar
que el desglose separa exclusivo de compartido. Borrarlo y verificar que libera solo lo exclusivo.
Entrar con un lector y pedir `#/admin` a mano: devuelve a Inicio.

- [ ] **Paso 5: Commit**

```bash
git add src/components/AdminView.tsx src/App.tsx
git commit -m "Panel de administración: perfiles y espacio, exclusivo y compartido"
```

---

### Task 9: Dejarlo contado

**Archivos:**
- Modificar: `README.md`
- Crear/actualizar: la nota de la bóveda de Obsidian

- [ ] **Paso 1: Pasar todo**

Run: `npm run lint && npm test && npm run build`
Expected: sin errores; las cuatro pruebas nuevas en verde junto a las 18 de antes.

- [ ] **Paso 2: Repasar sin conexión**

Con el preview servido, cortar la red y comprobar: la web abre, se puede entrar con un perfil y un
capítulo descargado se lee. Es el objetivo ya en producción y ninguna de estas ocho tareas puede
haberlo roto.

- [ ] **Paso 3: README**

Sección de perfiles —qué separa y qué **no** protege—, la tabla de claves por ámbito, y las rutas
del ancla.

- [ ] **Paso 4: La bóveda**

El porqué, no el qué: por qué el inicio de sesión no es seguridad y se dice en pantalla; por qué los
bytes se comparten y los capítulos llevan dueños; por qué entrar y salir recargan; y el cambio de
formato de las portadas de Olympus, que es el tercer episodio de la misma historia que ya tienen
`[[Las URLs guardadas se reescriben al leer, no en el volcado]]` y
`[[Una caché por delante de la fuente viva convierte lo caduco en caído]]`.

- [ ] **Paso 5: Commit**

```bash
git add README.md
git commit -m "Cuenta los perfiles, las portadas y las rutas"
```
