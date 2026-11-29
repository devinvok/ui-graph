import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import viteAgentTag from './src/plugin/vite-agent-tag';

export default defineConfig({
  plugins: [viteAgentTag(), react()],
  test: { environment: 'jsdom', include: ['bench/**/*.bench.test.tsx'], testTimeout: 60000 },
});
