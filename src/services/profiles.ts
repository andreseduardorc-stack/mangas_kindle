// ---------------------------------------------------------------------------
// Perfiles locales: varias personas comparten el mismo navegador y cada una
// quiere su biblioteca, sus marcadores y su progreso (eso lo resuelve la
// tarea siguiente, a partir de `currentProfile()`). Este módulo solo separa
// quién es quién.
//
// Importante y deliberado: esto NO protege nada y no debe aparentar que lo
// hace. Las claves se guardan en claro en `localStorage`; cualquiera que abra
// las herramientas del navegador las lee, o se asciende a administrador
// editando una clave a mano. Por eso no hay hash, ni cifrado, ni intentos
// máximos: añadir cualquiera de eso sería teatro de seguridad sobre un sitio
// estático sin servidor, y daría una falsa sensación de que algo está
// protegido cuando no lo está.
//
// Puro a propósito, igual que `urlImagen.ts` y `rutas.ts`: no importa nada
// del proyecto ni toca `localStorage` en el cuerpo del módulo, así que carga
// bajo `node --test` sin DOM. Toda la lectura y escritura vive dentro de
// funciones, y envuelta en try/catch: en ventana privada, o con `file://`
// restringido, `localStorage` puede lanzar al primer toque.
// ---------------------------------------------------------------------------

export interface Profile {
  id: string;
  name: string;
  password: string;
  role: 'admin' | 'lector';
  createdAt: number;
}

export interface Session {
  userId: string;
  startedAt: number;
}

const PROFILES_KEY = 'kindle_profiles_v1';
const SESSION_KEY = 'kindle_session_v1';

const NOMBRE_MIN = 2;
const CLAVE_MIN = 4;

// ---------------------------------------------------------------------------
// El único punto de contacto con `localStorage`.
// ---------------------------------------------------------------------------

/** Lee una clave cruda. Si `localStorage` lanza (o no existe), no hay dato. */
function leerCrudo(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

/**
 * ¿Deja este navegador guardar perfiles? En ventana privada, o con
 * cualquier política que bloquee datos de sitio, `localStorage.getItem`
 * puede incluso funcionar mientras `setItem` lanza — por eso la
 * comprobación escribe de verdad (y limpia lo que escribió), en vez de
 * solo mirar si el objeto existe.
 *
 * IMPORTANTE 6 — `EntrarView` la usa para distinguir «la clave no es
 * correcta» (`login()` da `null` con el almacenamiento sano) de «este
 * navegador no deja guardar nada» (un error real, que un reintento no
 * arregla). Antes de ese arreglo, los dos casos se confundían bajo el mismo
 * «vuelve a intentarlo».
 */
export function almacenamientoDisponible(): boolean {
  const clave = '__kindle_sondeo_almacenamiento__';
  try {
    localStorage.setItem(clave, '1');
    localStorage.removeItem(clave);
    return true;
  } catch {
    return false;
  }
}

/**
 * Guarda la lista de perfiles. Devuelve si salió bien: quien llama decide qué
 * hacer con un fallo (típicamente, no seguir adelante). No se swallowea el
 * motivo con un `console.warn` como en `olympusService.ts` porque aquí, a
 * diferencia de una caché, perder la escritura sí cambia lo que la función
 * que llama puede prometer (que el perfil quedó creado, por ejemplo).
 */
function guardarLista(perfiles: Profile[]): boolean {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(perfiles));
    return true;
  } catch {
    return false;
  }
}

const ROLES_VALIDOS = new Set<Profile['role']>(['admin', 'lector']);

/**
 * Los datos leídos son sospechosos: el propio módulo admite que alguien va a
 * editar `kindle_profiles_v1` a mano («se asciende a administrador editando
 * una clave»), y esa edición puede dejar un elemento sintácticamente válido
 * pero incompleto —sin `name`, sin `password`, con un `role` inventado—. Si
 * eso llegara tal cual a `existeNombre` o a la comparación de `login`,
 * `undefined.toLowerCase()` tiraría el módulo abajo con un `TypeError` sin
 * capturar. Se descarta el elemento entero en vez de intentar repararlo a
 * medias: no hay forma razonable de adivinar el nombre o la clave que
 * faltan, así que una reparación parcial sería peor que no tener el perfil.
 */
