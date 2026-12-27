import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? '/theo-doi-thoi-quen/' : '/',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
}));
