import { describe, expect, expectTypeOf, test } from 'bun:test'
import { ARTICLE_ERROR_CODES, ArticleError, extractArticle } from 'ritaglio/article'
import { ARXIV_ERROR_CODES, ArxivError, extractArxiv } from 'ritaglio/arxiv'
import {
  ERROR_CODES,
  EXTRACTION_ERROR_CODES,
  isRitaglioError,
  RitaglioError,
  type ErrorCodeOf,
  type RitaglioErrorCode,
} from 'ritaglio/errors'
import { extractGitHub, GITHUB_ERROR_CODES, GitHubError, type GitHubErrorCode } from 'ritaglio/github'
import { extractHackerNews, HACKERNEWS_ERROR_CODES, HackerNewsError } from 'ritaglio/hackernews'
import { extractHuggingFace, HUGGINGFACE_ERROR_CODES, HuggingFaceError } from 'ritaglio/huggingface'
import { extractReddit, REDDIT_ERROR_CODES, RedditError } from 'ritaglio/reddit'
import { extractX, X_ERROR_CODES, XError, type XErrorCode } from 'ritaglio/x'
import { extractYouTube, YOUTUBE_ERROR_CODES, YouTubeError } from 'ritaglio/youtube'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

interface Options {
  fetch?: Fetch
  signal?: AbortSignal
  timeoutMs?: number
}

interface Source {
  moduleName: string
  error: new (...args: never[]) => RitaglioError
  codes: readonly string[]
  contentType: string
  extract: (options: Options) => Promise<unknown>
  /** The codes for HTTP 401 and 403 on the first request. Some providers use them for documents that are not public. */
  denied: { 401: string; 403: string }
}

const accessDenied = { 401: 'accessDenied', 403: 'accessDenied' }

const sources: [string, Source][] = [
  [
    'article',
    {
      moduleName: 'ritaglio/article',
      error: ArticleError,
      codes: ARTICLE_ERROR_CODES,
      contentType: 'text/html',
      extract: async (options) => extractArticle('https://example.org/post', options),
      denied: accessDenied,
    },
  ],
  [
    'arxiv',
    {
      moduleName: 'ritaglio/arxiv',
      error: ArxivError,
      codes: ARXIV_ERROR_CODES,
      contentType: 'text/html',
      extract: async (options) => extractArxiv('https://arxiv.org/abs/2506.11992', options),
      denied: accessDenied,
    },
  ],
  [
    'github',
    {
      moduleName: 'ritaglio/github',
      error: GitHubError,
      codes: GITHUB_ERROR_CODES,
      contentType: 'application/json',
      extract: async (options) => extractGitHub('https://github.com/jkomyno/ritaglio', options),
      denied: accessDenied,
    },
  ],
  [
    'hackernews',
    {
      moduleName: 'ritaglio/hackernews',
      error: HackerNewsError,
      codes: HACKERNEWS_ERROR_CODES,
      contentType: 'application/json',
      extract: async (options) => extractHackerNews('https://news.ycombinator.com/item?id=8863', options),
      denied: accessDenied,
    },
  ],
  [
    'huggingface',
    {
      moduleName: 'ritaglio/huggingface',
      error: HuggingFaceError,
      codes: HUGGINGFACE_ERROR_CODES,
      contentType: 'application/json',
      extract: async (options) => extractHuggingFace('https://huggingface.co/openai/gpt-oss-20b', options),
      // Anonymously, the Hub answers 401 for repository metadata it will not show: missing or private.
      denied: { 401: 'unavailable', 403: 'accessDenied' },
    },
  ],
  [
    'reddit',
    {
      moduleName: 'ritaglio/reddit',
      error: RedditError,
      codes: REDDIT_ERROR_CODES,
      contentType: 'application/json',
      extract: async (options) => extractReddit('https://redd.it/1y6f4ms', options),
      denied: accessDenied,
    },
  ],
  [
    'x',
    {
      moduleName: 'ritaglio/x',
      error: XError,
      codes: X_ERROR_CODES,
      contentType: 'application/json',
      extract: async (options) => extractX('https://x.com/i/status/1', options),
      // FxEmbed answers 401 and 403 for protected posts.
      denied: { 401: 'unavailable', 403: 'unavailable' },
    },
  ],
  [
    'youtube',
    {
      moduleName: 'ritaglio/youtube',
      error: YouTubeError,
      codes: YOUTUBE_ERROR_CODES,
      contentType: 'application/json',
      extract: async (options) => extractYouTube('https://www.youtube.com/watch?v=dQw4w9WgXcQ', options),
      denied: accessDenied,
    },
  ],
]

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  )
}

