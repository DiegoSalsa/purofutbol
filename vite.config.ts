import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { guideRequest } from './server/http.ts'

export default defineConfig({
  base: './',
  plugins: [react(), tailwind(), {
    name: 'sports-guide-api',
    configureServer(server) { server.middlewares.use(guideRequest) },
    configurePreviewServer(server) { server.middlewares.use(guideRequest) },
  }],
  build: { rolldownOptions: { input: { desktop: 'index.html', guide: 'guide.html' } } },
})
