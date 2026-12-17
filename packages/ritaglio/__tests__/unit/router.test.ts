import { describe, expect, expectTypeOf, test } from 'bun:test'
import {
  classify,
  extract,
  ROUTER_ERROR_CODES,
  RouterError,
  type Extraction,
  type ExtractionEnvelope,
  type ExtractionOf,
  type SourceId,
  type UrlReferenceOf,
} from 'ritaglio'
import type { ArticleExtraction } from 'ritaglio/article'
import type { ArxivExtraction } from 'ritaglio/arxiv'
import { ERROR_CODES, isRitaglioError, type RitaglioModuleName } from 'ritaglio/errors'
import type { GitHubExtraction, GitHubWorkItemExtraction } from 'ritaglio/github'
import type { HackerNewsExtraction } from 'ritaglio/hackernews'
import type { HuggingFaceExtraction } from 'ritaglio/huggingface'
import type { RedditExtraction } from 'ritaglio/reddit'
import type { XExtraction } from 'ritaglio/x'
import type { YouTubeExtraction } from 'ritaglio/youtube'

const missing = async () => new Response(null, { status: 404 })

describe('classify', () => {
  test.each([
    ['https://x.com/i/status/123?ref=home#fragment', { source: 'x', key: 'x:123', id: '123' }],
    ['https://www.x.com/example_user/status/123', { source: 'x', key: 'x:123', id: '123', handle: 'example_user' }],
    ['https://twitter.com/example/status/123', { source: 'x', key: 'x:123', id: '123', handle: 'example' }],
    ['https://www.twitter.com/example/status/123', { source: 'x', key: 'x:123', id: '123', handle: 'example' }],
    [
      'https://x.com/alexeixbt/article/2083512257808417082/',
      { source: 'x', id: '2083512257808417082', handle: 'alexeixbt' },
    ],
    ['https://redd.it/ABC123', { source: 'reddit', key: 'reddit:abc123', id: 'abc123' }],
    ['https://old.reddit.com/r/example/comments/abc123/results/', { source: 'reddit', key: 'reddit:abc123' }],
    ['https://news.ycombinator.com/item?id=8863#8865', { source: 'hackernews', key: 'hackernews:8863', id: '8863' }],
    [
      'https://www.arxiv.org/pdf/2506.11992v1.pdf?download=1',
      {
        source: 'arxiv',
        key: 'arxiv:2506.11992v1',
        id: '2506.11992',
        version: 1,
        abstractUrl: 'https://arxiv.org/abs/2506.11992v1',
      },
    ],
    ['https://arxiv.org/html/2506.11992v1#S2', { source: 'arxiv', key: 'arxiv:2506.11992v1' }],
    [
      'https://arxiv.org/abs/2506.11992',
      { source: 'arxiv', key: 'arxiv:2506.11992', abstractUrl: 'https://arxiv.org/abs/2506.11992' },
    ],
    [
      'https://arxiv.org/pdf/hep-th/9901001v2',
      { source: 'arxiv', id: 'hep-th/9901001', version: 2, abstractUrl: 'https://arxiv.org/abs/hep-th/9901001v2' },
    ],
    [
      'https://github.com/JKomyno/Ritaglio.git',
      { source: 'github', key: 'github:jkomyno/ritaglio', repository: 'JKomyno/Ritaglio' },
    ],
    [
      'https://github.com/JKomyno/Ritaglio/issues/41?ref=x#issuecomment-23',
      { source: 'github', key: 'github:jkomyno/ritaglio/issues/41#issuecomment-23', repository: 'JKomyno/Ritaglio' },
    ],
    [
      'https://github.com/JKomyno/Ritaglio/pull/41/files?ref=x#discussion_r23',
      { source: 'github', key: 'github:jkomyno/ritaglio/pull/41#discussion_r23', repository: 'JKomyno/Ritaglio' },
    ],
    [
      'https://huggingface.co/openai/gpt-oss-20b',
      {
        source: 'huggingface',
        key: 'huggingface:model:openai/gpt-oss-20b',
        repoType: 'model',
        id: 'openai/gpt-oss-20b',
      },
    ],
    [
      'https://huggingface.co/datasets/HuggingFaceFW/fineweb',
      { source: 'huggingface', key: 'huggingface:dataset:HuggingFaceFW/fineweb', repoType: 'dataset' },
    ],
    [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
      { source: 'youtube', key: 'youtube:dQw4w9WgXcQ', id: 'dQw4w9WgXcQ' },
    ],
    [
      'https://example.org/post?id=1#comments',
      {
        source: 'article',
        key: 'article:https://example.org/post?id=1',
        url: 'https://example.org/post?id=1#comments',
      },
    ],
  ] as const)('routes %s', (url, expected) => {
    expect(classify(url)).toMatchObject(expected)
  })

  test.each([
    ['https://example.org/post?utm_source=x&id=1&utm_medium=social#top', 'article:https://example.org/post?id=1'],
    ['https://example.org/post?fbclid=abc', 'article:https://example.org/post'],
    ['https://example.org/post?UTM_Campaign=a&gclid=b&mc_eid=c', 'article:https://example.org/post'],
    ['https://example.org/post?q=a+b&ref=home', 'article:https://example.org/post?q=a+b&ref=home'],
    ['https://example.org/post?utm=1&source=utm_source', 'article:https://example.org/post?utm=1&source=utm_source'],
    ['https://example.org/post?%E0%A4%A=1&utm_source=x', 'article:https://example.org/post?%E0%A4%A=1'],
  ])('keys %s without its tracking parameters', (url, key) => {
    expect(classify(url)?.key).toBe(key)
  })

  test('keeps every parameter in the URL an article is fetched from', () => {
    const url = 'https://example.org/post?utm_source=x&id=1'

    expect(classify(url)).toEqual({ source: 'article', key: 'article:https://example.org/post?id=1', url })
  })

  test('keeps the arXiv identity of every spelling of one paper version', () => {
    const keys = ['abs/2506.11992v1', 'html/2506.11992v1#S2', 'pdf/2506.11992v1.pdf?download=1'].map(
      (path) => classify('https://www.arxiv.org/' + path)?.key,
    )

    expect(new Set(keys)).toEqual(new Set(['arxiv:2506.11992v1']))
  })

  test.each([
    'https://github.com/example/project/issues',
    'https://huggingface.co/spaces/a/b',
    'https://x.com/example/articles/123',
    'https://arxiv.org/abs/2506.11992v0',
    'https://www.reddit.com/r/example/',
    'https://news.ycombinator.com/news',
    'https://news.ycombinator.com/user?id=dhouston',
    'https://www.youtube.com/@channel',
  ])('sends %s, a page its host source does not extract, to article', (url) => {
    expect(classify(url)?.source).toBe('article')
  })

  test.each([
    ['http://x.com/i/status/123', ['x']],
    ['https://x.com.evil.example/i/status/123', ['x']],
    ['https://user:pass@x.com/i/status/123', ['x']],
    ['https://x.com:443/i/status/123', ['x']],
    ['https://x.com/i/status/not-a-number', ['x']],
    ['https://x.com/i/status/123/extra', ['x']],
    ['https://x.com/a-hyphen/status/123', ['x']],
    ['https://arxiv.org.evil.org/abs/2506.11992', ['arxiv']],
    ['http://arxiv.org/abs/2506.11992', ['arxiv']],
    ['https://user@arxiv.org/abs/2506.11992', ['arxiv']],
    ['https://arxiv.org/pdf/2500.11992', ['arxiv']],
    ['https://arxiv.org/abs/2506.11992.pdf', ['arxiv']],
    ['https://github.com/example/project/issues', ['github', 'arxiv']],
    ['https://news.ycombinator.com.evil.example/item?id=1', ['hackernews']],
    ['https://user@news.ycombinator.com/item?id=1', ['hackernews', 'article']],
    ['https://news.ycombinator.com:8443/item?id=1', ['hackernews', 'article']],
    ['ftp://news.ycombinator.com/item?id=1', ['hackernews']],
    ['ftp://example.org/file', undefined],
    ['https://user:secret@example.org/post', undefined],
    ['not a url', undefined],
  ] as const)('accepts no allowed source for %s', (url, sources) => {
    expect(classify(url, sources ? { sources } : undefined)).toBeUndefined()
  })

  test('rejects an empty or unknown sources list', () => {
    expect(() => classify('https://example.org/', { sources: [] })).toThrow(RouterError)
    expect(() => classify('https://example.org/', { sources: [] })).toThrow(
      expect.objectContaining({ code: 'invalidOptions' }),
    )
    // @ts-expect-error -- An unknown source is the input under test.
    expect(() => classify('https://example.org/', { sources: ['article', 'pdf'] })).toThrow(
      expect.objectContaining({ code: 'invalidOptions' }),
    )
    // @ts-expect-error -- An inherited property name is not a source either.
    expect(() => classify('https://example.org/', { sources: ['__proto__'] })).toThrow(
      expect.objectContaining({ code: 'invalidOptions' }),
    )
  })

  test('sends a Hacker News item to article when hackernews is not allowed', () => {
    expect(classify('https://news.ycombinator.com/item?id=8863', { sources: ['article'] })?.source).toBe('article')
  })

  test('narrows the reference to the allowed sources', () => {
    expectTypeOf(classify('https://arxiv.org/abs/2506.11992', { sources: ['arxiv'] })).toEqualTypeOf<
      UrlReferenceOf<'arxiv'> | undefined
    >()
  })
})

