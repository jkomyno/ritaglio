// Runs the published build on Node.js, the runtime `engines` declares. Node.js strips the types; `bun run test` covers
// behaviour from source.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { extract, RouterError } from 'ritaglio'
import { ArticleError, extractArticle } from 'ritaglio/article'
import { ArxivError, extractArxiv } from 'ritaglio/arxiv'
import { discover, linkProvider, openAlexProvider } from 'ritaglio/discovery'
import { isRitaglioError, RitaglioError } from 'ritaglio/errors'
import { extractGitHub, GitHubError } from 'ritaglio/github'
import { extractHackerNews, HackerNewsError } from 'ritaglio/hackernews'
import { extractHuggingFace, HuggingFaceError } from 'ritaglio/huggingface'
import { extractJob, JobError } from 'ritaglio/job'
import { extractReddit, RedditError } from 'ritaglio/reddit'
import { extractX, XError } from 'ritaglio/x'
import { extractYouTube, YouTubeError } from 'ritaglio/youtube'

type Extract = (url: string, options: { fetch: (url: string) => Promise<Response> }) => Promise<unknown>

const sources: [string, Extract, string][] = [
  ['ritaglio/article', extractArticle, 'https://example.org/post'],
  ['ritaglio/arxiv', extractArxiv, 'https://arxiv.org/abs/2506.11992'],
  ['ritaglio/github', extractGitHub, 'https://github.com/jkomyno/ritaglio'],
  ['ritaglio/hackernews', extractHackerNews, 'https://news.ycombinator.com/item?id=8863'],
  ['ritaglio/huggingface', extractHuggingFace, 'https://huggingface.co/openai/gpt-oss-20b'],
  ['ritaglio/job', extractJob, 'https://job-boards.greenhouse.io/planetscale/jobs/4052805009'],
  ['ritaglio/reddit', extractReddit, 'https://redd.it/1y6f4ms'],
  ['ritaglio/x', extractX, 'https://x.com/i/status/1'],
  ['ritaglio/youtube', extractYouTube, 'https://youtu.be/dQw4w9WgXcQ'],
]

for (const [moduleName, extractSource, url] of sources) {
  // oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
  test(moduleName + ' throws the shared RitaglioError class from its build', async () => {
    const error = await extractSource(url, { fetch: async () => new Response(null, { status: 404 }) }).catch(
      (failure: unknown) => failure,
    )

    assert.ok(error instanceof RitaglioError)
    assert.ok(isRitaglioError(error))
    assert.equal(error.code, 'unavailable')
    assert.equal(error.moduleName, moduleName)
    assert.equal(error.status, 404)
  })
}

// oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
test('ritaglio/github extracts a repository from snake_case API fields', async () => {
  const commit = 'a'.repeat(40)
  const result = await extractGitHub('https://github.com/example/demo', {
    fetch: async (input) => {
      const { pathname } = new URL(input)

      if (pathname === '/repos/example/demo') {
        return Response.json({
          private: false,
          full_name: 'example/demo',
          default_branch: 'main',
          description: 'Demo',
          topics: [],
          stargazers_count: 3,
        })
      }

      if (pathname === '/repos/example/demo/languages') {
        return Response.json({ TypeScript: 3 })
      }

      return pathname.endsWith('/git/trees/HEAD')
        ? Response.json({ sha: commit, tree: [] })
        : new Response(null, { status: 404 })
    },
  })

  assert.deepEqual(result.languages, [{ name: 'TypeScript', bytes: 3, percentage: 100 }])
  assert.equal(result.repository, 'example/demo')
  assert.equal(result.defaultBranch, 'main')
  assert.equal(result.stars, 3)
  assert.equal(result.commit, commit)
})

// oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
test('ritaglio/discovery walks a custom provider from its build', async () => {
  const limits: number[] = []
  const result = await discover({
    seeds: [{ url: 'https://example.org/seed', title: 'Seed' }],
    providers: [
      {
        name: 'fixture',
        async expand(candidate, context) {
          limits.push(context.limit)

          return {
            matches: [
              {
                candidate: { url: 'https://example.org/neighbor', title: 'Neighbor' },
                relation: 'link',
                evidence: candidate.url,
              },
            ],
          }
        },
      },
    ],
    maxDepth: 1,
    maxNodes: 10,
    maxEdges: 10,
    perExpansion: 3,
  })
  const byUrl = new Map(result.nodes.map((node) => [node.url, node]))
  const seed = byUrl.get('https://example.org/seed')
  const neighbor = byUrl.get('https://example.org/neighbor')
  const link = result.edges.find((edge) => edge.relation === 'link')

  assert.deepEqual(limits, [3])
  assert.equal(result.requests, 0)
  assert.deepEqual([...byUrl.keys()].toSorted(), ['https://example.org/neighbor', 'https://example.org/seed'])
  assert.equal(seed?.depth, 0)
  assert.equal(neighbor?.depth, 1)
  assert.equal(neighbor?.kept, true)
  assert.equal(result.edges.length, 2)
  assert.equal(result.edges.find((edge) => edge.relation === 'seed')?.target, seed?.id)
  assert.equal(link?.parent, seed?.id)
  assert.equal(link?.target, neighbor?.id)
  assert.equal(link?.evidence, 'https://example.org/seed')
  assert.deepEqual(result.issues, [])
  assert.deepEqual(result.truncated, [])
})

// oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
test('ritaglio/discovery names its built-in providers', async () => {
  assert.equal(linkProvider().name, 'ritaglio')
  assert.equal(openAlexProvider().name, 'openalex')
})

const routed: [string, string, abstract new (...args: never[]) => RitaglioError][] = [
  ['https://example.org/post', 'ritaglio/article', ArticleError],
  ['https://arxiv.org/abs/2506.11992', 'ritaglio/arxiv', ArxivError],
  ['https://github.com/jkomyno/ritaglio', 'ritaglio/github', GitHubError],
  ['https://news.ycombinator.com/item?id=8863', 'ritaglio/hackernews', HackerNewsError],
  ['https://huggingface.co/openai/gpt-oss-20b', 'ritaglio/huggingface', HuggingFaceError],
  ['https://job-boards.greenhouse.io/planetscale/jobs/4052805009', 'ritaglio/job', JobError],
  ['https://redd.it/1y6f4ms', 'ritaglio/reddit', RedditError],
  ['https://x.com/i/status/1', 'ritaglio/x', XError],
  ['https://youtu.be/dQw4w9WgXcQ', 'ritaglio/youtube', YouTubeError],
]

for (const [url, moduleName, ErrorClass] of routed) {
  // oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
  test('ritaglio routes ' + url + ' to the same ' + moduleName + ' module instance', async () => {
    const error = await extract(url, { fetch: async () => new Response(null, { status: 404 }) }).catch(
      (failure: unknown) => failure,
    )

    assert.ok(error instanceof ErrorClass)
    assert.ok(error instanceof RitaglioError)
    assert.equal(error.moduleName, moduleName)
  })
}

// oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
test('ritaglio throws its RouterError from the shared errors module', async () => {
  const error = await extract('ftp://example.org/file').catch((failure: unknown) => failure)

  assert.ok(error instanceof RouterError)
  assert.ok(error instanceof RitaglioError)
  assert.ok(isRitaglioError(error, 'ritaglio'))
  assert.equal(error.code, 'invalidUrl')
})

const build = new URL('../../build/', import.meta.url)
const SOURCE_ENTRIES = ['article', 'arxiv', 'github', 'hackernews', 'huggingface', 'job', 'reddit', 'x', 'youtube'].map(
  (name) => './' + name + '.mjs',
)

/** Every module the built root entry loads before any extraction, following static imports through shared chunks. */
async function staticGraph(entry: string): Promise<Set<string>> {
  const seen = new Set<string>()
  const pending = [entry]

  while (pending.length) {
    const next = pending.pop()

    if (next === undefined || seen.has(next)) {
      continue
    }

    seen.add(next)

    if (!next.startsWith('./')) {
      continue
    }

    // eslint-disable-next-line no-await-in-loop -- The graph is walked one chunk at a time.
    const code = await readFile(new URL(next, build), 'utf8')

    for (const [, specifier] of code.matchAll(/^\s*(?:import|export)\b[^'"()]*?(?:from\s*)?["']([^"']+)["']/gm)) {
      pending.push(specifier)
    }
  }

  return seen
}

// oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
test('importing ritaglio alone loads no parser and no source', async () => {
  const graph = await staticGraph('./index.mjs')
  const root = await readFile(new URL('index.mjs', build), 'utf8')
  const dynamic = [...root.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map(([, specifier]) => specifier)

  assert.ok(graph.has('./errors.mjs'))
  assert.ok(!graph.has('htmlparser2'), 'the root entry statically loads htmlparser2')

  for (const entry of SOURCE_ENTRIES) {
    assert.ok(!graph.has(entry), 'the root entry statically loads ' + entry)
  }

  assert.deepEqual(dynamic.toSorted(), SOURCE_ENTRIES.toSorted())
})
