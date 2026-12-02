import '@testing-library/jest-dom/vitest'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ComponentIcon } from '../ComponentIcon'

// 2026-12-02 (Hosts review): software-stack groups whose component was not recognised showed a "?" square.
describe('ComponentIcon', () => {
  it('draws nothing for a component it does not recognise', () => {
    const { container } = render(<ComponentIcon componentId="no-such-component-xyz" variant="scope" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('still draws a known component', () => {
    const { container } = render(<ComponentIcon componentId="ollama" variant="scope" />)
    expect(container).not.toBeEmptyDOMElement()
  })
})