describe('extract', () => {
  test.each([
    ['https://x.com/i/status/1', 'ritaglio/x'],
    ['https://redd.it/abc123', 'ritaglio/reddit'],
    ['https://news.ycombinator.com/item?id=8863', 'ritaglio/hackernews'],
    ['https://arxiv.org/abs/2506.11992', 'ritaglio/arxiv'],
    ['https://github.com/example/project', 'ritaglio/github'],
    ['https://huggingface.co/example/demo', 'ritaglio/huggingface'],
    ['https://youtu.be/dQw4w9WgXcQ', 'ritaglio/youtube'],
    ['https://example.org/post', 'ritaglio/article'],
  ] as const)('runs the source of %s and keeps its error', async (url, moduleName) => {
    const error = await extract(url, { fetch: missing }).catch((failure: unknown) => failure)

    expect(isRitaglioError(error, moduleName)).toBe(true)
    expect(error).toMatchObject({ code: 'unavailable', status: 404 })
  })

  test('returns the routed result with its envelope', async () => {
    const doc = await extract('https://example.org/post', {
      fetch: async () =>
        new Response('<article><h1>Hello</h1><p>World.</p></article>', { headers: { 'Content-Type': 'text/html' } }),
    })

    expect(doc).toMatchObject({
      source: 'article',
      title: 'Hello',
      canonicalUrl: 'https://example.org/post',
      citationUrl: 'https://example.org/post',
      markdown: '# Hello\n\nWorld.\n',
    })
  })

  test('passes the shared options and each source its own settings', async () => {
    const requests: { url: string; authorization: string | null }[] = []
    const fetch = async (url: string, init?: RequestInit) => {
      requests.push({ url, authorization: new Headers(init?.headers).get('authorization') })
      return new Response(null, { status: 404 })
    }
    const options = {
      fetch,
      env: { REDDIT_ACCESS_TOKEN: 'reddit-token', HF_TOKEN: 'hf-token', GITHUB_TOKEN: 'gh-token' },
      x: { mode: 'post' },
      reddit: { provider: 'arcticShift' },
      huggingface: { revision: 'v1' },
    } as const

    await Promise.all(
      [
        'https://x.com/i/status/1',
        'https://redd.it/abc123',
        'https://huggingface.co/example/demo',
        'https://github.com/example/project',
      ].map(async (url) => extract(url, options).catch(() => undefined)),
    )

    expect(requests).toHaveLength(4)

    for (const request of [
      { url: 'https://api.fxtwitter.com/2/status/1', authorization: null },
      { url: 'https://arctic-shift.photon-reddit.com/api/posts/ids?ids=abc123&md2html=true', authorization: null },
      {
        url: 'https://huggingface.co/api/models/example/demo/revision/v1?blobs=true',
        authorization: 'Bearer hf-token',
      },
      { url: 'https://api.github.com/repos/example/project', authorization: 'Bearer gh-token' },
    ]) {
      expect(requests).toContainEqual(request)
    }
  })

  test.each(['ftp://example.org/file', 'https://example.org/post'])(
    'throws RouterError invalidUrl for %s outside the allowed sources',
    async (url) => {
      const error = await extract(url, { sources: ['github'], fetch: missing }).catch((failure: unknown) => failure)

      expect(error).toBeInstanceOf(RouterError)
      expect(error).toMatchObject({ code: 'invalidUrl', moduleName: 'ritaglio' })
      expect(ROUTER_ERROR_CODES).toContain('invalidUrl')
    },
  )

  test('throws RouterError invalidOptions for an empty sources list before any request', async () => {
    let requested = false
    const error = await extract('https://example.org/post', {
      sources: [],
      fetch: async () => {
        requested = true
        return missing()
      },
    }).catch((failure: unknown) => failure)

    expect(error).toMatchObject({ code: 'invalidOptions', moduleName: 'ritaglio' })
    expect(requested).toBe(false)
  })

  test('narrows the result to the allowed sources', () => {
    expectTypeOf(extract('https://arxiv.org/abs/2506.11992', { sources: ['arxiv', 'github'] })).toEqualTypeOf<
      Promise<ArxivExtraction | GitHubExtraction | GitHubWorkItemExtraction>
    >()
    expectTypeOf(extract('https://example.org/')).toEqualTypeOf<Promise<Extraction>>()
  })
})

