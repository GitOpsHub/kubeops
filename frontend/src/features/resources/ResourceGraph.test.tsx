import { useState } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import type { ResourceNode } from '../../api/onboarding'
import { ToastProvider } from '../../components/ui/Toast'
import { emptyResourceFilters } from '../../lib/resource-graph'
import { buildResource, buildTarget, mockAPI } from '../../test/mock-api'
import { ResourceExplorer } from './ResourceExplorer'
import { ResourceGraph } from './ResourceGraph'
import { healthFlashMs } from './useHealthFlash'

const fixture: ResourceNode[] = [
  buildResource({ uid: 'dep', kind: 'Deployment', name: 'api' }),
  buildResource({
    uid: 'rs',
    kind: 'ReplicaSet',
    name: 'api-7d9f8',
    parentUid: 'dep',
    syncStatus: '',
  }),
  buildResource({
    uid: 'pod-a',
    kind: 'Pod',
    name: 'api-7d9f8-aaaaa',
    parentUid: 'rs',
    syncStatus: '',
  }),
  buildResource({
    uid: 'pod-b',
    kind: 'Pod',
    name: 'api-7d9f8-bbbbb',
    parentUid: 'rs',
    syncStatus: '',
    healthStatus: 'Degraded',
    info: [{ name: 'Status Reason', value: 'CrashLoopBackOff' }],
  }),
  buildResource({
    uid: 'svc',
    group: '',
    kind: 'Service',
    name: 'api-svc',
    healthStatus: 'Progressing',
    syncStatus: 'OutOfSync',
  }),
  buildResource({ uid: 'cm', group: '', kind: 'ConfigMap', name: 'api-config' }),
]

type GraphProps = Partial<Parameters<typeof ResourceGraph>[0]>

/** The explorer owns the filters; this stands in for it. */
function Graph(props: GraphProps & { actions: Parameters<typeof ResourceGraph>[0]['actions'] }) {
  const [filters, setFilters] = useState(emptyResourceFilters)
  return (
    <ResourceGraph
      nodes={fixture}
      label="Resources on prod"
      filters={filters}
      onFilters={setFilters}
      {...props}
    />
  )
}

function renderGraph(props: GraphProps = {}) {
  const actions = { onManifest: vi.fn(), onDelete: vi.fn(), onLogs: vi.fn(), onEvents: vi.fn() }
  const view = render(<Graph actions={actions} {...props} />)
  return { ...view, actions }
}

const cardNames = () =>
  within(screen.getByRole('list', { name: 'Resources on prod' }))
    .getAllByRole('listitem')
    .map((item) => item.querySelector('.graph-card-name')?.textContent)
