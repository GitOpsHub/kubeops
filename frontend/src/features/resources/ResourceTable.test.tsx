import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildResource } from '../../test/mock-api'
import { ResourceTable } from './ResourceTable'

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A `matchMedia` for a viewport this wide. */
function stubWidth(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function renderAt(width: number) {
  stubWidth(width)
  const actions = { onManifest: vi.fn(), onDelete: vi.fn(), onLogs: vi.fn(), onEvents: vi.fn() }
  render(
    <ResourceTable
      nodes={[
        buildResource({ uid: 'a', kind: 'Deployment', name: 'api', namespace: 'payments' }),
        buildResource({ uid: 'b', kind: 'ClusterRole', name: 'reader', namespace: '' }),
      ]}
      actions={actions}
    />,
  )
  return screen.getAllByRole('columnheader').map((header) => header.textContent)
}

describe('ResourceTable', () => {
  it.each([
    [1440, ['Kind', 'Name', 'Namespace', 'Health', 'Sync', 'Age', 'Row actions'], 'api'],
    [1024, ['Kind', 'Name', 'Health', 'Sync', 'Age', 'Row actions'], 'apipayments'],
    [768, ['Name', 'Health', 'Sync', 'Age', 'Row actions'], 'apiDeployment, payments'],
  ])('at %ipx keeps the row actions and moves the rest under the name', (width, headers, name) => {
    expect(renderAt(width)).toEqual(headers)
    const row = screen.getByRole('button', { name: 'Deployment api' }).closest('tr')!
    expect(within(row).getByRole('rowheader')).toHaveTextContent(name)
    expect(within(row).getByRole('button', { name: 'Logs for Deployment api' })).toBeInTheDocument()
  })
})
