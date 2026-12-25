import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Users,
  UserPlus,
  Pencil,
  KeyRound,
  Trash2,
  HardDrive,
  Shield,
  Info,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import {
  listProfiles,
  createProfile,
  renameProfile,
  setPassword,
  deleteProfile,
  currentProfile,
  type Profile,
} from '../services/profiles';
import { borrarDatosDePerfil } from '../services/storage';
import {
  listDownloadedChapters,
  liberarCapitulosDelPerfil,
  liberarCapitulosSinDueno,
  deleteAllChapters,
  storageUsage,
  type DownloadedChapterMeta,
} from '../services/offlineStore';
import { desglosarEspacioPorPerfil, bytesSinDueno } from '../services/espacioPorPerfil';

// ---------------------------------------------------------------------------
// El panel de quien administra: gestionar perfiles, y ver y liberar el
// espacio que ocupan sus descargas.
//
// Solo se monta cuando `App.tsx` ya comprobó que quien entró es `admin` —
// aquí no se repite esa comprobación ni se enseña ningún error si alguien
// llega sin serlo: eso ya lo resuelve la ruta antes de llegar aquí.
//
// Como `profiles.ts` ya deja claro en sus propios comentarios: esto es
// ORDEN, no protección. Las claves de los perfiles se guardan en claro y
// cualquiera que abra las herramientas del navegador las lee o se asciende
// a administrador editándolas a mano. Este panel no cambia nada de eso, así
// que el aviso se repite aquí en vez de dejar que el título «administración»
// sugiera una seguridad que no existe.
// ---------------------------------------------------------------------------

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const Aviso: React.FC = () => (
  <div className="flex items-start gap-2.5 rounded-lg border border-[#e2ddd0] bg-[#f3efe4] p-3 text-[11px] font-sans text-[#6b675e]">
    <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#8f8a7e]" />
    <p>
      Esto ordena quién usa cada perfil, nada más: no protege nada. Las claves se guardan tal cual
      en este navegador, a la vista de quien abra sus herramientas de desarrollo, y cualquiera
      puede ascenderse a administrador editándolas a mano. No reutilices aquí una clave que te
      importe proteger de verdad.
    </p>
  </div>
);

const CampoError: React.FC<{ mensaje: string }> = ({ mensaje }) => (
  <div
    role="alert"
    className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs font-sans text-red-900"
  >
    <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
    <span>{mensaje}</span>
  </div>
);

function inicial(nombre: string): string {
  return nombre.trim().charAt(0).toUpperCase() || '?';
}

interface AdminViewProps {
  onVolver: () => void;
}

