import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import viteAgentTag from './src/plugin/vite-agent-tag';

export default defineConfig({
  plugins: [viteAgentTag(), react()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    testTimeout: 30000,
  },
});
