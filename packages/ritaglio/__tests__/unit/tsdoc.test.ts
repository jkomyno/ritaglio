import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import manifest from '../../package.json'

const packageDirectory = fileURLToPath(new URL('../../', import.meta.url))
const declaration = String.raw`^export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?<kind>function\*?|const|class|interface|type|enum)\s+`
const reExport = /export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*'([^']+)'/g

interface Binding {
  /** The name a caller imports. */
  readonly exported: string
  /** The name the defining module declares it under. */
  readonly local: string
}

function bindings(clause: string): Binding[] {
  return clause
    .split(',')
    .map((part) => part.trim().replace(/^type\s+/, ''))
    .filter(Boolean)
    .map((part) => {
      const [local = '', exported = local] = part.split(/\s+as\s+/)

      return { exported, local }
    })
}

function moduleFile(from: string, specifier: string): string {
  const base = resolve(dirname(from), specifier)

  for (const candidate of [base + '.ts', join(base, 'index.ts')]) {
    if (existsSync(candidate)) {
      return candidate
    }
  }

  throw new Error(`Cannot resolve ${specifier} from ${from}.`)
}

/** Every name a module exports: its own declarations and the names it re-exports. */
function exportedNames(path: string): string[] {
  const text = readFileSync(path, 'utf8')
  const own = [...text.matchAll(new RegExp(declaration + '([\\w$]+)', 'gm'))].map(([, , name = '']) => name)
  const reexported = [...text.matchAll(reExport)].flatMap(([, clause = '']) =>
    bindings(clause).map(({ exported }) => exported),
  )

  return [...own, ...reexported]
}

/**
 * Where the function or class `name` is declared without a TSDoc comment directly above it. Undefined when it has one
 * or is a type or constant, which earn a comment only when it says more than the name.
 */
function undocumentedAt(path: string, name: string): string | undefined {
  const text = readFileSync(path, 'utf8')
  const match = new RegExp(declaration + name.replaceAll('$', String.raw`\$`) + String.raw`\b`, 'm').exec(text)

  if (match) {
    const kind = match.groups?.kind ?? ''
    const callable = kind.startsWith('function') || kind === 'class'

    return !callable || text.slice(0, match.index).trimEnd().endsWith('*/') ? undefined : path
  }

  for (const [, clause = '', specifier = ''] of text.matchAll(reExport)) {
    const binding = bindings(clause).find(({ exported }) => exported === name)

    if (binding) {
      return undocumentedAt(moduleFile(path, specifier), binding.local)
    }
  }

  throw new Error(`${name} is exported from ${path} but declared nowhere Ritaglio can follow.`)
}

test('every public function and class carries a TSDoc comment', () => {
  const entries = Object.values(manifest.exports).map((entry) => entry.import['@ritaglio/source'])
  const missing: string[] = []

  for (const entry of entries) {
    const path = join(packageDirectory, entry)

    for (const name of exportedNames(path)) {
      const at = undocumentedAt(path, name)

      if (at) {
        missing.push(`${entry}: ${name} (${at.slice(packageDirectory.length)})`)
      }
    }
  }

  expect(entries.length).toBe(Object.keys(manifest.exports).length)
  expect(missing).toEqual([])
})