function esPerfilValido(crudo: unknown): crudo is Profile {
  if (!crudo || typeof crudo !== 'object') return false;
  const p = crudo as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    p.id.length > 0 &&
    typeof p.name === 'string' &&
    // Antes solo se miraba el TIPO: un `name` o `password` en blanco
    // ("", "   ") es una cadena válida de sobra para `typeof`, así que
    // colaba como perfil usable, se listaba con inicial "?" y dejaba entrar
    // con nombre y clave vacíos. `trim().length > 0` es lo mínimo que hace
    // falta para que "en blanco" cuente como lo que es: inválido.
    p.name.trim().length > 0 &&
    typeof p.password === 'string' &&
    p.password.trim().length > 0 &&
    typeof p.role === 'string' &&
    ROLES_VALIDOS.has(p.role as Profile['role'])
  );
}

/**
 * Separa lo que el saneo reconoce de lo que no, sin perder lo segundo: hace
 * falta para `guardarListaValidaPreservandoInvalidos`, más abajo, que vuelve
 * a escribir también lo inválido tal cual llegó.
 */
function leerListaCompleta(): { validos: Profile[]; crudosInvalidos: unknown[] } {
  const crudo = leerCrudo(PROFILES_KEY);
  if (!crudo) return { validos: [], crudosInvalidos: [] };

  try {
    const parseado = JSON.parse(crudo);
    if (!Array.isArray(parseado)) return { validos: [], crudosInvalidos: [] };

    const validos: Profile[] = [];
    const crudosInvalidos: unknown[] = [];
    for (const item of parseado) {
      if (esPerfilValido(item)) {
        validos.push({
          ...item,
          // `createdAt` es solo informativo (ni siquiera se usa todavía fuera
          // de aquí): un valor que falte o esté corrupto no justifica
          // descartar un perfil por lo demás válido, así que se repone en vez
          // de tirarlo.
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        });
      } else {
        crudosInvalidos.push(item);
      }
    }
    return { validos, crudosInvalidos };
  } catch {
    return { validos: [], crudosInvalidos: [] };
  }
}

function leerLista(): Profile[] {
  return leerListaCompleta().validos;
}

/**
 * Guarda los perfiles válidos SIN perder lo que el saneo descartó.
 *
 * Antes, cada operación normal (crear, renombrar, cambiar clave, borrar)
 * leía con `leerLista()` —ya filtrada— y volvía a escribir solo esa lista: el
 * elemento inválido desaparecía del JSON para siempre en la primera escritura
 * que tocara `kindle_profiles_v1` después de que apareciera. Y el README
 * invita a editar ese archivo a mano, así que un error de tecleo bastaba para
 * borrar un perfil sin aviso ni forma de recuperarlo —y dejar huérfanas sus
 * cuatro claves personales (`:<id>`), inalcanzables porque ya nadie tiene ese
 * id a mano.
 *
 * Se relee `kindle_profiles_v1` aquí, en vez de arrastrar los inválidos como
 * parámetro desde quien llama: así ningún llamador puede olvidarse de
 * incluirlos, y siempre se preserva lo que haya EN ESTE MOMENTO, no una copia
 * vieja capturada antes de la operación en curso.
 */
function guardarListaValidaPreservandoInvalidos(perfiles: Profile[]): boolean {
  const { crudosInvalidos } = leerListaCompleta();
  return guardarLista([...perfiles, ...(crudosInvalidos as Profile[])]);
}

