import { expect, test } from 'bun:test'
import { extract } from 'ritaglio'
import { extractGitHub, extractGitHubWorkItem } from 'ritaglio/github'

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
const raw = 'https://raw.githubusercontent.com/example/project/' + commit
const file = (path: string) => ({ path, mode: '100644', type: 'blob' })
const directory = (path: string) => ({ path, mode: '040000', type: 'tree' })
const markdown = `# Guide

[Header](src/interface.h#L3) [Root](/docs/a.md) [Top](#guide) [Site][site] https://example.org/bare.

![figure](/figures/test.png) [![badge][badge]][site]

<p align="center"><a href="docs/b.md"><img alt="logo" src="logo.svg"></a></p>

\`\`\`
[literal](local.md)
\`\`\`

[site]: https://example.org
[badge]: https://img.example/badge.svg
`

interface Fixture {
  repository?: object
  tree?: object[]
  languages?: object
  files?: Record<string, string>
  /** GitHub's rendering of the README. */
  html?: string
}

/** Answers the API and the raw host for one repository. Anything else fails as GitHub does, with HTTP 404. */
function github(fixture: Fixture = {}, seen: { url: string; authorization: string | null }[] = []) {
  const { repository = record, tree = [file('README.md')], languages = {}, files = { 'README.md': markdown } } = fixture

  return async (url: string, init?: RequestInit): Promise<Response> => {
    seen.push({ url, authorization: new Headers(init?.headers).get('authorization') })

    if (url === api) {
      return Response.json(repository)
    }

    if (url === api + '/git/trees/HEAD') {
      return Response.json({ sha: commit, tree, truncated: false })
    }

    if (url === api + '/languages') {
      return Response.json(languages)
    }

    if (url === api + '/readme?ref=' + commit && fixture.html !== undefined) {
      return new Response(fixture.html)
    }

    const content = url.startsWith(raw + '/') ? files[decodeURIComponent(url.slice(raw.length + 1))] : undefined

    return content === undefined ? new Response(null, { status: 404 }) : new Response(content)
  }
}

test.each([undefined, {}, { GH_TOKEN: 'fixture-only' }])(
  'makes three API requests and sends the caller token to the API alone',
  async (env) => {
    const seen: { url: string; authorization: string | null }[] = []
    const result = await extractGitHub(repo + '.git?utm_source=test#readme', { env, fetch: github({}, seen) })
    const authorization = env?.GH_TOKEN ? 'Bearer fixture-only' : null

    expect(seen).toEqual([
      { url: api, authorization },
      { url: api + '/git/trees/HEAD', authorization },
      { url: api + '/languages', authorization },
      { url: raw + '/README.md', authorization: null },
    ])
    expect(result).toMatchObject({
      canonicalUrl: repo,
      commit,
      topics: ['example'],
      stars: 8,
      description: 'An example.',
      citationUrl: blob + '/README.md',
      readme: { path: 'README.md', sourceUrl: blob + '/README.md' },
    })
  },
)

test('pins the links and images of a Markdown README to the commit', async () => {
  const result = await extractGitHub(repo, { fetch: github() })

  expect(result.links).toEqual([
    blob + '/src/interface.h#L3',
    blob + '/docs/a.md',
    blob + '/README.md#guide',
    'https://example.org/bare',
    blob + '/docs/b.md',
    'https://example.org/',
  ])
  expect(result.images).toEqual([raw + '/figures/test.png', raw + '/logo.svg', 'https://img.example/badge.svg'])
  expect(result.markdown).toContain('[Header](<' + blob + '/src/interface.h#L3>)')
  expect(result.markdown).toContain('![figure](<' + raw + '/figures/test.png>)')
  expect(result.markdown).toContain('[![logo](<' + raw + '/logo.svg>)](<' + blob + '/docs/b.md>)')
  expect(result.markdown).toContain('```\n[literal](local.md)\n```')
  expect(result.markdown).not.toContain('.invalid')
})

