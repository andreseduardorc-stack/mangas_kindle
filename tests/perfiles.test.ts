// Varias personas comparten el mismo navegador para leer: este módulo separa
// sus perfiles, no los protege. Las claves van en claro en `localStorage` y
// cualquiera con las herramientas del navegador las lee o se asciende a
// administrador editándolas a mano — es sabido y está bien así, el diseño
// prohíbe cualquier cosa que aparente seguridad (hash, intentos máximos...).
//
// `profiles.ts` no importa nada del proyecto (ver `urlImagen.ts`, el porqué es
// el mismo), así que estas pruebas montan a mano un `localStorage` de mentira
// sobre `globalThis` — no hay DOM bajo `node --test`. Se reinicia en cada
// prueba con `beforeEach` para que ninguna deje basura en la siguiente: ya
// hubo un caso real en este proyecto de pruebas envenenándose entre sí por un
// estado global mal limpiado.
//
// Se amplía (tarea 4) con `storage.ts`: las cuatro claves personales
// (biblioteca, marcadores, ajustes de lectura, ajustes del sistema) por
// perfil, y la adopción de lo que había antes de que existieran los
// perfiles. Reutiliza el mismo `beforeEach` y el mismo doble de
// `localStorage`: `storage.ts` lee `localStorage` igual que `profiles.ts`,
// sin pasarlo por parámetro. `storage.ts` ya es importable bajo
// `node --test` (R12): `withCurrentCdn` se sacó a `cdnOlympus.ts`, que no
// importa JSON ni `import.meta.env`, así que ya no arrastra
// `olympusService.ts` al importarlo.
//
//   node --import ./tests/resolver-ts.mjs --test tests/perfiles.test.ts

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  listProfiles,
  createProfile,
  login,
  logout,
  currentProfile,
  renameProfile,
  setPassword,
  deleteProfile,
  almacenamientoDisponible,
} from '../src/services/profiles';
import {
  loadLibrary,
  saveLibrary,
  loadBookmarks,
  saveBookmarks,
  loadReaderSettings,
  saveReaderSettings,
  loadSystemSettings,
  saveSystemSettings,
  saveChapters,
  DEFAULT_READER_SETTINGS,
  DEFAULT_SYSTEM_SETTINGS,
  adoptarDatosSinPrefijo,
  borrarDatosDePerfil,
  reintentarAdopcionPendiente,
} from '../src/services/storage';

/** El doble normal: un Map de verdad por detrás, como el localStorage real. */
function storageDeMentira(): Storage {
  const datos = new Map<string, string>();
  return {
    getItem: (clave: string) => (datos.has(clave) ? datos.get(clave)! : null),
    setItem: (clave: string, valor: string) => {
      datos.set(clave, valor);
    },
    removeItem: (clave: string) => {
      datos.delete(clave);
    },
  } as Storage;
}

/** Ventana privada, o un almacenamiento bloqueado del todo: todo lanza. */
function storageQueLanza(): Storage {
  return {
    getItem() {
      throw new DOMException('Acceso a almacenamiento bloqueado', 'SecurityError');
    },
    setItem() {
      throw new DOMException('Acceso a almacenamiento bloqueado', 'SecurityError');
    },
    removeItem() {
      throw new DOMException('Acceso a almacenamiento bloqueado', 'SecurityError');
    },
  } as Storage;
}

/** Lee bien, pero la cuota está llena: cualquier intento de guardar lanza. */
function storageConCuotaLlena(): Storage {
  const datos = new Map<string, string>();
  return {
    getItem: (clave: string) => (datos.has(clave) ? datos.get(clave)! : null),
    setItem() {
      throw new DOMException('El almacenamiento está lleno', 'QuotaExceededError');
    },
    removeItem: (clave: string) => {
      datos.delete(clave);
    },
  } as Storage;
}

/**
 * Guarda bien la lista de perfiles, pero la cuota se agota justo al escribir
 * la sesión: simula que el límite se llena entre una escritura y la
 * siguiente, no antes de la primera.
 */
function storageQueFallaSoloAlAbrirSesion(): Storage {
  const datos = new Map<string, string>();
  return {
    getItem: (clave: string) => (datos.has(clave) ? datos.get(clave)! : null),
    setItem(clave: string, valor: string) {
      if (clave === 'kindle_session_v1') {
        throw new DOMException('El almacenamiento está lleno', 'QuotaExceededError');
      }
      datos.set(clave, valor);
    },
    removeItem: (clave: string) => {
      datos.delete(clave);
    },
  } as Storage;
}

