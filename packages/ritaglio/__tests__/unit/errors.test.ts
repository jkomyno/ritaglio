import { describe, expect, test } from 'bun:test'
import { ARTICLE_ERROR_CODES, ArticleError, extractArticle } from 'ritaglio/article'
import { ARXIV_ERROR_CODES, ArxivError, extractArxiv } from 'ritaglio/arxiv'
import { EXTRACTION_ERROR_CODES, isRitaglioError, RitaglioError } from 'ritaglio/errors'
import { extractGitHub, GITHUB_ERROR_CODES, GitHubError } from 'ritaglio/github'
import { extractHuggingFace, HUGGINGFACE_ERROR_CODES, HuggingFaceError } from 'ritaglio/huggingface'
import { extractReddit, REDDIT_ERROR_CODES, RedditError } from 'ritaglio/reddit'
import { extractX, X_ERROR_CODES, XError } from 'ritaglio/x'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

interface Options {
  fetch?: Fetch
  signal?: AbortSignal
  timeoutMs?: number
}

interface Source {
  moduleName: string
  error: new (...args: never[]) => RitaglioError<string>
  codes: readonly string[]
  contentType: string
  extract: (options: Options) => Promise<unknown>
  /** The code for HTTP 401 and 403. FxEmbed uses both for posts that are not public. */
  denied: string
}

const sources: [string, Source][] = [
  [
    'article',
    {
      moduleName: 'ritaglio/article',
      error: ArticleError,
      codes: ARTICLE_ERROR_CODES,
      contentType: 'text/html',
      extract: async (options) => extractArticle('https://example.org/post', options),
      denied: 'access_denied',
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
      denied: 'access_denied',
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
      denied: 'access_denied',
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
      denied: 'access_denied',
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
      denied: 'access_denied',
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
      denied: 'unavailable',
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
    [401, source.denied],
    [403, source.denied],
    [429, 'rate_limited'],
    [500, 'upstream_failure'],
    [503, 'upstream_failure'],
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
      code: 'response_too_large',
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

    expect(error).toMatchObject({ code: 'response_too_large', status: 200 })
    expect(pulls).toBeLessThanOrEqual(1)
  })

  test('reports the deadline as timeout', async () => {
    expect(await failure(source.extract({ fetch: pending, timeoutMs: 5 }))).toMatchObject({
      code: 'timeout',
      moduleName: source.moduleName,
    })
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

  test('reports a network failure as upstream_failure with its cause', async () => {
    const cause = new TypeError('fetch failed')
    const error = await failure(
      source.extract({
        fetch: async () => {
          throw cause
        },
      }),
    )

    expect(error).toMatchObject({ code: 'upstream_failure', cause })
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

    expect(error).toMatchObject({ code: 'upstream_failure', moduleName: source.moduleName })
    expect(requested).toHaveLength(1)
  },
)

test('isRitaglioError recognizes the structural shape and rejects other errors', () => {
  const copy = Object.assign(new Error('from another bundle copy'), { moduleName: 'ritaglio/x', code: 'timeout' })

  expect(isRitaglioError(copy)).toBe(true)
  expect(isRitaglioError(new Error('plain'))).toBe(false)
  expect(isRitaglioError({ moduleName: 'ritaglio/x', code: 'timeout', message: 'not an error' })).toBe(false)
  expect(isRitaglioError(Object.assign(new Error('other'), { moduleName: 'other/x', code: 'timeout' }))).toBe(false)
})
