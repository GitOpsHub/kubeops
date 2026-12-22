import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import { buildCluster, mockAPI } from '../../test/mock-api'
import { renderApp } from '../../test/render'
import { draftStorageKey, serverErrorField } from './onboarding-wizard'

type User = ReturnType<typeof userEvent.setup>

afterEach(() => {
  vi.restoreAllMocks()
})

const clusters = [
  buildCluster('active', { id: 'east-1', name: 'prod-use1', location: 'us-east-1' }),
  buildCluster('active', { id: 'east-2', name: 'prod-use2', location: 'us-east-2b' }),
  buildCluster('active', {
    id: 'azure-1',
    name: 'aks-prod',
    provider: 'azure',
    sourceId: 'azure-platform',
    sourceName: 'Azure Platform',
    location: 'eastus',
  }),
]

async function next(user: User) {
  await user.click(screen.getByRole('button', { name: 'Next' }))
}

async function openWizard() {
  renderApp('/applications/new')
  const user = userEvent.setup()
  await screen.findByRole('heading', { name: 'Onboard an application' })
  return user
}

/** Names the app, keeps the default environment and region, and stops on the Targets step. */
async function reachTargets(user: User) {
  await user.type(screen.getByLabelText('Application name'), 'payments-api')
  await next(user)
  await screen.findByRole('heading', { name: 'Pick target clusters' })
}

function clusterCheckboxes() {
  return screen.queryAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))
}

describe('onboarding wizard targets', () => {
  it('lists only clusters in the chosen region until every cluster is shown', async () => {
    mockAPI({ clusters })
    const user = await openWizard()
    await reachTargets(user)

    await screen.findByRole('checkbox', { name: 'Select prod-use1' })
    expect(clusterCheckboxes()).toEqual(['Select prod-use1'])
    expect(await screen.findByText('1 of 3 clusters in us-east-1')).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Show all clusters' }))
    expect(clusterCheckboxes()).toEqual(['Select prod-use1', 'Select prod-use2', 'Select aks-prod'])
    // Ordered by provider, EKS before AKS, each row naming its own.
    const table = screen.getByRole('table', { name: 'Target clusters' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows[0]).toHaveTextContent('EKS')
    expect(rows[1]).toHaveTextContent('EKS')
    expect(rows[2]).toHaveTextContent('AKS, Azure Platform')

    await user.type(screen.getByRole('searchbox', { name: 'Search clusters' }), 'aks')
    expect(clusterCheckboxes()).toEqual(['Select aks-prod'])
  })

  it('follows a region change back on the Application step, zones included', async () => {
    mockAPI({ clusters })
    const user = await openWizard()
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox', { name: 'Select prod-use1' }))
    expect(screen.getByText('1 selected')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await user.selectOptions(screen.getByLabelText('Region'), 'us-east-2')
    await next(user)

    await screen.findByRole('checkbox', { name: 'Select prod-use2' })
    expect(clusterCheckboxes()).toEqual(['Select prod-use2'])
    // The earlier pick stays selected even though the filter hides it.
    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByText('1 selected cluster is not shown')).toBeInTheDocument()
  })

  it('offers every region when the chosen one has no clusters', async () => {
    mockAPI({ clusters: [clusters[2]] })
    const user = await openWizard()
    await reachTargets(user)

    expect(await screen.findByText('No clusters in us-east-1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Include every region' }))
    expect(screen.getByRole('switch', { name: 'Show all clusters' })).toBeChecked()
    expect(clusterCheckboxes()).toEqual(['Select aks-prod'])
  })
})

