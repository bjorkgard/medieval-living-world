import { defineConfig } from 'vite';

// three.js is one large chunk by nature; raise the warning threshold instead of splitting.
// Relative base so the build works under GitHub Pages' /<repo>/ subpath.
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1200 },
});
