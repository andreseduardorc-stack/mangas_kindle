// ---------------------------------------------------------------------------
// Qué botón enseña cada capítulo, y cuáles hace falta bajar de verdad
//
// Tres estados, no dos: sin bytes en el aparato («no»), bytes de otro
// perfil («ajeno»), o bytes míos («si»). El estado del medio es el que da
// sentido a todo: si una lista de "lo que falta por bajar" lo trata igual
// que "no", el botón de descarga masiva vuelve a pedir por red 6,41 MB que
// ya están en el disco.
//
// Puro a propósito, igual que `duenos.ts`, `urlImagen.ts` y `rutas.ts`: no
// toca IndexedDB ni React, así que se prueba bajo `node --test`.
// ---------------------------------------------------------------------------

/** Los dos estados que se calculan a partir de lo que hay en el aparato. */
export type EstadoDisponibilidad = 'si' | 'ajeno';

/**
 * El estado de cada capítulo de una serie, a partir de dos conjuntos de
 * IDs: los que son míos (`listDownloadedChapters(perfil)`, ya filtrados por
 * dueño) y los que están en el aparato pero son de otro perfil
 * (`chapterExists`, que a propósito no filtra por dueño). Un capítulo mío
 * manda sobre «ajeno» si por lo que sea aparece en los dos conjuntos.
 *
 * Un capítulo que no está en ninguno de los dos conjuntos simplemente no
 * aparece en el resultado: lo que no se conoce no se marca.
 */
export function estadosPorCapitulo(
  idsCapitulos: readonly string[],
  propios: ReadonlySet<string>,
  ajenos: ReadonlySet<string>
): Record<string, EstadoDisponibilidad> {
  const estados: Record<string, EstadoDisponibilidad> = {};
  for (const id of idsCapitulos) {
    if (propios.has(id)) estados[id] = 'si';
    else if (ajenos.has(id)) estados[id] = 'ajeno';
  }
  return estados;
}

/**
 * Los próximos `limite` capítulos que hace falta bajar DE VERDAD, a partir
 * de `desdeIndice`. Un capítulo «ajeno» ya tiene sus bytes en el aparato —de
 * otro perfil—, así que no entra aquí: volver a bajarlo gastaría red por
 * algo que ya está en el disco. Lo mismo que uno «si» (ya es mío).
 *
 * Y lo mismo que uno «desconocido»: mientras no se sepa si es «si» o
 * «ajeno», encolarlo es la misma apuesta que el botón individual ya se
 * niega a dejar hacer (ver `MangaDetailModal`, MENOR 13) — mejor no bajarlo
 * todavía que arriesgarse a pedir por red algo que, en cuanto termine de
 * comprobarse, puede resultar que ya estaba en el disco.
 */
export function pendientesDeDescargaReal<T extends { id: string }>(
  capitulos: readonly T[],
  estadoDe: (id: string) => string | undefined,
  desdeIndice: number,
  limite: number
): T[] {
  return capitulos
    .slice(Math.max(0, desdeIndice))
    .filter((c) => {
      const estado = estadoDe(c.id);
      return estado !== 'si' && estado !== 'ajeno' && estado !== 'desconocido';
    })
    .slice(0, limite);
}

/**
 * El estado que le queda a un capítulo justo después de soltarlo (quitarlo
 * de mis descargas). `offlineStore.deleteChapter` solo borra páginas DE
 * VERDAD cuando, tras quitarme de `owners`, no queda ningún otro dueño
 * (`sinDueno` en duenos.ts): si otro perfil todavía lo tiene, los bytes
 * siguen en el aparato y el capítulo no es «no descargado» —es «ajeno»—,
 * aunque ya no sea mío.
 *
 * Confundir los dos es el mismo error que esta tarea existe para evitar,
 * solo que en el camino de soltar en vez del de añadir: mostrar «Descargar»
 * sobre un capítulo que ya está en el disco deja que un «Descargar»
 * posterior vuelva a pedir por red lo que nunca se fue.
 *
 * `siguenBytes` es el resultado de consultar `chapterExists(chapterId)`
 * —barato, sin red— justo después de soltar.
 */
export function estadoTrasSoltar(siguenBytes: boolean): 'no' | 'ajeno' {
  return siguenBytes ? 'ajeno' : 'no';
}