const listed = () =>
  within(screen.getByRole('list', { name: 'Also managed' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

describe('resource graph', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('lists cards owner first with the reason for trouble', () => {
    renderGraph()
    expect(cardNames()).toEqual([
      'api',
      'api-7d9f8',
      'api-7d9f8-aaaaa',
      'api-7d9f8-bbbbb',
      'api-svc',
    ])
    const service = screen.getByRole('button', { name: 'Actions for Service api-svc' })
    expect(within(service).getByRole('img', { name: 'Health: Progressing' })).toBeInTheDocument()
    expect(within(service).getByText('Out of sync')).toBeInTheDocument()
    expect(
      within(screen.getByRole('button', { name: 'Actions for Pod api-7d9f8-bbbbb' })).getByText(
        'CrashLoopBackOff',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('6 resources')).toBeInTheDocument()
  })

  it('says a drifted card is degraded first, then out of sync', () => {
    renderGraph({
      nodes: [
        ...fixture,
        buildResource({
          uid: 'worker',
          kind: 'Deployment',
          name: 'worker',
          healthStatus: 'Degraded',
          syncStatus: 'OutOfSync',
        }),
        buildResource({ uid: 'w-rs', kind: 'ReplicaSet', name: 'worker-1', parentUid: 'worker' }),
      ],
    })
    const card = screen.getByRole('button', { name: 'Actions for Deployment worker' })
    expect([...card.querySelectorAll('strong')].map((note) => note.textContent)).toEqual([
      'Degraded',
      'Out of sync',
    ])
  })

  it('lists configuration nothing points at under the tree', async () => {
    const { actions } = renderGraph()
    expect(listed()).toEqual(['ConfigMapapi-config'])
    await userEvent.setup().click(screen.getByRole('button', { name: 'ConfigMap api-config' }))
    expect(actions.onManifest).toHaveBeenCalledWith(expect.objectContaining({ uid: 'cm' }))
  })

  it('folds healthy pods into one card, and opens and closes it in place', async () => {
    const user = userEvent.setup()
    renderGraph({ nodes: [...fixture, { ...fixture[2], uid: 'pod-c', name: 'api-7d9f8-ccccc' }] })
    expect(cardNames()).toContain('2 pods healthy')
    expect(cardNames()).toContain('api-7d9f8-bbbbb')
    expect(cardNames()).not.toContain('api-7d9f8-ccccc')

    await user.click(screen.getByRole('button', { name: '2 pods healthy, show each' }))
    expect(cardNames()).toContain('api-7d9f8-ccccc')
    expect(cardNames()).not.toContain('2 pods healthy')

    await user.click(screen.getByRole('button', { name: 'Regroup' }))
    expect(cardNames()).toContain('2 pods healthy')
  })

  it('draws the way to what is unhealthy', () => {
    const { container } = renderGraph()
    // Service to Deployment to ReplicaSet to the failing pod, not to its sibling.
    expect(container.querySelectorAll('.graph-edge')).toHaveLength(4)
    expect(container.querySelectorAll('.graph-edge.is-trouble')).toHaveLength(3)
  })

  it('has no accessibility violations', async () => {
    const { container } = renderGraph({ selectedUid: 'dep', operationRunning: true })
    expect(await axe(container)).toHaveNoViolations()
  })

  it('hides ReplicaSets and pods and reports what is shown', async () => {
    const user = userEvent.setup()
    renderGraph()
    const hide = screen.getByRole('switch', { name: 'Hide pods' })

    await user.click(hide)
    expect(cardNames()).toEqual(['api', 'api-svc'])
    expect(await screen.findByText('3 of 6 resources')).toBeInTheDocument()

    await user.click(hide)
    expect(cardNames()).toHaveLength(5)
    expect(await screen.findByText('6 resources')).toBeInTheDocument()
  })

  it('filters by several kinds at once', async () => {
    const user = userEvent.setup()
    renderGraph()

    await user.click(screen.getByRole('button', { name: /^Kind/ }))
    const menu = screen.getByRole('menu')
    expect(
      within(menu)
        .getAllByRole('menuitemcheckbox')
        .map((item) => item.textContent),
    ).toEqual(['ConfigMap1', 'Deployment1', 'Pod2', 'ReplicaSet1', 'Service1'])
    // The menu stays open, so a second kind is one more click.
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: /^Pod/ }))
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: /^Service/ }))
    await user.keyboard('{Escape}')

    expect(cardNames()).toEqual(['api-7d9f8-aaaaa', 'api-7d9f8-bbbbb', 'api-svc'])
    expect(screen.getByRole('button', { name: /^Kind/ })).toHaveTextContent('Pod, Service')
    expect(await screen.findByText('3 of 6 resources')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Kind/ }))
    await user.click(screen.getByRole('menuitem', { name: 'Show all kinds' }))
    expect(cardNames()).toHaveLength(5)
  })

  it('filters by health or sync with counts per state', async () => {
    const user = userEvent.setup()
    renderGraph()

    await user.click(screen.getByRole('button', { name: /^Status/ }))
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
      'Any',
      'Healthy4',
      'Progressing1',
      'Degraded1',
      'Synced2',
      'Out of sync1',
    ])
    await user.click(screen.getByRole('menuitemradio', { name: /^Degraded/ }))
    expect(cardNames()).toEqual(['api-7d9f8-bbbbb'])

    await user.click(screen.getByRole('button', { name: /^Status/ }))
    await user.click(screen.getByRole('menuitemradio', { name: /^Out of sync/ }))
    expect(cardNames()).toEqual(['api-svc'])
  })

  it('explains an empty result and offers to clear it', async () => {
    const user = userEvent.setup()
    renderGraph()

    await user.click(screen.getByRole('button', { name: /^Status/ }))
    await user.click(screen.getByRole('menuitemradio', { name: /^Degraded/ }))
    await user.click(screen.getByRole('switch', { name: 'Hide pods' }))

    expect(screen.getByText('No resources match these filters')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Resources on prod' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(cardNames()).toHaveLength(5)
    expect(screen.getByRole('switch', { name: 'Hide pods' })).not.toBeChecked()
  })

  it('dims search misses instead of removing them', async () => {
    const user = userEvent.setup()
    renderGraph()

    await user.type(screen.getByRole('searchbox', { name: 'Search resources' }), 'bbbbb')
    expect(cardNames()).toHaveLength(5)
    const dimmed = [...document.querySelectorAll('.graph-card.is-dimmed .graph-card-name')].map(
      (name) => name.textContent,
    )
    expect(dimmed).not.toContain('api-7d9f8-bbbbb')
    expect(dimmed).toHaveLength(4)
    expect(await screen.findByText('1 of 6 resources matches')).toBeInTheDocument()
  })

  it('offers logs only where there are any', async () => {
    const user = userEvent.setup()
    const { actions } = renderGraph()

    await user.click(screen.getByRole('button', { name: 'Actions for Pod api-7d9f8-aaaaa' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Manifest',
      'Logs',
      'Events',
      'Delete',
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Logs' }))
    expect(actions.onLogs).toHaveBeenCalledWith(expect.objectContaining({ uid: 'pod-a' }))

    await user.click(screen.getByRole('button', { name: 'Actions for Service api-svc' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Manifest',
      'Events',
      'Delete',
    ])
  })

  it('flashes a card whose health changed, never on first render', () => {
    vi.useFakeTimers()
    const { rerender, actions } = renderGraph()
    const card = () => screen.getByRole('button', { name: 'Actions for Deployment api' })

    expect(document.querySelector('[data-changed]')).toBeNull()

    // A poll with identical health changes nothing.
    rerender(<Graph nodes={[...fixture]} actions={actions} />)
    expect(document.querySelector('[data-changed]')).toBeNull()

    const degraded = fixture.map((node) =>
      node.uid === 'dep' ? { ...node, healthStatus: 'Degraded' } : node,
    )
    rerender(<Graph nodes={degraded} actions={actions} />)
    expect(card()).toHaveAttribute('data-changed')
    expect(card()).toHaveAttribute('data-tone', 'err')
    expect(document.querySelectorAll('[data-changed]')).toHaveLength(1)

    act(() => vi.advanceTimersByTime(healthFlashMs))
    expect(card()).not.toHaveAttribute('data-changed')
  })

  it('animates edges only while a sync operation runs', () => {
    const { rerender, container, actions } = renderGraph()
    expect(container.querySelector('.graph-edges')).not.toHaveClass('is-flowing')

    rerender(<Graph operationRunning actions={actions} />)
    expect(container.querySelector('.graph-edges')).toHaveClass('is-flowing')
  })

  it('zooms from the keyboard when the canvas is focused', () => {
    renderGraph()
    const canvas = screen.getByRole('group', { name: 'Resource graph canvas' })
    const level = () => document.querySelector('.graph-zoom-value')?.textContent
    // jsdom lays nothing out, so the opening fit stops at its readable floor.
    expect(level()).toBe('85%')
    expect(canvas).toHaveAttribute('tabindex', '0')
    expect(canvas).toHaveAccessibleDescription(/press plus or minus to zoom/i)

    canvas.focus()
    fireEvent.keyDown(canvas, { key: '+' })
    fireEvent.keyDown(canvas, { key: '=' })
    expect(level()).toBe('110%')
    fireEvent.keyDown(canvas, { key: '-' })
    expect(level()).toBe('100%')
    // Ctrl/⌘ plus belongs to the browser's page zoom.
    fireEvent.keyDown(canvas, { key: '+', ctrlKey: true })
    expect(level()).toBe('100%')
    fireEvent.keyDown(canvas, { key: '0' })
    expect(level()).toBe('85%')
  })

  it('pans by dragging the background but not from a card', () => {
    renderGraph()
    const canvas = screen.getByRole('group', { name: 'Resource graph canvas' })
    canvas.scrollLeft = 0
    canvas.scrollTop = 0

    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 200, clientY: 200 })
    expect(canvas).toHaveClass('is-panning')
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 150, clientY: 170 })
    expect(canvas.scrollLeft).toBe(50)
    expect(canvas.scrollTop).toBe(30)
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(canvas).not.toHaveClass('is-panning')

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Actions for Deployment api' }), {
      button: 0,
      pointerId: 2,
    })
    expect(canvas).not.toHaveClass('is-panning')
  })
})

