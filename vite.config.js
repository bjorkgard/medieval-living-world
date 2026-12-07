import { defineConfig } from 'vite';

// three.js is one large chunk by nature; raise the warning threshold instead of splitting.
export default defineConfig({
  build: { chunkSizeWarningLimit: 1200 },
});