export const AdminView: React.FC<AdminViewProps> = ({ onVolver }) => {
  const [perfiles, setPerfiles] = useState<Profile[]>(() => listProfiles());
  const [metas, setMetas] = useState<DownloadedChapterMeta[] | null>(null);
  const [aparato, setAparato] = useState<{ usedBytes: number; quotaBytes: number } | null>(null);

  const [errorPerfiles, setErrorPerfiles] = useState<string | null>(null);
  const [errorEspacio, setErrorEspacio] = useState<string | null>(null);

  // Fila en edición: a lo más una a la vez, de nombre o de clave.
  const [edicion, setEdicion] = useState<{ id: string; campo: 'nombre' | 'clave' } | null>(null);
  const [valorEdicion, setValorEdicion] = useState('');

  const [mostrarCrear, setMostrarCrear] = useState(false);
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [claveNueva, setClaveNueva] = useState('');
  const [rolNuevo, setRolNuevo] = useState<'lector' | 'admin'>('lector');

  const refrescarPerfiles = useCallback(() => {
    setPerfiles(listProfiles());
  }, []);

  const refrescarEspacio = useCallback(() => {
    listDownloadedChapters().then(setMetas);
    storageUsage().then(setAparato);
  }, []);

  useEffect(() => {
    refrescarEspacio();
  }, [refrescarEspacio]);

  function iniciarEdicion(perfil: Profile, campo: 'nombre' | 'clave') {
    setEdicion({ id: perfil.id, campo });
    setValorEdicion(campo === 'nombre' ? perfil.name : '');
    setErrorPerfiles(null);
  }

  function cancelarEdicion() {
    setEdicion(null);
    setValorEdicion('');
  }

  function handleGuardarEdicion(e: React.FormEvent) {
    e.preventDefault();
    if (!edicion) return;
    try {
      if (edicion.campo === 'nombre') {
        renameProfile(edicion.id, valorEdicion);
      } else {
        setPassword(edicion.id, valorEdicion);
      }
      cancelarEdicion();
      setErrorPerfiles(null);
      refrescarPerfiles();
    } catch (err) {
      setErrorPerfiles(err instanceof Error ? err.message : 'No se pudo guardar el cambio.');
    }
  }

  function handleCrear(e: React.FormEvent) {
    e.preventDefault();
    setErrorPerfiles(null);
    try {
      // `{ abrirSesion: false }` es el porqué de este arreglo: sin él,
      // `createProfile` abría sesión con el perfil recién creado y le robaba
      // la suya a quien administra (ver el comentario de `createProfile` en
      // `profiles.ts`). Este panel da de alta a OTRAS personas; quien lo usa
      // se queda donde estaba.
      createProfile(nombreNuevo, claveNueva, rolNuevo, { abrirSesion: false });
      setNombreNuevo('');
      setClaveNueva('');
      setRolNuevo('lector');
      setMostrarCrear(false);
      refrescarPerfiles();
    } catch (err) {
      setErrorPerfiles(err instanceof Error ? err.message : 'No se pudo crear el perfil.');
    }
  }

  async function handleBorrarPerfil(perfil: Profile) {
    const desglose = metas ? desglosarEspacioPorPerfil(metas, perfil.id) : null;
    const megas = desglose ? mb(desglose.exclusivoBytes) : 'algo de';

    const confirmado = window.confirm(
      `¿Borrar el perfil «${perfil.name}»? Se liberarán ${megas} de este dispositivo —lo que no comparte con ningún otro perfil—, y se perderán su biblioteca, sus marcadores y sus ajustes. Esto no se puede deshacer.`
    );
    if (!confirmado) return;

    const eraLaSesionActual = currentProfile()?.id === perfil.id;

    try {
      deleteProfile(perfil.id);
    } catch (err) {
      setErrorPerfiles(err instanceof Error ? err.message : 'No se pudo borrar el perfil.');
      return;
    }
    setErrorPerfiles(null);

    borrarDatosDePerfil(perfil.id);
    try {
      await liberarCapitulosDelPerfil(perfil.id);
      setErrorEspacio(null);
    } catch (err) {
      // El perfil ya se borró —eso no se deshace—: lo único que puede
      // fallar aquí es soltar sus capítulos en IndexedDB, y se avisa en vez
      // de quedarse callado sobre un espacio que no se liberó.
      console.warn('No se pudieron soltar las descargas del perfil borrado', err);
      setErrorEspacio(
        'El perfil se borró, pero no se pudieron soltar todas sus descargas. Recarga la página y vuelve a intentarlo desde «Vaciar todas las descargas» si hace falta.'
      );
    }

    if (eraLaSesionActual) {
      // Se borró a sí mismo: ya no hay sesión abierta (`deleteProfile` la
      // cierra). Recargar devuelve a la pantalla de «¿Quién está leyendo?»
      // en vez de dejar este panel en pie sobre un perfil que ya no existe.
      location.reload();
      return;
    }

    refrescarPerfiles();
    refrescarEspacio();
  }

  async function handleVaciarDescargas(perfil: Profile) {
    const desglose = metas ? desglosarEspacioPorPerfil(metas, perfil.id) : null;
    const total = desglose ? desglose.exclusivoBytes + desglose.compartidoBytes : 0;

    if (total === 0) return;

    const confirmado = window.confirm(
      `¿Vaciar las descargas de «${perfil.name}»? Se quitan sus capítulos; los ${mb(
        desglose?.exclusivoBytes ?? 0
      )} que no comparte con nadie más se borran del dispositivo. Volverá a necesitar conexión para leerlos.`
    );
    if (!confirmado) return;

    try {
      await liberarCapitulosDelPerfil(perfil.id);
      setErrorEspacio(null);
    } catch (err) {
      console.warn('No se pudieron vaciar las descargas del perfil', err);
      setErrorEspacio('No se pudieron vaciar las descargas de este perfil. Vuelve a intentarlo.');
      return;
    }
    refrescarEspacio();
  }

  // Residuo 2: capítulos sin ningún dueño vivo —`owners: []` de una
  // adopción que falló o de una base importada, o `owners` que ya solo
  // apunta a perfiles borrados—. No aparecen en la columna de ningún
  // perfil (`desglosarEspacioPorPerfil` reparte por perfil VIVO), pero sí
  // suman en `totalBytesReales`, más abajo: sin esta fila, quien administra
  // veía ceros en todos los perfiles y un total de cientos de MB, sin más
  // salida que «Vaciar todas las descargas».
  async function handleLiberarSinDueno() {
    if (sinDuenoBytes === 0) return;

    const confirmado = window.confirm(
      `¿Liberar ${mb(sinDuenoBytes)} de capítulos sin dueño? Son de una adopción que falló o de perfiles ya borrados: ningún perfil los enseña, pero siguen ocupando espacio en este dispositivo. Esto no se puede deshacer.`
    );
    if (!confirmado) return;

    try {
      await liberarCapitulosSinDueno(perfilesVivos);
      setErrorEspacio(null);
    } catch (err) {
      console.warn('No se pudieron liberar los capítulos sin dueño', err);
      setErrorEspacio('No se pudieron liberar los capítulos sin dueño. Vuelve a intentarlo.');
      return;
    }
    refrescarEspacio();
  }

  // `deleteAllChapters` nunca lanza —atrapa sus propios fallos de IndexedDB y
  // se queda callada (ver `offlineStore.ts`)—, así que aquí no hace falta
  // (ni sería honesto fingir) un `catch`: simplemente se refresca después.
  async function handleVaciarTodo() {
    const confirmado = window.confirm(
      'Esto borra TODAS las descargas de TODOS los perfiles de este dispositivo, no solo las de uno. Nadie podrá seguir leyendo sin conexión lo que tenía descargado. Esto no se puede deshacer. ¿Seguir?'
    );
    if (!confirmado) return;

    await deleteAllChapters();
    setErrorEspacio(null);
    refrescarEspacio();
  }

  // OJO: no es `Σ exclusivo-por-perfil + Σ compartido-por-perfil`. Un
  // capítulo con varios dueños suma en el desglose de CADA uno de ellos —es
  // justo lo que hace compartido ser compartido—, así que sumar esa columna
  // entre todos los perfiles lo contaría una vez por cada dueño que tiene.
  // Eso es exactamente el error que este panel tiene que evitar (ver el
  // comentario de `espacioPorPerfil.ts`): cada capítulo cuenta aquí UNA sola
  // vez, lo tenga quien lo tenga.
  const totalBytesReales = metas ? metas.reduce((s, m) => s + m.bytes, 0) : 0;

  // Residuo 2: quién cuenta como "vivo" para repartir el espacio. Un
  // capítulo cuyos dueños ya no están aquí no es de ningún perfil que el
  // panel pueda enseñar (ver `bytesSinDueno` / `esHuerfano` en duenos.ts).
  const perfilesVivos = new Set(perfiles.map((p) => p.id));
  const sinDuenoBytes = metas ? bytesSinDueno(metas, perfilesVivos) : 0;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#fbf9f4] font-serif text-[#1a1918]">
      <div className="mx-auto max-w-3xl px-4 pb-10">
        <div className="sticky top-0 z-10 -mx-4 flex items-center gap-3 border-b border-[#e2ddd0] bg-[#fbf9f4] px-4 py-3">
          <button
            onClick={onVolver}
            aria-label="Volver a Inicio"
            className="flex items-center justify-center w-8 h-8 rounded-full hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
          >
            <ArrowLeft className="w-4 h-4 text-[#2c2b29]" />
          </button>
          <Shield className="w-5 h-5 text-[#2c2b29]" />
          <h1 className="text-lg font-bold tracking-tight">Panel de administración</h1>
        </div>

        <div className="pt-4 space-y-6">
          <Aviso />

          {/* Perfiles ------------------------------------------------- */}
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-[#2c2b29]">
              <Users className="w-4 h-4" />
              Perfiles
            </h2>

            <div className="rounded-lg border border-[#e2ddd0] divide-y divide-[#e2ddd0]">
              {perfiles.map((perfil) => (
                <div key={perfil.id} className="p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex items-center justify-center w-9 h-9 shrink-0 rounded-full bg-[#eeebd9] border border-[#d8d2be] text-sm font-bold text-[#2c2b29]">
                        {inicial(perfil.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="font-sans font-semibold text-sm truncate">{perfil.name}</div>
                        <div className="font-sans text-[11px] text-[#78746a]">
                          {perfil.role === 'admin' ? 'Administrador' : 'Lector'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => iniciarEdicion(perfil, 'nombre')}
                        aria-label={`Renombrar el perfil ${perfil.name}`}
                        title="Renombrar"
                        className="flex items-center justify-center w-7 h-7 rounded-lg hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#4a4740]" />
                      </button>
                      <button
                        onClick={() => iniciarEdicion(perfil, 'clave')}
                        aria-label={`Cambiar la clave del perfil ${perfil.name}`}
                        title="Cambiar clave"
                        className="flex items-center justify-center w-7 h-7 rounded-lg hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-[#4a4740]" />
                      </button>
                      <button
                        onClick={() => handleBorrarPerfil(perfil)}
                        aria-label={`Borrar el perfil ${perfil.name}`}
                        title="Borrar perfil"
                        className="flex items-center justify-center w-7 h-7 rounded-lg hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[#4a4740]" />
                      </button>
                    </div>
                  </div>

                  {edicion?.id === perfil.id && (
                    <form onSubmit={handleGuardarEdicion} className="mt-3 flex items-end gap-2">
                      <div className="flex-1">
                        <label
                          htmlFor={`edicion-${perfil.id}`}
                          className="block text-[11px] font-sans font-medium text-[#4a4740] mb-1"
                        >
                          {edicion.campo === 'nombre' ? 'Nombre nuevo' : 'Clave nueva'}
                        </label>
                        <input
                          id={`edicion-${perfil.id}`}
                          type={edicion.campo === 'clave' ? 'password' : 'text'}
                          autoFocus
                          value={valorEdicion}
                          onChange={(e) => setValorEdicion(e.target.value)}
                          className="w-full rounded-lg border border-[#d8d2be] bg-white px-2.5 py-1.5 text-xs font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                        />
                      </div>
                      <button
                        type="submit"
                        className="shrink-0 rounded-lg bg-[#2c2b29] text-white px-3 py-1.5 text-xs font-sans font-semibold hover:bg-[#1a1918] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={cancelarEdicion}
                        className="shrink-0 rounded-lg border border-[#d8d2be] px-3 py-1.5 text-xs font-sans font-semibold hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                      >
                        Cancelar
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </div>

            {errorPerfiles && <CampoError mensaje={errorPerfiles} />}

            {mostrarCrear ? (
              <form
                onSubmit={handleCrear}
                className="rounded-lg border border-[#e2ddd0] p-3 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-1">
                    <label
                      htmlFor="nuevo-nombre"
                      className="block text-[11px] font-sans font-medium text-[#4a4740] mb-1"
                    >
                      Nombre
                    </label>
                    <input
                      id="nuevo-nombre"
                      type="text"
                      autoFocus
                      value={nombreNuevo}
                      onChange={(e) => setNombreNuevo(e.target.value)}
                      className="w-full rounded-lg border border-[#d8d2be] bg-white px-2.5 py-1.5 text-xs font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label
                      htmlFor="nueva-clave"
                      className="block text-[11px] font-sans font-medium text-[#4a4740] mb-1"
                    >
                      Clave
                    </label>
                    <input
                      id="nueva-clave"
                      type="password"
                      value={claveNueva}
                      onChange={(e) => setClaveNueva(e.target.value)}
                      className="w-full rounded-lg border border-[#d8d2be] bg-white px-2.5 py-1.5 text-xs font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label
                      htmlFor="nuevo-rol"
                      className="block text-[11px] font-sans font-medium text-[#4a4740] mb-1"
                    >
                      Rol
                    </label>
                    <select
                      id="nuevo-rol"
                      value={rolNuevo}
                      onChange={(e) => setRolNuevo(e.target.value as 'lector' | 'admin')}
                      className="w-full rounded-lg border border-[#d8d2be] bg-white px-2.5 py-1.5 text-xs font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                    >
                      <option value="lector">Lector</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#2c2b29] text-white px-3 py-1.5 text-xs font-sans font-semibold hover:bg-[#1a1918] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                  >
                    Crear perfil
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMostrarCrear(false);
                      setErrorPerfiles(null);
                    }}
                    className="rounded-lg border border-[#d8d2be] px-3 py-1.5 text-xs font-sans font-semibold hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            ) : (
              <button
                onClick={() => {
                  setMostrarCrear(true);
                  setErrorPerfiles(null);
                }}
                className="flex items-center gap-1.5 rounded-lg border border-dashed border-[#d8d2be] px-3 py-2 text-xs font-sans font-semibold text-[#6b675e] hover:bg-[#eeebd9] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Nuevo perfil
              </button>
            )}
          </section>

          {/* Espacio ---------------------------------------------------- */}
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-[#2c2b29]">
              <HardDrive className="w-4 h-4" />
              Espacio
            </h2>

            {metas === null ? (
              <p className="font-sans text-xs text-[#78746a]">Calculando…</p>
            ) : (
              <>
                <div className="rounded-lg border border-[#e2ddd0] divide-y divide-[#e2ddd0]">
                  {perfiles.map((perfil) => {
                    const desglose = desglosarEspacioPorPerfil(metas, perfil.id);
                    const sinNada = desglose.exclusivoBytes === 0 && desglose.compartidoBytes === 0;
                    return (
                      <div
                        key={perfil.id}
                        className="flex items-center justify-between gap-3 p-3 font-sans"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{perfil.name}</div>
                          <div className="text-[11px] text-[#78746a]">
                            Exclusivo: {mb(desglose.exclusivoBytes)} · Compartido:{' '}
                            {mb(desglose.compartidoBytes)}
                          </div>
                        </div>
                        <button
                          onClick={() => handleVaciarDescargas(perfil)}
                          disabled={sinNada}
                          className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#d8d2be] bg-[#eeebd9] hover:bg-[#e4dfcd] disabled:opacity-50 disabled:hover:bg-[#eeebd9] text-[11px] font-semibold text-[#2c2b29] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Vaciar descargas
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-3 p-3 font-sans rounded-lg border border-[#e2ddd0]">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">Sin dueño / de perfiles borrados</div>
                    <div className="text-[11px] text-[#78746a]">
                      {mb(sinDuenoBytes)} que no aparecen en ningún perfil —una adopción que falló, o
                      perfiles ya borrados—, pero siguen ocupando espacio en este dispositivo.
                    </div>
                  </div>
                  <button
                    onClick={handleLiberarSinDueno}
                    disabled={sinDuenoBytes === 0}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#d8d2be] bg-[#eeebd9] hover:bg-[#e4dfcd] disabled:opacity-50 disabled:hover:bg-[#eeebd9] text-[11px] font-semibold text-[#2c2b29] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Liberar
                  </button>
                </div>

                <div className="rounded-lg border border-[#e2ddd0] p-3 font-sans text-[11px] text-[#4a4740] space-y-1">
                  <p>
                    Lo que de verdad hay descargado en el aparato, contando una sola vez cada
                    capítulo aunque lo compartan varios perfiles (según sus metadatos):{' '}
                    {mb(totalBytesReales)}.
                  </p>
                  <p>
                    Lo que reporta el navegador para todo el dispositivo —localStorage, caché del
                    Service Worker y lo que el navegador mida—:{' '}
                    {aparato ? mb(aparato.usedBytes) : 'calculando…'}. Estos dos números no tienen
                    por qué coincidir: miden cosas distintas.
                  </p>
                </div>

                {errorEspacio && <CampoError mensaje={errorEspacio} />}

                <div className="rounded-lg border border-[#e2ddd0] p-3 flex items-start gap-3">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#8f8a7e]" />
                  <div className="flex-1 font-sans text-[11px] text-[#6b675e]">
                    Borra las descargas de todos los perfiles a la vez, no solo las de uno.
                  </div>
                  <button
                    onClick={handleVaciarTodo}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#d8d2be] bg-[#eeebd9] hover:bg-[#e4dfcd] text-[11px] font-sans font-semibold text-[#2c2b29] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2c2b29]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Vaciar todas las descargas
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
