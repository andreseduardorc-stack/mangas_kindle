import React, { useState } from 'react';
import { Info, Plus, ArrowLeft, AlertCircle, ShieldAlert } from 'lucide-react';
import {
  listProfiles,
  createProfile,
  login,
  almacenamientoDisponible,
  type Profile,
} from '../services/profiles';
import { adoptarDatosSinPrefijo } from '../services/storage';
import { adoptarCapitulosSinDueno } from '../services/offlineStore';

// ---------------------------------------------------------------------------
// Lo que se monta cuando `currentProfile()` da `null`: nadie ha entrado
// todavía. `main.tsx` decide entre esto y `<App />`, y aquí es donde la
// decisión importa de verdad — `App` siembra la biblioteca con datos de
// ejemplo y persiste cuatro `useState` en cuanto se monta, así que mientras
// esta pantalla esté en pie nada de eso puede haber corrido.
//
// Dos modos nada más, los del brief: elegir uno de los perfiles que ya
// existen (con su clave), o crear uno —el primero del navegador, o uno más.
// El rol y la unicidad del nombre los decide `createProfile`; aquí solo se
// piden los dos datos y se muestra lo que falle.
// ---------------------------------------------------------------------------

/** Letra que representa al perfil en el círculo. Sin avatar: una inicial basta. */
function inicial(nombre: string): string {
  return nombre.trim().charAt(0).toUpperCase() || '?';
}

const Aviso: React.FC = () => (
  <div className="mt-6 flex items-start gap-2.5 rounded-lg border border-[#e2ddd0] bg-[#f3efe4] p-3 text-[11px] font-sans text-[#6b675e]">
    <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#8f8a7e]" />
    <p>
      Esto separa lecturas entre quienes comparten este dispositivo, nada más: la clave se guarda
      tal cual en este navegador, a la vista de quien abra las herramientas de desarrollo. No es
      una medida de seguridad, así que no reutilices aquí una clave que te importe proteger.
    </p>
  </div>
);

const CampoError: React.FC<{ mensaje: string }> = ({ mensaje }) => (
  <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs font-sans text-red-900">
    <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
    <span>{mensaje}</span>
  </div>
);

/**
 * IMPORTANTE 6 — antes de este arreglo, con el almacenamiento bloqueado
 * (ventana privada, datos de sitio desactivados) esta pantalla era un muro:
 * `listProfiles()` da `[]`, `createProfile` lanza y `login()` da `null`, y no
 * había ninguna salida — el usuario se quedaba fuera de TODA la app.
 *
 * Esto reemplaza la lista de perfiles y el formulario de alta (ninguno de
 * los dos va a funcionar de todas formas) por una explicación de qué pasa y
 * qué hacer, y —cuando `onContinuar` existe— una salida real: seguir en esta
 * pestaña sin guardar perfil. `App` ya sabe leer sin sesión (todas las
 * lecturas personales caen a su valor por defecto sin escribir nada, ver
 * `storage.ts`), así que no hace falta inventar un perfil de mentira: basta
 * con montarla.
 */
const BloqueAlmacenamientoBloqueado: React.FC<{ onContinuar?: () => void }> = ({ onContinuar }) => (
  <div className="space-y-4">
    <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-sans text-red-900">
      <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
      <p>
        Este navegador tiene el almacenamiento bloqueado y no puede guardar ningún perfil aquí.
        Suele pasar en modo privado, o con los datos de sitio desactivados para esta página.
        Desactiva el modo privado —o permite datos de sitio para esta página— y vuelve a cargarla.
      </p>
    </div>

    {onContinuar && (
      <>
        <button
          type="button"
          onClick={onContinuar}
          className="w-full rounded-lg bg-[#2c2b29] text-white py-2 text-sm font-sans font-semibold hover:bg-[#1a1918] transition-colors"
        >
          Continuar sin guardar perfil
        </button>
        <p className="text-xs font-sans text-[#78746a]">
          Podrás leer en esta pestaña, pero nada se guardará: ni biblioteca, ni progreso, ni
          marcadores. Se pierde todo al cerrarla o recargar la página.
        </p>
      </>
    )}
  </div>
);

interface EntrarViewProps {
  /**
   * Da una salida cuando el almacenamiento está bloqueado: monta `App` sin
   * sesión para esta pestaña, en vez de dejar al usuario atrapado aquí.
   * Opcional porque esta vista también se usa (hoy) sin que nadie la pase —
   * sin ella, el bloque de abajo explica el problema pero no ofrece el
   * botón de continuar.
   */
  onContinuarSinGuardarPerfil?: () => void;
}

