import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'demo',
  base: './',
  publicDir: false,
  envDir: false,
  envPrefix: 'DEMO_PUBLIC_',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../dist-demo', emptyOutDir: true },
});
