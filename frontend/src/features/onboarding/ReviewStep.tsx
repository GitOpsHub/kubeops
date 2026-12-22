import { ProviderLogo } from '../../components/BrandIcons'
import { FactList } from '../../components/ui/FactList'
import { Section } from '../../components/ui/Section'
import { Status } from '../../components/ui/Status'
import { plural } from '../../lib/format'
import { clusterStatus } from '../../lib/status'
import type { PlannedResource } from './onboarding-plan'
import { deploymentScope, type StepId } from './onboarding-wizard'
import type { OnboardingWizard } from './useOnboardingWizard'

function EditButton({ step, wizard }: { step: StepId; wizard: OnboardingWizard }) {
  return (
    <button
      type="button"
      className="link-button"
      aria-label={`Edit ${step}`}
      onClick={() => wizard.goTo(step)}
    >
      Edit
    </button>
  )
}

/** The planned resources by their whole names: the authoritative list. */
function ResourceTable({ resources }: { resources: PlannedResource[] }) {
  return (
    <table className="review-resources" aria-label="Generated Kubernetes resources">
      <thead className="sr-only">
        <tr>
          <th scope="col">Resource</th>
          <th scope="col">Name</th>
        </tr>
      </thead>
      <tbody>
        {resources.map((resource) => (
          <tr key={`${resource.kind}-${resource.name}`}>
            <td>{resource.kind}</td>
            <td className="mono">
              {resource.href ? (
                <a href={resource.href} target="_blank" rel="noreferrer">
                  {resource.name}
                </a>
              ) : (
                resource.name
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Everything about to happen, each part one press from being changed. */
export function ReviewStep({ wizard }: { wizard: OnboardingWizard }) {
  const { draft, defaults, selectedClusters, resources, valuesYaml } = wizard
  const { name, environment, region } = draft
  const overridden = Boolean(draft.regionValues[region]?.trim())

  return (
    <div className="review">
      <Section
        level={3}
        title="Application"
        actions={<EditButton step="application" wizard={wizard} />}
      >
        <FactList
          items={[
            { label: 'Name', value: name, mono: true },
            { label: 'Environment', value: environment },
            { label: 'Region', value: region },
            {
              label: 'Release',
              value: `${name}-${deploymentScope(environment, region)}`,
              mono: true,
            },
            {
              label: 'Chart',
              value: defaults ? `${defaults.chartName}@${defaults.chartRevision}` : '',
              mono: true,
            },
          ]}
        />
      </Section>
      <Section
        level={3}
        title="Targets"
        meta={plural(selectedClusters.length, 'cluster')}
        actions={<EditButton step="targets" wizard={wizard} />}
      >
        <ul className="review-targets">
          {selectedClusters.map((cluster) => (
            <li key={cluster.id}>
              <ProviderLogo provider={cluster.provider} />
              <strong>{cluster.name}</strong>
              <span className="muted">{cluster.location}</span>
              <Status domain="cluster" status={clusterStatus(cluster)} />
            </li>
          ))}
        </ul>
      </Section>
      <Section level={3} title="Values" actions={<EditButton step="values" wizard={wizard} />}>
        <p>
          {overridden
            ? `Chart defaults, with your overrides for ${region}`
            : 'Chart defaults, unchanged'}
        </p>
      </Section>
      <Section
        level={3}
        title="Resources"
        meta={
          selectedClusters.length > 1 &&
          'One GitHub repository and branch; the rest on each cluster'
        }
      >
        {resources ? (
          <ResourceTable resources={resources} />
        ) : (
          <p className="muted">
            {valuesYaml
              ? 'The chart defaults could not be read, so the resources cannot be listed.'
              : 'The chart defaults are unavailable, so onboarding is disabled.'}
          </p>
        )}
      </Section>
    </div>
  )
}
