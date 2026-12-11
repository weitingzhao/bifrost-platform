import { beforeEach } from 'vitest'
import { setEngineLiveSnapshot } from '@/api/engineLiveSnapshot'

/** Every test starts with no engine, so a grouped read fails as not served; a test seeds one (ENGINE_FOR_TESTS in engineAnswers.ts, or its own). */
beforeEach(() => setEngineLiveSnapshot(null))
