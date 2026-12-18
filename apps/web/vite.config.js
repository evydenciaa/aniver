import {defineConfig} from 'vite';

// Production build config: zero preview or local-file middleware included in dist.
export default defineConfig({
  base: '/',
  server: {
    host: '127.0.0.1',
    fs: {deny: ['**/.env*', '**/config/local/**', '**/.git/**', '**/*.{pem,key,crt}']},
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@uppy/')) return 'admin-uppy';
          if (id.includes('yet-another-react-lightbox')) return 'gallery-lightbox';
          return undefined;
        },
      },
    },
  },
});
