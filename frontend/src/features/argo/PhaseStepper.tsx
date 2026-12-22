import type { PhaseStep } from './operation-phases'

const stateText: Record<PhaseStep['state'], string> = {
  complete: 'done',
  current: 'in progress',
  upcoming: 'not started',
  failed: 'failed',
  skipped: 'skipped',
}

/**
 * A running sync's phases as one thin line, a segment each. The current one is
 * named in bold; a poll that brings the same phase changes nothing.
 */
export function PhaseStepper({ steps }: { steps: PhaseStep[] }) {
  return (
    <ol className="phase-stepper" aria-label="Sync progress">
      {steps.map((step) => (
        <li
          key={step.id}
          className="phase-step"
          data-state={step.state}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <span className="phase-label">{step.label}</span>
          {step.detail && <span className="phase-detail">{step.detail}</span>}
          <span className="sr-only">, {stateText[step.state]}</span>
        </li>
      ))}
    </ol>
  )
}
