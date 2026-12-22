import type { ApplicationDeployment, ApplicationOnboarding } from '../../api/onboarding'
import { imageTag } from '../../lib/format'
import { normalise, rollupState, statusMeta, statusWord, type Tone } from '../../lib/status'
import type { ApplicationGroup } from './application-groups'

/**
 * The promotion matrix: one application per row, one environment per column.
 * Everything a cell says is derived here so the table and the phone list
 * cannot disagree.
 */

type Problem = { tone: Tone; word: string; count: number }

/** The targets sharing the release's worst value on one axis, unless it is the settled one. */
function axisProblem(
  targets: ApplicationDeployment[],
  axis: 'health' | 'sync',
  worst: string,
): Problem | null {
  const meta = statusMeta(axis, worst)
  if (meta.tone === 'ok') return null
  const unknown = meta.label === 'Unknown'
  const value = (target: ApplicationDeployment) =>
    axis === 'health' ? target.healthStatus : target.syncStatus
  return {
    tone: meta.tone,
    word: unknown ? `${axis} unknown` : statusWord(axis, worst).toLowerCase(),
    count: targets.filter((target) => statusMeta(axis, value(target)).label === meta.label).length,
  }
}

function capitalise(text: string) {
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

export type ReleaseStanding = {
  sync: string
  health: string
  tone: Tone
  /** The rollout itself failed and health does not say so; the glyph cannot show it. */
  failed: boolean
  /** The one thing to know, e.g. "Degraded on 1 of 3"; empty when settled. */
  reason: string
  /** Every axis that is off, or "healthy, synced". For names and tooltips. */
  detail: string
}

/**
 * How a release is doing across its targets. Health comes before sync because
 * a broken workload matters more than a drifted one; the glyph beside the
 * reason still shows both.
 */
export function releaseStanding(record: ApplicationOnboarding): ReleaseStanding {
  const { targets } = record
  const { syncStatus: sync, healthStatus: health } = rollupState(targets)
  if (record.status === 'offboarded') {
    // Its resources are missing because they were removed on purpose, which is
    // not the fault the glyph would otherwise draw.
    return {
      sync: 'Unknown',
      health: 'Unknown',
      tone: 'idle',
      failed: false,
      reason: 'Offboarded',
      detail: 'offboarded',
    }
  }
  if (targets.length === 0) {
    const failed = record.status === 'failed'
    const reason = failed ? 'Failed, no targets' : 'No targets'
    const tone = failed ? 'err' : 'idle'
    return { sync, health, tone, failed, reason, detail: reason.toLowerCase() }
  }

  const share = ({ word, count }: Problem) =>
    targets.length === 1 ? word : `${word} on ${count} of ${targets.length}`
  const healthProblem = axisProblem(targets, 'health', health)
  const syncProblem = axisProblem(targets, 'sync', sync)
  const failures = targets.filter((target) => target.status === 'failed').length
  // Only worth its own word when health does not already explain it. Unknown
  // health explains nothing.
  const explained = healthProblem?.tone === 'err'
  const failure: Problem | null =
    failures > 0 && !explained ? { tone: 'err', word: 'failed', count: failures } : null

  const problems = [failure, healthProblem, syncProblem].filter((item) => item !== null)
  const bothUnknown =
    !failure && healthProblem?.word === 'health unknown' && syncProblem?.word === 'sync unknown'
  return {
    sync,
    health,
    tone: problems[0]?.tone ?? 'ok',
    failed: failure !== null,
    reason: bothUnknown
      ? capitalise(share({ ...healthProblem!, word: 'unknown' }))
      : problems.length > 0
        ? capitalise(share(problems[0]))
        : '',
    detail: problems.length > 0 ? problems.map(share).join(', ') : 'healthy, synced',
  }
}

export type MatrixRelease = ReleaseStanding & {
  id: string
  environment: string
  /** Only when the environment holds more than one release of the application. */
  region: string
  tag: string
  /** The next environment along that runs something else, or ''. */
  differsFrom: string
  /** What the link is called: the whole cell, in words. */
  label: string
}

export type MatrixCell = { environment: string; releases: MatrixRelease[] }

/**
 * One application's releases laid out by environment, in promotion order. A tag
 * is marked in the earlier environment when the next one runs another: that is
 * a change still waiting to be promoted.
 */
export function matrixCells(group: ApplicationGroup, environments: string[]): MatrixCell[] {
  const deployed = environments
    .map((environment) => ({
      environment,
      records: group.records.filter((record) => record.environment === environment),
    }))
    .filter((entry) => entry.records.length > 0)

  return environments.map((environment) => {
    const index = deployed.findIndex((entry) => entry.environment === environment)
    if (index === -1) return { environment, releases: [] }
    const { records } = deployed[index]
    const next = deployed[index + 1]
    const nextTags = (next?.records ?? []).map((record) => imageTag(record.image)).filter(Boolean)

    return {
      environment,
      releases: records.map((record) => {
        const tag = imageTag(record.image)
        const standing = releaseStanding(record)
        const region = records.length > 1 ? record.region : ''
        const differsFrom =
          tag && next && nextTags.some((nextTag) => nextTag !== tag) ? next.environment : ''
        return {
          ...standing,
          id: record.id,
          environment,
          region,
          tag,
          differsFrom,
          label: [
            `${group.name} ${[environment, region].filter(Boolean).join(' ')}: ${tag || 'version not reported'}`,
            standing.detail,
            differsFrom && `differs from ${differsFrom}`,
          ]
            .filter(Boolean)
            .join(', '),
        }
      }),
    }
  })
}

/** What the matrix's sort menu offers besides its default, worst first. */
export const sortChoices = [
  { value: 'status:desc', label: 'Healthy first' },
  { value: 'name:asc', label: 'Name, A to Z' },
  { value: 'name:desc', label: 'Name, Z to A' },
  { value: 'targets:desc', label: 'Most targets first' },
  { value: 'targets:asc', label: 'Fewest targets first' },
]

/** The row's edge mark: trouble only, from the application's own status. */
export function groupTone(group: ApplicationGroup) {
  return statusMeta('lifecycle', normalise(group.status)).tone
}