describe('resource graph opening zoom', () => {
  const chain = [
    buildResource({ uid: 'svc', group: '', kind: 'Service' }),
    buildResource({ uid: 'dep' }),
    buildResource({ uid: 'rs', kind: 'ReplicaSet', parentUid: 'dep' }),
    ...Array.from({ length: 24 }, (_, index) =>
      buildResource({
        uid: `pod-${index}`,
        name: `pod-${index}`,
        group: '',
        kind: 'Pod',
        parentUid: 'rs',
        // Moving, so each keeps a card of its own.
        healthStatus: 'Progressing',
      }),
    ),
  ]

  beforeEach(() => {
    // jsdom has no layout. A short rendered box is what the canvas reports once
    // it has been zoomed out, which used to drive the fit ever smaller.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120)
  })
  afterEach(() => vi.restoreAllMocks())

  it('opens at a readable size however short the canvas is', () => {
    renderGraph({ nodes: chain })
    expect(screen.getByText('85%')).toBeInTheDocument()
  })

  it('zooms further out only by hand, and Fit returns to a readable size', async () => {
    const user = userEvent.setup()
    renderGraph({ nodes: chain })
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('70%')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Fit' }))
    expect(screen.getByText('85%')).toBeInTheDocument()
  })

  it('opens on the first failure and then leaves the view alone', () => {
    const failing = chain.map((node) =>
      node.uid === 'pod-23' ? { ...node, healthStatus: 'Degraded' } : node,
    )
    const { rerender, actions } = renderGraph({ nodes: failing })
    const canvas = screen.getByRole('group', { name: 'Resource graph canvas' })
    expect(canvas.scrollTop).toBeGreaterThan(0)

    canvas.scrollTop = 7
    rerender(<Graph nodes={[...failing]} actions={actions} selectedUid="dep" />)
    expect(canvas.scrollTop).toBe(7)
  })
})

