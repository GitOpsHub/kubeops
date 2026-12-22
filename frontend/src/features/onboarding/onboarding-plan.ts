import { parse } from 'yaml'

/**
 * What an onboarding will create, derived from the form alone so the operator
 * sees resource names before anything is committed. It mirrors the chart's
 * naming helpers (63-character DNS labels, suffixed resource names).
 */

export const dnsLabel = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/

type ChartValues = {
  fullnameOverride?: string
  serviceAccount?: { create?: boolean; name?: string }
  autoscaling?: { enabled?: boolean }
  ingress?: { enabled?: boolean }
}

export type PlannedResource = {
  kind: string
  name: string
  href?: string
}

function helmName(value: string) {
  return value.slice(0, 63).replace(/-+$/, '')
}

function suffixedResourceName(stem: string, suffix: string) {
  const maxStemLength = 62 - suffix.length
  return `${stem.slice(0, maxStemLength).replace(/-+$/, '')}-${suffix}`
}

export function plannedResources(
  applicationName: string,
  environment: string,
  region: string,
  valuesYaml: string,
  valuesRepositoryBaseUrl: string,
  valuesRevision: string,
): PlannedResource[] | null {
  if (!applicationName || !valuesYaml) return null

  let values: ChartValues
  try {
    values = (parse(valuesYaml) ?? {}) as ChartValues
  } catch {
    return null
  }

  const releaseName = helmName(`${applicationName}-${environment}-${region}`)
  const resourceStem = values.fullnameOverride?.trim()
    ? helmName(values.fullnameOverride.trim())
    : releaseName
  const serviceAccountName =
    values.serviceAccount?.name?.trim() || suffixedResourceName(resourceStem, 'serviceaccount')
  const items: PlannedResource[] = [
    { kind: 'Namespace', name: releaseName },
    { kind: 'Deployment', name: suffixedResourceName(resourceStem, 'deployment') },
    { kind: 'Service', name: suffixedResourceName(resourceStem, 'service') },
  ]

  if (values.serviceAccount?.create !== false) {
    items.push({
      kind: 'ServiceAccount',
      name: serviceAccountName,
    })
  }
  if (values.autoscaling?.enabled) {
    items.push({
      kind: 'HorizontalPodAutoscaler',
      name: suffixedResourceName(resourceStem, 'hpa'),
    })
  }
  if (values.ingress?.enabled) {
    items.push({ kind: 'Ingress', name: suffixedResourceName(resourceStem, 'ingress') })
  }
  items.push({ kind: 'Argo CD Application', name: releaseName })
  if (valuesRepositoryBaseUrl) {
    const repositoryUrl = `${valuesRepositoryBaseUrl.replace(/\/+$/, '')}/${applicationName}`
    items.push({
      kind: 'GitHub Repository',
      name: repositoryUrl,
      href: repositoryUrl,
    })
  }
  if (valuesRevision) {
    items.push({ kind: 'GitHub Branch', name: valuesRevision })
  }

  return items
}

/* Release plan ------------------------------------------------------------- */

export type PlanNode = {
  id: string
  label: string
  /** The name it will have; null until the answer it depends on is given. */
  name: string | null
  /** What a missing name is waiting for, e.g. "after you name it". */
  waiting?: string
  note?: string
  href?: string
  children?: PlanNode[]
}

export type PlanInput = {
  /** The accepted name, or '' while it is missing or invalid. */
  name: string
  environment: string
  region: string
  clusters: { id: string; name: string; location: string }[]
  valuesYaml: string
  valuesRepositoryBaseUrl: string
  valuesRevision: string
}

const afterName = 'after you name it'
// Any valid name yields the same kinds; only the names depend on the real one.
const sampleName = 'app'
const sharedKinds = new Set(['GitHub Repository', 'GitHub Branch'])
const releaseKinds = new Set([...sharedKinds, 'Argo CD Application'])

/**
 * The plan as a tree, in the order things come to be: the values repository,
 * the Argo CD application that reads it, each cluster it deploys to, and what
 * lands there. Its shape is known from the start; names fill in as the
 * operator answers.
 */
export function releasePlan(input: PlanInput): PlanNode[] {
  const { name, environment, region, clusters } = input
  const resources =
    plannedResources(
      name || sampleName,
      environment,
      region,
      input.valuesYaml,
      input.valuesRepositoryBaseUrl,
      input.valuesRevision,
    ) ?? []
  const nameOf = (kind: string) =>
    (name && resources.find((resource) => resource.kind === kind)?.name) || null
  const repository = nameOf('GitHub Repository')

  const clusterNodes: PlanNode[] = clusters.length
    ? clusters.map((cluster) => ({
        id: `cluster-${cluster.id}`,
        label: 'Cluster',
        name: cluster.name,
        note: cluster.location,
      }))
    : [{ id: 'cluster', label: 'Clusters', name: null, waiting: 'after you pick targets' }]

  const workloads = resources
    .filter((resource) => !releaseKinds.has(resource.kind))
    .map((resource) => ({
      id: resource.kind,
      label: resource.kind,
      name: name ? resource.name : null,
    }))

  return [
    {
      id: 'repository',
      label: 'Values repository',
      name: repository?.replace(/^https?:\/\/[^/]+\//, '') ?? null,
      href: repository ?? undefined,
      note: 'Reused if it exists',
      // Named but absent means the server has not said where repositories live.
      waiting: name ? 'Not reported' : afterName,
      children: [
        {
          id: 'values',
          label: input.valuesRevision ? `Values file on ${input.valuesRevision}` : 'Values file',
          name: `${environment}/${region}/values.yaml`,
        },
        {
          id: 'argo',
          label: 'Argo CD application',
          name: name ? `${name}-${environment}-${region}` : null,
          waiting: afterName,
          children: [
            ...clusterNodes,
            ...(workloads.length > 0
              ? [
                  {
                    id: 'workloads',
                    label: clusters.length > 1 ? 'On each cluster' : 'On the cluster',
                    name: '',
                    children: workloads,
                  },
                ]
              : []),
          ],
        },
      ],
    },
  ]
}

/**
 * How many things onboarding creates. The repository and its branch are made
 * once; everything else exists on every target.
 */
export function plannedCount(resources: PlannedResource[], clusterCount: number) {
  const shared = resources.filter((resource) => sharedKinds.has(resource.kind)).length
  return shared + (resources.length - shared) * Math.max(1, clusterCount)
}
