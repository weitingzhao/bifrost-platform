import path from 'node:path'
import { createRequire } from 'node:module'
const resolveDependency = createRequire(import.meta.url).resolve
// bifrost-ui sits beside this checkout; a temp worktree elsewhere (ready/ landings) names it in BIFROST_UI_DIR
// (scripts/test-changed.sh sets it).
const uiDir = process.env.BIFROST_UI_DIR ?? path.resolve(__dirname, '../../bifrost-ui')
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [{ find: 'phaser', replacement: resolveDependency('phaser') }, { find: /^@bifrost\/ui\/city\/(.*)$/, replacement: path.resolve(uiDir, 'dist/city') + '/$1' }, { find: 'lucide-react', replacement: resolveDependency('lucide-react') }, { find: /^radix-ui$/, replacement: resolveDependency('radix-ui') }, { find: '@', replacement: path.resolve(__dirname, './src') }, { find: '@bifrost/ui/communication', replacement: path.resolve(uiDir, 'dist/communication/index.js') }, { find: /^@bifrost\/ui\/frame$/, replacement: path.resolve(uiDir, 'dist/frame/index.js') }],
  },
  test: {
    // Bound jsdom concurrency so loaded CI workers do not time out healthy tests.
    maxWorkers: 2,
    testTimeout: 15_000,
    globals: true,
    css: false,
    // The real clock is moved ten years ahead for every test file (TD-318).
    // webStorage: jsdom's storages on a local Node newer than CI's (.nvmrc).
    // The shell tests were written for the classic frame; a test about the Loop frame turns it on itself.
    env: { VITE_CONSOLE_DEFAULT_FRAME: 'classic' },
    setupFiles: ['./src/test/webStorage.ts', './src/test/clockShift.ts', './src/test/environmentRegistry.ts', './src/test/engineGroupRead.ts'],
    // Components need a DOM; logic tests do not. A jsdom environment per file
    // cost 324 s of worker time against 100 s of tests (2026-12-03, 389 files,
    // 6 workers), so .test.ts files run in node and a .test.ts that needs a DOM
    // says so in its first line: // @vitest-environment jsdom
    projects: [
      { extends: true, test: { name: 'dom', environment: 'jsdom', include: ['src/**/*.test.tsx'] } },
      { extends: true, test: { name: 'node', environment: 'node', include: ['src/**/*.test.ts'] } },
    ],
  },
})
