import type { DownloadedChapterMeta } from './offlineStore';
import { esHuerfano } from './duenos';

// ---------------------------------------------------------------------------
// Cuánto espacio es de verdad de un perfil.
//
// Los bytes de un capítulo descargado son del aparato y se comparten entre
// perfiles (ver `duenos.ts`): dos perfiles con el mismo capítulo no pagan
// 6,41 MB cada uno. Eso significa que "cuánto ocupa este perfil" no es una
// sola cifra, son dos:
//
//   - EXCLUSIVO: capítulos con un único dueño, este perfil. Es lo que de
//     verdad se libera en el aparato si se borra el perfil.
//   - COMPARTIDO: capítulos que este perfil también tiene, pero que
//     conservan sus páginas porque los sigue teniendo otro dueño.
//
// Repartir los bytes de un capítulo entre sus dueños (dividir entre N) daría
// una cifra que no corresponde a nada que el usuario pueda borrar; contar el
// capítulo entero a cada dueño haría que la suma de todos los perfiles diera
// más que lo que el aparato realmente ocupa. Ninguna de las dos sirve para
// "¿cuánto libero si borro esto?", que es la pregunta que hace el panel de
// administración.
//
// Puro a propósito, igual que `duenos.ts`: no toca IndexedDB, así que carga
// y se prueba bajo `node --test`, que no la tiene. `offlineStore.ts` es
// quien trae la lista de metadatos (con `listDownloadedChapters()` sin
// perfil); aquí solo se decide qué hacer con ella.
// ---------------------------------------------------------------------------

export interface DesgloseEspacio {
  exclusivoBytes: number;
  compartidoBytes: number;
}

/**
 * Reparte lo descargado por `perfilId` en exclusivo y compartido.
 *
 * Un capítulo sin `owners` (registro de antes de que existieran los
 * perfiles, o un `owners` corrupto) no es de nadie todavía: no cuenta en
 * ninguna de las dos columnas, igual que `esDe` en `duenos.ts` lo trata como
 * lista vacía en vez de reventar.
 */
export function desglosarEspacioPorPerfil(
  metas: readonly DownloadedChapterMeta[],
  perfilId: string
): DesgloseEspacio {
  let exclusivoBytes = 0;
  let compartidoBytes = 0;

  for (const meta of metas) {
    const owners = meta.owners ?? [];
    if (!owners.includes(perfilId)) continue;

    if (owners.length === 1) {
      exclusivoBytes += meta.bytes;
    } else {
      compartidoBytes += meta.bytes;
    }
  }

  return { exclusivoBytes, compartidoBytes };
}

/**
 * Lo que no aparece en ninguna columna de ningún perfil, pero sí ocupa
 * espacio en el aparato: capítulos sin ningún dueño vivo (ver `esHuerfano`
 * en `duenos.ts`). Sin esto, el panel de administración enseña ceros en
 * todos los perfiles y un total de cientos de MB, sin más salida que
 * «Vaciar todas las descargas» (residuo 2).
 */
export function bytesSinDueno(
  metas: readonly DownloadedChapterMeta[],
  perfilesVivos: ReadonlySet<string>
): number {
  let bytes = 0;
  for (const meta of metas) {
    if (esHuerfano(meta, perfilesVivos)) bytes += meta.bytes;
  }
  return bytes;
}
