import { describe, expect, it } from 'vitest'
import { pairDiffLines, type DiffLine } from './diff-lines'

const line = (kind: DiffLine['kind'], text: string): DiffLine => ({ kind, text })
const texts = (lines: DiffLine[]) =>
  pairDiffLines(lines).map(({ left, right }) => [left?.text ?? null, right?.text ?? null])

describe('pairDiffLines', () => {
  it.each([
    ['nothing', [], []],
    [
      'a replacement beside what it replaced',
      [line('same', 'a'), line('del', 'b'), line('add', 'B'), line('same', 'c')],
      [
        ['a', 'a'],
        ['b', 'B'],
        ['c', 'c'],
      ],
    ],
    [
      'uneven runs with blanks',
      [line('del', 'a'), line('add', 'A'), line('add', 'B')],
      [
        ['a', 'A'],
        [null, 'B'],
      ],
    ],
    [
      'two adjacent changes apart',
      [line('add', 'A'), line('del', 'b')],
      [
        [null, 'A'],
        ['b', null],
      ],
    ],
  ])('lays out %s', (_, lines, expected) => {
    expect(texts(lines as DiffLine[])).toEqual(expected)
  })
})
