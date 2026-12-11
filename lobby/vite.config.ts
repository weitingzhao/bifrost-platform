import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const ui = (file: string) => path.resolve(__dirname, '../../bifrost-ui/dist', file)

/** The names this folder's files go by. bifrost-ui is beside the repository. */
export const alias = [
  { find: '@', replacement: path.resolve(__dirname, 'src') },
  // The longer names first, or the short one would take them.
  { find: '@bifrost/ui/styles/ops-look', replacement: ui('styles/ops-look.css') },
  { find: '@bifrost/ui/styles/layout', replacement: ui('styles/layout.css') },
  { find: '@bifrost/ui/styles', replacement: ui('styles/bifrost-ui.css') },
  { find: /^@bifrost\/ui\/city\/(.*)$/, replacement: `${ui('city')}/$1` },
  { find: '@bifrost/ui/communication', replacement: ui('communication/index.js') },
  { find: '@bifrost/ui', replacement: ui('index.js') },
]

// What Bifrost's folder takes to be built beyond the SDK's own (bifrost-sdk): its names for files, and its styles.
export default defineConfig({ plugins: [react(), tailwindcss()], resolve: { alias } })
