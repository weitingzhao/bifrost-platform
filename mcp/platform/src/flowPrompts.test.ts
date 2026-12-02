// MCP plan E (2026-12-02): the platform server offered no prompts; the common flows were only a document an
// agent had to think of opening. Each prompt is a section of AGENT_FLOWS.md, read as it stands.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flowSection } from './flowPrompts.js'

const doc = '# t\n\n## 一、开工\n\nstep one\n\n## 二、发信和交接\n\nsend\n'

test('a section runs to the next heading and a missing heading is null', () => {
  assert.equal(flowSection(doc, '## 一、开工'), '## 一、开工\n\nstep one')
  assert.equal(flowSection(doc, '## 九、没有'), null)
})
