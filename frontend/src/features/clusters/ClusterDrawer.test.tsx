import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { buildCluster, mockAPI } from '../../test/mock-api'

function open(entries: string[]) {
  const router = createMemoryRouter([{ path: '*', element: <App /> }], { initialEntries: entries })
  render(<RouterProvider router={router} />)
  return router
}

const drawer = () => screen.findByRole('dialog', { name: 'prod-us-east' })
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

afterEach(() => {
  vi.restoreAllMocks()
})

describe('cluster drawer', () => {
  it.each(['name', 'row'])(
    'opens from the %s, keeps the filters, and closes on Back',
    async (how) => {
      mockAPI()
      const user = userEvent.setup()
      const router = open(['/', '/clusters?search=prod'])
      const link = await screen.findByRole('link', { name: 'prod-us-east' })
      await user.click(how === 'name' ? link : within(link.closest('tr')!).getByText('us-east-1'))

      await drawer()
      expect(router.state.location.search).toBe('?search=prod&cluster=cluster-1')
      // One step back, not two: the row did not open it a second time.
      await router.navigate(-1)
      await gone()
      expect(router.state.location).toMatchObject({ pathname: '/clusters', search: '?search=prod' })
    },
  )

  it('leaves no extra history entry behind when closed', async () => {
    mockAPI()
    const user = userEvent.setup()
    const router = open(['/', '/clusters'])
    await user.click(await screen.findByRole('link', { name: 'prod-us-east' }))
    await user.click(within(await drawer()).getByRole('button', { name: 'Close cluster details' }))
    await gone()
    expect(router.state.location).toMatchObject({ pathname: '/clusters', search: '' })
    await router.navigate(-1)
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it('opens from a link for a cluster that is not on the page, and stays on the list', async () => {
    mockAPI({ clusters: [buildCluster('active', { id: 'other', name: 'other' })] })
    const user = userEvent.setup()
    const router = open(['/', '/clusters?cluster=cluster-1'])
    await drawer()
    await user.keyboard('{Escape}')
    await gone()
    expect(router.state.location).toMatchObject({ pathname: '/clusters', search: '' })
  })

  it('still names a linked cluster when its provider cannot be reached', async () => {
    const { fetchMock } = mockAPI()
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (request, init) => {
      const url = String(request)
      if (url.includes('/details')) return Response.json({ error: 'no access' }, { status: 502 })
      // Filtered off the page, but still in the inventory.
      return original(url.replace('search=nothing', 'search=zzz'), init)
    })
    open(['/clusters?search=nothing&cluster=cluster-1'])

    const sheet = await drawer()
    expect(within(sheet).getByRole('alert')).toHaveTextContent('no access')
    expect(within(sheet).getByText('Amazon Web Services (EKS)')).toBeInTheDocument()
  })

  it('says so when a link names a cluster that does not exist', async () => {
    mockAPI()
    open(['/clusters?cluster=nope'])
    const sheet = await screen.findByRole('dialog', { name: 'Cluster details' })
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('not found')
  })

  it('opens the number field under one pool only when asked', async () => {
    mockAPI()
    const user = userEvent.setup()
    open(['/clusters?cluster=cluster-1'])
    const sheet = await drawer()
    expect(await within(sheet).findByText('3 of 1 to 10 nodes')).toBeInTheDocument()
    expect(within(sheet).queryByRole('spinbutton')).not.toBeInTheDocument()

    const scale = within(sheet).getByRole('button', { name: 'Scale workers' })
    await user.click(scale)
    expect(scale).toHaveAttribute('aria-expanded', 'true')
    const field = within(sheet).getByRole('spinbutton', { name: 'Desired nodes' })
    expect(field).toHaveValue(3)
    expect(within(sheet).getByRole('button', { name: 'Review scale' })).toBeDisabled()

    await user.clear(field)
    await user.type(field, '50{Enter}')
    expect(within(sheet).getByRole('alert')).toHaveTextContent('between 1 and 10')
  })

  it('keeps networking collapsed until it is wanted', async () => {
    mockAPI()
    const user = userEvent.setup()
    open(['/clusters?cluster=cluster-1'])
    const sheet = await drawer()
    const vpc = await within(sheet).findByText('vpc-123')
    expect(vpc).not.toBeVisible()
    await user.click(within(sheet).getByRole('heading', { name: 'Networking' }))
    expect(vpc).toBeVisible()
  })
})
