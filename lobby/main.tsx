import { openPage } from 'bifrost-sdk'
import 'bifrost-sdk/style.css'
import pack from './page'

/* The Lobby's page on this repository's own server, as it is worked on (vite.dev.config.ts). Where it runs it is the
   SDK's, with this folder plugged in. */
openPage(pack, { name: pack.name, plugged: true })