/**
 * Generalización de `storageQueFallaSoloAlAbrirSesion`: el mismo patrón
 * («falla solo al escribir una clave exacta»), pero parametrizado, porque la
 * clave que hace falta falsear aquí lleva un id de perfil que no se conoce
 * hasta que `createProfile` ya corrió (es un `crypto.randomUUID()`, no se
 * puede escribir a mano de antemano).
 *
 * `activo` se puede apagar sin perder los datos ya guardados —mismo `Map`
 * por detrás—, para simular que la cuota se libera en un reintento
 * posterior, tal como lo mediría la revisión en un arranque real.
 */
function storageQueFallaAlEscribir(claveQueFalla: string): Storage & { activo: boolean } {
  const datos = new Map<string, string>();
  const storage = {
    activo: true,
    getItem: (clave: string) => (datos.has(clave) ? datos.get(clave)! : null),
    setItem(clave: string, valor: string) {
      if (storage.activo && clave === claveQueFalla) {
        throw new DOMException('El almacenamiento está lleno', 'QuotaExceededError');
      }
      datos.set(clave, valor);
    },
    removeItem: (clave: string) => {
      datos.delete(clave);
    },
  } as Storage & { activo: boolean };
  return storage;
}

// Cada prueba arranca con un almacenamiento limpio y funcional. Las que
// necesitan uno roto lo sustituyen ellas mismas al principio.
beforeEach(() => {
  (globalThis as { localStorage: Storage }).localStorage = storageDeMentira();
});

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
  logout(); // createProfile ya abrió sesión: sin esto, el null de abajo mediría
  // «el login fallido te echa», no «el login fallido no abre sesión».
  assert.equal(login('Andrés', 'mala'), null);
  assert.equal(currentProfile(), null);
  assert.equal(login('Andrés', 'clave')?.name, 'Andrés');
  assert.equal(currentProfile()?.name, 'Andrés');
});

// R10: un intento de entrar que falla no puede desalojar a quien ya había
// entrado. La prueba anterior, antes de este arreglo, confundía justo eso con
// «el login fallido no abre sesión» porque arrancaba sin nadie logueado.
test('un login fallido no cierra la sesión de quien ya había entrado', () => {
  createProfile('Ana', 'clave');
  createProfile('Beto', 'clave2');
  login('Ana', 'clave');
  assert.equal(currentProfile()?.name, 'Ana');

  assert.equal(login('Beto', 'mala'), null);
  assert.equal(currentProfile()?.name, 'Ana', 'un intento fallido de otro no debe desalojar a quien ya había entrado');
});

test('logout cierra la sesión abierta', () => {
  createProfile('Andrés', 'clave');
  login('Andrés', 'clave');
  assert.ok(currentProfile());
  logout();
  assert.equal(currentProfile(), null);
});

test('no se puede borrar al último administrador', () => {
  const a = createProfile('Andrés', 'clave');
  createProfile('Invitado', 'clave');
  assert.throws(() => deleteProfile(a.id), /administrador/i);
});

test('se puede borrar un administrador si queda otro', () => {
  const a = createProfile('Andrés', 'clave');
  const b = createProfile('Benja', 'clave2', 'admin');
  deleteProfile(a.id);
  assert.deepEqual(
    listProfiles().map((p) => p.id),
    [b.id]
  );
});

test('renameProfile y setPassword cambian solo el perfil indicado', () => {
  const a = createProfile('Andrés', 'clave');
  createProfile('Invitado', 'clave');

  renameProfile(a.id, 'Andrés G.');
  setPassword(a.id, 'claveNueva');

  const actualizado = listProfiles().find((p) => p.id === a.id);
  assert.equal(actualizado?.name, 'Andrés G.');
  assert.equal(login('Andrés G.', 'claveNueva')?.id, a.id);
});

test('si localStorage lanza, no se cae: no hay perfiles y no hay sesión', () => {
  (globalThis as { localStorage: Storage }).localStorage = storageQueLanza();

  assert.deepEqual(listProfiles(), []);
  assert.equal(currentProfile(), null);
});

test('si no se puede guardar la lista, el perfil no se crea ni abre sesión', () => {
  (globalThis as { localStorage: Storage }).localStorage = storageConCuotaLlena();

  assert.throws(() => createProfile('Andrés', 'clave'));
  assert.equal(currentProfile(), null);
});

// -----------------------------------------------------------------------
// R11 — los datos leídos son sospechosos (hallazgo importante)
//
// El propio módulo admite que alguien va a editar `kindle_profiles_v1` a
// mano («se asciende a administrador editando una clave»). Si esa edición
// deja un elemento sintácticamente válido pero incompleto, `leerLista` tiene
// que descartarlo sin tirar abajo el módulo: el resto de la lista sigue
// siendo usable, igual que `sanitize()` en el proyecto hermano.
// -----------------------------------------------------------------------

