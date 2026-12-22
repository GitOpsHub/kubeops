import { normalise, statusMeta, statusWord, type Tone } from './status'

export type SyncLine = 'synced' | 'drifted' | 'syncing' | 'unknown'

export type SyncLinkState = {
  line: SyncLine
  healthTone: Tone
  healthInFlight: boolean
  /** Everything there is to say, e.g. "Healthy, synced". The accessible name. */
  all: string
  /** Only what departs from healthy and synced; empty when nothing does. */
  problems: string
  /** The worse of the two axes, for the words' colour. */
  tone: Tone
}

const severity: Tone[] = ['err', 'warn', 'info', 'idle', 'ok']

function sentence(parts: string[]) {
  const text = parts.filter(Boolean).join(', ')
  return text ? text[0].toUpperCase() + text.slice(1) : ''
}

/**
 * Reads Argo CD's two axes separately. Health is how the workloads are; sync is
 * whether they match Git. "Degraded but synced" and "healthy but drifted" call
 * for different work, so they are never merged into one verdict.
 */
export function syncLinkState(sync: string, health: string, running = false): SyncLinkState {
  const healthMeta = statusMeta('health', health)
  const syncMeta = statusMeta('sync', sync)
  const syncKey = normalise(sync)
  const line: SyncLine =
    running || syncKey === 'progressing'
      ? 'syncing'
      : syncKey === 'synced'
        ? 'synced'
        : syncKey === 'outofsync'
          ? 'drifted'
          : 'unknown'

  const healthWord = statusWord('health', health).toLowerCase()
  const lineWord = {
    synced: 'synced',
    drifted: 'out of sync',
    syncing: 'syncing',
    unknown: 'sync unknown',
  }[line]
  const bothUnknown = healthMeta.label === 'Unknown' && line === 'unknown'
  const lineTone: Tone = { synced: 'ok', drifted: 'warn', syncing: 'info', unknown: 'idle' }[
    line
  ] as Tone

  return {
    line,
    healthTone: healthMeta.tone,
    healthInFlight: healthMeta.inFlight,
    all: bothUnknown
      ? 'Health and sync unknown'
      : sentence([healthWord === 'unknown' ? 'health unknown' : healthWord, lineWord]),
    problems: bothUnknown
      ? 'Unknown'
      : sentence([
          healthMeta.tone === 'ok' ? '' : healthWord === 'unknown' ? 'health unknown' : healthWord,
          line === 'synced' ? '' : lineWord,
        ]),
    tone: severity[
      Math.min(
        severity.indexOf(healthMeta.tone),
        severity.indexOf(running ? 'info' : line === 'unknown' ? syncMeta.tone : lineTone),
      )
    ],
  }
}
