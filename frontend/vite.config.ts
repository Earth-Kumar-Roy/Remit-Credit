import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  envDir: path.resolve(import.meta.dirname, '..'),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@remit-credit/client': path.resolve(
        import.meta.dirname,
        '../packages/remit-credit-client/src/index.ts'
      ),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: (reqPath) => reqPath.replace(/^\/api/, ''),
      },
      '^/(health|tick|feed|sep12|webhook|simulate|history|risk)': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});