import { defineConfig } from 'vite'
import console from '../vite.config'

// What Bifrost's folder takes to be built beyond the SDK's own (bifrost-sdk): its names for files, and its styles.
export default defineConfig({ plugins: console.plugins, resolve: console.resolve })