test('fences a plain-text README', async () => {
  const { readme } = await extractGitHub(repo, {
    fetch: github({ tree: [file('README')], files: { README: 'Use *this*.\r\n\r\n  make\r\n' } }),
  })

  expect(readme).toEqual({ path: 'README', sourceUrl: blob + '/README', markdown: '```\nUse *this*.\n\n  make\n```' })
})

test.each([
  ['another format', [file('README.rst')]],
  ['another directory', [directory('docs')]],
  ['a symbolic link', [{ path: 'README.md', mode: '120000', type: 'blob' }]],
])('reads GitHub’s rendering of a README in %s', async (_where, tree) => {
  const html =
    '<div id="readme" data-path="docs/Read Me.md"><article><h1>Guide</h1><a class="anchor" href="#guide"></a><p><a href="../src/interface.h#L3">Header</a> <a href="#guide">Top</a></p><p><img alt="figure" src="/figures/test.png"></p><pre><code>[literal](local.md)</code></pre></article></div>'
  const result = await extractGitHub(repo, { fetch: github({ tree, html }) })

  expect(result.readme).toMatchObject({ path: 'docs/Read Me.md', sourceUrl: blob + '/docs/Read%20Me.md' })
  expect(result.links).toEqual([blob + '/src/interface.h#L3', blob + '/docs/Read%20Me.md#guide'])
  expect(result.images).toEqual([raw + '/figures/test.png'])
  expect(result.markdown).toContain('```\n[literal](local.md)\n```')
})

test.each([
  ['nothing that could be one', [file('index.js')], 3],
  ['a docs directory without one', [directory('docs')], 4],
])('returns the metadata of a repository without a README: %s', async (_case, tree, requests) => {
  const seen: { url: string; authorization: string | null }[] = []
  const result = await extractGitHub(repo, { fetch: github({ tree }, seen) })

  expect(seen).toHaveLength(requests)
  expect(result.commit).toBe(commit)
  expect(result.readme).toBeUndefined()
  expect(result.citationUrl).toBe(repo + '/tree/' + commit)
  expect(result.markdown).toContain('An example.')
})

test('fails when a listed README cannot be read at the commit', async () => {
  const result = extractGitHub(repo, { fetch: github({ files: {} }) })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'unavailable', status: 404 })
})

test('reads every license file, and the languages by share', async () => {
  const mit = 'Copyright © 2026 José\n\nPermission is hereby granted, free of charge, to any person.\n'
  const result = await extractGitHub(repo, {
    fetch: github({
      repository: { ...record, license: { key: 'mit', spdx_id: 'MIT' } },
      tree: [file('LICENCE-MIT.md'), file('LICENSE-APACHE-2.0'), file('README.md')],
      files: { 'README.md': markdown, 'LICENCE-MIT.md': mit, 'LICENSE-APACHE-2.0': 'Apache' },
      languages: { Shell: 1, 'Objective-C++': 250, TypeScript: 749, Vim_Script: 0 },
    }),
  })

  expect(result.licenseId).toBe('MIT')
  expect(result.licenses).toEqual([
    { path: 'LICENCE-MIT.md', sourceUrl: blob + '/LICENCE-MIT.md', text: mit },
    { path: 'LICENSE-APACHE-2.0', sourceUrl: blob + '/LICENSE-APACHE-2.0', text: 'Apache' },
  ])
  expect(result.languages).toEqual([
    { name: 'TypeScript', bytes: 749, percentage: 74.9 },
    { name: 'Objective-C++', bytes: 250, percentage: 25 },
    { name: 'Shell', bytes: 1, percentage: 0.1 },
    { name: 'Vim_Script', bytes: 0, percentage: 0 },
  ])
  expect(result.markdown).not.toContain('Permission is hereby granted')
})

test.each([
  ...['LICENSE', 'license.md', 'LICENCE.txt', 'MIT-LICENSE', 'UNLICENSE', 'COPYING', 'COPYING3.LIB'].map(
    (name) => [name, 1] as const,
  ),
  ...['license.go', 'license-metadata.json', 'LICENSE.spdx.json', 'copying.py', 'relicense', 'README.md'].map(
    (name) => [name, 0] as const,
  ),
])('counts %s as %i license files', async (name, count) => {
  const { licenses } = await extractGitHub(repo, {
    fetch: github({ tree: [file(name)], files: { [name]: 'Text.' } }),
  })

  expect(licenses).toHaveLength(count)
})

