import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false
  },
  server: {
    host: '0.0.0.0',
    port: Number(process.env.PORT || 3000)
  }
});
