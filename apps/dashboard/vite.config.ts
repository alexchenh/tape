import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), signin: fileURLToPath(new URL('./signin.html', import.meta.url)) } } },
  server: {
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        // Sign in as the dev admin by default; visit /api/dev/signin?as=member to try the app as a member instead.
        configure: (proxy) => proxy.on('proxyReq', (proxyReq, req) => {
          if (!/(^|;\s*)tape_dev_agent=/.test(req.headers.cookie ?? '')) proxyReq.setHeader('x-crowdvolt-dev-auth', '1');
        })
      }
    }
  }
});
