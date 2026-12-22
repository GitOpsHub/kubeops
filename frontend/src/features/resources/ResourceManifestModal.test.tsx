import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildResource, mockAPI } from '../../test/mock-api'
import { ResourceManifestModal } from './ResourceManifestModal'
import { ResourceTable } from './ResourceTable'

function CurrentURL() {
  const location = useLocation()
  return <output aria-label="Current URL">{location.pathname + location.search}</output>
}

describe('resource manifest modal', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows numbered, wrappable, copyable YAML and links to the resource events', async () => {
    mockAPI({ manifest: '{"kind":"Deployment","metadata":{"name":"payments-api"}}' })
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/applications/onboarding-1?target=target-1']}>
        <Routes>
          <Route
            path="/applications/:id"
            element={
              <>
                <ResourceManifestModal
                  node={buildResource({ uid: 'uid-dep', syncStatus: 'OutOfSync' })}
                  onboardingId="onboarding-1"
                  targetId="target-1"
                  onClose={onClose}
                  onDelete={vi.fn()}
                />
                <CurrentURL />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const modal = await screen.findByRole('dialog')
    const yaml = await within(modal).findByLabelText('YAML for payments-api')
    expect(yaml).toHaveTextContent('kind: Deployment')
    expect(yaml.querySelectorAll('.code-ln')[0]).toHaveAttribute('aria-hidden', 'true')
    expect(within(modal).getByText(/^YAML.*4 lines$/)).toBeInTheDocument()
    expect(within(modal).getByText(/^out of sync$/i)).toBeInTheDocument()
    expect(within(modal).getAllByRole('button', { name: 'Close' })).toHaveLength(1)
    expect(within(modal).getByRole('button', { name: 'Delete resource' })).toBeInTheDocument()
    expect(within(modal).getByRole('button', { name: 'Copy YAML' })).toBeInTheDocument()

    const wrap = within(modal).getByRole('button', { name: 'Wrap lines' })
    expect(wrap).toHaveAttribute('aria-pressed', 'false')
    await user.click(wrap)
    expect(wrap).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(modal).getByRole('link', { name: 'View events' }))
    const landed = new URL(screen.getByLabelText('Current URL').textContent ?? '', 'http://x')
    expect(landed.pathname).toBe('/applications/onboarding-1')
    expect(Object.fromEntries(landed.searchParams)).toMatchObject({
      tab: 'events',
      target: 'target-1',
      uid: 'uid-dep',
      kind: 'Deployment',
      name: 'payments-api',
    })
    expect(onClose).toHaveBeenCalled()
  })
})

describe('resource table', () => {
  const actions = () => ({
    onManifest: vi.fn(),
    onLogs: vi.fn(),
    onEvents: vi.fn(),
    onDelete: vi.fn(),
  })
  const nodes = [
    buildResource({ uid: 'cm', group: '', kind: 'ConfigMap', name: 'config', syncStatus: '' }),
    buildResource({ uid: 'dep', syncStatus: 'OutOfSync' }),
    buildResource({
      uid: 'pod',
      group: '',
      kind: 'Pod',
      name: 'crashing',
      syncStatus: '',
      healthStatus: 'Degraded',
      info: [{ name: 'Status Reason', value: 'CrashLoopBackOff' }],
    }),
  ]
  const rowNames = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent)

  it('opens the manifest from the name and offers the rest per row', async () => {
    const handlers = actions()
    const user = userEvent.setup()
    render(<ResourceTable nodes={nodes} actions={handlers} />)

    const name = screen.getByRole('button', { name: 'Deployment payments-api' })
    const row = name.closest('tr')!
    expect(within(row).getByText(/^out of sync$/i)).toBeInTheDocument()
    await user.click(name)
    expect(handlers.onManifest).toHaveBeenCalledTimes(1)
    expect(handlers.onManifest).toHaveBeenCalledWith(expect.objectContaining({ uid: 'dep' }))

    await user.click(within(row).getByRole('button', { name: 'Logs for Deployment payments-api' }))
    expect(handlers.onLogs).toHaveBeenCalledWith(expect.objectContaining({ uid: 'dep' }))
    await user.click(
      within(row).getByRole('button', { name: 'Actions for Deployment payments-api' }),
    )
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(handlers.onDelete).toHaveBeenCalledWith(expect.objectContaining({ uid: 'dep' }))
    // Neither the button nor the menu also opened the row's manifest.
    expect(handlers.onManifest).toHaveBeenCalledTimes(1)
    // A ConfigMap has no logs.
    expect(
      screen.queryByRole('button', { name: 'Logs for ConfigMap config' }),
    ).not.toBeInTheDocument()
  })

  it('opens with trouble first and sorts by the column that is asked for', async () => {
    render(<ResourceTable nodes={nodes} actions={actions()} />)
    expect(rowNames()).toEqual(['crashingCrashLoopBackOff', 'payments-api', 'config'])
    await userEvent.setup().click(screen.getByRole('button', { name: /^Name/ }))
    expect(rowNames()).toEqual(['config', 'crashingCrashLoopBackOff', 'payments-api'])
  })

  it('has a namespace column only when there is more than one', () => {
    const { rerender } = render(<ResourceTable nodes={nodes} actions={actions()} />)
    expect(screen.queryByRole('columnheader', { name: /Namespace/ })).not.toBeInTheDocument()
    rerender(
      <ResourceTable
        nodes={[...nodes, buildResource({ uid: 'x', namespace: 'elsewhere' })]}
        actions={actions()}
      />,
    )
    expect(screen.getByRole('columnheader', { name: /Namespace/ })).toBeInTheDocument()
  })
})
