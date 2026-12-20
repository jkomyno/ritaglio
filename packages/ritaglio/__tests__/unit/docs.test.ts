import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as root from 'ritaglio'
import * as article from 'ritaglio/article'
import * as arxiv from 'ritaglio/arxiv'
import * as discovery from 'ritaglio/discovery'
import * as errors from 'ritaglio/errors'
import * as github from 'ritaglio/github'
import * as hackernews from 'ritaglio/hackernews'
import * as huggingface from 'ritaglio/huggingface'
import * as job from 'ritaglio/job'
import * as reddit from 'ritaglio/reddit'
import * as schema from 'ritaglio/schema'
import * as x from 'ritaglio/x'
import * as youtube from 'ritaglio/youtube'

import manifest from '../../package.json'

const modules: Record<string, Record<string, unknown>> = {
  ritaglio: root,
  'ritaglio/article': article,
  'ritaglio/arxiv': arxiv,
  'ritaglio/discovery': discovery,
  'ritaglio/errors': errors,
  'ritaglio/github': github,
  'ritaglio/hackernews': hackernews,
  'ritaglio/huggingface': huggingface,
  'ritaglio/job': job,
  'ritaglio/reddit': reddit,
  'ritaglio/schema': schema,
  'ritaglio/x': x,
  'ritaglio/youtube': youtube,
}
const packageDirectory = fileURLToPath(new URL('../../', import.meta.url))
const repositoryDirectory = join(packageDirectory, '../..')
const references = [...new Bun.Glob('skills/ritaglio/references/*.md').scanSync(packageDirectory)].toSorted()
const documents = ['README.md', '../../README.md', 'skills/ritaglio/SKILL.md', ...references]
const texts = new Map(
  await Promise.all(
    documents.map(async (path) => [path, await Bun.file(join(packageDirectory, path)).text()] as const),
  ),
)
const readme = texts.get('README.md') ?? ''

/** The first column of the table whose header row starts with `header`. */
function column(markdown: string, header: string): string[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => line.startsWith('| ' + header + ' '))
  const rows: string[] = []

  for (const line of lines.slice(start + 2)) {
    if (start === -1 || !line.startsWith('|')) {
      break
    }

    rows.push(line.split('|')[1]?.trim() ?? '')
  }

  return rows
}

function names(cell: string): string[] {
  return [...cell.matchAll(/`([\w/]+)`/g)].map(([, name]) => name ?? '')
}

/** GitHub's anchor for a heading. */
function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\w\- ]/g, '')
    .replaceAll(' ', '-')
}

/** Every `ts` code block, as a module that also declares `url`, the one free name samples may use. */
const samples = [...texts].flatMap(([path, text]) =>
  [...text.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map(([, code = ''], index) => {
    // A sample that restates a public signature must stay assignable from the real function.
    const checks = [...new Set([...code.matchAll(/^declare function (\w+)/gm)].map(([, name = '']) => name))]
      .filter((name) => typeof modules.ritaglio?.[name] === 'function')
      .map((name) => 'const real' + name + ': typeof ' + name + ' = ritaglioRoot.' + name + '\n')

    return {
      file: path.replaceAll(/\W+/g, '-') + '-' + index + '.ts',
      text: [
        code,
        'declare const url: string\n',
        checks.length ? "import * as ritaglioRoot from 'ritaglio'\n" + checks.join('') : '',
        'export {}\n',
      ].join('\n'),
    }
  }),
)

test('every TypeScript sample type-checks against the public API', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ritaglio-docs-'))
  const files = samples.map(({ file }) => file)

  try {
    await Promise.all(samples.map(async ({ file, text }) => writeFile(join(directory, file), text)))

    const source = (path: string) => join(packageDirectory, 'src', path)

    await writeFile(
      join(directory, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          verbatimModuleSyntax: true,
          module: 'ESNext',
          target: 'ESNext',
          moduleResolution: 'Bundler',
          lib: ['ESNext', 'DOM', 'DOM.Iterable'],
          types: ['node'],
          typeRoots: [join(repositoryDirectory, 'node_modules/@types')],
          paths: {
            ritaglio: [source('index.ts')],
            'ritaglio/*': [source('*/index.ts')],
            'zod/mini': [join(packageDirectory, 'node_modules/zod/mini')],
          },
        },
        files,
      }),
    )

    const tsc = Bun.spawn([join(repositoryDirectory, 'node_modules/.bin/tsc'), '-p', directory, '--pretty', 'false'], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const output = (await new Response(tsc.stdout).text()) + (await new Response(tsc.stderr).text())

    expect(files.length).toBeGreaterThan(10)
    expect(output).toBe('')
    expect(await tsc.exited).toBe(0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 60_000)

test('the README error table documents exactly the codes the package can throw', () => {
  const documented = column(readme, 'Code').flatMap(names)
  const thrown = new Set<string>()

  for (const codes of Object.values({ ...errors.ERROR_CODES })) {
    for (const code of codes) {
      thrown.add(code)
    }
  }

  expect(documented.toSorted()).toEqual([...thrown].toSorted())
})

test('the README source table names every subpath with its real exports', () => {
  const lines = readme.split('\n')
  const header = lines.findIndex((line) => line.startsWith('| Subpath '))
  const rows = lines
    .slice(header + 2)
    .filter((_, index, all) => all.slice(0, index + 1).every((line) => line.startsWith('|')))
    .map((line) => line.split('|').slice(1, -1).map(names))
  const subpaths = Object.keys(manifest.exports).map((key) => (key === '.' ? 'ritaglio' : 'ritaglio/' + key.slice(2)))

  expect(rows.map(([subpath = []]) => subpath[0]).toSorted()).toEqual(subpaths.toSorted())

  for (const [[subpath = ''] = [], functions = [], , classes = [], codes = []] of rows) {
    const exported = modules[subpath] ?? {}

    for (const name of [...functions, ...classes]) {
      expect(typeof exported[name]).toBe('function')
    }

    for (const name of codes) {
      expect(typeof exported[name]).toBe('object')
    }
  }
})

test('the npm README stands alone: no relative links, and every anchor names a heading', () => {
  const headings = new Set([...readme.matchAll(/^#{2,4} (.+)$/gm)].map(([, heading = '']) => slug(heading)))
  const targets = [...readme.matchAll(/\]\(([^)\s]+)\)/g)].map(([, target = '']) => target)

  expect(targets.filter((target) => !/^(?:https:\/\/|#)/.test(target))).toEqual([])
  expect(targets.filter((target) => target.startsWith('#') && !headings.has(target.slice(1)))).toEqual([])
})
