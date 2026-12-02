import { beforeEach } from 'vitest'
import { setEngineLiveSnapshot } from '@/api/engineLiveSnapshot'

/** Every test starts with no engine, so grouped reads go to the platform routes a test stubs; a test opts in by seeding one. */
beforeEach(() => setEngineLiveSnapshot(null))