describe('onboarding wizard validation', () => {
  it('keeps the operator on a step until its fields are valid', async () => {
    mockAPI()
    const user = await openWizard()

    await next(user)
    const name = screen.getByLabelText('Application name')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription(expect.stringContaining('Enter an application name.'))
    expect(name).toHaveFocus()
    expect(screen.getByRole('heading', { name: 'Name the application' })).toBeInTheDocument()

    await user.type(name, 'Payments')
    // Editing clears the error until the next attempt.
    expect(name).not.toHaveAttribute('aria-invalid')
    await next(user)
    expect(name).toHaveAccessibleDescription(expect.stringContaining('Use lowercase letters'))

    await user.clear(name)
    await user.type(name, 'payments-api')
    await next(user)
    const heading = await screen.findByRole('heading', { name: 'Pick target clusters' })
    expect(heading).toHaveFocus()
    const steps = within(screen.getByRole('list', { name: 'Progress' })).getAllByRole('listitem')
    expect(steps).toHaveLength(4)
    expect(steps[1]).toHaveAttribute('aria-current', 'step')
  })

  it('checks the region override as YAML before review', async () => {
    mockAPI()
    const user = await openWizard()
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)

    const editor = screen.getByLabelText('us-east-1 values override')
    expect(screen.getByText('Empty: the chart defaults apply unchanged.')).toBeInTheDocument()
    await user.type(editor, '- one')
    expect(editor).toHaveAttribute('aria-invalid', 'true')
    expect(
      screen.getByText('us-east-1 values must contain a top-level YAML mapping.'),
    ).toBeInTheDocument()
    await next(user)
    expect(screen.getByRole('heading', { name: 'Adjust values' })).toBeInTheDocument()

    await user.clear(editor)
    await user.type(editor, 'replicaCount: 3')
    expect(screen.getByText('Valid YAML, 1 top-level key')).toBeInTheDocument()
    await next(user)
    expect(await screen.findByRole('heading', { name: 'Review and onboard' })).toBeInTheDocument()
    expect(
      screen.getByText('Chart defaults, with your overrides for us-east-1'),
    ).toBeInTheDocument()
  })

  it('returns to a completed step from the progress rail', async () => {
    mockAPI()
    const user = await openWizard()
    await reachTargets(user)

    const progress = screen.getByRole('list', { name: 'Progress' })
    await user.click(within(progress).getByRole('button', { name: /Application/ }))
    expect(await screen.findByRole('heading', { name: 'Name the application' })).toHaveFocus()
    expect(screen.getByLabelText('Application name')).toHaveValue('payments-api')
  })
})

describe('onboarding release plan', () => {
  it('fills in as the form is answered', async () => {
    mockAPI({ clusters })
    const user = await openWizard()
    const plan = await screen.findByRole('list', { name: 'Release plan' })
    // The kinds come from the chart, so they are known before the name is.
    expect(await within(plan).findByText('Deployment')).toBeInTheDocument()
    expect(within(plan).getAllByText('after you name it')).toHaveLength(2)

    await user.type(screen.getByLabelText('Application name'), 'payments-api')
    expect(within(plan).getByRole('link', { name: 'GitOpsHub/payments-api' })).toHaveAttribute(
      'href',
      'https://github.com/GitOpsHub/payments-api',
    )
    expect(within(plan).getByText('payments-api-dev-us-east-1-deployment')).toBeInTheDocument()
    expect(within(plan).queryByText('after you name it')).not.toBeInTheDocument()

    await next(user)
    expect(within(plan).getByText('after you pick targets')).toBeInTheDocument()
    await user.click(await screen.findByRole('checkbox', { name: 'Select prod-use1' }))
    expect(within(plan).getByText('prod-use1')).toBeInTheDocument()
  })

  it('says what will happen, in a sentence, before it happens', async () => {
    mockAPI({ clusters })
    const user = await openWizard()
    await user.selectOptions(screen.getByLabelText('Environment'), 'prod')
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    await next(user)

    expect(
      await screen.findByText('Creates payments-api in prod, us-east-1, on 1 cluster.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit targets' }))
    expect(await screen.findByRole('heading', { name: 'Pick target clusters' })).toHaveFocus()
  })
})

