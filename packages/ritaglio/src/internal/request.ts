import type { ExtractionErrorCode, RitaglioError, RitaglioErrorOptions } from '../errors'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Transport options every `extract*` function accepts. */
export interface TransportOptions {
  readonly fetch?: Fetch | undefined
  readonly signal?: AbortSignal | undefined
  readonly timeoutMs?: number | undefined
}

/** The provider an extraction reads from: a name for error messages and the error class its failures use. */
export interface Source {
  readonly name: string
  readonly error: new (
    code: ExtractionErrorCode,
    message: string,
    options?: RitaglioErrorOptions,
  ) => RitaglioError<string>
}

export interface ReadRequest {
  /** Sent as the `Accept` header. */
  readonly accept: string
  /** Media types a successful response may declare. A response without a declared type is accepted. */
  readonly contentTypes?: readonly string[]
  /** Size limit for the response body, checked against `Content-Length` and while streaming. */
  readonly maxBytes: number
  /** Extra request headers, such as authorization. */
  readonly headers?: Readonly<Record<string, string>>
  /**
   * `same-origin`, the default, follows up to three redirects within the requested origin and resends the headers.
   * `follow` lets `fetch` follow redirects to any origin; use it only for requests without credentials.
   */
  readonly redirects?: 'same-origin' | 'follow'
  /** Maps an unsuccessful response to a source-specific error before the shared status rules apply. */
  readonly reject?: (response: Response) => RitaglioError<string> | undefined
}

export interface ReadDocument {
  readonly text: string
  /** The URL that produced the document, after redirects. */
  readonly url: string
}

/** One extraction's view of the network, bound to its deadline and its source's error class. */
export interface Session {
  readonly signal: AbortSignal
  readonly read: (url: string, request: ReadRequest) => Promise<ReadDocument>
  /** Like `read`, but resolves `undefined` when the provider reports HTTP 404 or 410. */
  readonly readOptional: (url: string, request: ReadRequest) => Promise<ReadDocument | undefined>
}

export const DEFAULT_TIMEOUT_MS = 20_000
export const USER_AGENT = 'ritaglio (+https://github.com/jkomyno/ritaglio)'

const MAX_REDIRECTS = 3
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * Runs one extraction under a deadline and translates every failure into the source's error class.
 *
 * A caller's abort rethrows the caller's reason. The deadline becomes `timeout`, malformed JSON `invalid_document`, and
 * any other failure that is not already the source's error `upstream_failure`. A signal that is already aborted
 * prevents every request.
 */
export async function runExtraction<T>(
  source: Source,
  options: TransportOptions,
  run: (session: Session) => Promise<T>,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const deadline = AbortSignal.timeout(timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline
  const transport: Transport = { source, fetcher: options.fetch ?? fetch, signal }

  options.signal?.throwIfAborted()

  const session: Session = {
    signal,
    read: async (url, request) => accept(await open(url, request, transport), request, source),
    readOptional: async (url, request) => {
      const opened = await open(url, request, transport)

      if (isMissing(opened.response.status)) {
        await discard(opened.response)
        return undefined
      }

      return accept(opened, request, source)
    },
  }

  try {
    return await run(session)
  } catch (error) {
    if (options.signal?.aborted) {
      throw options.signal.reason
    }

    if (deadline.aborted) {
      throw new source.error('timeout', source.name + ' exceeded the ' + timeoutMs + ' ms deadline.', { cause: error })
    }

    if (error instanceof source.error) {
      throw error
    }

    if (error instanceof SyntaxError) {
      throw new source.error('invalid_document', source.name + ' returned malformed JSON.', { cause: error })
    }

    throw new source.error('upstream_failure', 'Could not retrieve the document from ' + source.name + '.', {
      cause: error,
    })
  }
}

interface Transport {
  readonly source: Source
  readonly fetcher: Fetch
  readonly signal: AbortSignal
}

interface Opened {
  readonly response: Response
  readonly location: string
}

async function open(url: string, request: ReadRequest, transport: Transport): Promise<Opened> {
  const init: RequestInit = {
    headers: { 'User-Agent': USER_AGENT, ...request.headers, Accept: request.accept },
    credentials: 'omit',
    signal: transport.signal,
  }

  if (request.redirects === 'follow') {
    const response = await transport.fetcher(url, { ...init, redirect: 'follow' })

    return { response, location: response.url || url }
  }

  const { origin } = new URL(url)

  let target = new URL(url)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (target.origin !== origin || target.username || target.password) {
      break
    }

    // eslint-disable-next-line no-await-in-loop -- Validate each destination before resending the headers.
    const response = await transport.fetcher(target.href, { ...init, redirect: 'manual' })

    if (!REDIRECT_STATUSES.has(response.status)) {
      return { response, location: target.href }
    }

    // eslint-disable-next-line no-await-in-loop -- Release the redirect body before the next hop.
    await discard(response)

    const next = response.headers.get('location')

    if (!next || !URL.canParse(next, target)) {
      break
    }

    target = new URL(next, target)
  }

  throw new transport.source.error('upstream_failure', transport.source.name + ' returned an unexpected redirect.')
}

