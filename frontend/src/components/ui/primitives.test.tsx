import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import { SyncLink, SyncLinkLegend } from '../SyncLink'
import { Banner } from './Banner'
import { DataTable, type Column } from './DataTable'
import { Dialog, DialogTitle } from './Dialog'
import { DiffView } from './DiffView'
import { ErrorState } from './ErrorState'
import { ErrorText } from './ErrorText'
import { FactList } from './FactList'
import { Menu, MenuItem } from './Menu'
import { RefreshIndicator } from './RefreshIndicator'
import { Segments } from './Segments'
import { Status } from './Status'
import { StatusCells } from './StatusCells'
import { StatusMark } from './StatusMark'
import { Stepper } from './Stepper'
import { Toolbar } from './Toolbar'

/** A `matchMedia` as on a 390px phone. */
function stubPhone() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: 390 <= Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? 0),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

describe('StatusMark', () => {
  it('draws a different shape for every tone, so colour is never the only signal', () => {
    const shapes = (['ok', 'warn', 'err', 'info', 'idle'] as const).map((tone) => {
      const { container, unmount } = render(<StatusMark tone={tone} />)
      const markup = container.querySelector('svg')!.innerHTML
      unmount()
      return markup
    })
    expect(new Set(shapes).size).toBe(5)
  })

  it('is decoration unless it stands alone', () => {
    const { rerender } = render(<StatusMark tone="err" />)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    rerender(<StatusMark tone="err" label="Failed" />)
    expect(screen.getByRole('img', { name: 'Failed' })).toBeInTheDocument()
  })
})

describe('Status', () => {
  it('prints the canonical word, and keeps a quiet one readable', () => {
    const { rerender } = render(<Status domain="sync" status="OutOfSync" />)
    expect(screen.getByText('Out of sync')).toHaveAttribute('data-tone', 'warn')
    rerender(<Status domain="health" status={null} quiet />)
    expect(screen.getByText('Unknown')).toHaveClass('sr-only')
  })
})

