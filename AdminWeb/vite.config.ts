import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode, command, isPreview }): UserConfig => {
  if (mode === 't04-local') {
    if (command !== 'serve' || isPreview) throw new Error('El modo T04 solo admite el servidor local de desarrollo.');
    return { plugins: [react()], envDir: false, server: { host: '127.0.0.1', port: 5174, strictPort: true } }
  }
  if (mode === 'crono-local') {
    if (command !== 'serve' || isPreview) throw new Error('El modo CRONO solo admite el servidor local de desarrollo.')
    const target = cronoTarget(process.env.CRONO_API_ORIGIN ?? 'http://127.0.0.1:8790')
    const port = 5175
    return {
      plugins: [react()],
      server: {
        host: '127.0.0.1',
        port,
        strictPort: true,
        proxy: {
          '^/api/crono/v1(?:/|\\?|$)': {
            target: target.origin,
            changeOrigin: true,
            configure(proxy) {
              proxy.on('proxyReq', (outgoing, incoming) => {
                // La API local exige el origen loopback explícito de CENTRAL.
                if (incoming.headers.origin === `http://localhost:${port}`) {
                  outgoing.setHeader('Origin', `http://127.0.0.1:${port}`)
                }
              })
            },
          },
        },
      },
      preview: { proxy: {} },
    }
  }
  const target = loopbackTarget(process.env.PULSO_WORKER_ORIGIN ?? 'http://127.0.0.1:8787', 'PULSO_WORKER_ORIGIN')
  return {
    plugins: [react()],
    // El sandbox no carga el .env del proyecto operativo.
    envDir: mode === 'pulso-local' ? false : undefined,
    server: { proxy: { '^/api/pulso(?:\\?|$)': {
      target: target.origin, changeOrigin: true,
      configure(proxy) {
        proxy.on('proxyReq', (outgoing, incoming) => {
          // Traducir solo un Origin propio; conservar el rechazo de orígenes ajenos.
          if (incoming.headers.origin === `http://${incoming.headers.host}`) {
            outgoing.setHeader('Origin', target.origin)
          }
        })
      },
    } } },
    preview: { proxy: {} },
  }
})

function cronoTarget(raw: string): URL {
  // La API Python compara Host con 127.0.0.1:<puerto>; el proxy debe enviar ambos.
  const target = /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(raw) ? URL.parse(raw) : null
  if (!target?.port) {
    throw new Error('CRONO_API_ORIGIN debe ser http://127.0.0.1:<puerto> con un puerto válido distinto de 80.')
  }
  return target
}

function loopbackTarget(raw: string, variable: string): URL {
  const target = new URL(raw)
  if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
    target.username || target.password || target.pathname !== '/' || target.search || target.hash) {
    throw new Error(`${variable} debe ser un origen HTTP de loopback.`)
  }
  return target
}
