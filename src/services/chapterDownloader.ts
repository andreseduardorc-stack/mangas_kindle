import type { Manga, Chapter } from '../types';
import { offlineStore, type OfflineStore, type DownloadedChapterMeta } from './offlineStore';

// ---------------------------------------------------------------------------
// Bajar un capítulo entero, o no bajarlo
//
// LA REGLA DURA: si falta una sola página, el capítulo NO queda marcado como
// descargado. Una etiqueta que miente es peor que no tenerla, porque solo te
// enteras cuando ya no hay red para arreglarlo.
//
// `fetchImage` entra como parámetro en vez de importarse. Así este módulo no
// sabe nada del proxy ni de import.meta.env, y se puede probar fuera de un
// navegador.
// ---------------------------------------------------------------------------

export type DownloadReason = 'vacio' | 'cuota' | 'red' | 'cancelado' | 'host';

export interface DownloadProgress {
  done: number;
  total: number;
  failed: number;
}

export interface DownloadResult {
  ok: boolean;
  failed: number[];
  bytes: number;
  reason?: DownloadReason;
}

/** Tres a la vez: suficiente para que no se haga eterno, lejos del límite del proxy. */
export const CONCURRENCIA = 3;
export const REINTENTOS = 2;
const PAUSA_ENTRE_TANDAS_MS = 150;
const ESPERA_429_MS = 2000;

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function esCuotaLlena(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

function esLimiteDeProxy(err: unknown): boolean {
  return err instanceof Error && err.message.includes('429');
}

/** Un 400 es el proxy diciendo que no conoce ese CDN. Reintentar no lo arregla. */
function esHostDesconocido(err: unknown): boolean {
  return err instanceof Error && err.message.includes('400');
}

export async function downloadChapter(args: {
  manga: Manga;
  chapter: Chapter;
  pageUrls: string[];
  fetchImage: (url: string, signal: AbortSignal) => Promise<Blob>;
  /** Quién descarga: el primer dueño que se anota en los metadatos. */
  perfil: string;
  store?: OfflineStore;
  onProgress?: (p: DownloadProgress) => void;
  signal?: AbortSignal;
}): Promise<DownloadResult> {
  const { manga, chapter, pageUrls, fetchImage, perfil, store = offlineStore, onProgress } = args;

  const total = pageUrls.length;

  if (total === 0) {
    return { ok: false, failed: [], bytes: 0, reason: 'vacio' };
  }

  const control = new AbortController();
  const cancelarFuera = () => control.abort();
  args.signal?.addEventListener('abort', cancelarFuera);

  const failed: number[] = [];
  let bytes = 0;
  let done = 0;
  let motivoFatal: DownloadReason | undefined;

  // Residuo 3: qué índices escribió DE VERDAD este intento (`savePage` ya
  // se llamó para ellos). Si el capítulo sobrevive a un fallo por tener
  // otro dueño, son los únicos candidatos a "basura de este intento" — los
  // que además caigan DENTRO del `pagesCount` que ese dueño necesita no se
  // tocan, aunque este intento también los haya escrito.
  const escritas = new Set<number>();

  const avisar = () => onProgress?.({ done, total, failed: failed.length });

  /**
   * Limpia tras un fallo. `deleteChapter` ya decide bien qué NO tocar —las
   * páginas de otro dueño—; lo que añade esto es no dejar, además, las
   * páginas que escribió ESTE intento por encima de lo que ese dueño
   * necesita (ver el comentario de `escritas`).
   */
  const limpiarTrasFallar = async (): Promise<void> => {
    try {
      const pagesCountSuperviviente = await store.deleteChapter(chapter.id, perfil);
      if (pagesCountSuperviviente === null) return; // nadie sobrevivió: ya no queda nada más que limpiar

      const sobrantes = [...escritas].filter((i) => i >= pagesCountSuperviviente);
      if (sobrantes.length > 0) {
        await store.deletePaginasSueltas(chapter.id, sobrantes);
      }
    } catch {
      // Mismo criterio que el `.catch(() => {})` que esto reemplaza: si ni
      // siquiera limpiar se puede, no hay más remedio que dejarlo.
    }
  };

  /** Una página, con sus reintentos. Devuelve false si se rinde. */
  const bajarPagina = async (url: string, index: number): Promise<boolean> => {
    for (let intento = 0; intento <= REINTENTOS; intento++) {
      if (control.signal.aborted) return false;

      try {
        const blob = await fetchImage(url, control.signal);
        await store.savePage(chapter.id, index, blob);
        escritas.add(index);
        bytes += blob.size;
        return true;
      } catch (err) {
        if (control.signal.aborted) return false;

        if (esCuotaLlena(err)) {
          motivoFatal = 'cuota';
          control.abort();
          return false;
        }

        if (esHostDesconocido(err)) {
          motivoFatal = 'host';
          control.abort();
          return false;
        }

        if (intento === REINTENTOS) return false;

        // Un 429 es el límite por IP del proxy: no es un fallo, es "más
        // despacio". Se espera más que en un error cualquiera.
        await dormir(esLimiteDeProxy(err) ? ESPERA_429_MS : 300 * (intento + 1));
      }
    }
    return false;
  };

  try {
    for (let i = 0; i < total; i += CONCURRENCIA) {
      if (control.signal.aborted) break;

      const tanda = pageUrls.slice(i, i + CONCURRENCIA);
      const resultados = await Promise.all(
        tanda.map((url, j) => bajarPagina(url, i + j).then((ok) => ({ ok, index: i + j })))
      );

      for (const r of resultados) {
        if (r.ok) done++;
        else if (!control.signal.aborted || motivoFatal) failed.push(r.index);
      }

      avisar();

      if (i + CONCURRENCIA < total && !control.signal.aborted) {
        await dormir(PAUSA_ENTRE_TANDAS_MS);
      }
    }

    // SE LIMPIE COMO SE LIMPIE, SE LIMPIA SIEMPRE QUE NO SALGA BIEN.
    //
    // Las páginas que sí bajaron no sirven para nada: sin los metadatos nadie
    // las lee, y no hay reanudación que las aproveche, así que lo único que
    // hacen es ocupar sitio invisible. Medido: un capítulo que falla en la
    // última página dejaba 0,4 MB de basura que no aparecía en ninguna cuenta.
    if (control.signal.aborted && !motivoFatal) {
      await limpiarTrasFallar();
      return { ok: false, failed, bytes, reason: 'cancelado' };
    }

    if (motivoFatal) {
      await limpiarTrasFallar();
      return { ok: false, failed: failed.sort((a, b) => a - b), bytes, reason: motivoFatal };
    }

    if (failed.length > 0) {
      await limpiarTrasFallar();
      return { ok: false, failed: failed.sort((a, b) => a - b), bytes, reason: 'red' };
    }

    const meta: DownloadedChapterMeta = {
      chapterId: chapter.id,
      mangaId: manga.id,
      chapterNumber: chapter.chapterNumber,
      title: chapter.title || `Capítulo ${chapter.chapterNumber}`,
      pagesCount: total,
      bytes,
      savedAt: Date.now(),
      owners: [],
    };

    // Lo último, y solo si no faltó nada. `commitChapter` es quien de verdad
    // anota a `perfil` como dueño (vía `conDueno`); aquí solo se manda la
    // versión fresca de los metadatos.
    await store.commitChapter(meta, perfil);

    return { ok: true, failed: [], bytes };
  } finally {
    args.signal?.removeEventListener('abort', cancelarFuera);
  }
}
