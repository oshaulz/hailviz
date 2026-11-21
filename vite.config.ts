import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  // relative asset paths, so the build works from any host or sub-path
  base: './',
  server: { port: 5175, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
