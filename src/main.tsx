import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Raiz } from './components/Raiz.tsx'
import { currentProfile } from './services/profiles.ts'
import { reintentarAdopcionPendiente } from './services/storage.ts'
import { adoptarCapitulosSinDueno } from './services/offlineStore.ts'

// `App` no se monta sin sesión: en cuanto se monta siembra la biblioteca con
// datos de ejemplo y persiste cuatro `useState` (App.tsx:57-73). Si eso
// corriera antes de que exista un perfil, se adoptaría esa semilla inventada
// en vez de lo que el usuario tenía guardado — el anti objetivo de toda esta
// tarea. Por eso la decisión se toma aquí, antes del primer render, y no
// dentro de `App` (ni de `Raiz`) con un `useState` que ya habría disparado
// esos efectos. `currentProfile()` es segura de llamar así, sin envolverla:
// ya hace su propia lectura de `localStorage` protegida con try/catch (ver
// profiles.ts).
const perfilSesion = currentProfile()

// CRÍTICO 2 (revisión final) — el único llamador de `adoptarDatosSinPrefijo`
// y `adoptarCapitulosSinDueno` en todo el proyecto era `EntrarView.handleCrear`.
// Si la adopción fallaba ahí, la pantalla prometía que se reintentaría sola,
// pero el único reintento que existía era crear OTRO perfil — en un aparato
// de un solo perfil (el estreno normal) eso no pasa nunca, y los datos
// seguían en sus claves sin prefijo, invisibles y ocupando cuota para
// siempre. Este es el otro momento que faltaba: todo arranque con sesión ya
// abierta.
if (perfilSesion) {
  // Nunca `perfilSesion.id` aquí: si la adopción de localStorage quedó a
  // medias, el dueño del reintento es el registrado en el intento anterior
  // (R14), no quien abrió esta sesión. `reintentarAdopcionPendiente` ya lo
  // lee solo — ver storage.ts.
  reintentarAdopcionPendiente()
  // Los capítulos de IndexedDB no llevan ese cerrojo de dueño: cada uno trae
  // su propio estado («tiene dueños, o no»), así que aquí sí toca el perfil
  // de esta sesión — es lo mismo que hace EntrarView al crear el primer
  // perfil. Sin `await`: no hay razón para retrasar el primer render por
  // esto, y la ficha ya distingue "calculando" de "no descargado".
  void adoptarCapitulosSinDueno(perfilSesion.id)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Raiz sesionAbierta={perfilSesion !== null} />
  </StrictMode>,
)

// El Service Worker que deja abrir la web sin conexión. Solo en producción:
// durante `npm run dev` un caché por delante da más guerra que ayuda, porque
// acaba sirviendo versiones viejas de lo que acabas de editar.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // Sin Service Worker la app sigue funcionando con conexión; lo único que
      // se pierde es poder abrirla sin ella.
    })
  })
}
