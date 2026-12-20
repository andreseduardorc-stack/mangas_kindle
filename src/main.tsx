import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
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