test('un perfil sin nombre se descarta; los demás y createProfile siguen funcionando', () => {
  const admin = { id: 'u_1', name: 'Jefa', password: 'clave', role: 'admin', createdAt: 1 };
  const incompleto = { id: 'u_2', password: 'clave', role: 'lector', createdAt: 2 }; // sin `name`
  localStorage.setItem('kindle_profiles_v1', JSON.stringify([admin, incompleto]));

  assert.deepEqual(
    listProfiles().map((p) => p.id),
    ['u_1']
  );
  assert.equal(createProfile('Invitado', 'clave').role, 'lector');
});

test('un perfil con un rol que no es admin ni lector se descarta', () => {
  const admin = { id: 'u_1', name: 'Jefa', password: 'clave', role: 'admin', createdAt: 1 };
  const raro = { id: 'u_2', name: 'Raro', password: 'clave', role: 'root', createdAt: 2 };
  localStorage.setItem('kindle_profiles_v1', JSON.stringify([admin, raro]));

  assert.deepEqual(
    listProfiles().map((p) => p.id),
    ['u_1']
  );
});

test('una lista que no es un array, o JSON ilegible, no deja perfiles', () => {
  localStorage.setItem('kindle_profiles_v1', JSON.stringify({ esto: 'no es un array' }));
  assert.deepEqual(listProfiles(), []);

  localStorage.setItem('kindle_profiles_v1', 'esto no es JSON{{{');
  assert.deepEqual(listProfiles(), []);
});

test('si tras sanear no queda ningún admin, el siguiente perfil creado vuelve a serlo', () => {
  // Un lector válido convive con un «admin» cuyo rol fue corrompido a mano:
  // ese segundo elemento se descarta, y la lista que sobrevive no tiene a
  // nadie que pueda administrar. Sin autorreparación, eso sería un cierre
  // permanente del panel de administración.
  const lector = { id: 'u_1', name: 'Lector', password: 'clave', role: 'lector', createdAt: 1 };
  const adminCorrupto = { id: 'u_2', name: 'Jefa', password: 'clave', role: 'root', createdAt: 2 };
  localStorage.setItem('kindle_profiles_v1', JSON.stringify([lector, adminCorrupto]));

  assert.deepEqual(
    listProfiles().map((p) => p.role),
    ['lector']
  );

  assert.equal(createProfile('Nueva', 'clave').role, 'admin');
});

// -----------------------------------------------------------------------
// R11 — tres arreglos menores
// -----------------------------------------------------------------------

test('borrar el perfil con sesión abierta limpia la clave de sesión guardada', () => {
  createProfile('Andrés', 'clave');
  const b = createProfile('Invitado', 'clave');
  login('Invitado', 'clave');

  deleteProfile(b.id);

  // No basta con que currentProfile() dé null —ya lo hace, por buscar un id
  // que ya no está en la lista—: la clave en sí tiene que quedar limpia, o
  // apunta a un perfil borrado hasta el siguiente login.
  assert.equal(localStorage.getItem('kindle_session_v1'), null);
});

test('si falla abrir sesión justo tras crear el perfil, el perfil queda creado pero sin sesión', () => {
  (globalThis as { localStorage: Storage }).localStorage = storageQueFallaSoloAlAbrirSesion();

  const p = createProfile('Andrés', 'clave');
  assert.equal(p.role, 'admin');
  assert.deepEqual(
    listProfiles().map((x) => x.id),
    [p.id]
  );
  assert.equal(currentProfile(), null);
});

test('renameProfile y setPassword lanzan si el id no existe', () => {
  createProfile('Andrés', 'clave');
  assert.throws(() => renameProfile('fantasma', 'Nuevo nombre'), /no existe/i);
  assert.throws(() => setPassword('fantasma', 'claveNueva'), /no existe/i);
});

// Residuo 4: `deleteProfile` volvía en silencio con un id que no existe,
// justo lo contrario de lo que ya hacían sus hermanas de arriba —y de lo
// que el propio comentario de `renameProfile` afirmaba que `deleteProfile`
// ya hacía—. Un `return` silencioso esconde que quien llamó se equivocó de
// id, lo mismo que un `throw` evita en `renameProfile` y `setPassword`.
test('deleteProfile lanza si el id no existe, igual que renameProfile y setPassword', () => {
  createProfile('Andrés', 'clave');
  assert.throws(() => deleteProfile('fantasma'), /no existe/i);
});

// -----------------------------------------------------------------------
// Tarea 4 — las claves personales, por perfil
// -----------------------------------------------------------------------