function CurrentURL() {
  const location = useLocation()
  return <output aria-label="Current URL">{location.pathname + location.search}</output>
}

function renderExplorer() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <ResourceExplorer onboardingId="onboarding-1" target={buildTarget()} />
      </ToastProvider>
      <CurrentURL />
    </MemoryRouter>,
  )
}

describe('resource explorer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps the search when switching view, and the list drops the misses', async () => {
    mockAPI({ resources: fixture })
    renderExplorer()
    const user = userEvent.setup()
    await user.type(await screen.findByRole('searchbox', { name: 'Search resources' }), 'svc')
    await user.click(screen.getByRole('radio', { name: 'List' }))

    expect(screen.getByRole('searchbox', { name: 'Search resources' })).toHaveValue('svc')
    expect(screen.getByRole('button', { name: 'Service api-svc' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Deployment api' })).not.toBeInTheDocument()
  })

  it('goes to the events of one resource', async () => {
    mockAPI({ resources: fixture })
    renderExplorer()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Actions for Service api-svc' }))
    await user.click(screen.getByRole('menuitem', { name: 'Events' }))
    const url = new URL(screen.getByLabelText('Current URL').textContent ?? '', 'http://x')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ tab: 'events', uid: 'svc' })
  })

  it('says what failed when nothing could be loaded', async () => {
    const { fetchMock } = mockAPI({ resources: [] })
    fetchMock.mockImplementation(async () =>
      Response.json({ error: 'Argo CD could not be reached' }, { status: 502 }),
    )
    renderExplorer()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Resources could not be loaded')
    expect(alert).toHaveTextContent('Argo CD could not be reached')
  })

  it('passes a running sync through to the graph', async () => {
    mockAPI({ resources: [buildResource({ uid: 'dep' })] })
    const { container } = render(
      <MemoryRouter>
        <ToastProvider>
          <ResourceExplorer onboardingId="onboarding-1" target={buildTarget()} operationRunning />
        </ToastProvider>
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: 'Actions for Deployment payments-api' })
    expect(container.querySelector('.graph-edges')).toHaveClass('is-flowing')
  })
})