test('ignores a license directory and a symbolic link', async () => {
  const { licenses } = await extractGitHub(repo, {
    fetch: github({ tree: [directory('LICENSES'), { path: 'LICENSE', mode: '120000', type: 'blob' }] }),
  })

  expect(licenses).toEqual([])
})

test('reads at most five license files', async () => {
  const names = Array.from({ length: 9 }, (_, index) => 'LICENSE-' + index)
  const { licenses } = await extractGitHub(repo, {
    fetch: github({ tree: names.map(file), files: Object.fromEntries(names.map((name) => [name, 'Text.'])) }),
  })

  expect(licenses?.map(({ path }) => path)).toEqual(names.slice(0, 5))
})

test.each([{ spdx_id: 'NOASSERTION' }, { spdx_id: null }, null])(
  'has no license id when GitHub reports %j',
  async (license) => {
    const result = await extractGitHub(repo, { fetch: github({ repository: { ...record, license } }) })

    expect(result).not.toHaveProperty('licenseId')
    expect(result.licenses).toEqual([])
    expect(result.languages).toEqual([])
  },
)

test.each([
  ['languages', { languages: { TypeScript: '749' } }],
  ['file listing', { tree: [{ path: 'README.md' }] }],
])('rejects a malformed %s', async (_field, fixture) => {
  const result = extractGitHub(repo, { fetch: github(fixture) })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'invalidDocument' })
})

test('reports a repository without commits', async () => {
  const result = extractGitHub(repo, {
    fetch: async (url) =>
      url.endsWith('/git/trees/HEAD')
        ? Response.json({ message: 'Git Repository is empty.' }, { status: 409 })
        : Response.json(url === api ? record : {}),
  })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'emptyRepository', status: 409 })
})

test('skips the requests the github settings turn off', async () => {
  const seen: { url: string; authorization: string | null }[] = []
  const result = await extract(repo, {
    sources: ['github'],
    github: { licenses: false, languages: false },
    fetch: github({ tree: [file('LICENSE'), file('README.md')] }, seen),
  })

  expect(seen.map(({ url }) => url)).toEqual([api, api + '/git/trees/HEAD', raw + '/README.md'])
  expect(result).not.toHaveProperty('licenses')
  expect(result).not.toHaveProperty('languages')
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

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'upstreamFailure' })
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

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'unavailable' })
  expect(urls).toEqual([api])
})

test.each([
  'http://github.com/a/b',
  'https://github.com.evil.example/a/b',
  'https://user@github.com/a/b',
  repo + '/issues/1',
])('rejects unsupported URL %s', async (url) => {
  expect(await extractGitHub(url).catch((error: unknown) => error)).toMatchObject({ code: 'invalidUrl' })
})

test.each([
  [404, {}, 'unavailable'],
  [401, {}, 'accessDenied'],
  [403, { 'x-ratelimit-remaining': '0' }, 'rateLimited'],
  [429, {}, 'rateLimited'],
  [500, {}, 'upstreamFailure'],
] as const)('classifies HTTP %i', async (status, headers, code) => {
  const result = await extractGitHub(repo, { fetch: async () => new Response(null, { status, headers }) }).catch(
    (error: unknown) => error,
  )

  expect(result).toMatchObject({ code })
})

const issue = {
  number: 41,
  title: 'Read the docs',
  body: 'Read [the manual](../wiki).',
  user: { login: 'alice' },
  state: 'open',
  html_url: repo + '/issues/41',
}