// La trampa que protege esta prueba: `leerBiblioteca()` siembra
// `kindle_manga_library_v2` la primera vez que se lee (ver storage.ts). Si
// eso corriera sin perfil, sembraría —o pisaría— la clave sin prefijo justo
// antes de que `adoptarDatosSinPrefijo` tuviera ocasión de repartirla.
test('sin sesión, las cuatro lecturas personales dan el valor por defecto sin escribir nada', () => {
  assert.ok(loadLibrary().length > 0, 'hay valor por defecto aunque no haya sesión');
  assert.equal(localStorage.getItem('kindle_manga_library_v2'), null);

  assert.deepEqual(loadBookmarks(), []);
  assert.equal(localStorage.getItem('kindle_manga_bookmarks_v1'), null);

  assert.deepEqual(loadReaderSettings(), DEFAULT_READER_SETTINGS);
  assert.equal(localStorage.getItem('kindle_manga_reader_settings_v1'), null);

  assert.deepEqual(loadSystemSettings(), DEFAULT_SYSTEM_SETTINGS);
  assert.equal(localStorage.getItem('kindle_manga_sys_settings_v1'), null);
});

test('cada perfil lee y escribe su propia biblioteca', () => {
  // `leerBiblioteca()` siempre repone los mangas de Olympus que falten (ver
  // storage.ts), así que la biblioteca de Ana no queda reducida a un único
  // id: se comprueba que el suyo está, no que sea lo único que hay.
  createProfile('Ana', 'clave'); // createProfile abre sesión como Ana
  saveLibrary([{ id: 'de-ana' } as never]);

  createProfile('Beto', 'clave2'); // y esto, como Beto
  assert.ok(
    !loadLibrary().some((m) => m.id === 'de-ana'),
    'Beto no debe ver la biblioteca de Ana'
  );

  login('Ana', 'clave');
  assert.ok(
    loadLibrary().some((m) => m.id === 'de-ana'),
    'Ana recupera lo suyo al volver'
  );
});

test('la adopción se lleva lo que había sin prefijo', () => {
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));
  const p = createProfile('Andrés', 'clave');
  adoptarDatosSinPrefijo(p.id);
  assert.match(localStorage.getItem(`kindle_manga_library_v2:${p.id}`)!, /mío/);
  assert.equal(localStorage.getItem('kindle_manga_library_v2'), null);
});

test('la adopción no se repite: lo que reaparezca se borra, no se adopta', () => {
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'original' }]));
  const a = createProfile('Ana', 'clave');
  adoptarDatosSinPrefijo(a.id);

  // Algo vuelve a escribir la clave sin prefijo, como si quedara una pestaña
  // con código viejo, o una copia de seguridad restaurada a medias.
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'huérfano' }]));

  const b = createProfile('Beto', 'clave2');
  adoptarDatosSinPrefijo(b.id);

  assert.equal(
    localStorage.getItem(`kindle_manga_library_v2:${b.id}`),
    null,
    'Beto no adopta lo que reaparezca: ya se adoptó una vez'
  );
  assert.equal(
    localStorage.getItem('kindle_manga_library_v2'),
    null,
    'la huérfana desaparece de todas formas, no se queda ocupando cuota'
  );
  // Lo de Ana, adoptado de verdad la primera vez, sigue intacto.
  assert.match(localStorage.getItem(`kindle_manga_library_v2:${a.id}`)!, /original/);
});

test('la caché de capítulos no lleva prefijo: es del aparato', () => {
  saveChapters('m1', [{ id: 'm1-ch-1', chapterNumber: '1' } as never]);
  assert.ok(localStorage.getItem('kindle_manga_chapters_v2'));
});

test('borrar los datos de un perfil no toca los de otro ni la caché del aparato', () => {
  const a = createProfile('Ana', 'clave');
  saveLibrary([{ id: 'lib-a' } as never]);
  saveBookmarks([{ mangaId: 'm1', chapterId: 'cap-a' } as never]);
  saveReaderSettings({ ...DEFAULT_READER_SETTINGS, brightness: 50 });
  saveSystemSettings({ ...DEFAULT_SYSTEM_SETTINGS, battery: 10 });

  const b = createProfile('Beto', 'clave2');
  saveLibrary([{ id: 'lib-b' } as never]);
  saveBookmarks([{ mangaId: 'm2', chapterId: 'cap-b' } as never]);
  saveReaderSettings({ ...DEFAULT_READER_SETTINGS, brightness: 80 });
  saveSystemSettings({ ...DEFAULT_SYSTEM_SETTINGS, battery: 20 });

  saveChapters('m1', [{ id: 'm1-ch-1', chapterNumber: '1' } as never]);

  borrarDatosDePerfil(a.id);

  assert.equal(localStorage.getItem(`kindle_manga_library_v2:${a.id}`), null);
  assert.equal(localStorage.getItem(`kindle_manga_bookmarks_v1:${a.id}`), null);
  assert.equal(localStorage.getItem(`kindle_manga_reader_settings_v1:${a.id}`), null);
  assert.equal(localStorage.getItem(`kindle_manga_sys_settings_v1:${a.id}`), null);

  assert.ok(localStorage.getItem(`kindle_manga_library_v2:${b.id}`));
  assert.ok(localStorage.getItem(`kindle_manga_bookmarks_v1:${b.id}`));
  assert.ok(localStorage.getItem(`kindle_manga_reader_settings_v1:${b.id}`));
  assert.ok(localStorage.getItem(`kindle_manga_sys_settings_v1:${b.id}`));
  assert.ok(localStorage.getItem('kindle_manga_chapters_v2'));
});

