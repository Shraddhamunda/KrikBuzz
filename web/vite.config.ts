import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Keep small fonts as files. Our security policy does not allow them inside the CSS.
  build: { assetsInlineLimit: 0 },
  server: {
    // In development the page runs on its own port and passes API calls to the server.
    proxy: {
      '/api': 'http://localhost:3000',
      '/ws': { target: 'ws://localhost:3000', ws: true },
    },
  },
});
