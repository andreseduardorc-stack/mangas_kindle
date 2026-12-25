import type { DownloadedChapterMeta } from './offlineStore';

// ---------------------------------------------------------------------------
// Quién tiene cada capítulo
//
// Los bytes de un capítulo son del aparato, y se comparten: no tiene sentido
// que dos perfiles con el mismo capítulo paguen 6,41 MB cada uno. Lo que SÍ
// es de cada perfil es la decisión de tenerlo descargado, y eso es `owners`:
// la lista de perfiles que lo pidieron. Soltar un capítulo te quita a ti de
// esa lista; las páginas solo se borran cuando no queda nadie en ella.
//
// Puro a propósito, igual que `urlImagen.ts` y `rutas.ts`: no toca
// IndexedDB ni nada del navegador, así que carga y se prueba bajo
// `node --test`, que no tiene IndexedDB. `offlineStore.ts` es el único que
// abre transacciones; aquí solo se decide qué escribir.
//
// La migración de IndexedDB a v2 (ver `offlineStore.ts`) no asigna dueños:
// en `onupgradeneeded` no hay forma de saber quién es nadie. Un registro con
// `owners` ausente es «todavía sin dueño», no un dato corrupto, así que las
// tres funciones de aquí lo tratan como lista vacía en vez de reventar.
// ---------------------------------------------------------------------------

function propietarios(meta: DownloadedChapterMeta): string[] {
  return meta.owners ?? [];
}

/** Añade `perfil` a la lista de dueños. Añadir dos veces no duplica. */
export function conDueno(meta: DownloadedChapterMeta, perfil: string): DownloadedChapterMeta {
  const actuales = propietarios(meta);
  if (actuales.includes(perfil)) return { ...meta, owners: actuales };
  return { ...meta, owners: [...actuales, perfil] };
}

/**
 * Quita a `perfil` de la lista de dueños.
 *
 * `borrarPaginas` dice si, tras soltarlo, no queda nadie: solo entonces las
 * páginas dejan de servir a alguien y se pueden borrar de verdad. Que lo
 * suelte quien no lo tenía no cambia nada —ni la lista, ni, por supuesto,
 * las páginas de los demás.
 */
export function sinDueno(
  meta: DownloadedChapterMeta,
  perfil: string
): { meta: DownloadedChapterMeta; borrarPaginas: boolean } {
  const restantes = propietarios(meta).filter((p) => p !== perfil);
  return { meta: { ...meta, owners: restantes }, borrarPaginas: restantes.length === 0 };
}

/** ¿Este capítulo es de `perfil`? Sin `owners`, de nadie. */
export function esDe(meta: DownloadedChapterMeta, perfil: string): boolean {
  return propietarios(meta).includes(perfil);
}

/**
 * ¿Este capítulo no tiene NINGÚN dueño vivo? Dos formas de llegar a lo
 * mismo: `owners` vacío o ausente (una adopción que falló, una base
 * importada), o una lista de `owners` que ya no corresponde a ningún perfil
 * de `perfilesVivos` —se borraron, y borrar un perfil no pasa por
 * `sinDueno`, así que su id se queda en la lista de dueños de lo que tenía
 * descargado—. En los dos casos esos bytes no son de nadie que el panel de
 * administración pueda enseñar en una columna de perfil, aunque sigan
 * sumando en el total del aparato (residuo 2).
 *
 * Que la lista tenga ALGÚN dueño vivo basta para que NO sea huérfano: un
 * capítulo con un dueño vivo y uno borrado sigue siendo del vivo, aunque la
 * lista arrastre un id que ya no existe.
 */
export function esHuerfano(meta: DownloadedChapterMeta, perfilesVivos: ReadonlySet<string>): boolean {
  return !propietarios(meta).some((p) => perfilesVivos.has(p));
}
