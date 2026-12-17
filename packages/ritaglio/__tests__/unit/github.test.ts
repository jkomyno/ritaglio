import { expect, test } from 'bun:test'
import { extract } from 'ritaglio'
import { extractGitHub, extractGitHubWorkItem, type ExtractGitHubOptions } from 'ritaglio/github'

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
const requests = [api, api + '/commits/release%2Fnext', api + '/readme?ref=' + commit, api + '/languages']
const licenseRequest = api + '/license?ref=' + commit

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

    if (url === requests[3]) {
      return Response.json({})
    }

    throw new Error('Unexpected request')
  }
}

/** A repository with a license file and the given responses for it and for its languages. */
function licensed(
  license: Response,
  languages: Response,
  urls: string[] = [],
): NonNullable<ExtractGitHubOptions['fetch']> {
  const rest = fixture([])

  return async (url, init) => {
    urls.push(url)

    if (url === api) {
      return Response.json({ ...record, license: { key: 'other', spdx_id: 'NOASSERTION' } })
    }

    if (url === licenseRequest) {
      return license
    }

    return url === requests[3] ? languages : rest(url, init)
  }
}

function licenseFile(path: string, content: string, spdxId: string | null): Response {
  // GitHub wraps the Base64 at 60 columns.
  const encoded = Buffer.from(content)
    .toString('base64')
    .replaceAll(/(.{60})/g, '$1\n')

  return Response.json({ path, encoding: 'base64', content: encoded, license: { spdx_id: spdxId } })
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
      citationUrl: blob + '/docs/Read%20Me.md',
      readme: { path: 'docs/Read Me.md', sourceUrl: blob + '/docs/Read%20Me.md' },
      images: ['https://raw.githubusercontent.com/example/project/' + commit + '/figures/test.png'],
    })
    expect(result.links).toEqual([
      blob + '/src/interface.h#L3',
      blob + '/docs/Read%20Me.md#guide',
      'https://example.org/',
    ])
    expect(result.markdown).toContain('[Header](<' + blob + '/src/interface.h#L3>)')
    expect(result.markdown).toContain('![figure](<' + result.images[0] + '>)')
    expect(result.markdown).toContain('```\n[literal](local.md)\n```')
  },
)

test('returns repository metadata for a commit without a README', async () => {
  const result = await extractGitHub(repo, { fetch: fixture([], new Response(null, { status: 404 })) })

  expect(result.commit).toBe(commit)
  expect(result.readme).toBeUndefined()
  expect(result.markdown).toContain('An example.')
})

test('reads the license file at the commit and the languages by share', async () => {
  const content = 'Copyright © 2026 José\n\nPermission is hereby granted, free of charge, to any person.\n'
  const result = await extractGitHub(repo, {
    fetch: licensed(
      licenseFile('LICENCE.md', content, 'MIT'),
      Response.json({ Shell: 1, 'Objective-C++': 250, TypeScript: 749, Vim_Script: 0 }),
    ),
  })

  expect(result.license).toEqual({
    spdxId: 'MIT',
    path: 'LICENCE.md',
    sourceUrl: blob + '/LICENCE.md',
    text: content,
  })
  expect(result.languages).toEqual([
    { name: 'TypeScript', bytes: 749, percentage: 74.9 },
    { name: 'Objective-C++', bytes: 250, percentage: 25 },
    { name: 'Shell', bytes: 1, percentage: 0.1 },
    { name: 'Vim_Script', bytes: 0, percentage: 0 },
  ])
  expect(result.markdown).not.toContain('Permission is hereby granted')
})

test.each(['NOASSERTION', null])('keeps a license file GitHub cannot identify (%s)', async (spdxId) => {
  const { license } = await extractGitHub(repo, {
    fetch: licensed(licenseFile('COPYING', 'Ask first.', spdxId), Response.json({})),
  })

  expect(license).toEqual({ path: 'COPYING', sourceUrl: blob + '/COPYING', text: 'Ask first.' })
})

test('returns no license when the file is missing at the commit, and no languages when there is no code', async () => {
  const result = await extractGitHub(repo, {
    fetch: licensed(new Response(null, { status: 404 }), Response.json({})),
  })

  expect(result.license).toBeUndefined()
  expect(result.languages).toEqual([])
})

test.each([
  ['license', Response.json({ path: 'LICENSE', encoding: 'base64', content: '%', license: null }), Response.json({})],
  ['languages', licenseFile('LICENSE', 'Text.', 'MIT'), Response.json({ TypeScript: '749' })],
])('rejects malformed %s data', async (_field, license, languages) => {
  const result = extractGitHub(repo, { fetch: licensed(license, languages) })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code: 'invalidDocument' })
})

test('skips the requests the github settings turn off', async () => {
  const urls: string[] = []
  const result = await extract(repo, {
    sources: ['github'],
    github: { license: false, languages: false },
    fetch: licensed(new Response(null, { status: 500 }), new Response(null, { status: 500 }), urls),
  })

  expect(urls).toEqual(requests.slice(0, 3))
  expect(result).not.toHaveProperty('license')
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