describe('SyncLink', () => {
  it('prints only problems but always names both axes', () => {
    const { rerender, container } = render(<SyncLink sync="Synced" health="Healthy" />)
    expect(screen.getByRole('img', { name: 'Healthy, synced' })).toBeInTheDocument()
    expect(container).toHaveTextContent('')

    rerender(<SyncLink sync="OutOfSync" health="Degraded" />)
    expect(screen.getByRole('img', { name: 'Degraded, out of sync' })).toBeInTheDocument()
    expect(screen.getByText('Degraded, out of sync')).toBeInTheDocument()

    rerender(<SyncLink sync="OutOfSync" health="Degraded" words="none" />)
    expect(container).toHaveTextContent('')
  })

  it('has an accessible legend', async () => {
    const { container } = render(<SyncLinkLegend />)
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('StatusCells', () => {
  const items = [
    { id: 'a', tone: 'ok' as const, title: 'prod-us-east, Active', to: '/clusters?cluster=a' },
    { id: 'b', tone: 'err' as const, title: 'payments-pci, Degraded', to: '/clusters?cluster=b' },
    { id: 'c', tone: 'ok' as const, title: 'old-one, Active', stale: true },
  ]

  it('links each square by name and hatches what can no longer be trusted', async () => {
    const { container } = render(
      <MemoryRouter>
        <StatusCells label="AWS Platform clusters" items={items} />
      </MemoryRouter>,
    )
    const list = screen.getByRole('list', { name: 'AWS Platform clusters' })
    expect(within(list).getByRole('link', { name: 'payments-pci, Degraded' })).toHaveAttribute(
      'href',
      '/clusters?cluster=b',
    )
    expect(within(list).getByRole('img', { name: 'old-one, Active' })).toHaveClass('is-stale')
    expect(await axe(container)).toHaveNoViolations()
  })

  it('reads a small strip as one image', () => {
    render(<StatusCells size="sm" label="Last 3 runs, 1 failed" items={items} />)
    expect(screen.getByRole('img', { name: 'Last 3 runs, 1 failed' })).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

describe('Dialog', () => {
  function FromMenu() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <Menu trigger={<button type="button">More actions</button>}>
          <MenuItem onSelect={() => setOpen(true)}>Offboard</MenuItem>
        </Menu>
        <Dialog open={open} onOpenChange={setOpen} describedBy={false}>
          <DialogTitle>Offboard payments-api?</DialogTitle>
          <button type="button">Cancel</button>
        </Dialog>
      </>
    )
  }

  it('returns focus to the menu button when a menu item opened it', async () => {
    const user = userEvent.setup()
    render(<FromMenu />)
    const trigger = screen.getByRole('button', { name: 'More actions' })
    await user.click(trigger)
    await user.click(await screen.findByRole('menuitem', { name: 'Offboard' }))
    await screen.findByRole('dialog', { name: 'Offboard payments-api?' })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})

describe('Banner', () => {
  it('gives plain information no status mark or tone, and keeps them for the rest', () => {
    const { container, rerender } = render(<Banner tone="info" title="Draft restored" />)
    expect(screen.getByRole('status')).not.toHaveAttribute('data-tone')
    expect(container.querySelector('.status-mark')).toBeNull()
    rerender(<Banner tone="error" title="Not saved" />)
    expect(screen.getByRole('alert')).toHaveAttribute('data-tone', 'err')
    expect(container.querySelector('.status-mark')).toBeInTheDocument()
  })
})

describe('Segments', () => {
  it('is a radio group with counts, moved by the arrow keys', async () => {
    function Harness() {
      const [value, setValue] = useState('all')
      return (
        <Segments
          label="Status"
          value={value}
          onChange={setValue}
          options={[
            { value: 'all', label: 'All', count: 12 },
            { value: 'failed', label: 'Failed', count: 1, tone: 'err' },
          ]}
        />
      )
    }
    const user = userEvent.setup()
    const { container } = render(<Harness />)
    const group = screen.getByRole('radiogroup', { name: 'Status' })
    expect(within(group).getByRole('radio', { name: 'All 12' })).toBeChecked()

    await user.tab()
    await user.keyboard('{ArrowRight}')
    expect(within(group).getByRole('radio', { name: 'Failed 1' })).toBeChecked()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('DataTable', () => {
  type Row = { id: string; name: string; status: 'ok' | 'err' }
  const rows: Row[] = [
    { id: '1', name: 'alpha', status: 'ok' },
    { id: '2', name: 'beta', status: 'err' },
  ]
  const columns: Column<Row>[] = [
    { id: 'open', header: '', headerLabel: 'Expand', cell: () => null },
    { id: 'name', header: 'Name', cell: (row) => row.name },
    { id: 'status', header: 'Status', cell: (row) => row.status },
  ]

  it('names each flush row by its first titled column and marks only trouble', () => {
    render(
      <DataTable
        label="Things"
        variant="flush"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        rowTone={(row) => row.status}
      />,
    )
    const [, alpha, beta] = screen.getAllByRole('row')
    expect(within(alpha).getByRole('rowheader', { name: 'alpha' })).toBeInTheDocument()
    expect(alpha).not.toHaveAttribute('data-row-tone')
    expect(beta).toHaveAttribute('data-row-tone', 'err')
  })

  it('becomes a list on a phone when it knows how to', () => {
    stubPhone()
    render(
      <DataTable
        label="Things"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        mobile={(row) => <strong>{row.name}</strong>}
      />,
    )
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Things' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
  })

  it('makes a table that has to scroll reachable and named', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
    render(<DataTable label="Things" columns={columns} rows={rows} rowKey={(row) => row.id} />)
    expect(screen.getByRole('region', { name: 'Things, scrollable' })).toHaveAttribute(
      'tabindex',
      '0',
    )
    vi.restoreAllMocks()
  })
})

describe('Toolbar', () => {
  it('announces the summary once, after it settles', async () => {
    const { rerender } = render(<Toolbar label="Filter clusters" summary="14 clusters" />)
    expect(screen.getByRole('status')).toHaveTextContent('14 clusters')
    rerender(<Toolbar label="Filter clusters" summary="4 of 14 clusters" />)
    expect(screen.getByRole('status')).toHaveTextContent(/^14 clusters$/)
    expect(await screen.findByText('4 of 14 clusters')).toBeInTheDocument()
  })
})

describe('ErrorText', () => {
  const message = 'operation error STS: AssumeRole, api error AccessDenied: Not authorized'

  it('leads with the reason and keeps the whole message reachable', async () => {
    const user = userEvent.setup()
    render(<ErrorText message={message} />)
    expect(screen.getByText('AccessDenied: Not authorized')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show full message' }))
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeInTheDocument()
  })

  it('offers nothing more when there is nothing more', () => {
    render(<ErrorText message="Quota exceeded" />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('ErrorState', () => {
  it('keeps long provider detail behind a disclosure', async () => {
    const user = userEvent.setup()
    const message = `${'operation error EKS: ListClusters, '.repeat(6)}AccessDenied: no access`
    render(<ErrorState titleAs="h2" title="Clusters could not be loaded" message={message} />)
    const alert = screen.getByRole('alert')
    expect(
      within(alert).getByRole('heading', { name: 'Clusters could not be loaded' }),
    ).toBeInTheDocument()
    expect(within(alert).getByText('AccessDenied: no access')).toBeVisible()
    expect(within(alert).getByText(message)).not.toBeVisible()
    await user.click(within(alert).getByText('Show details'))
    expect(within(alert).getByText(message)).toBeVisible()
  })
})

describe('FactList', () => {
  it('says when a value was not reported and copies a cut one whole', async () => {
    const id = 'arn:aws:eks:us-east-1:123456789012:cluster/prod-us-east'
    const { container } = render(
      <FactList
        items={[
          { label: 'Resource ID', value: id, mono: true, copy: true },
          { label: 'Nodes', value: null },
          { label: 'Region', value: 'us-east-1' },
        ]}
      />,
    )
    expect(screen.getByText(id)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy resource id' })).toBeInTheDocument()
    expect(screen.getByText('Not reported')).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('RefreshIndicator', () => {
  const at = new Date(2026, 8, 24, 14, 2).getTime()

  it.each([
    [{ lastUpdated: null, refreshing: true }, 'Loading…', 0],
    [{ lastUpdated: at, refreshing: false }, 'Updated 14:02', 0],
    [{ lastUpdated: at, refreshing: true }, 'Updated 14:02', 0],
    [{ lastUpdated: at, refreshing: false, failed: true }, 'Refresh failed, showing 14:02', 1],
    [{ lastUpdated: null, refreshing: false, failed: true }, 'Not loaded', 1],
  ])('%j reads "%s"', (props, text, marks) => {
    const { container } = render(<RefreshIndicator {...props} />)
    expect(container).toHaveTextContent(text)
    expect(container.querySelectorAll('.status-mark')).toHaveLength(marks)
  })
})

describe('Stepper', () => {
  it('is one line on a phone', () => {
    stubPhone()
    const { container } = render(
      <Stepper
        steps={[
          { id: 'app', label: 'Application' },
          { id: 'targets', label: 'Targets' },
        ]}
        current="targets"
      />,
    )
    expect(container).toHaveTextContent('Step 2 of 2: Targets')
  })
})

describe('DiffView', () => {
  const lines = [
    { kind: 'same' as const, text: 'replicas:', oldNo: 1, newNo: 1 },
    { kind: 'del' as const, text: '  min: 2', oldNo: 2 },
    { kind: 'add' as const, text: '  min: 4', newNo: 2 },
  ]

  it.each([false, true])('says what changed without colour (split: %s)', async (split) => {
    const { container } = render(<DiffView label="Values" lines={lines} split={split} />)
    const region = screen.getByRole('region', { name: 'Values' })
    expect(within(region).getByText('Added:')).toBeInTheDocument()
    expect(within(region).getByText('Removed:')).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()
  })
})
