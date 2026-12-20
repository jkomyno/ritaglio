import { expect, test } from 'bun:test'
import * as root from 'ritaglio'
import * as article from 'ritaglio/article'
import * as arxiv from 'ritaglio/arxiv'
import * as discovery from 'ritaglio/discovery'
import { EXTRACTION_ERROR_CODES } from 'ritaglio/errors'
import * as github from 'ritaglio/github'
import * as hackernews from 'ritaglio/hackernews'
import * as huggingface from 'ritaglio/huggingface'
import * as job from 'ritaglio/job'
import * as reddit from 'ritaglio/reddit'
import * as x from 'ritaglio/x'
import * as youtube from 'ritaglio/youtube'

import manifest from '../../package.json'

const modules: Record<string, Record<string, unknown>> = {
  ritaglio: root,
  'ritaglio/article': article,
  'ritaglio/arxiv': arxiv,
  'ritaglio/discovery': discovery,
  'ritaglio/github': github,
  'ritaglio/hackernews': hackernews,
  'ritaglio/huggingface': huggingface,
  'ritaglio/job': job,
  'ritaglio/reddit': reddit,
  'ritaglio/x': x,
  'ritaglio/youtube': youtube,
}
const skillDirectory = new URL('../../skills/ritaglio/', import.meta.url)
const skill = await Bun.file(new URL('SKILL.md', skillDirectory)).text()

function section(heading: string): string {
  const start = skill.indexOf('## ' + heading)
  const end = skill.indexOf('\n## ', start + 1)

  return skill.slice(start, end === -1 ? undefined : end)
}

test('the frontmatter follows the Agent Skills format', () => {
  const name = /^name: (.+)$/m.exec(skill)?.[1]
  const description = /^description: (.+)$/m.exec(skill)?.[1] ?? ''

  expect(name).toBe('ritaglio')
  expect(description.length).toBeGreaterThan(0)
  expect(description.length).toBeLessThanOrEqual(1024)
  expect(skill.split('\n').length).toBeLessThan(500)
})

test('the import table lists every source subpath and its extract function', () => {
  const rows = [...section('Pick the import').matchAll(/^\| `(ritaglio(?:\/[a-z]+)?)`\s+\| `(\w+)`/gm)]
  const imports = Object.keys(manifest.exports)
    .filter((subpath) => subpath !== './errors' && subpath !== './schema')
    .map((subpath) => (subpath === '.' ? 'ritaglio' : 'ritaglio/' + subpath.slice(2)))
  const listed = rows.map(([, subpath]) => subpath)

  // The root row is optional: every source subpath must have one.
  expect(listed.filter((subpath) => subpath !== 'ritaglio').toSorted()).toEqual(
    imports.filter((subpath) => subpath !== 'ritaglio').toSorted(),
  )
  expect(imports).toContain('ritaglio')

  for (const [, subpath, name] of rows) {
    expect(typeof modules[subpath][name]).toBe('function')
  }
})

test('the failure table documents exactly the codes the sources can throw', () => {
  const documented = [...section('Handle failures').matchAll(/^\| `([a-z][a-zA-Z]*)`/gm)].map(([, code]) => code)
  const thrown = new Set<string>(EXTRACTION_ERROR_CODES)

  for (const exports of Object.values(modules)) {
    for (const [name, value] of Object.entries(exports)) {
      if (name.endsWith('_ERROR_CODES') && Array.isArray(value)) {
        for (const code of value) {
          thrown.add(String(code))
        }
      }
    }
  }

  expect(documented.toSorted()).toEqual([...thrown].toSorted())
})

test('every relative link in the skill resolves and the package ships the skill', async () => {
  const targets = [...skill.matchAll(/\]\(((?!https?:)[^)]+)\)/g)].map(([, target]) => target)
  const exists = await Promise.all(targets.map(async (target) => Bun.file(new URL(target, skillDirectory)).exists()))

  expect(targets.length).toBeGreaterThan(0)
  expect(exists.every(Boolean)).toBe(true)

  expect(manifest.files).toContain('skills')
})
