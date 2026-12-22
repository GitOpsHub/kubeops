import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildResource } from '../../test/mock-api'
import { ResourceGraph } from './ResourceGraph'

const chain = [
  buildResource({ uid: 'svc', group: '', kind: 'Service' }),
  buildResource({ uid: 'dep' }),
  buildResource({ uid: 'rs', kind: 'ReplicaSet', parentUid: 'dep' }),
  ...Array.from({ length: 12 }, (_, index) =>
    buildResource({ uid: `pod-${index}`, name: `pod-${index}`, group: '', kind: 'Pod', parentUid: 'rs' }),
  ),
]

function renderGraph() {
  // jsdom has no layout. A short rendered box is what the canvas reports once
  // it has been zoomed out, which used to drive the fit ever smaller.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120)
  const noop = () => {}
  render(
    <ResourceGraph nodes={chain} onSelect={noop} onDelete={noop} onLogs={noop} label="Resources" />,
  )
}

afterEach(() => vi.restoreAllMocks())

describe('ResourceGraph zoom', () => {
  it('opens at a readable size however short the canvas is', () => {
    renderGraph()
    expect(screen.getByText('70%')).toBeInTheDocument()
  })

  it('shows the whole topology when asked to fit', async () => {
    renderGraph()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Fit' }))
    expect(screen.queryByText('70%')).not.toBeInTheDocument()
    expect(screen.getByText(/^[4-6]\d%$/)).toBeInTheDocument()
  })
})
