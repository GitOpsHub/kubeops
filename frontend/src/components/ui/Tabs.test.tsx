import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Tabs } from './Tabs'

function Harness() {
  const [active, setActive] = useState('one')
  return (
    <Tabs
      label="Details"
      activeId={active}
      onChange={setActive}
      items={[
        { id: 'one', label: 'Resources', content: <p>Resource tree</p> },
        { id: 'two', label: 'Timeline', content: <p>Events</p> },
      ]}
    />
  )
}

describe('Tabs', () => {
  it('points every tab at a panel that exists', () => {
    render(<Harness />)

    for (const tab of screen.getAllByRole('tab')) {
      const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '')
      expect(panel).not.toBeNull()
      expect(panel).toHaveAttribute('role', 'tabpanel')
    }
  })

  it('shows only the selected panel and moves with the arrow keys', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    expect(screen.getByRole('tabpanel', { name: 'Resources' })).toHaveTextContent('Resource tree')
    expect(screen.queryByText('Events')).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Resources' }))
    await user.keyboard('{ArrowRight}')

    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Timeline' })).toHaveFocus()
    expect(screen.getByRole('tabpanel', { name: 'Timeline' })).toHaveTextContent('Events')
    expect(screen.queryByText('Resource tree')).not.toBeInTheDocument()
  })
})

describe('Tabs on a narrow strip', () => {
  it('scrolls a selected tab that starts out of sight into the strip', () => {
    // jsdom has no layout: give each tab a 100px slot and the strip 150px.
    const place = (element: HTMLElement, left: number, width: number) => {
      Object.defineProperty(element, 'offsetLeft', { configurable: true, value: left })
      Object.defineProperty(element, 'offsetWidth', { configurable: true, value: width })
      Object.defineProperty(element, 'clientWidth', { configurable: true, value: width })
    }
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, content: id }))
    const { rerender } = render(
      <Tabs label="Details" activeId="a" onChange={() => {}} items={items} />,
    )
    const list = screen.getByRole('tablist')
    place(list, 0, 150)
    screen.getAllByRole('tab').forEach((tab, index) => place(tab, index * 100, 100))

    rerender(<Tabs label="Details" activeId="d" onChange={() => {}} items={items} />)
    expect(list.scrollLeft).toBe(250)
    rerender(<Tabs label="Details" activeId="b" onChange={() => {}} items={items} />)
    expect(list.scrollLeft).toBe(100)
  })
})

describe('Tabs with context', () => {
  it('counts a tab only when the number is known', () => {
    render(
      <Tabs
        label="Details"
        activeId="a"
        onChange={() => {}}
        end="prod-us-east"
        items={[
          { id: 'a', label: 'Events', content: 'a', count: 3, tone: 'warn' },
          { id: 'b', label: 'Logs', content: 'b' },
        ]}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Events 3' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Logs' })).toBeInTheDocument()
    expect(screen.getByText('prod-us-east')).toBeInTheDocument()
  })
})
