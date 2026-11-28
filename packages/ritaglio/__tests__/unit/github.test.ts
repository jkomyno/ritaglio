import { expect, test } from 'bun:test'
import { extractGitHub, type ExtractGitHubOptions } from 'ritaglio/github'

const repo = 'https://github.com/example/project'
const api = 'https://api.github.com/repos/example/project'
const commit = '1234abcd'.repeat(5)
const blob = repo + '/blob/' + commit
const record = {
  full_name: 'example/project',
  private: false,
  description: 'An example.',
  topics: ['example'],
  stargazers_count: 8,
  default_branch: 'release/next',
}
const html =
  '<div id="readme" data-path="docs/Read Me.md"><article><h1>Guide</h1><a class="anchor" href="#guide"></a><p><a href="../src/interface.h#L3">Header</a> <a href="#guide">Top</a> <a href="https://example.org">Website</a></p><p><img alt="figure" src="/figures/test.png"></p><pre><code>[literal](local.md)</code></pre></article></div>'
const requests = [api, api + '/commits/release%2Fnext', api + '/readme?ref=' + commit]

function fixture(
  requestsSeen: { url: string; authorization: string | null }[],
  readme: Response = new Response(html),
): NonNullable<ExtractGitHubOptions['fetch']> {
  return async (url, init) => {
    requestsSeen.push({ url, authorization: new Headers(init?.headers).get('authorization') })

    if (url === requests[0]) {
      return Response.json(record)
    }

    if (url === requests[1]) {
      return new Response(commit)
    }

    if (url === requests[2]) {
      return readme
    }

    throw new Error('Unexpected request')
  }
}

test.each([undefined, {}, { GH_TOKEN: 'fixture-only' }])(
  'uses only caller-supplied credentials and pins README links',
  async (env) => {
    const seen: { url: string; authorization: string | null }[] = []
    const result = await extractGitHub(repo + '.git?utm_source=test#readme', { env, fetch: fixture(seen) })

    expect(seen).toEqual(requests.map((url) => ({ url, authorization: env?.GH_TOKEN ? 'Bearer fixture-only' : null })))
    expect(result).toMatchObject({
      canonicalUrl: repo,
      commit,
      topics: ['example'],
      stars: 8,
      description: 'An example.',
      readme: {
        path: 'docs/Read Me.md',
        sourceUrl: blob + '/docs/Read%20Me.md',
        images: ['https://raw.githubusercontent.com/example/project/' + commit + '/figures/test.png'],
      },
    })
    expect(result.links).toEqual([
      blob + '/src/interface.h#L3',
      blob + '/docs/Read%20Me.md#guide',
      'https://example.org/',
    ])
    expect(result.markdown).toContain('[Header](<' + blob + '/src/interface.h#L3>)')
    expect(result.markdown).toContain('![figure](<' + result.readme?.images[0] + '>)')
    expect(result.markdown).toContain('```\n[literal](local.md)\n```')
  },
)

test('returns repository metadata for a commit without a README', async () => {
  const result = await extractGitHub(repo, { fetch: fixture([], new Response(null, { status: 404 })) })

  expect(result.commit).toBe(commit)
  expect(result.readme).toBeUndefined()
  expect(result.markdown).toContain('An example.')
})

test('keeps a supplied token on the API origin when a repository moves', async () => {
  const urls: string[] = []
  const result = extractGitHub(repo, {
    env: { GH_TOKEN: 'fixture-only' },
    fetch: async (url) => {
      urls.push(url)
      return Response.redirect(
        url === api ? 'https://api.github.com/repositories/42' : 'https://example.org/elsewhere',
        301,
      )
    },
  })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'upstream_failure' })
  expect(urls).toEqual([api, 'https://api.github.com/repositories/42'])
})

test('refuses a private repository visible to the caller token', async () => {
  const urls: string[] = []
  const result = extractGitHub(repo, {
    env: { GH_TOKEN: 'fixture-only' },
    fetch: async (url) => {
      urls.push(url)
      return Response.json({ ...record, private: true })
    },
  })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'repository_unavailable' })
  expect(urls).toEqual([api])
})

test.each([
  'http://github.com/a/b',
  'https://github.com.evil.example/a/b',
  'https://user@github.com/a/b',
  repo + '/issues/1',
])('rejects unsupported URL %s', async (url) => {
  expect(await extractGitHub(url).catch((error: unknown) => error)).toMatchObject({ code: 'invalid_url' })
})

test.each([
  [404, {}, 'repository_unavailable'],
  [401, {}, 'unauthorized'],
  [403, { 'x-ratelimit-remaining': '0' }, 'rate_limited'],
  [429, {}, 'rate_limited'],
  [500, {}, 'upstream_failure'],
] as const)('classifies HTTP %i', async (status, headers, code) => {
  const result = await extractGitHub(repo, { fetch: async () => new Response(null, { status, headers }) }).catch(
    (error: unknown) => error,
  )

  expect(result).toMatchObject({ code })
})
