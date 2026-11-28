// Runs the published build on Node.js, the runtime `engines` declares. Node.js strips the types; `bun run test` covers
// behaviour from source.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractArticle } from 'ritaglio/article'
import { extractArxiv } from 'ritaglio/arxiv'
import { isRitaglioError, RitaglioError } from 'ritaglio/errors'
import { extractGitHub } from 'ritaglio/github'
import { extractHuggingFace } from 'ritaglio/huggingface'
import { extractReddit } from 'ritaglio/reddit'
import { extractX } from 'ritaglio/x'

type Extract = (url: string, options: { fetch: (url: string) => Promise<Response> }) => Promise<unknown>

const sources: [string, Extract, string][] = [
  ['ritaglio/article', extractArticle, 'https://example.org/post'],
  ['ritaglio/arxiv', extractArxiv, 'https://arxiv.org/abs/2506.11992'],
  ['ritaglio/github', extractGitHub, 'https://github.com/jkomyno/ritaglio'],
  ['ritaglio/huggingface', extractHuggingFace, 'https://huggingface.co/openai/gpt-oss-20b'],
  ['ritaglio/reddit', extractReddit, 'https://redd.it/1y6f4ms'],
  ['ritaglio/x', extractX, 'https://x.com/i/status/1'],
]

for (const [moduleName, extract, url] of sources) {
  // oxlint-disable-next-line typescript/no-floating-promises -- node:test schedules the returned promise itself.
  test(moduleName + ' throws the shared RitaglioError class from its build', async () => {
    const error = await extract(url, { fetch: async () => new Response(null, { status: 404 }) }).catch(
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

      return pathname.includes('/commits/') ? new Response(commit) : new Response(null, { status: 404 })
    },
  })

  assert.equal(result.repository, 'example/demo')
  assert.equal(result.defaultBranch, 'main')
  assert.equal(result.stars, 3)
  assert.equal(result.commit, commit)
})