// -----------------------------------------------------------------------
// Ronda de arreglos 1 — R13: una copia fallida no puede darse por adoptada
//
// El hallazgo crítico de la revisión: el bucle de `adoptarDatosSinPrefijo`
// tragaba cualquier fallo al copiar una clave, y la bandera se marcaba sin
// mirar si algo había fallado. Con una sola clave que no se deja copiar
// (cuota llena, por ejemplo), la bandera igual quedaba puesta, y una
// llamada posterior con OTRO perfil —un caso completamente normal— veía
// `yaAdoptado = true`, no intentaba copiar nada y borraba la clave huérfana
// de todas formas: la biblioteca real de la persona desaparecía sin quedar
// en ningún sitio. Estas tres pruebas reproducen justo eso, con
// `storageQueFallaAlEscribir`: el mismo patrón de
// `storageQueFallaSoloAlAbrirSesion`, parametrizado porque aquí la clave que
// falla lleva un id de perfil que no se conoce hasta crear el perfil.
// -----------------------------------------------------------------------

test('si falla la copia de una clave, la adopción no se marca como completa', () => {
  const p = createProfile('Andrés', 'clave'); // con la storage sana de beforeEach
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${p.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  const completo = adoptarDatosSinPrefijo(p.id);

  assert.equal(completo, false, 'la adopción no queda completa');
  // R14: la bandera deja de ser un simple sí/no — ahora registra DE QUIÉN es
  // el intento, incluso cuando ese intento quedó a medias. Que exista no
  // significa que esté «hecha»; lo que importa es su campo `completo`.
  const flagCrudo = localStorage.getItem('kindle_adopted_v1');
  assert.ok(flagCrudo, 'R14: el intento sí queda registrado, para saber a quién repartir el reintento');
  assert.match(flagCrudo!, /"completo":false/);
  assert.match(flagCrudo!, new RegExp(`"ownerId":"${p.id}"`));
  // Y el dato real no se perdió: sigue donde estaba, listo para reintentarse.
  assert.match(localStorage.getItem('kindle_manga_library_v2')!, /mío/);
});

test('reintentada la adopción con el almacenamiento ya sano, la clave se copia y no se pierde nada', () => {
  const p = createProfile('Andrés', 'clave');
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${p.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  assert.equal(adoptarDatosSinPrefijo(p.id), false); // falla copiando la biblioteca; queda a medias

  storage.activo = false; // la cuota se libera, como en un arranque posterior
  assert.equal(adoptarDatosSinPrefijo(p.id), true); // se reintenta sin que nadie haya tenido que pedirlo

  assert.match(localStorage.getItem(`kindle_manga_library_v2:${p.id}`)!, /mío/);
  assert.equal(localStorage.getItem('kindle_manga_library_v2'), null);
  const flagCrudo = localStorage.getItem('kindle_adopted_v1');
  assert.match(flagCrudo!, /"completo":true/);
  assert.match(flagCrudo!, new RegExp(`"ownerId":"${p.id}"`));
});

test('el escenario del revisor: falla con el perfil A, se crea el perfil B, y el dato del usuario sigue existiendo', () => {
  const a = createProfile('Ana', 'clave');
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${a.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  adoptarDatosSinPrefijo(a.id); // falla copiando para Ana; con el arreglo, la bandera no queda puesta

  const b = createProfile('Beto', 'clave2'); // un segundo perfil: el caso completamente normal
  adoptarDatosSinPrefijo(b.id);

  // No importa a quién termine perteneciendo: lo que no puede pasar es que
  // desaparezca sin estar en ningún sitio.
  const siguioSinPrefijo = localStorage.getItem('kindle_manga_library_v2');
  const seAdoptoConB = localStorage.getItem(`kindle_manga_library_v2:${b.id}`);
  assert.ok(
    (siguioSinPrefijo && /mío/.test(siguioSinPrefijo)) || (seAdoptoConB && /mío/.test(seAdoptoConB)),
    'el dato real del usuario tiene que seguir existiendo en algún lado'
  );
});

// -----------------------------------------------------------------------
// Ronda de arreglos 1 — R14: el reintento es de su dueño, no de quien lo dispara
//
// El hallazgo de la revisión sobre R13: la prueba de arriba («el escenario
// del revisor») aceptaba como buena una adopción que terminara en el perfil
// B, y eso es justo el agujero — el código viejo copiaba al que estuviera
// llamando en ese momento, así que un reintento disparado por crear un
// perfil DISTINTO al dueño original le entregaba los datos huérfanos a quien
// no le correspondían, en silencio. R14 hace que la bandera registre quién
// es el dueño de la adopción, y que el reintento sea siempre para ese dueño,
// nunca para quien dispare la llamada.
// -----------------------------------------------------------------------

test('R14: el reintento disparado por crear un perfil distinto reparte los datos al dueño registrado, no al nuevo perfil', () => {
  const a = createProfile('Ana', 'clave');
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${a.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  const completoA = adoptarDatosSinPrefijo(a.id); // falla copiando para Ana; Ana queda como dueña
  assert.equal(completoA, false);

  const b = createProfile('Beto', 'clave2'); // un perfil distinto: el caso que describe el hallazgo
  storage.activo = false; // la cuota se libera

  const completoReintento = adoptarDatosSinPrefijo(b.id); // lo dispara Beto, pero el dato no es suyo
  assert.equal(completoReintento, true);

  assert.match(
    localStorage.getItem(`kindle_manga_library_v2:${a.id}`)!,
    /mío/,
    'el dato huérfano es de Ana, que ya estaba registrada como dueña del intento'
  );
  assert.equal(
    localStorage.getItem(`kindle_manga_library_v2:${b.id}`),
    null,
    'Beto solo disparó el reintento: el dato no es suyo y no debe acabar en su clave'
  );
  assert.equal(localStorage.getItem('kindle_manga_library_v2'), null);
});

test('R14: una adopción ya completa queda a nombre de su dueño, y crear otro perfil no le mueve nada', () => {
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'original' }]));
  const a = createProfile('Ana', 'clave');
  assert.equal(adoptarDatosSinPrefijo(a.id), true);

  const flagCrudo = localStorage.getItem('kindle_adopted_v1');
  assert.match(flagCrudo!, new RegExp(`"ownerId":"${a.id}"`));
  assert.match(flagCrudo!, /"completo":true/);

  const b = createProfile('Beto', 'clave2');
  assert.equal(adoptarDatosSinPrefijo(b.id), true);

  assert.equal(localStorage.getItem(`kindle_manga_library_v2:${b.id}`), null);
  assert.match(localStorage.getItem(`kindle_manga_library_v2:${a.id}`)!, /original/);
});

