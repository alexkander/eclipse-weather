import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';

function currentCommit(): string | undefined {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return undefined;
  }
}

export default defineConfig({
  base: './',
  define: {
    __COMMIT__: JSON.stringify(currentCommit() ?? ''),
  },
  build: {
    rollupOptions: {
      input: { main: 'index.html', privacy: 'privacy.html' },
    },
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173 },
});