export const EntrarView: React.FC<EntrarViewProps> = ({ onContinuarSinGuardarPerfil }) => {
  // Se lee una sola vez: esta vista se desmonta con el `location.reload()`
  // de un login correcto, así que no hace falta volver a consultar
  // `localStorage` en cada render para enterarse de un perfil nuevo.
  const [perfiles] = useState<Profile[]>(() => listProfiles());

  // IMPORTANTE 6 — con el almacenamiento bloqueado, `listProfiles()` ya dio
  // `[]` arriba (indistinguible de «aparato nuevo, sin perfiles todavía»):
  // esta sonda SÍ distingue los dos casos, y es lo que decide si se enseña
  // el bloque de «no se puede guardar nada» en vez de la lista o el alta.
  const [almacenamientoBloqueado] = useState<boolean>(() => !almacenamientoDisponible());

  const [modo, setModo] = useState<'lista' | 'crear'>(perfiles.length === 0 ? 'crear' : 'lista');
  const [seleccionado, setSeleccionado] = useState<Profile | null>(null);
  const [clave, setClave] = useState('');
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [claveNueva, setClaveNueva] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Se queda en esta pantalla en vez de recargar directo cuando la adopción
  // no terminó: el perfil ya existe y tiene sesión abierta, pero meter al
  // usuario en una app con media biblioteca sin que nadie se lo cuente es
  // peor que un paso de más antes de entrar (R14).
  const [avisoAdopcionIncompleta, setAvisoAdopcionIncompleta] = useState(false);

  function elegir(perfil: Profile) {
    setSeleccionado(perfil);
    setClave('');
    setError(null);
  }

  function handleEntrar(e: React.FormEvent) {
    e.preventDefault();
    if (!seleccionado) return;

    const perfil = login(seleccionado.name, clave);
    if (!perfil) {
      // `login()` devuelve `null` tanto si la clave no coincide como si el
      // almacenamiento falla al abrir la sesión (cuota llena, un bloqueo que
      // apareció a mitad de camino). El «vuelve a intentarlo» de antes
      // confundía los dos: para el segundo caso invitaba a repetir un error
      // que ningún reintento arregla (IMPORTANTE 6). Esta sonda, justo
      // después del intento, es lo que permite decir cuál de los dos pasó.
      setError(
        almacenamientoDisponible()
          ? 'La clave no es correcta.'
          : 'Este navegador tiene el almacenamiento bloqueado: desactiva el modo privado, o permite datos de sitio para esta página, y vuelve a intentarlo.'
      );
      return;
    }

    // Recarga a propósito: `App.tsx` guarda biblioteca, marcadores y los dos
    // ajustes en `useState` con un efecto de escritura cada uno. Sin
    // remontar el árbol, esos efectos escribirían el estado en memoria del
    // perfil anterior sobre las claves del que acaba de entrar.
    location.reload();
  }

  async function handleCrear(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const perfil = createProfile(nombreNuevo, claveNueva);
      // Dos almacenes distintos, dos adopciones independientes: que una
      // falle no es motivo para no intentar la otra, así que ninguna se
      // condiciona al resultado de la otra.
      //
      // Lo que hubiera guardado antes de que existieran perfiles —de la
      // única visita que puede no tener ya un dueño— se reparte aquí. La
      // función es segura de llamar siempre: después de la primera vez no
      // hace nada (ver `adoptarDatosSinPrefijo` en storage.ts).
      const completo = adoptarDatosSinPrefijo(perfil.id);
      // Los capítulos que ya estuvieran descargados en este aparato, de la
      // subida de IndexedDB a v2, que tampoco tienen dueño todavía. `null`
      // es un fallo real, distinto de `0` (no había nada que adoptar): en un
      // aparato de un solo perfil no hay una segunda oportunidad automática
      // más que la próxima vez que se cree OTRO perfil, así que confundir
      // ambos casos dejaría capítulos huérfanos para siempre sin que nadie
      // se enterara.
      const capitulos = await adoptarCapitulosSinDueno(perfil.id);
      if (!completo || capitulos === null) {
        // El perfil ya se creó y tiene sesión abierta de todas formas —no se
        // deshace nada—, pero no se recarga en silencio: se avisa antes de
        // entrar.
        setAvisoAdopcionIncompleta(true);
        return;
      }
      location.reload();
    } catch (err) {
      // IMPORTANTE 6 — si el almacenamiento es la causa real (se bloqueó o
      // se llenó justo ahora, no al cargar la pantalla), el mensaje de
      // `createProfile` ya lo dice razonablemente bien, pero esto es más
      // concreto sobre qué hacer que cualquier mensaje genérico de validación.
      setError(
        almacenamientoDisponible()
          ? err instanceof Error
            ? err.message
            : 'No se pudo crear el perfil.'
          : 'Este navegador tiene el almacenamiento bloqueado: desactiva el modo privado, o permite datos de sitio para esta página, y vuelve a intentarlo.'
      );
    }
  }

  const titulo = modo === 'crear' && perfiles.length === 0 ? 'Crea tu perfil' : 'Crea un perfil nuevo';

  return (
    <div className="min-h-screen bg-[#2c2b29] flex items-center justify-center p-4 select-none font-serif text-[#1a1918]">
      <div className="w-full max-w-md bg-[#fbf9f4] border border-[#d6cfbd] rounded-2xl shadow-xl p-7">
        <div className="text-center pb-5 mb-5 border-b border-[#e2ddd0]">
          <h1 className="text-xl font-black tracking-tight">¿Quién está leyendo?</h1>
          <p className="text-xs font-sans text-[#78746a] mt-1">
            Cada perfil tiene su propia biblioteca, marcadores y progreso en este navegador.
          </p>
        </div>

        {almacenamientoBloqueado ? (
          <BloqueAlmacenamientoBloqueado onContinuar={onContinuarSinGuardarPerfil} />
        ) : avisoAdopcionIncompleta ? (
          <div className="space-y-4">
            <p className="text-sm font-sans text-[#4a4740]">
              Tu perfil ya está creado, pero no se pudo recuperar completo lo que había guardado en
              este navegador antes de que existieran los perfiles. No se perdió: se reintentará solo,
              sin que tengas que hacer nada.
            </p>
            <button
              type="button"
              onClick={() => location.reload()}
              className="w-full rounded-lg bg-[#2c2b29] text-white py-2 text-sm font-sans font-semibold hover:bg-[#1a1918] transition-colors"
            >
              Continuar
            </button>
            <Aviso />
          </div>
        ) : (
          <>
            {modo === 'lista' && !seleccionado && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  {perfiles.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => elegir(p)}
                      className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-[#eeebd9] transition-colors"
                    >
                      <span className="flex items-center justify-center w-14 h-14 rounded-full bg-[#eeebd9] border border-[#d8d2be] text-xl font-bold text-[#2c2b29]">
                        {inicial(p.name)}
                      </span>
                      <span className="text-xs font-sans font-medium truncate max-w-full">{p.name}</span>
                      {p.role === 'admin' && (
                        <span className="text-[10px] font-sans text-[#8f8a7e]">Administrador</span>
                      )}
                    </button>
                  ))}

                  <button
                    onClick={() => {
                      setModo('crear');
                      setError(null);
                    }}
                    className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-[#eeebd9] transition-colors"
                  >
                    <span className="flex items-center justify-center w-14 h-14 rounded-full border border-dashed border-[#d8d2be] text-[#8f8a7e]">
                      <Plus className="w-6 h-6" />
                    </span>
                    <span className="text-xs font-sans font-medium text-[#6b675e]">Nuevo perfil</span>
                  </button>
                </div>

                <Aviso />
              </>
            )}

            {modo === 'lista' && seleccionado && (
              <form onSubmit={handleEntrar} className="space-y-4">
                <button
                  type="button"
                  onClick={() => setSeleccionado(null)}
                  className="flex items-center gap-1 text-xs font-sans text-[#6b675e] hover:text-[#2c2b29]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Cambiar de perfil
                </button>

                <div className="flex items-center gap-3">
                  <span className="flex items-center justify-center w-12 h-12 rounded-full bg-[#eeebd9] border border-[#d8d2be] text-lg font-bold text-[#2c2b29] shrink-0">
                    {inicial(seleccionado.name)}
                  </span>
                  <span className="font-bold">{seleccionado.name}</span>
                </div>

                <div>
                  <label htmlFor="clave-entrar" className="block text-xs font-sans font-medium text-[#4a4740] mb-1">
                    Clave
                  </label>
                  <input
                    id="clave-entrar"
                    type="password"
                    autoFocus
                    value={clave}
                    onChange={(e) => setClave(e.target.value)}
                    className="w-full rounded-lg border border-[#d8d2be] bg-white px-3 py-2 text-sm font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                  />
                </div>

                {error && <CampoError mensaje={error} />}

                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#2c2b29] text-white py-2 text-sm font-sans font-semibold hover:bg-[#1a1918] transition-colors"
                >
                  Entrar
                </button>

                <Aviso />
              </form>
            )}

            {modo === 'crear' && (
              <form onSubmit={handleCrear} className="space-y-4">
                {perfiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setModo('lista');
                      setError(null);
                    }}
                    className="flex items-center gap-1 text-xs font-sans text-[#6b675e] hover:text-[#2c2b29]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Volver a los perfiles
                  </button>
                )}

                <p className="text-sm font-sans text-[#4a4740]">{titulo}</p>

                <div>
                  <label htmlFor="nombre-crear" className="block text-xs font-sans font-medium text-[#4a4740] mb-1">
                    Nombre
                  </label>
                  <input
                    id="nombre-crear"
                    type="text"
                    autoFocus
                    value={nombreNuevo}
                    onChange={(e) => setNombreNuevo(e.target.value)}
                    className="w-full rounded-lg border border-[#d8d2be] bg-white px-3 py-2 text-sm font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                  />
                </div>

                <div>
                  <label htmlFor="clave-crear" className="block text-xs font-sans font-medium text-[#4a4740] mb-1">
                    Clave
                  </label>
                  <input
                    id="clave-crear"
                    type="password"
                    value={claveNueva}
                    onChange={(e) => setClaveNueva(e.target.value)}
                    className="w-full rounded-lg border border-[#d8d2be] bg-white px-3 py-2 text-sm font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2c2b29]"
                  />
                </div>

                {error && <CampoError mensaje={error} />}

                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#2c2b29] text-white py-2 text-sm font-sans font-semibold hover:bg-[#1a1918] transition-colors"
                >
                  Crear perfil
                </button>

                <Aviso />
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};
