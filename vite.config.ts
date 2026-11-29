import { defineConfig } from 'vitest/config';
// @ts-expect-error plain JS module shared with the production server
import { mcApiPlugin } from './server/mc-api.mjs';

export default defineConfig({
  plugins: [mcApiPlugin()],
  server: { port: 5173, host: '127.0.0.1' },
  build: { chunkSizeWarningLimit: 1200 },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
