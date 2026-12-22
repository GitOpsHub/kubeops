import type { SyncOptions } from '../../api/argo'
import { plural } from '../../lib/format'

/** "a", "a and b", "a, b, and c". */
export function nameList(names: string[]) {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

/**
 * The sync the dialog is about to request, in one plain paragraph, so the
 * options read as consequences rather than as flags.
 */
export function describeSync(options: SyncOptions, clusterNames: string[], branch: string) {
  const where = nameList(clusterNames)
  if (clusterNames.length === 0) return 'Choose at least one cluster to sync.'
  const ref = branch ? `the latest commit on ${branch}` : 'the latest Git revision'
  if (options.dryRun) {
    const preview = [
      `Preview a sync of ${where} against ${ref}. Nothing on the cluster changes.`,
      `The results show what a sync would do: resources removed from Git would be ${options.prune ? 'deleted' : 'left in place'}.`,
    ]
    if (options.applyOutOfSyncOnly) {
      preview.push('Only resources that are out of sync would be applied.')
    }
    if (options.force) {
      preview.push('Resources that cannot be patched would be deleted and recreated.')
    }
    return preview.join(' ')
  }
  const sentences = [`Apply ${ref} to ${where}.`]
  sentences.push(
    options.prune
      ? 'Resources removed from Git are deleted.'
      : 'Resources removed from Git are left in place, unless the automated sync policy prunes them.',
  )
  if (options.applyOutOfSyncOnly) sentences.push('Only resources that are out of sync are applied.')
  if (options.force) sentences.push('Resources that cannot be patched are deleted and recreated.')
  return sentences.join(' ')
}

/** The confirm button: what happens, and to how much. */
export function syncActionLabel(dryRun: boolean, targetCount: number) {
  const targets = plural(targetCount, 'target')
  return dryRun ? `Dry run on ${targets}` : `Sync ${targets}`
}
