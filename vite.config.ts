import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Remote mode — set by `npm start -- --remote`.
 *
 * Puts the face on the network so your phone and other computers can open it,
 * and forwards /bridge (WebSocket and HTTP) to the bridge, which itself stays
 * on loopback. Every forwarded request is marked, and the bridge refuses any
 * marked request that does not carry the access key — see ACCESS_KEY in
 * bridge/server.mjs. Off, this file behaves exactly as it always did.
 */
const remote = process.env.JARVIS_REMOTE === '1'
const bridgePort = Number(process.env.JARVIS_BRIDGE_PORT) || 8787

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Honour PORT so a second instance can run alongside the first. The bridge
    // only accepts sockets from localhost:5173-5199, so stay inside that range
    // or set JARVIS_ALLOWED_ORIGINS to match.
    port: Number(process.env.PORT) || 5173,
    ...(remote
      ? {
          // Every interface, and any Host name: the LAN address, the Mac's
          // .local name, a Tailscale name. The access key guards the brain.
          host: true,
          allowedHosts: true as const,
          proxy: {
            '/bridge': {
              target: `http://127.0.0.1:${bridgePort}`,
              ws: true,
              changeOrigin: true,
              headers: { 'x-jarvis-proxied': '1' },
              rewrite: (path: string) => {
                const rest = path.replace(/^\/bridge/, '')
                return rest.startsWith('/') ? rest : `/${rest}`
              },
            },
          },
        }
      : {}),
  },
  optimizeDeps: {
    // kokoro-js pulls in `phonemizer`, which carries espeak-ng as inline WASM.
    // Vite's dependency pre-bundler rewrites that initialisation and the
    // language table ends up empty — the symptom is
    // `Invalid language identifier: "en". Should be one of: .` at generate()
    // time, long after the model has loaded successfully. Serving these
    // untouched fixes it.
    exclude: ['kokoro-js', 'phonemizer', '@huggingface/transformers'],
  },
})
