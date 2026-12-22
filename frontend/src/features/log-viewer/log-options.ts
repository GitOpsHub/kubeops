import type { Tone } from '../../lib/status'
import type { LogLevel } from './log-parse'
import type { LogStreamStatus } from './useLogStream'

export type SinceOption = 'tail' | '1m' | '5m' | '15m' | '1h' | '6h'

export const sinceOptions: { value: SinceOption; label: string; seconds?: number }[] = [
  { value: 'tail', label: 'Tail only' },
  { value: '1m', label: 'Last minute', seconds: 60 },
  { value: '5m', label: 'Last 5 minutes', seconds: 300 },
  { value: '15m', label: 'Last 15 minutes', seconds: 900 },
  { value: '1h', label: 'Last hour', seconds: 3_600 },
  { value: '6h', label: 'Last 6 hours', seconds: 21_600 },
]

export const tailOptions = [100, 500, 1_000, 5_000]

export const statusTones: Record<LogStreamStatus, Tone> = {
  idle: 'idle',
  connecting: 'info',
  live: 'ok',
  paused: 'warn',
  reconnecting: 'warn',
  ended: 'idle',
  error: 'err',
}

const statusLabels: Record<LogStreamStatus, string> = {
  idle: 'Idle',
  connecting: 'Connecting',
  live: 'Live',
  paused: 'Paused',
  reconnecting: 'Reconnecting',
  ended: 'Ended',
  error: 'Error',
}

export function streamStatusText(status: LogStreamStatus, held: number, attempt: number) {
  if (status === 'reconnecting') return `Reconnecting, attempt ${attempt}`
  if (status === 'paused' && held > 0) return `Paused, ${held.toLocaleString()} new lines held`
  return statusLabels[status]
}

export const levelLabels: Record<LogLevel, string> = {
  error: 'Error',
  warn: 'Warn',
  info: 'Info',
  debug: 'Debug',
}
