export type DiffLine = {
  kind: 'same' | 'add' | 'del' | 'skip'
  text: string
  oldNo?: number
  newNo?: number
}

export type DiffPair = { left: DiffLine | null; right: DiffLine | null }

/**
 * Lays a unified diff out side by side: each run of removed lines sits beside
 * the run of added lines that replaced it, and the shorter side is left blank.
 */
export function pairDiffLines(lines: DiffLine[]): DiffPair[] {
  const pairs: DiffPair[] = []
  let removed: DiffLine[] = []
  let added: DiffLine[] = []
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1) {
      pairs.push({ left: removed[index] ?? null, right: added[index] ?? null })
    }
    removed = []
    added = []
  }
  for (const line of lines) {
    if (line.kind === 'del') {
      // A removal after an addition starts a new change, not a longer one.
      if (added.length > 0) flush()
      removed.push(line)
    } else if (line.kind === 'add') {
      added.push(line)
    } else {
      flush()
      pairs.push({ left: line, right: line })
    }
  }
  flush()
  return pairs
}
