// ---------------------------------------------------------------------------
// La posición de la app vive en el ancla de la URL (#/descubrir, #/serie/…,
// #/leer/…), no en useState. En GitHub Pages el ancla ni siquiera llega al
// servidor, así que recargar o pulsar «atrás» no necesita ningún enrutador:
// basta con saber traducir un hash a un estado y de vuelta.
//
// `TabType` se importa con `import type` a propósito: ese tipo vive en
// `KindleBottomNav.tsx`, que arrastra React y `lucide-react`, y ninguno de
// los dos carga bajo `node --test` sin DOM. `import type` se borra al
// compilar, así que este módulo queda tan puro como `urlImagen.ts` y se
// puede probar sin levantar un navegador.
// ---------------------------------------------------------------------------

import type { TabType } from '../components/KindleBottomNav';

export type Ruta =
  | { vista: 'tab'; tab: TabType }
  | { vista: 'serie'; mangaId: string }
  | { vista: 'leer'; mangaId: string; capitulo: string; pagina: number }
  | { vista: 'admin' };

/** Cada pestaña tiene una palabra propia en la URL: más legible que el nombre interno del tipo. */
const TAB_A_HASH: Record<TabType, string> = {
  home: '#/inicio',
  library: '#/biblioteca',
  discover: '#/descubrir',
  import: '#/importar',
};

const HASH_A_TAB: Partial<Record<string, TabType>> = Object.fromEntries(
  Object.entries(TAB_A_HASH).map(([tab, hash]) => [hash, tab as TabType])
);

const RUTA_SERIE = /^#\/serie\/([^/]+)$/;
const RUTA_LEER = /^#\/leer\/([^/]+)\/([^/]+)\/p\/([^/]+)$/;

const INICIO: Ruta = { vista: 'tab', tab: 'home' };

/**
 * Traduce el ancla de la URL a una `Ruta`. Nunca lanza: un hash que no se
 * entiende —vacío, mal formado, un `%` suelto que rompe `decodeURIComponent`—
 * cae a Inicio en vez de tirar la app abajo al arrancar o al volver de un
 * `history.back()` sobre una ruta que ya no existe.
 */
export function parsearRuta(hash: string): Ruta {
  try {
    const tab = HASH_A_TAB[hash];
    if (tab) return { vista: 'tab', tab };

    if (hash === '#/admin') return { vista: 'admin' };

    const serie = RUTA_SERIE.exec(hash);
    if (serie) return { vista: 'serie', mangaId: decodeURIComponent(serie[1]) };

    const leer = RUTA_LEER.exec(hash);
    if (leer) {
      const pagina = Number(leer[3]);
      if (!Number.isInteger(pagina)) return INICIO;
      return {
        vista: 'leer',
        mangaId: decodeURIComponent(leer[1]),
        capitulo: decodeURIComponent(leer[2]),
        pagina: Math.max(1, pagina),
      };
    }

    return INICIO;
  } catch {
    return INICIO;
  }
}

/**
 * Compone el ancla a partir de una `Ruta`. El id del manga y el capítulo van
 * por `encodeURIComponent`: Olympus y las importaciones locales no garantizan
 * que esos ids sean legibles como URL (pueden traer espacios, barras o `#`),
 * y es ese mismo viaje de ida y vuelta el que `parsearRuta` deshace.
 */
export function rutaDe(r: Ruta): string {
  switch (r.vista) {
    case 'tab':
      return TAB_A_HASH[r.tab];
    case 'serie':
      return `#/serie/${encodeURIComponent(r.mangaId)}`;
    case 'leer':
      return `#/leer/${encodeURIComponent(r.mangaId)}/${encodeURIComponent(r.capitulo)}/p/${r.pagina}`;
    case 'admin':
      return '#/admin';
  }
}

/**
 * Lo que `App.tsx` guarda en `history.state` en cada salto de navegación
 * (`irA`): la profundidad acumulada (cuántas entradas propias se han apilado,
 * para distinguir un salto normal de haber entrado por un enlace directo o
 * una pestaña nueva) y el hash que estaba activo justo ANTES de este salto —
 * a donde aterriza un `history.back()` desde aquí. Separado de `Ruta`: esto
 * no es una posición de la app, es metadato de navegación para decidir cómo
 * cerrar una capa (ver `tocaUsarBack`).
 */
export interface EstadoNavegacion {
  profundidad: number;
  rutaAnterior: string;
}

/**
 * Decide si cerrar una capa (ficha, lector, panel de administración) debe
 * imitar el botón «atrás» del navegador o navegar directo a la ruta padre.
 *
 * Antes de este arreglo, cerrar hacía siempre `history.back()` en cuanto
 * había alguna entrada propia en el historial (`profundidad > 0`), sin mirar
 * A DÓNDE aterrizaba ese back. Encadenar varios capítulos seguidos —cada uno
 * apila su propia entrada, ver `irA` en App.tsx— dejaba el back aterrizando
 * en el capítulo anterior, todavía dentro del lector, en vez de salir de la
 * capa de un solo toque: el diseño pedía justo lo contrario. La entrada
 * anterior solo es segura para un `back()` cuando es EXACTAMENTE la ruta
 * padre que se pide cerrar; si no coincide (o no hay una entrada propia a la
 * que volver), hay que navegar ahí directo.
 */
export function tocaUsarBack(estado: EstadoNavegacion | null, padre: Ruta): boolean {
  return estado !== null && estado.profundidad > 0 && estado.rutaAnterior === rutaDe(padre);
}

/**
 * Una ruta muerta no puede atrapar: el manga o el capítulo que señala la URL
 * pueden haber desaparecido entre que alguien guardó el enlace y lo abre. Esta
 * función es la decisión, pura —solo compara ids contra las listas que trae
 * quien la llama, sin tocar `localStorage` ni la URL—: si falta el capítulo,
 * se cae a la ficha de la serie; si falta el manga, a Inicio. `tab` y `admin`
 * no dependen de ninguna lista y se devuelven tal cual.
 *
 * Devuelve la misma referencia cuando la ruta ya es válida, para que quien
 * llama pueda distinguir con `!==` si hace falta corregir algo.
 */
export function resolverRutaMuerta(
  ruta: Ruta,
  idsDeManga: readonly string[],
  idsDeCapitulo: readonly string[]
): Ruta {
  if (ruta.vista === 'tab' || ruta.vista === 'admin') return ruta;

  if (!idsDeManga.includes(ruta.mangaId)) return INICIO;

  if (ruta.vista === 'serie') return ruta;

  if (!idsDeCapitulo.includes(ruta.capitulo)) return { vista: 'serie', mangaId: ruta.mangaId };

  return ruta;
}
