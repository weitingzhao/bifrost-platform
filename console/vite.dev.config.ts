import { defineConfig, mergeConfig, type Plugin } from 'vite'
import page from './vite.config'

/** /lobby/widgets.json, which the Lobby's build makes a file of. */
const widgetsList = (): Plugin => ({
  name: 'widgets-list',
  configureServer: server => { server.middlewares.use('/lobby/widgets.json', (_, res) => void server.ssrLoadModule('/src/pages/brief/told.ts').then(m => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(m.default)) })) },
})

// One dev server for the two applications: the Console at /, the Lobby at /lobby/, as one host serves them.
export default defineConfig(mergeConfig(page, { plugins: [widgetsList()] }))
