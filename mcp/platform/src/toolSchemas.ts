import { z } from 'zod'

/** Parameter schemas several tool modules share. */
export const SHA = z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA')
export const REPO = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'a repository name').describe('Repository name as Gitea has it')