function guardarSesion(userId: string): boolean {
  try {
    const sesion: Session = { userId, startedAt: Date.now() };
    localStorage.setItem(SESSION_KEY, JSON.stringify(sesion));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Validaciones
// ---------------------------------------------------------------------------

function validarNombre(name: string): string {
  const limpio = name.trim();
  if (limpio.length < NOMBRE_MIN) {
    throw new Error(`El nombre debe tener al menos ${NOMBRE_MIN} caracteres.`);
  }
  return limpio;
}

function validarClave(password: string): void {
  if (password.length < CLAVE_MIN) {
    throw new Error(`La clave debe tener al menos ${CLAVE_MIN} caracteres.`);
  }
}

function existeNombre(perfiles: Profile[], name: string, excluirId?: string): boolean {
  const buscado = name.toLowerCase();
  return perfiles.some((p) => p.id !== excluirId && p.name.toLowerCase() === buscado);
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/** Todos los perfiles guardados. Lista vacía si no hay ninguno o si falla la lectura. */
export function listProfiles(): Profile[] {
  return leerLista();
}

/**
 * Da de alta un perfil. Es administrador quien lo crea sin que haya ningún
 * otro administrador ya —no importa qué `role` se pida—: eso cubre tanto al
 * primer perfil de todos como el caso en que `leerLista` acaba de descartar
 * al único administrador que había por venir corrupto (ver `esPerfilValido`
 * más arriba). Sin esta reparación automática, una edición a mano que
 * estropeara ese único admin cerraría el panel de administración para
 * siempre, sin ninguna forma de reabrirlo desde la propia web. De ahí en
 * adelante, el rol por defecto es lector.
 *
 * Primero se intenta guardar la lista ya con el perfil nuevo, y solo si eso
 * sale bien se abre sesión con él. Si la cuota está llena o el almacenamiento
 * está bloqueado, se lanza y no queda ni perfil creado ni sesión abierta: lo
 * contrario —decir que sí se creó y luego no poder recuperarlo al recargar—
 * es peor que avisar del fallo en el momento.
 *
 * Abrir sesión con el perfil recién creado es el comportamiento por
 * defecto —lo que necesita `EntrarView`, que es quien de verdad quiere
 * entrar con el perfil que acaba de crear—, pero no es universal: el panel
 * de administración (`AdminView.tsx`) crea perfiles PARA OTRAS PERSONAS, sin
 * soltar la sesión de quien administra. Antes de este parámetro, esa llamada
 * robaba la sesión igual: `AdminView` no restauraba nada después, y el
 * siguiente efecto de persistencia de `App.tsx` escribía la biblioteca, los
 * marcadores y el progreso de quien administra DENTRO del perfil que acababa
 * de crear. `{ abrirSesion: false }` dice explícitamente que este efecto
 * secundario no debe ocurrir, en vez de dejarlo implícito en "siempre pasa".
 */
export function createProfile(
  name: string,
  password: string,
  role?: 'admin' | 'lector',
  opciones?: { abrirSesion?: boolean }
): Profile {
  const limpio = validarNombre(name);
  validarClave(password);

  const perfiles = leerLista();
  if (existeNombre(perfiles, limpio)) {
    throw new Error(`Ya existe un perfil llamado «${limpio}».`);
  }

  const sinAdminTodavia = !perfiles.some((p) => p.role === 'admin');
  const perfil: Profile = {
    id: 'u_' + crypto.randomUUID(),
    name: limpio,
    password,
    role: sinAdminTodavia ? 'admin' : (role ?? 'lector'),
    createdAt: Date.now(),
  };

  if (!guardarListaValidaPreservandoInvalidos([...perfiles, perfil])) {
    throw new Error('No se pudo guardar el perfil: el almacenamiento falló o está lleno.');
  }

  // Si esto fallara justo aquí (cuota agotada entre una escritura y la
  // siguiente), el perfil ya quedó creado y guardado: no se deshace esa
  // creación por no poder abrir sesión, que es un paso aparte y de
  // conveniencia. `currentProfile()` seguirá dando `null` hasta que alguien
  // entre con `login()`, y eso ya es correcto sin hacer nada más aquí.
  if (opciones?.abrirSesion ?? true) guardarSesion(perfil.id);
  return perfil;
}

/**
 * Intenta entrar. No toca la sesión que hubiera a menos que el nombre (sin
 * mirar mayúsculas) y la clave coincidan exactamente: una clave mal tecleada
 * no puede echar a quien ya había entrado, aunque sea un intento de iniciar
 * sesión como otro perfil distinto en el mismo navegador.
 */
export function login(name: string, password: string): Profile | null {
  const buscado = name.trim().toLowerCase();
  const encontrado = leerLista().find((p) => p.name.toLowerCase() === buscado && p.password === password);
  if (!encontrado) return null;

  if (!guardarSesion(encontrado.id)) return null;
  return encontrado;
}

/** Cierra la sesión actual, si la había. No lanza nunca: si no se puede borrar, no hay más que hacer. */
export function logout(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Almacenamiento bloqueado: no hay sesión fiable de todas formas.
  }
}

/**
 * El perfil con la sesión abierta, o `null` si no hay ninguna, si apunta a un
 * perfil que ya no existe, o si `localStorage` falla al leer.
 *
 * `startedAt` es solo informativo: la sesión no caduca por tiempo. Alguien
 * leyendo en un avión sin red no puede quedarse fuera de sus descargas porque
 * pasaron muchas horas desde que entró.
 */
export function currentProfile(): Profile | null {
  const crudo = leerCrudo(SESSION_KEY);
  if (!crudo) return null;

  try {
    const sesion: Session = JSON.parse(crudo);
    return leerLista().find((p) => p.id === sesion.userId) ?? null;
  } catch {
    return null;
  }
}

/**
 * Cambia el nombre de un perfil, con las mismas reglas que al crearlo. Un id
 * que no existe lanza en vez de recorrer la lista sin tocar nada y guardarla
 * igual: lo contrario sería un éxito silencioso que esconde que quien llamó
 * se equivocó de id. Residuo 4: `setPassword` ya hacía lo mismo, pero
 * `deleteProfile` no —volvía en silencio con un id fantasma—, así que las
 * tres ahora lanzan igual ante el mismo error.
 */
export function renameProfile(id: string, name: string): void {
  const limpio = validarNombre(name);
  const perfiles = leerLista();

  if (!perfiles.some((p) => p.id === id)) {
    throw new Error('No existe un perfil con ese id.');
  }
  if (existeNombre(perfiles, limpio, id)) {
    throw new Error(`Ya existe un perfil llamado «${limpio}».`);
  }

  const actualizados = perfiles.map((p) => (p.id === id ? { ...p, name: limpio } : p));
  if (!guardarListaValidaPreservandoInvalidos(actualizados)) {
    throw new Error('No se pudo guardar el cambio de nombre.');
  }
}

/** Cambia la clave de un perfil. Un id que no existe lanza (ver `renameProfile`). */
export function setPassword(id: string, password: string): void {
  validarClave(password);
  const perfiles = leerLista();

  if (!perfiles.some((p) => p.id === id)) {
    throw new Error('No existe un perfil con ese id.');
  }

  const actualizados = perfiles.map((p) => (p.id === id ? { ...p, password } : p));
  if (!guardarListaValidaPreservandoInvalidos(actualizados)) {
    throw new Error('No se pudo guardar la clave nueva.');
  }
}

/**
 * Borra un perfil. Un id que no existe lanza (ver `renameProfile`): lo
 * contrario sería un éxito silencioso que esconde que quien llamó se
 * equivocó de id. El último administrador tampoco se puede borrar: sin eso,
 * un olvido o una prueba a medio hacer podría dejar la biblioteca entera sin
 * nadie que pueda entrar al panel de administración, sin ninguna forma de
 * arreglarlo desde la propia web.
 */
export function deleteProfile(id: string): void {
  const perfiles = leerLista();
  const objetivo = perfiles.find((p) => p.id === id);
  if (!objetivo) {
    throw new Error('No existe un perfil con ese id.');
  }

  if (objetivo.role === 'admin' && !perfiles.some((p) => p.role === 'admin' && p.id !== id)) {
    throw new Error('No se puede borrar al último administrador.');
  }

  // Se calcula antes de guardar: una vez que `id` sale de la lista,
  // `currentProfile()` ya no lo encuentra y esta comprobación daría siempre
  // falso, dejando `kindle_session_v1` apuntando a un perfil borrado hasta
  // el siguiente `login` en vez de cerrarse en el momento.
  const eraLaSesionActual = currentProfile()?.id === id;

  if (!guardarListaValidaPreservandoInvalidos(perfiles.filter((p) => p.id !== id))) {
    throw new Error('No se pudo guardar la lista tras borrar el perfil.');
  }

  if (eraLaSesionActual) logout();
}
