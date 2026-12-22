import type { ReactNode } from 'react'
import type { LogResourceRef } from '../../api/argo'
import type { ResourceNode } from '../../api/onboarding'
import { groupByKind, resourceKey } from './loggable'

type PickerProps = {
  label: string
  /** Read before the value, e.g. the kind in "Deployment payments-api". */
  prefix?: string
  value: string
  disabled?: boolean
  onChange: (value: string) => void
  children: ReactNode
}

/** One step of the path at the top of the viewer. */
export function LogPicker({ label, prefix, value, disabled, onChange, children }: PickerProps) {
  return (
    <span className="log-crumb">
      {prefix && (
        <span className="log-crumb-kind" aria-hidden="true">
          {prefix}
        </span>
      )}
      <select
        className="select"
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </span>
  )
}

type ResourcePickerProps = {
  resource: LogResourceRef | null
  candidates: ResourceNode[]
  disabled?: boolean
  onPick: (resource: ResourceNode) => void
}

export function ResourcePicker({ resource, candidates, disabled, onPick }: ResourcePickerProps) {
  const value = resource ? resourceKey(resource) : ''
  return (
    <LogPicker
      label="Resource"
      prefix={resource?.kind}
      value={value}
      disabled={disabled}
      onChange={(next) => {
        const chosen = candidates.find((node) => resourceKey(node) === next)
        if (chosen) onPick(chosen)
      }}
    >
      {/* A linked pod may be gone from the tree and still have logs. */}
      {resource && !candidates.some((node) => resourceKey(node) === value) && (
        <option value={value}>{resource.name}</option>
      )}
      {groupByKind(candidates).map(({ kind, items }) => (
        <optgroup key={kind} label={kind}>
          {items.map((node) => (
            <option key={node.uid} value={resourceKey(node)}>
              {node.name}
            </option>
          ))}
        </optgroup>
      ))}
    </LogPicker>
  )
}
