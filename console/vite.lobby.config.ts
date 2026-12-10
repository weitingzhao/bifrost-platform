import path from 'node:path'
import { defineConfig, mergeConfig } from 'vite'
import page from './vite.config'

// The Lobby, built as an application of its own (src/lobby): served at /lobby/ from dist-lobby, by its own image
// (lobby/Dockerfile). The dev server serves it at /lobby/ beside the Console, with nothing to set.
export default defineConfig(mergeConfig(page, {
  base: '/lobby/',
  publicDir: path.resolve(__dirname, 'lobby/public'),
  build: { outDir: 'dist-lobby', emptyOutDir: true, rollupOptions: { input: path.resolve(__dirname, 'lobby/index.html') } },
}))
