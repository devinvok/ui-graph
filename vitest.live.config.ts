import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import viteAgentTag from './src/plugin/vite-agent-tag';

export default defineConfig({
  plugins: [viteAgentTag(), react()],
  test: { environment: 'jsdom', include: ['bench/live/*.eval.test.tsx'], testTimeout: 30 * 60_000, fileParallelism: false },
});
