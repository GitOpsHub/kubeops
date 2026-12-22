import type { LogLevel } from './log-parse'
import type { LogLine } from './useLogStream'

export type SearchOptions = { caseSensitive: boolean; regex: boolean }

export type Matcher = { pattern: RegExp | null; invalid: boolean }

/** Lines rendered in full below this; virtualised at or above it. */
export const virtualizeThreshold = 300

/** Enough to navigate; counting past this would stall typing on a 50k buffer. */
export const maxMatches = 10_000

export function buildMatcher(query: string, { caseSensitive, regex }: SearchOptions): Matcher {
  if (!query) return { pattern: null, invalid: false }
  const source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  try {
    return { pattern: new RegExp(source, caseSensitive ? 'g' : 'gi'), invalid: false }
  } catch {
    return { pattern: null, invalid: true }
  }
}

export type MatchRange = { start: number; end: number }
export type Match = MatchRange & { row: number }

/** Every match in display order, as the row it is on and its offsets. */
export function findMatches(texts: string[], pattern: RegExp | null): Match[] {
  const matches: Match[] = []
  if (!pattern) return matches
  for (let row = 0; row < texts.length && matches.length < maxMatches; row += 1) {
    pattern.lastIndex = 0
    const message = texts[row]
    let found: RegExpExecArray | null
    while ((found = pattern.exec(message)) && matches.length < maxMatches) {
      // A pattern such as `a*` matches the empty string; step past it rather
      // than loop forever, and do not highlight nothing.
      if (found[0].length === 0) {
        pattern.lastIndex += 1
        continue
      }
      matches.push({ row, start: found.index, end: found.index + found[0].length })
    }
  }
  return matches
}

/** The pod column never grows past this; longer suffixes keep their tail. */
export const maxPodLabelLength = 16

/**
 * What every pod name starts with, cut back to a `-` so a label never begins
 * mid-token. Sibling pods then read by what tells them apart — `x7k2p` for a
 * ReplicaSet's pods, `a1b2c-x7k2p` across two ReplicaSets mid-rollout, `0` for
 * a StatefulSet. With a single pod there is nothing to compare against, so the
 * workload's own name (`fallback`) is stripped instead.
 */
export function podNamePrefix(pods: string[], fallback = ''): string {
  const distinct = [...new Set(pods.filter(Boolean))]
  if (distinct.length < 2) {
    const [only] = distinct
    return only && fallback && only.startsWith(fallback) && only.length > fallback.length
      ? fallback
      : ''
  }
  let shared = distinct[0]
  for (const pod of distinct.slice(1)) {
    let length = 0
    while (length < shared.length && shared[length] === pod[length]) length += 1
    shared = shared.slice(0, length)
  }
  return shared.slice(0, shared.lastIndexOf('-') + 1)
}

/** A pod's distinguishing label: the prefix stripped, and at most `max` characters. */
export function shortPodName(pod: string, prefix: string, max = maxPodLabelLength) {
  const short =
    prefix && pod.startsWith(prefix) && pod.length > prefix.length ? pod.slice(prefix.length) : pod
  // The tail is kept: it is the random part that tells siblings apart.
  return short.length > max ? `…${short.slice(-(max - 1))}` : short
}

/** Wall-clock time to the millisecond; the full timestamp is in the title. */
export function formatLogTime(timestamp?: string) {
  if (!timestamp) return ''
  const date = new Date(timestamp.replace(/(\.\d{3})\d+/, '$1'))
  if (Number.isNaN(date.getTime())) return timestamp
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return (
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `.${pad(date.getMilliseconds(), 3)}`
  )
}

/** A line as it is read: `fieldsAt` is where its muted `key=value` tail starts. */
export type DisplayLine = { text: string; fieldsAt: number; levelWord: string }

const messageKeys = ['msg', 'message']
// Shown in the time column and as the level word, so not repeated as fields.
const timeKeys = ['time', 'ts', 'timestamp', '@timestamp']
const levelKeys = ['level', 'severity', 'lvl', 'loglevel', 'log.level', 'levelname']
const levelWords: Partial<Record<LogLevel, string>> = { error: 'Error', warn: 'Warn' }
const ownLevelWord = /\b(fatal|panic|crit|critical|error|err|warn|warning)\b/i

function fieldValue(value: unknown) {
  if (typeof value === 'string')
    return /[\s"=]/.test(value) || !value ? JSON.stringify(value) : value
  return JSON.stringify(value) ?? ''
}

function describeLine(line: LogLine): DisplayLine {
  const { json } = line
  if (json) {
    const messageKey = messageKeys.find((key) => typeof json[key] === 'string' && json[key])
    const text = messageKey ? String(json[messageKey]) : ''
    const hidden = [messageKey, ...(line.timestamp ? timeKeys : [])]
    const fields = Object.entries(json)
      .filter(([key]) => !hidden.includes(key))
      // An info or debug level has no word of its own, so it stays a field.
      .filter(([key]) => !(line.level && levelWords[line.level] && levelKeys.includes(key)))
      .map(([key, value]) => `${key}=${fieldValue(value)}`)
      .join(' ')
    return {
      text: [text, fields].filter(Boolean).join('  '),
      fieldsAt: text.length,
      levelWord: (line.level && levelWords[line.level]) ?? '',
    }
  }
  return sourceLine(line)
}

/** The line exactly as logged, with a level word only when it has none. */
function sourceLine(line: LogLine): DisplayLine {
  const word = (line.level && levelWords[line.level]) ?? ''
  return {
    text: line.message,
    fieldsAt: line.message.length,
    levelWord: ownLevelWord.test(line.message.slice(0, 80)) ? '' : word,
  }
}

// Every new line re-derives the whole list, so each is only described once.
const described = new WeakMap<LogLine, DisplayLine>()

/** What the viewer shows and searches. Copy and download use the source. */
export function displayLine(line: LogLine, rawJson = false): DisplayLine {
  if (rawJson) return sourceLine(line)
  let display = described.get(line)
  if (!display) {
    display = describeLine(line)
    described.set(line, display)
  }
  return display
}

export function formatLogText(
  lines: LogLine[],
  { timestamps = true, pods = true }: { timestamps?: boolean; pods?: boolean } = {},
) {
  return lines
    .map((line) =>
      [timestamps && line.timestamp, pods && line.podName && `[${line.podName}]`, line.message]
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
}

export function levelCounts(lines: LogLine[]) {
  const counts: Record<LogLevel, number> = { error: 0, warn: 0, info: 0, debug: 0 }
  for (const line of lines) if (line.level) counts[line.level] += 1
  return counts
}

/** `payments-api-abc-2026-09-24T101500.log` — sortable and filesystem-safe. */
export function logFileName(name: string, container?: string, now = new Date()) {
  const stamp = now
    .toISOString()
    .replace(/[:]/g, '')
    .replace(/\.\d+Z$/, '')
  const base = [name, container].filter(Boolean).join('-')
  return `${base.replace(/[^a-zA-Z0-9._-]/g, '_')}-${stamp}.log`
}

/** Saves text as a file without a round trip to the server. */
export function downloadText(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  // Revoked on the next task: some browsers start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
