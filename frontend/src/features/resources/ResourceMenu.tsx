import type { ReactNode } from 'react'
import { isLoggableKind } from '../../api/argo'
import type { ResourceNode } from '../../api/onboarding'
import { Menu, MenuItem, MenuSeparator } from '../../components/ui/Menu'

/** What can be done with a resource, the same wherever it is shown. */
export type ResourceActions = {
  onManifest: (node: ResourceNode) => void
  onLogs: (node: ResourceNode) => void
  onEvents: (node: ResourceNode) => void
  onDelete: (node: ResourceNode) => void
}

type Props = {
  node: ResourceNode
  actions: ResourceActions
  trigger: ReactNode
  /** Leaves Logs out where a button beside the menu already offers them. */
  withLogs?: boolean
}

export function ResourceMenu({ node, actions, trigger, withLogs = true }: Props) {
  return (
    <Menu trigger={trigger}>
      <MenuItem onSelect={() => actions.onManifest(node)}>Manifest</MenuItem>
      {withLogs && isLoggableKind(node.kind) && (
        <MenuItem onSelect={() => actions.onLogs(node)}>Logs</MenuItem>
      )}
      <MenuItem onSelect={() => actions.onEvents(node)}>Events</MenuItem>
      <MenuSeparator />
      <MenuItem danger onSelect={() => actions.onDelete(node)}>
        Delete
      </MenuItem>
    </Menu>
  )
}
