import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // The repo's .env, shared with the server.
  const env = loadEnv(mode, '../..', '')
  const api = env['ADMIN_API_URL'] || `http://localhost:${env['PORT'] || 3000}`

  return {
    // The server serves the build under /admin/, beside the API, so the two share an origin and
    // session cookies never cross sites.
    base: '/admin/',
    plugins: [react(), tailwindcss()],
    build: {
      // Laid out as served, so Workers static assets can use dist/ directly.
      outDir: 'dist/admin',
      emptyOutDir: true,
      sourcemap: true,
    },
    server: {
      port: 5173,
      strictPort: true,
      // The same origin in development too. Add http://localhost:5173 to TRUSTED_ORIGINS, because the
      // browser still sends that as the Origin of each request.
      proxy: {
        '/api': { target: api },
        '/media': { target: api },
        // The website's list of themes, for Settings, Appearance. The API server passes it on.
        '/funa-cms-themes.json': { target: api },
      },
    },
  }
})