test('R14: adoptarDatosSinPrefijo devuelve si la adopción quedó completa', () => {
  const p = createProfile('Andrés', 'clave');
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${p.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  assert.equal(adoptarDatosSinPrefijo(p.id), false, 'la copia de la biblioteca falló: queda incompleta');

  storage.activo = false;
  assert.equal(adoptarDatosSinPrefijo(p.id), true, 'con el almacenamiento sano, el reintento la completa');
});

// -----------------------------------------------------------------------
// Ronda de arreglos 2 — la migración del flag legado reabría el hallazgo de R14
//
// Antes de R14, `kindle_adopted_v1` era el string plano `'1'`, sin dueño.
// `JSON.parse('1')` no lanza —da el número `1`, no un objeto—, así que sin
// un caso explícito para ese valor, `leerEstadoAdopcion` lo leía como «nunca
// hay un intento previo» en vez de «adopción ya completa». El efecto: una
// clave que reaparece (una pestaña con código viejo, una copia de seguridad
// restaurada a medias) dejaba de descartarse —que es lo que el código
// anterior a R14 ya garantizaba— y se adoptaba en silencio a quien estuviera
// creando un perfil en ese momento. Es el mismo patrón que R14 existe para
// impedir, reabierto por el lado de la migración: el navegador real del
// usuario sí ha corrido versiones anteriores de este código, así que el
// flag `'1'` existe de verdad ahí fuera.
// -----------------------------------------------------------------------

test('R14: el flag legado "1" se trata como adopción completa, y lo que reaparezca no se adopta a un perfil nuevo', () => {
  localStorage.setItem('kindle_adopted_v1', '1'); // formato previo a R14, sin dueño
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'huerfano-tras-adopcion-completa' }]));

  const beto = createProfile('Beto', 'clave2'); // no debe recibir nada de esto

  assert.equal(adoptarDatosSinPrefijo(beto.id), true);
  assert.equal(
    localStorage.getItem(`kindle_manga_library_v2:${beto.id}`),
    null,
    'un perfil nuevo no debe adoptar lo que reaparece tras una adopción ya completa, ni con el flag legado'
  );
  assert.equal(
    localStorage.getItem('kindle_manga_library_v2'),
    null,
    'lo huérfano se descarta de todas formas, no se queda ocupando cuota'
  );
});

