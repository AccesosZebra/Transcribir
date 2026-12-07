import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  // Solo valores PÚBLICOS: todo lo que se define aquí queda visible en el JS del navegador.
  // La API key de Gemini NO va aquí: vive en el servidor (server/index.mjs).
  define: {
    'process.env.GOOGLE_CLIENT_ID': JSON.stringify(process.env.GOOGLE_CLIENT_ID || '')
  },
  // En desarrollo, la API la sirve `npm run server` (server/index.mjs) con PORT=8080.
  server: {
    proxy: { '/api': 'http://localhost:8080', '/upload': 'http://localhost:8080' }
  }
});
