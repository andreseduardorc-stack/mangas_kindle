import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Olympus no se puede pedir desde el navegador, y hay tres motivos, no uno:
//
//  1. Filtra por User-Agent. A un cliente que no se identifique como navegador
//     le devuelve páginas señuelo (/cp/cp-1.jpg … /cp/cp-9.jpg) en vez de las
//     reales. Por eso los proxys CORS públicos (allorigins y compañía) no
//     valen: ponen su propio User-Agent de servidor.
//  2. olympusxyz.com responde 302 hacia otro dominio, que va rotando.
//  3. Ese dominio final no manda cabeceras CORS.
//
// Este proxy resuelve los tres: pone el User-Agent, sigue la redirección y
// deja la respuesta en el mismo origen que la página.
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const olympusProxy = {
  '/olympus-api': {
    target: 'https://olympusxyz.com',
    changeOrigin: true,
    followRedirects: true,
    rewrite: (path: string) => path.replace(/^\/olympus-api/, ''),
    headers: {
      Referer: 'https://olympusxyz.com/',
      'User-Agent': BROWSER_UA,
      'Accept-Language': 'es-ES,es;q=0.9',
    },
  },
}

// Los servidores de imágenes que se pueden pedir por /olympus-img.
//
// Esto es una COPIA de la lista que hay en worker/olympus-proxy.js, que es la
// que manda en producción. Se duplica a propósito: el worker no puede importar
// de aquí ni al revés. Si cambias una, cambia la otra.
const IMG_HOSTS = ['img.imolbl1.site', 'media.imagesolymp.xyz']

function imagenPermitida(raw: string | null): URL | null {
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  return IMG_HOSTS.some((h) => host === h || host.endsWith('.' + h)) ? url : null
}

/**
 * La misma ruta de imágenes que sirve el worker, para poder probar la descarga
 * con `npm run dev` y `npm run preview` sin desplegar nada en Cloudflare.
 *
 * Hace falta porque el CDN de Olympus no manda CORS: el navegador puede pintar
 * sus imágenes, pero no leer sus bytes, y la descarga necesita los bytes.
 */
function proxyDeImagenes() {
  const middleware = async (req: any, res: any, next: any) => {
    const url = new URL(req.url || '/', 'http://localhost')
    if (!url.pathname.endsWith('/olympus-img')) return next()

    const imagen = imagenPermitida(url.searchParams.get('u'))
    if (!imagen) {
      res.statusCode = 400
      res.end(`Host de imagen no permitido: ${url.searchParams.get('u') || '(vacío)'}`)
      return
    }

    try {
      const upstream = await fetch(imagen.toString(), {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: 'https://olympusxyz.com/',
          Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
        },
        redirect: 'follow',
      })
      res.statusCode = upstream.status
      const tipo = upstream.headers.get('Content-Type')
      if (tipo) res.setHeader('Content-Type', tipo)
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      res.end(Buffer.from(await upstream.arrayBuffer()))
    } catch (err) {
      res.statusCode = 502
      res.end(`No se pudo pedir la imagen: ${(err as Error).message}`)
    }
  }

  return {
    name: 'olympus-img',
    configureServer(server: any) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(middleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Ruta relativa para que funcione servida desde cualquier subcarpeta.
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    proxyDeImagenes(),
  ],
  // El proxy hace falta tanto en `npm run dev` como en `npm run preview`.
  server: { proxy: olympusProxy },
  preview: { proxy: olympusProxy },
})