// -----------------------------------------------------------------------
// Revisión final — CRÍTICO 1: crear un perfil desde el panel no debe robar
// la sesión de quien administra.
//
// `createProfile` abría sesión SIEMPRE con el perfil recién creado.
// `AdminView.tsx` lo llama para dar de alta a otra persona sin soltar su
// propia sesión, y no restauraba nada después: el efecto de persistencia de
// `App.tsx` escribía entonces la biblioteca, los marcadores y el progreso del
// administrador DENTRO del perfil que acababa de crear. El arreglo: un
// parámetro explícito que decide si esta llamada abre sesión o no, con
// `true` por defecto —lo que necesita `EntrarView`, que es quien de verdad
// quiere entrar con el perfil que acaba de crear.
// -----------------------------------------------------------------------

test('CRÍTICO 1: crear un perfil con { abrirSesion: false } no cambia la sesión abierta', () => {
  const admin = createProfile('Admin', 'clave');
  login('Admin', 'clave');
  assert.equal(currentProfile()?.id, admin.id);

  const nuevo = createProfile('Lector', 'clave2', 'lector', { abrirSesion: false });

  assert.equal(
    currentProfile()?.id,
    admin.id,
    'la sesión de quien administra no debe cambiar al crear un perfil para otra persona'
  );
  assert.ok(
    listProfiles().some((p) => p.id === nuevo.id),
    'el perfil nuevo se crea y se guarda igual, solo que sin abrir sesión con él'
  );
});

test('CRÍTICO 1: sin la opción, createProfile sigue abriendo sesión como siempre (EntrarView depende de esto)', () => {
  const p = createProfile('Andrés', 'clave');
  assert.equal(currentProfile()?.id, p.id);
});

// -----------------------------------------------------------------------
// Revisión final — CRÍTICO 2: la pantalla de entrada prometía un reintento
// automático de la adopción que ningún código disparaba. `adoptarDatosSin
// Prefijo` tenía un único llamador (`EntrarView.handleCrear`): si fallaba, el
// único reintento posible era crear OTRO perfil, que en un aparato de un
// solo perfil (el estreno normal) no pasa nunca. `reintentarAdopcionPendiente`
// es el reintento que faltaba, pensado para dispararse en todo arranque con
// sesión ya abierta (ver main.tsx) — SIN que nadie cree un perfil nuevo.
// -----------------------------------------------------------------------

test('CRÍTICO 2: un arranque normal, sin crear perfil, completa la adopción que quedó a medias', () => {
  const a = createProfile('Ana', 'clave');
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${a.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  // La adopción falla al crear el perfil, igual que mediría EntrarView.handleCrear.
  assert.equal(adoptarDatosSinPrefijo(a.id), false, 'queda a medias: la bandera se registra con completo:false');

  storage.activo = false; // el almacenamiento vuelve a estar sano, como en un arranque posterior

  // El escenario del hallazgo: NINGÚN perfil nuevo se crea. Antes de este
  // arreglo no existía ningún llamador que disparara un reintento aquí.
  reintentarAdopcionPendiente();

  assert.match(
    localStorage.getItem(`kindle_manga_library_v2:${a.id}`)!,
    /mío/,
    'un arranque normal, sin crear perfil, completa la adopción al dueño registrado'
  );
  assert.equal(localStorage.getItem('kindle_manga_library_v2'), null);
  assert.match(localStorage.getItem('kindle_adopted_v1')!, /"completo":true/);
});

test('CRÍTICO 2: sin ningún intento previo registrado, reintentarAdopcionPendiente no hace nada', () => {
  // No hay bandera `kindle_adopted_v1` en absoluto: nunca se llamó a
  // adoptarDatosSinPrefijo (p. ej. un perfil que entra por primera vez en un
  // aparato que ya tenía TODOS sus datos adoptados de otra forma, o uno que
  // nunca tuvo datos sin prefijo). No debe crear la bandera ni tocar nada.
  reintentarAdopcionPendiente();
  assert.equal(localStorage.getItem('kindle_adopted_v1'), null);
});

test('CRÍTICO 2: una adopción ya completa es un no-op seguro, no se reintenta', () => {
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'original' }]));
  const a = createProfile('Ana', 'clave');
  assert.equal(adoptarDatosSinPrefijo(a.id), true);

  const flagAntes = localStorage.getItem('kindle_adopted_v1');

  reintentarAdopcionPendiente(); // ya está completa: no hay nada que reintentar

  assert.equal(localStorage.getItem('kindle_adopted_v1'), flagAntes, 'la bandera no cambia');
  assert.match(localStorage.getItem(`kindle_manga_library_v2:${a.id}`)!, /original/);
});

