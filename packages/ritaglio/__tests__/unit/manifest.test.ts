import { expect, expectTypeOf, test } from 'bun:test'
import { classify, type SourceId } from 'ritaglio'
import { ERROR_CODES, type RitaglioModuleName } from 'ritaglio/errors'

import manifest from '../../package.json'

interface BuildConfig {
  entry: Record<string, unknown>
  entrypoints: unknown[]
}

/** The shared tsdown configuration, read at runtime because it sits outside this package's TypeScript project. */
async function buildConfig(): Promise<BuildConfig> {
  const loaded: unknown = await import(new URL('../../../../tsdown.config.base.ts', import.meta.url).href)
  const config: unknown = loaded && typeof loaded === 'object' && 'baseConfig' in loaded ? loaded.baseConfig : undefined

  if (
    !config ||
    typeof config !== 'object' ||
    !('entry' in config) ||
    !config.entry ||
    typeof config.entry !== 'object' ||
    !('attw' in config) ||
    !config.attw ||
    typeof config.attw !== 'object' ||
    !('entrypoints' in config.attw) ||
    !Array.isArray(config.attw.entrypoints)
  ) {
    throw new TypeError('Unexpected tsdown configuration')
  }

  return { entry: { ...config.entry }, entrypoints: config.attw.entrypoints }
}

const SOURCES = [
  'article',
  'arxiv',
  'github',
  'hackernews',
  'huggingface',
  'job',
  'reddit',
  'x',
  'youtube',
] as const satisfies readonly SourceId[]

/** One URL each source accepts. */
const EXAMPLES: Record<SourceId, string> = {
  article: 'https://example.org/post',
  arxiv: 'https://arxiv.org/abs/2506.11992',
  github: 'https://github.com/jkomyno/ritaglio',
  hackernews: 'https://news.ycombinator.com/item?id=8863',
  huggingface: 'https://huggingface.co/openai/gpt-oss-20b',
  job: 'https://job-boards.greenhouse.io/planetscale/jobs/4052805009',
  reddit: 'https://redd.it/abc123',
  x: 'https://x.com/i/status/1',
  youtube: 'https://youtu.be/dQw4w9WgXcQ',
}

test('SourceId lists every source', () => {
  expectTypeOf<(typeof SOURCES)[number]>().toEqualTypeOf<SourceId>()
  expectTypeOf<RitaglioModuleName>().toEqualTypeOf<
    'ritaglio' | `ritaglio/${SourceId}` | 'ritaglio/discovery' | 'ritaglio/schema'
  >()

  for (const source of SOURCES) {
    expect(classify(EXAMPLES[source])?.source).toBe(source)
  }
})

test('the exports, the build entries, the type checks and the error table name the same modules', async () => {
  const config = await buildConfig()
  const subpaths = ['.', './errors', './discovery', './schema', ...SOURCES.map((source) => './' + source)].toSorted()

  expect(Object.keys(manifest.exports).toSorted()).toEqual(subpaths)
  expect(config.entrypoints.map(String).toSorted()).toEqual(subpaths)
  expect(config.entry).toEqual({
    index: 'src/index.ts',
    errors: 'src/errors/index.ts',
    discovery: 'src/discovery/index.ts',
    schema: 'src/schema/index.ts',
    ...Object.fromEntries(SOURCES.map((source) => [source, 'src/' + source + '/index.ts'])),
  })
  expect(Object.keys(ERROR_CODES).toSorted()).toEqual(
    ['ritaglio', 'ritaglio/schema', 'ritaglio/discovery', ...SOURCES.map((source) => 'ritaglio/' + source)].toSorted(),
  )

  for (const [subpath, target] of Object.entries(manifest.exports)) {
    const name = subpath === '.' ? 'index' : subpath.slice(2)
    const source = name === 'index' ? './src/index.ts' : './src/' + name + '/index.ts'

    expect(target).toEqual({
      import: { '@ritaglio/source': source, types: './build/' + name + '.d.mts', default: './build/' + name + '.mjs' },
    })
  }
})
