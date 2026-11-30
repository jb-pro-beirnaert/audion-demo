import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The front end calls core-api through /api (no CORS); inside Compose the target is the
// core-api container, on the host it is localhost.
const coreApi = process.env.CORE_API_URL ?? 'http://localhost:3000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: coreApi,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
})