/** A body that streams 1 MiB chunks until cancelled, larger than every source's limit. */
function endlessBody(onCancel: () => void): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(1024 * 1024))
    },
    cancel: onCancel,
  })
}

/** A fetch that settles only when its request is aborted. */
const pending: Fetch = async (_url, init) =>
  new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'))

    if (init?.signal?.aborted) {
      abort()
    }

    init?.signal?.addEventListener('abort', abort, { once: true })
  })

test('every source code list extends the shared extraction codes', () => {
  expect(Object.isFrozen(EXTRACTION_ERROR_CODES)).toBe(true)

  for (const [, source] of sources) {
    for (const code of EXTRACTION_ERROR_CODES) {
      expect(source.codes).toContain(code)
    }

    expect(Object.isFrozen(source.codes)).toBe(true)
  }
})

describe.each(sources)('%s', (_name, source) => {
  test.each([
    [404, 'unavailable'],
    [410, 'unavailable'],
    [401, source.denied[401]],
    [403, source.denied[403]],
    [429, 'rateLimited'],
    [500, 'upstreamFailure'],
    [503, 'upstreamFailure'],
  ])('maps HTTP %i to %s and releases the unread body', async (status, code) => {
    let cancelled = false
    const body = new ReadableStream({
      cancel() {
        cancelled = true
      },
    })
    const error = await failure(source.extract({ fetch: async () => new Response(body, { status }) }))

    expect(error).toBeInstanceOf(source.error)
    expect(error).toBeInstanceOf(RitaglioError)
    expect(error).toMatchObject({ code, status, moduleName: source.moduleName })
    expect(source.codes).toContain(code)
    expect(isRitaglioError(error)).toBe(true)
    expect(cancelled).toBe(true)
  })

  test('stops reading a streamed body at the size limit', async () => {
    let cancelled = false
    const response = new Response(
      endlessBody(() => {
        cancelled = true
      }),
      { headers: { 'Content-Type': source.contentType } },
    )

    expect(await failure(source.extract({ fetch: async () => response }))).toMatchObject({
      code: 'responseTooLarge',
      moduleName: source.moduleName,
    })
    expect(cancelled).toBe(true)
  })

  test('rejects a declared Content-Length over the limit before reading', async () => {
    let pulls = 0
    const body = new ReadableStream({
      pull() {
        pulls++
      },
    })
    const headers = { 'Content-Type': source.contentType, 'Content-Length': String(64 * 1024 * 1024) }
    const error = await failure(source.extract({ fetch: async () => new Response(body, { headers }) }))

    expect(error).toMatchObject({ code: 'responseTooLarge', status: 200 })
    expect(pulls).toBeLessThanOrEqual(1)
  })

  test('reports the deadline as timeout', async () => {
    expect(await failure(source.extract({ fetch: pending, timeoutMs: 5 }))).toMatchObject({
      code: 'timeout',
      moduleName: source.moduleName,
    })
  })

  test.each([-1, 0, Number.NaN, 2_147_483_648, -Infinity])(
    'rejects timeoutMs %p as invalidOptions before any request',
    async (timeoutMs) => {
      let requested = false
      const error = await failure(
        source.extract({
          timeoutMs,
          fetch: async () => {
            requested = true
            return new Response(null, { status: 404 })
          },
        }),
      )

      expect(error).toBeInstanceOf(source.error)
      expect(error).toMatchObject({ code: 'invalidOptions', moduleName: source.moduleName })
      expect(requested).toBe(false)
    },
  )

  test('treats an infinite timeoutMs as no deadline and still honors the caller signal', async () => {
    const controller = new AbortController()
    const reason = new Error('cancelled by caller')
    const fetch: Fetch = async (url, init) => {
      setTimeout(() => controller.abort(reason), 5)
      return pending(url, init)
    }

    expect(await failure(source.extract({ fetch, signal: controller.signal, timeoutMs: Infinity }))).toBe(reason)
  })

  test('reports timeout even when the fetch ignores its signal', async () => {
    const started = performance.now()
    const error = await failure(source.extract({ fetch: async () => new Promise(() => {}), timeoutMs: 50 }))

    expect(error).toMatchObject({ code: 'timeout', moduleName: source.moduleName })
    expect(performance.now() - started).toBeLessThan(500)
  })

  test.each([
    ['7', 7000],
    ['Wed, 21 Oct 2015 07:28:00 GMT', 0],
    ['soon', undefined],
  ])('reads Retry-After %p as retryAfterMs %p', async (retryAfter, retryAfterMs) => {
    const error = await failure(
      source.extract({
        fetch: async () => new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } }),
      }),
    )

    expect(error).toMatchObject({ code: 'rateLimited', status: 429 })
    expect(error).toHaveProperty('retryAfterMs', retryAfterMs)
  })

  test("rethrows the caller's abort reason mid-request", async () => {
    const controller = new AbortController()
    const reason = new Error('cancelled by caller')
    const fetch: Fetch = async (url, init) => {
      controller.abort(reason)
      return pending(url, init)
    }

    expect(await failure(source.extract({ fetch, signal: controller.signal }))).toBe(reason)
  })

  test('reports a network failure as upstreamFailure with its cause', async () => {
    const cause = new TypeError('fetch failed')
    const error = await failure(
      source.extract({
        fetch: async () => {
          throw cause
        },
      }),
    )

    expect(error).toMatchObject({ code: 'upstreamFailure', cause })
  })

  test('identifies itself and sends no ambient credentials', async () => {
    let init: RequestInit | undefined

    await failure(
      source.extract({
        fetch: async (_url, requestInit) => {
          init = requestInit
          return new Response(null, { status: 500 })
        },
      }),
    )

    expect(new Headers(init?.headers).get('User-Agent')).toBe('ritaglio (+https://github.com/jkomyno/ritaglio)')
    expect(init?.credentials).toBe('omit')
  })
})

