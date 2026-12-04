import { describe, expect, it } from 'vitest'

import { modelTier } from '../modelTier'

// LANE-UIDESIGN Crew avatar (2026-12-03): the row's signal bars are the model's rung on its own vendor's
// ladder, whose length differs by vendor (the tile's fill is kept for token use); hover names the
// model. A model off the table is not given a rung.
describe('modelTier', () => {
  it('places Claude models on a four-rung ladder', () => {
    expect(modelTier('claude-haiku-5-5')).toEqual({ vendor: 'claude', short: 'Haiku', rung: 1, of: 4 })
    expect(modelTier('claude-opus-5-5')).toEqual({ vendor: 'claude', short: 'Opus', rung: 3, of: 4 })
    expect(modelTier('claude-fable-5-2')?.rung).toBe(4)
    expect(modelTier('anthropic/claude-sonnet-5-5[1m]')?.rung).toBe(2)
  })
  it('reads the size suffix of OpenAI ids, the bare id being the standard rung', () => {
    expect(modelTier('gpt-5.1-codex')).toEqual({ vendor: 'openai', short: 'GPT-5.1', rung: 3, of: 4 })
    expect(modelTier('gpt-5.1-codex-mini')?.rung).toBe(2)
    expect(modelTier('gpt-5-nano')?.rung).toBe(1)
    expect(modelTier('gpt-5.1-codex-max')?.rung).toBe(4)
    expect(modelTier('gpt-5-pro')?.rung).toBe(4)
  })
  it('names a model off the table without guessing its rung', () => {
    expect(modelTier('gpt-5.1-codex-turbo')?.rung).toBeNull()
    expect(modelTier('opencode/qwen3-32b')).toEqual({ vendor: 'qwen', short: 'Qwen', rung: null, of: null })
    expect(modelTier('claude-mystery-9')).toEqual({ vendor: 'claude', short: 'Mystery', rung: null, of: 4 })
    expect(modelTier('')).toBeNull()
    expect(modelTier(undefined)).toBeNull()
  })
})