describe('onboarding wizard accessibility', () => {
  it('has no axe violations on the targets and review steps', async () => {
    mockAPI({ clusters })
    const user = await openWizard()
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox'))
    expect(await axe(document.body)).toHaveNoViolations()

    await next(user)
    await next(user)
    await screen.findByRole('heading', { name: 'Review and onboard' })
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('onboarding wizard draft', () => {
  it('restores a draft from this session and can start over', async () => {
    window.sessionStorage.setItem(
      draftStorageKey,
      JSON.stringify({
        name: 'orders-api',
        environment: 'qa',
        region: 'us-east-1',
        clusterIds: [],
        regionValues: {},
        showAllClusters: false,
        step: 'values',
      }),
    )
    mockAPI()
    const user = await openWizard()

    expect(screen.getByText('Draft restored')).toBeInTheDocument()
    // No target was chosen, so the draft resumes at Targets rather than Values.
    expect(screen.getByRole('heading', { name: 'Pick target clusters' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByLabelText('Environment')).toHaveValue('qa')

    await user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(screen.getByRole('heading', { name: 'Name the application' })).toBeInTheDocument()
    expect(screen.getByLabelText('Application name')).toHaveValue('')
    expect(window.sessionStorage.getItem(draftStorageKey)).toBeNull()
  })

  it('opens a draft left on the former Scope step at Application', async () => {
    window.sessionStorage.setItem(
      draftStorageKey,
      JSON.stringify({ name: 'orders-api', environment: 'qa', region: 'us-east-2', step: 'scope' }),
    )
    mockAPI()
    await openWizard()

    expect(screen.getByLabelText('Application name')).toHaveValue('orders-api')
    expect(screen.getByLabelText('Environment')).toHaveValue('qa')
    expect(screen.getByLabelText('Region')).toHaveValue('us-east-2')
  })

  it('never keeps typed values in session storage', async () => {
    mockAPI()
    const user = await openWizard()
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)

    expect(screen.getByText(/Values overrides are not saved in drafts/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('us-east-1 values override'), 'dbPassword: hunter2')
    await waitFor(() =>
      expect(JSON.parse(window.sessionStorage.getItem(draftStorageKey) ?? '{}')).toMatchObject({
        name: 'payments-api',
        step: 'values',
        regionValues: {},
      }),
    )
    const stored = Object.keys(window.sessionStorage).map((key) =>
      window.sessionStorage.getItem(key),
    )
    expect(stored.join('\n')).not.toContain('hunter2')
  })

  it('drops values an older draft stored and restores everything else', async () => {
    window.sessionStorage.setItem(
      draftStorageKey,
      JSON.stringify({
        name: 'orders-api',
        environment: 'dev',
        region: 'us-east-1',
        clusterIds: [],
        regionValues: { 'us-east-1': 'apiToken: hunter2' },
        showAllClusters: false,
        step: 'targets',
      }),
    )
    mockAPI()
    await openWizard()

    expect(screen.getByText('Draft restored')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pick target clusters' })).toBeInTheDocument()
    // Restoring rewrites the stored draft, scrubbing what the older build kept.
    await waitFor(() =>
      expect(window.sessionStorage.getItem(draftStorageKey)).not.toContain('hunter2'),
    )
    expect(JSON.parse(window.sessionStorage.getItem(draftStorageKey) ?? '{}')).toMatchObject({
      name: 'orders-api',
      regionValues: {},
    })
  })

  it('asks again for an override a reload lost instead of dropping it', async () => {
    const { fetchMock } = mockAPI()
    const user = await openWizard()
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    await user.type(screen.getByLabelText('us-east-1 values override'), 'replicaCount: 3')
    await next(user)
    expect(
      screen.getByText('Chart defaults, with your overrides for us-east-1'),
    ).toBeInTheDocument()

    // Twice: the note has to outlive a second reload too.
    for (let reload = 0; reload < 2; reload += 1) {
      cleanup()
      renderApp('/applications/new')
      expect(await screen.findByRole('heading', { name: 'Adjust values' })).toBeInTheDocument()
      expect(
        screen.getByText(/except the values override for us-east-1\. Overrides are not saved/),
      ).toBeInTheDocument()
      expect(window.sessionStorage.getItem(draftStorageKey)).not.toContain('replicaCount')
    }

    // It cannot be stepped over by accident.
    await next(user)
    const editor = screen.getByLabelText('us-east-1 values override')
    expect(editor).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('heading', { name: 'Adjust values' })).toBeInTheDocument()

    await user.type(editor, 'replicaCount: 4')
    await next(user)
    await user.click(await screen.findByRole('button', { name: 'Onboard to 1 cluster' }))
    expect(await screen.findByText('payments-api onboarding started')).toBeInTheDocument()
    const body = fetchMock.mock.calls.find(
      ([request, init]) =>
        init?.method === 'POST' && String(request).endsWith('/application-onboardings'),
    )?.[1]?.body
    expect(JSON.parse(String(body)).regionValues).toEqual({ 'us-east-1': 'replicaCount: 4' })
  })

  it('goes on with the chart defaults only when told to', async () => {
    window.sessionStorage.setItem(
      draftStorageKey,
      JSON.stringify({
        name: 'orders-api',
        environment: 'dev',
        region: 'us-east-1',
        clusterIds: ['cluster-1'],
        // As an older build stored it, text and all.
        regionValues: { 'us-east-1': 'apiToken: hunter2' },
        step: 'review',
      }),
    )
    mockAPI()
    const user = await openWizard()

    expect(screen.getByRole('heading', { name: 'Adjust values' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use the chart defaults' }))
    expect(screen.queryByText(/except the values override/)).not.toBeInTheDocument()
    await next(user)
    expect(await screen.findByText('Chart defaults, unchanged')).toBeInTheDocument()
  })

  it('saves progress as the operator types and clears it once onboarded', async () => {
    mockAPI()
    const user = await openWizard()
    await reachTargets(user)
    expect(JSON.parse(window.sessionStorage.getItem(draftStorageKey) ?? '{}')).toMatchObject({
      name: 'payments-api',
      step: 'targets',
    })

    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    await next(user)
    await user.click(screen.getByRole('button', { name: 'Onboard to 1 cluster' }))

    expect(await screen.findByText('payments-api onboarding started')).toBeInTheDocument()
    expect(window.sessionStorage.getItem(draftStorageKey)).toBeNull()
  })
})

describe('onboarding wizard server errors', () => {
  async function submitWith(status: number, error: string) {
    const { fetchMock } = mockAPI()
    const fallback = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) => {
      if (init?.method === 'POST') return Response.json({ error }, { status })
      return fallback(request, init)
    })
    const user = await openWizard()
    await reachTargets(user)
    await user.click(await screen.findByRole('checkbox'))
    await next(user)
    await next(user)
    await user.click(screen.getByRole('button', { name: 'Onboard to 1 cluster' }))
    return user
  }

  it('sends a conflict on the name back to the Application step', async () => {
    const user = await submitWith(
      409,
      'payments-api is already onboarded in namespace payments-api-dev-us-east-1; sync it instead, or offboard it first',
    )

    const name = await screen.findByLabelText('Application name')
    await waitFor(() => expect(name).toHaveFocus())
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription(
      expect.stringContaining('Payments-api is already onboarded'),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.type(name, '-v2')
    expect(name).not.toHaveAttribute('aria-invalid')
  })

  it('sends an Argo CD target problem back to the Targets step', async () => {
    await submitWith(422, 'cluster "prod-us-east" does not have an Argo CD target configured')

    expect(await screen.findByRole('heading', { name: 'Pick target clusters' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Cluster "prod-us-east" does not have an Argo CD target configured.',
    )
  })

  it('keeps unrecognised failures as a form-level alert on review', async () => {
    await submitWith(502, 'GitHub could not create the values repository')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub could not create the values repository',
    )
    expect(screen.getByRole('heading', { name: 'Review and onboard' })).toBeInTheDocument()
  })
})

describe('serverErrorField', () => {
  it.each([
    [422, 'name must be a lowercase DNS label', 'name'],
    [
      422,
      'application name plus environment and region must fit in a 63-character DNS label',
      'name',
    ],
    [409, 'payments-api is already onboarded in namespace x; sync it instead', 'name'],
    [422, 'environment must be dev, qa, or prod', 'environment'],
    [422, 'region must be us-east-1 or us-east-2', 'region'],
    [422, 'at least one target cluster is required', 'clusters'],
    [422, 'removed clusters cannot receive applications', 'clusters'],
    [422, 'us-east-1 values must contain valid YAML', 'values'],
    [422, 'valuesYaml must contain valid YAML', null],
    [422, 'application onboarding is not configured', null],
    [500, 'name must be a lowercase DNS label', null],
  ])('%i %s → %s', (status, message, field) => {
    expect(serverErrorField(status, message)).toBe(field)
  })
})