test('reads a GitHub issue and its selected conversation comment directly', async () => {
  const requestsSeen: string[] = []
  const comment = issue.html_url + '#issuecomment-9000000001'
  const doc = await extractGitHubWorkItem(comment, {
    fetch: async (url) => {
      requestsSeen.push(url)

      if (url === api + '/issues/41') {
        return Response.json(issue)
      }

      return Response.json({
        id: 9_000_000_001,
        issue_url: api + '/issues/41',
        user: { login: 'bob' },
        body: '**Agreed.**',
      })
    },
  })

  expect(requestsSeen).toEqual([api + '/issues/41', api + '/issues/comments/9000000001'])
  expect(doc).toMatchObject({
    kind: 'issue',
    title: 'Read the docs',
    repository: 'example/project',
    number: 41,
    author: 'alice',
    state: 'open',
    canonicalUrl: issue.html_url,
    citationUrl: comment,
    links: [repo + '/wiki'],
    comment: { kind: 'conversation', id: '9000000001', author: 'bob', url: comment, markdown: '**Agreed.**' },
  })
  expect(doc.markdown).toContain('**Agreed.**')
})

test('routes a merged PR files permalink to GitHub and reads its selected review comment', async () => {
  const pull = repo + '/pull/41'
  const requestsSeen: string[] = []
  const doc = await extract(pull + '/files?tracking=1#discussion_r501', {
    sources: ['github'],
    fetch: async (url) => {
      requestsSeen.push(url)

      return url === api + '/pulls/41'
        ? Response.json({ ...issue, html_url: pull, state: 'closed', merged: true })
        : Response.json({
            id: 501,
            pull_request_url: api + '/pulls/41',
            user: null,
            body: 'Please rename this.',
            path: 'src/index.ts',
            line: 50,
          })
    },
  })

  expect(requestsSeen).toEqual([api + '/pulls/41', api + '/pulls/comments/501'])
  expect(doc).toMatchObject({
    source: 'github',
    kind: 'pullRequest',
    state: 'merged',
    canonicalUrl: pull,
    citationUrl: pull + '#discussion_r501',
    comment: { kind: 'review', author: null, path: 'src/index.ts', line: 50, markdown: 'Please rename this.' },
  })
})

test.each([
  [repo + '/pull/41', { html_url: repo + '/pull/41', merged: 'true' }],
  [issue.html_url, { html_url: repo + '/pull/41', pull_request: { merged_at: 'yesterday' } }],
] as const)('rejects malformed merge data for %s', async (url, mergeFields) => {
  const doc = extractGitHubWorkItem(url, {
    fetch: async () => Response.json({ ...issue, state: 'closed', ...mergeFields }),
  })

  expect(await doc.catch((error: unknown) => error)).toMatchObject({ code: 'invalidDocument' })
})

test.each([
  ['2026-11-26T00:17:59Z', 'merged'],
  [null, 'closed'],
] as const)('resolves a PR through the issues endpoint (merged_at: %s)', async (mergedAt, state) => {
  const pull = repo + '/pull/41'
  const doc = await extractGitHubWorkItem(issue.html_url, {
    fetch: async () =>
      Response.json({ ...issue, html_url: pull, state: 'closed', pull_request: { merged_at: mergedAt } }),
  })

  expect(doc).toMatchObject({ kind: 'pullRequest', state, canonicalUrl: pull, citationUrl: pull })
})

test('rejects a comment that belongs to a different issue', async () => {
  const doc = extractGitHubWorkItem(issue.html_url + '#issuecomment-20', {
    fetch: async (url) =>
      Response.json(
        url === api + '/issues/41'
          ? issue
          : { id: 20, issue_url: api + '/issues/42', user: { login: 'bob' }, body: 'Other issue.' },
      ),
  })

  expect(await doc.catch((error: unknown) => error)).toMatchObject({ code: 'unavailable' })
})

test('checks repository visibility before using a caller token to read a work item', async () => {
  const requestsSeen: string[] = []
  const doc = extractGitHubWorkItem(issue.html_url, {
    env: { GH_TOKEN: 'fixture-only' },
    fetch: async (url) => {
      requestsSeen.push(url)

      return Response.json({ private: true, visibility: 'private' })
    },
  })

  expect(await doc.catch((error: unknown) => error)).toMatchObject({ code: 'unavailable' })
  expect(requestsSeen).toEqual([api])
})
