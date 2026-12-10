import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The changes kept on this machine, a file each, so no two can take one number. */
/** @type {(id: string, dir?: string) => import('./calls').Keep} */
export function keepInFiles(id, dir = join(process.env.WIDGETS_KEPT ?? join(homedir(), '.widgets'), `${id}-changes`)) {
  return {
    all: async () => {
      const names = await readdir(dir).catch(() => [])
      return Promise.all(names.filter(f => /^\d+\.json$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b)).map(async f => JSON.parse(await readFile(join(dir, f), 'utf8'))))
    },
    add: async c => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, `${c.n}.json`), JSON.stringify(c), { flag: 'wx' }).catch(() => { throw new Error('something else was changed at the same time') })
    },
  }
}
