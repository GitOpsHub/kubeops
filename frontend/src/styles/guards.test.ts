/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { breakpoints as breakpointValues } from '../lib/breakpoints'

// Read from disk because Vitest stubs every stylesheet import to an empty
// string, raw or not.
const root = join(import.meta.dirname, '..')

function collect(pattern: RegExp) {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => pattern.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => [relative(root, join(root, file)), readFileSync(join(root, file), 'utf8')]),
  )
}

const stylesheets = collect(/\.css$/)
const sources = collect(/\.tsx?$/)

// Colours live in tokens.css so both themes, forced colours, and contrast
// checks have a single place to look. Brand glyphs carry their vendors' fixed
// colours by design.
const colourAllowlist = new Set(['styles/tokens.css', 'components/BrandIcons.tsx'])
const rawColour = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/g

// Mirrors lib/breakpoints.ts, so a layout never switches at a width only one
// stylesheet knows about.
const breakpoints = new Set(Object.values(breakpointValues).map((value) => `${value}px`))

function stripComments(source: string) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** The body of the first rule with exactly this selector, inside a max-width query if given. */
function rule(path: string, selector: string, maxWidth?: number) {
  let css = stripComments(stylesheets[path])
  if (maxWidth) css = css.slice(css.indexOf(`@media (max-width: ${maxWidth}px)`))
  const start = css.search(new RegExp(`(^|\\n)\\s*${selector.replace(/[.\s]/g, '\\$&')} \\{`))
  return start === -1 ? '' : css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
}

// jsdom does no layout, so the rules that keep a page inside its window are
// checked as text. Each of these was a page that scrolled sideways.
describe('layout guards', () => {
  it.each([
    ['styles/layout.css', '.page', 'grid-template-columns: minmax(0, 1fr)'],
    ['components/ui/PageHeader.css', '.page-actions', 'flex: 0 1 auto'],
    ['components/ui/Toolbar.css', '.toolbar-filters .segments', 'max-width: none', 640],
    ['app/shell.css', '.command-trigger', 'width: var(--control)', 960],
    ['features/clusters/clusters.css', '.clusters-list .cluster-location-column', 'none', 960],
    ['features/sources/sources.css', '.sources-table .source-regions-column', 'none', 960],
    ['features/sources/sources.css', '.run-started', 'white-space: nowrap'],
  ])('%s keeps %s at %s', (path, selector, declaration, width?: string | number) => {
    expect(rule(path, selector, width as number | undefined)).toContain(declaration)
  })
})

describe('style guards', () => {
  it('keeps raw colours inside the token sheet', () => {
    const offenders = Object.entries({ ...stylesheets, ...sources })
      .filter(([path]) => !colourAllowlist.has(path))
      .flatMap(([path, source]) =>
        (stripComments(source).match(rawColour) ?? []).map((match) => `${path}: ${match}`),
      )

    expect(offenders).toEqual([])
  })

  it('only uses the shared breakpoints in width media queries', () => {
    const offenders = Object.entries(stylesheets).flatMap(([path, source]) =>
      [...stripComments(source).matchAll(/@media[^{]*/g)].flatMap(([query]) =>
        [...query.matchAll(/(?:min|max)-width:\s*([\d.]+\w*)/g)]
          .filter(([, value]) => !breakpoints.has(value))
          .map(([, value]) => `${path}: ${query.trim()} (${value})`),
      ),
    )

    expect(offenders).toEqual([])
  })
})