test.each(sources.filter(([name]) => name !== 'article'))(
  '%s refuses a redirect to another origin',
  async (_name, source) => {
    const requested: string[] = []
    const error = await failure(
      source.extract({
        fetch: async (url) => {
          requested.push(url)
          return new Response(null, { status: 302, headers: { Location: 'https://attacker.example/' } })
        },
      }),
    )

    expect(error).toMatchObject({ code: 'upstreamFailure', moduleName: source.moduleName })
    expect(requested).toHaveLength(1)
  },
)

test('isRitaglioError recognizes the structural shape and rejects other errors', () => {
  const copy = Object.assign(new Error('from another bundle copy'), {
    moduleName: 'ritaglio/x',
    code: 'timeout',
    toJSON: () => ({}),
  })

  expect(isRitaglioError(copy)).toBe(true)
  expect(isRitaglioError(copy, 'ritaglio/x')).toBe(true)
  expect(isRitaglioError(copy, 'ritaglio/github')).toBe(false)
  expect(isRitaglioError(new Error('plain'))).toBe(false)
  expect(isRitaglioError(Object.assign(new Error('no toJSON'), { moduleName: 'ritaglio/x', code: 'timeout' }))).toBe(
    false,
  )
  expect(isRitaglioError({ moduleName: 'ritaglio/x', code: 'timeout', message: 'not an error' })).toBe(false)
  expect(isRitaglioError(Object.assign(new Error('other'), { moduleName: 'other/x', code: 'timeout' }))).toBe(false)
  expect(isRitaglioError(Object.assign(new Error('proto'), { moduleName: 'toString', code: 'timeout' }))).toBe(false)
})