test('CRÍTICO 2 / R14: el reintento del arranque reparte al dueño registrado, nunca a quien tenga la sesión abierta ahora', () => {
  const a = createProfile('Ana', 'clave');
  const storage = storageQueFallaAlEscribir(`kindle_manga_library_v2:${a.id}`);
  (globalThis as { localStorage: Storage }).localStorage = storage;
  localStorage.setItem('kindle_manga_library_v2', JSON.stringify([{ id: 'mío' }]));

  adoptarDatosSinPrefijo(a.id); // falla copiando para Ana; Ana queda registrada como dueña del intento

  // Entre medias cambia quién tiene la sesión abierta en este aparato —el
  // propio escenario que R14 exige que no importe para el reintento.
  const b = createProfile('Beto', 'clave2');
  login('Beto', 'clave2');
  storage.activo = false; // la cuota se libera

  reintentarAdopcionPendiente(); // dispara el arranque con Beto en sesión, no con Ana

  assert.match(
    localStorage.getItem(`kindle_manga_library_v2:${a.id}`)!,
    /mío/,
    'el dato huérfano es de Ana, la dueña registrada del intento'
  );
  assert.equal(
    localStorage.getItem(`kindle_manga_library_v2:${b.id}`),
    null,
    'Beto solo tiene la sesión abierta cuando se dispara el reintento: el dato no es suyo'
  );
});

// -----------------------------------------------------------------------
// Revisión final — menor 9: un nombre o clave en blanco no es un perfil
// válido. `esPerfilValido` solo miraba el TIPO (`string`), no el contenido:
// un elemento con `name: "   "` pasaba el saneo, se listaba con inicial "?"
// y dejaba entrar con nombre y clave vacíos.
// -----------------------------------------------------------------------

test('MENOR 9: un nombre o una clave en blanco no cuentan como perfil válido', () => {
  const admin = { id: 'u_1', name: 'Jefa', password: 'clave', role: 'admin', createdAt: 1 };
  const nombreEnBlanco = { id: 'u_2', name: '   ', password: 'clave', role: 'lector', createdAt: 2 };
  const claveEnBlanco = { id: 'u_3', name: 'Alguien', password: '', role: 'lector', createdAt: 3 };
  localStorage.setItem('kindle_profiles_v1', JSON.stringify([admin, nombreEnBlanco, claveEnBlanco]));

  assert.deepEqual(listProfiles().map((p) => p.id), ['u_1']);
});

// -----------------------------------------------------------------------
// Revisión final — menor 10: un elemento inválido del JSON no debe
// desaparecer para siempre en la siguiente escritura. El saneo filtra para
// USAR la lista, pero `guardarLista()` solo debía volver a escribir lo que
// ya sobrevivió al saneo: eso borraba el elemento inválido (y sus cuatro
// claves personales, que quedaban huérfanas) en cuanto cualquier operación
// normal —crear, renombrar, borrar— disparara la siguiente escritura.
// -----------------------------------------------------------------------

test('MENOR 10: un elemento inválido del JSON sobrevive a la siguiente escritura, listo para rescatarse a mano', () => {
  const admin = { id: 'u_1', name: 'Jefa', password: 'clave', role: 'admin', createdAt: 1 };
  const incompleto = { id: 'u_2', password: 'clave', role: 'lector', createdAt: 2 }; // sin `name`: inválido
  localStorage.setItem('kindle_profiles_v1', JSON.stringify([admin, incompleto]));

  createProfile('Invitado', 'clave'); // cualquier operación normal dispara guardarLista() de nuevo

  const crudo = JSON.parse(localStorage.getItem('kindle_profiles_v1')!);
  assert.ok(
    crudo.some((p: { id?: string }) => p.id === 'u_2'),
    'el elemento inválido original debía seguir en el JSON tras la escritura, no desaparecer'
  );
});

// -----------------------------------------------------------------------
// Revisión final — IMPORTANTE 6: `almacenamientoDisponible` es la sonda que
// usa `EntrarView` para distinguir «clave incorrecta» de «este navegador no
// deja guardar nada». Tiene que escribir de verdad (no bastar con que
// `localStorage` exista): en ventana privada `getItem` puede funcionar
// mientras `setItem` lanza.
// -----------------------------------------------------------------------

test('IMPORTANTE 6: con el almacenamiento sano, almacenamientoDisponible da true y no deja rastro', () => {
  assert.equal(almacenamientoDisponible(), true);
  assert.equal(localStorage.getItem('__kindle_sondeo_almacenamiento__'), null, 'la sonda se limpia sola');
});

test('IMPORTANTE 6: con el almacenamiento bloqueado (lanza en getItem y en setItem), da false', () => {
  (globalThis as { localStorage: Storage }).localStorage = storageQueLanza();
  assert.equal(almacenamientoDisponible(), false);
});

test('IMPORTANTE 6: con la cuota llena (lee bien, pero setItem lanza), también da false', () => {
  // Un almacenamiento con la cuota llena no es "bloqueado" en el sentido de
  // modo privado, pero el efecto para quien entra es el mismo: no se puede
  // guardar nada. La sonda escribe de verdad, así que lo detecta igual.
  (globalThis as { localStorage: Storage }).localStorage = storageConCuotaLlena();
  assert.equal(almacenamientoDisponible(), false);
});