async function accept(opened: Opened, request: ReadRequest, source: Source): Promise<ReadDocument> {
  const { response } = opened
  const failure = rejection(response, request, source)

  if (failure) {
    await discard(response)
    throw failure
  }

  if (!response.body) {
    throw new source.error('invalid_document', source.name + ' returned an empty response.', {
      status: response.status,
    })
  }

  return { text: await readBounded(response.body, request.maxBytes, source), url: opened.location }
}

function rejection(response: Response, request: ReadRequest, source: Source): RitaglioError<string> | undefined {
  const { status } = response
  const options = { status }

  if (response.ok) {
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()

    if (type && request.contentTypes && !request.contentTypes.includes(type)) {
      return new source.error(
        'invalid_document',
        source.name + ' returned ' + type + ' instead of ' + request.contentTypes.join(' or ') + '.',
        options,
      )
    }

    if (Number(response.headers.get('content-length')) > request.maxBytes) {
      return tooLarge(source, request.maxBytes, status)
    }

    return undefined
  }

  const custom = request.reject?.(response)

  if (custom) {
    return custom
  }

  if (isMissing(status)) {
    return new source.error('unavailable', source.name + ' could not find the document (HTTP ' + status + ').', options)
  }

  if (status === 401 || status === 403) {
    return new source.error('access_denied', source.name + ' denied access (HTTP ' + status + ').', options)
  }

  if (status === 429) {
    return new source.error('rate_limited', source.name + ' rate limited the request.', options)
  }

  return new source.error('upstream_failure', source.name + ' returned HTTP ' + status + '.', options)
}

function isMissing(status: number): boolean {
  return status === 404 || status === 410
}

function tooLarge(source: Source, maxBytes: number, status?: number): RitaglioError<string> {
  return new source.error(
    'response_too_large',
    source.name + ' returned a document larger than ' + maxBytes + ' bytes.',
    { status },
  )
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined)
}

async function readBounded(body: ReadableStream<Uint8Array>, limit: number, source: Source): Promise<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const parts: string[] = []

  let size = 0

  try {
    while (true) {
      // eslint-disable-next-line no-await-in-loop -- Stream chunks arrive in order.
      const chunk = await reader.read()

      if (chunk.done) {
        break
      }

      size += chunk.value.byteLength

      if (size > limit) {
        // eslint-disable-next-line no-await-in-loop -- Release the transport on overflow.
        await reader.cancel()
        throw tooLarge(source, limit)
      }

      parts.push(decoder.decode(chunk.value, { stream: true }))
    }
  } finally {
    reader.releaseLock()
  }

  parts.push(decoder.decode())
  return parts.join('')
}