test('isRitaglioError rejects a code that does not belong to the module', () => {
  const foreign = Object.assign(new Error('wrong code'), {
    moduleName: 'ritaglio/github',
    code: 'unsupportedContent',
    toJSON: () => ({}),
  })

  expect(isRitaglioError(foreign)).toBe(false)
  expect(isRitaglioError(new GitHubError('emptyRepository', 'No commits.'))).toBe(true)
  expect(isRitaglioError(new GitHubError('emptyRepository', 'No commits.'), 'ritaglio/x')).toBe(false)
})

function advice(code: GitHubErrorCode): string {
  switch (code) {
    case 'invalidUrl':
    case 'invalidOptions':
      return 'fix the input'
    case 'unavailable':
    case 'accessDenied':
    case 'emptyRepository':
      return 'skip'
    case 'rateLimited':
    case 'timeout':
    case 'upstreamFailure':
      return 'retry'
    case 'responseTooLarge':
    case 'invalidDocument':
      return 'report'
    default: {
      const exhaustive: never = code

      return exhaustive
    }
  }
}

test('isRitaglioError narrows code to the exact list of its module', () => {
  const error: unknown = new XError('unsupportedContent', 'Nothing to render.')

  if (!isRitaglioError(error)) {
    throw new Error('Expected a Ritaglio error')
  }

  expectTypeOf(error.code).toEqualTypeOf<RitaglioErrorCode>()

  if (error.moduleName === 'ritaglio/x') {
    expectTypeOf(error.code).toEqualTypeOf<XErrorCode>()
  }

  if (isRitaglioError(error, 'ritaglio/github')) {
    expectTypeOf(error.code).toEqualTypeOf<ErrorCodeOf<'ritaglio/github'>>()
  }

  expect(GITHUB_ERROR_CODES.map(advice)).not.toContain(undefined)
  expect(ERROR_CODES['ritaglio/github']).toBe(GITHUB_ERROR_CODES)
})

test('a serialized error keeps its message, code and retry hint', () => {
  const error = new GitHubError('rateLimited', 'GitHub rate limited the request.', { status: 429, retryAfterMs: 1000 })

  expect(JSON.parse(JSON.stringify(error))).toEqual({
    name: 'GitHubError',
    moduleName: 'ritaglio/github',
    code: 'rateLimited',
    message: 'GitHub rate limited the request.',
    status: 429,
    retryAfterMs: 1000,
  })

  const caught: unknown = error

  if (!isRitaglioError(caught, 'ritaglio/github')) {
    throw new Error('Expected a GitHub error')
  }

  expectTypeOf(caught.toJSON().code).toEqualTypeOf<GitHubErrorCode>()
  expect(JSON.stringify(caught.toJSON())).toBe(JSON.stringify(error))
  expect(new XError('timeout', 'Too slow.').toJSON()).toEqual({
    name: 'XError',
    moduleName: 'ritaglio/x',
    code: 'timeout',
    message: 'Too slow.',
  })
})

test('GitHub reports when its rate limit resets', async () => {
  const reset = Math.ceil(Date.now() / 1000) + 60
  const error = await failure(
    extractGitHub('https://github.com/jkomyno/ritaglio', {
      fetch: async () =>
        new Response(null, {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
        }),
    }),
  )

  expect(error).toMatchObject({ code: 'rateLimited', status: 403 })
  expect(error).toHaveProperty('retryAfterMs', expect.any(Number))

  const retryAfterMs = error instanceof GitHubError ? (error.retryAfterMs ?? 0) : 0

  expect(retryAfterMs).toBeGreaterThan(55_000)
  expect(retryAfterMs).toBeLessThanOrEqual(61_000)
})

test('names every error code in camelCase', () => {
  for (const codes of Object.values(ERROR_CODES)) {
    for (const code of codes) {
      expect(code).toMatch(/^[a-z][a-zA-Z]*$/)
    }
  }
})