test('every result carries the shared envelope, discriminated by source', () => {
  expectTypeOf<ExtractionOf<'x'>>().toEqualTypeOf<XExtraction>()
  expectTypeOf<ExtractionOf<'article'>>().toEqualTypeOf<ArticleExtraction>()
  expectTypeOf<ExtractionOf<'reddit'>>().toEqualTypeOf<RedditExtraction>()
  expectTypeOf<ExtractionOf<'hackernews'>>().toEqualTypeOf<HackerNewsExtraction>()
  expectTypeOf<ExtractionOf<'huggingface'>>().toEqualTypeOf<HuggingFaceExtraction>()
  expectTypeOf<ExtractionOf<'youtube'>>().toEqualTypeOf<YouTubeExtraction>()
  expectTypeOf<ArticleExtraction>().toMatchTypeOf<ExtractionEnvelope<'article'>>()
  expectTypeOf<ArxivExtraction>().toMatchTypeOf<ExtractionEnvelope<'arxiv'>>()
  expectTypeOf<GitHubExtraction>().toMatchTypeOf<ExtractionEnvelope<'github'>>()
  expectTypeOf<HackerNewsExtraction>().toMatchTypeOf<ExtractionEnvelope<'hackernews'>>()
  expectTypeOf<HuggingFaceExtraction>().toMatchTypeOf<ExtractionEnvelope<'huggingface'>>()
  expectTypeOf<RedditExtraction>().toMatchTypeOf<ExtractionEnvelope<'reddit'>>()
  expectTypeOf<XExtraction>().toMatchTypeOf<ExtractionEnvelope<'x'>>()
  expectTypeOf<YouTubeExtraction>().toMatchTypeOf<ExtractionEnvelope<'youtube'>>()
  expectTypeOf<Extraction['source']>().toEqualTypeOf<SourceId>()
})

test('the router and every source share one table of modules and codes', () => {
  type SourceModule = Exclude<RitaglioModuleName, 'ritaglio' | 'ritaglio/discovery' | 'ritaglio/schema'>

  expectTypeOf<SourceModule>().toEqualTypeOf<`ritaglio/${SourceId}`>()
  expect(ERROR_CODES.ritaglio).toBe(ROUTER_ERROR_CODES)
})
