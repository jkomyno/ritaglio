import type { ExtractionErrorCode, RitaglioError, RitaglioErrorOptions } from '../errors'
import type { CommonOptions, Fetch } from './options'

type TransportOptions = Pick<CommonOptions, 'fetch' | 'signal' | 'timeoutMs'>

/** The provider an extraction reads from: a name for error messages and the error class its failures use. */
export interface Source {
  readonly name: string
  readonly error: new (code: ExtractionErrorCode, message: string, options?: RitaglioErrorOptions) => RitaglioError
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
  /** A request body. Its presence makes the request a POST, resent unchanged on each same-origin redirect hop. */
  readonly body?: string
  /**
   * How to decode the body. `utf-8`, the default, suits JSON. `html` and `xml` honor a byte order mark, the
   * `Content-Type` charset, and then the document's own `<meta charset>` or XML encoding declaration.
   */
  readonly charset?: 'utf-8' | 'html' | 'xml'
  /**
   * Both values follow up to five redirects in Ritaglio's own loop, so the injected fetch sees every hop.
   * `sameOrigin`, the default, stays within the requested origin and resends the headers. `anyOrigin` also follows
   * redirects to other origins; use it only for requests without credentials.
   */
  readonly redirects?: 'sameOrigin' | 'anyOrigin'
  /** Maps an unsuccessful response to a source-specific error before the shared status rules apply. */
  readonly reject?: (response: Response) => RitaglioError | undefined
  /**
   * Adds detail to the error for an unsuccessful response from what its body says. It returns a function when it wants
   * the body of this failure. That function receives the start of the body, decoded by `charset`, and returns the
   * error to throw. The body is read only when the response declares one of `contentTypes`.
   */
  readonly explain?: (failure: RitaglioError) => ((document: ReadDocument) => RitaglioError) | undefined
}

export interface ReadDocument {
  readonly text: string
  /** The URL that produced the document, after redirects. */
  readonly url: string
  readonly headers: Headers
}

/** A response body that was not decoded, such as a PDF. */
export interface ReadBytes {
  readonly bytes: Uint8Array
  /** The URL that produced the body, after redirects. */
  readonly url: string
  readonly headers: Headers
}

/** One extraction's view of the network, bound to its deadline and its source's error class. */
export interface Session {
  readonly signal: AbortSignal
  /** When the deadline ends the extraction, on the clock of {@link now}. `undefined` when `timeoutMs` is `Infinity`. */
  readonly deadline: number | undefined
  readonly read: (url: string, request: ReadRequest) => Promise<ReadDocument>
  /** Like `read`, but resolves the body as bytes. `charset` is ignored. */
  readonly readBytes: (url: string, request: ReadRequest) => Promise<ReadBytes>
  /** Like `read`, but resolves `undefined` when the provider reports HTTP 404 or 410. */
  readonly readOptional: (url: string, request: ReadRequest) => Promise<ReadDocument | undefined>
}

export const DEFAULT_TIMEOUT_MS = 20_000
export const USER_AGENT = 'ritaglio (+https://github.com/jkomyno/ritaglio)'

/** The largest delay timers accept. */
const MAX_TIMEOUT_MS = 2_147_483_647
const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
/** Bytes a document may use to declare its encoding, as in the HTML encoding sniffing algorithm. */
const PRESCAN_BYTES = 1024
/** Bytes of an unsuccessful response that `explain` may read. A page declares its metadata near the start. */
const EXPLAIN_BYTES = 512 * 1024
/** The longest `explain` waits for that start, so a stalled body cannot hold back the failure it follows. */
const EXPLAIN_MS = 2000

/** The clock every retry hint is measured against. */
export function now(): number {
  return Date.now()
}

/**
 * Runs one extraction under a deadline and translates every failure into the source's error class.
 *
 * An invalid `timeoutMs` throws `invalidOptions` before any request. A caller's abort rethrows the caller's
 * reason. The deadline becomes `timeout`, malformed JSON `invalidDocument`, and any other failure that is not already
 * the source's error `upstreamFailure`. A signal that is already aborted prevents every request. When the extraction
 * settles, every request it still has open is aborted.
 */
export async function runExtraction<T>(
  source: Source,
  options: TransportOptions,
  run: (session: Session) => Promise<T>,
): Promise<T> {
  const timeoutMs = deadline(source, options.timeoutMs)

  options.signal?.throwIfAborted()

  const controller = new AbortController()
  const timer = timeoutMs === Infinity ? undefined : AbortSignal.timeout(timeoutMs)
  const signal = AbortSignal.any([
    controller.signal,
    ...(timer ? [timer] : []),
    ...(options.signal ? [options.signal] : []),
  ])
  const transport: Transport = { source, fetcher: options.fetch ?? fetch, signal }
  const session: Session = {
    signal,
    deadline: timeoutMs === Infinity ? undefined : now() + timeoutMs,
    read: async (url, request) => decode(await accept(await open(url, request, transport), request, source), request),
    readBytes: async (url, request) => accept(await open(url, request, transport), request, source),
    readOptional: async (url, request) => {
      const opened = await open(url, request, transport)

      if (isMissing(opened.response.status)) {
        await discard(opened.response)
        return undefined
      }

      return decode(await accept(opened, request, source), request)
    },
  }

  try {
    return await untilAborted(run(session), signal)
  } catch (error) {
    if (options.signal?.aborted) {
      throw options.signal.reason
    }

    if (timer?.aborted) {
      throw new source.error('timeout', source.name + ' exceeded the ' + timeoutMs + ' ms deadline.', { cause: error })
    }

    if (error instanceof source.error) {
      throw error
    }

    if (error instanceof SyntaxError) {
      throw new source.error('invalidDocument', source.name + ' returned malformed JSON.', { cause: error })
    }

    throw new source.error('upstreamFailure', 'Could not retrieve the document from ' + source.name + '.', {
      cause: error,
    })
  } finally {
    // Cancels sibling reads still in flight, and any fetch that ignored the signal.
    controller.abort()
  }
}

function deadline(source: Source, timeoutMs: unknown): number {
  if (timeoutMs === undefined) {
    return DEFAULT_TIMEOUT_MS
  }

  if (timeoutMs === Infinity) {
    return Infinity
  }

  if (typeof timeoutMs !== 'number' || !(timeoutMs > 0) || timeoutMs > MAX_TIMEOUT_MS) {
    throw new source.error(
      'invalidOptions',
      'Expected timeoutMs to be Infinity or a number of milliseconds above 0 and at most ' + MAX_TIMEOUT_MS + '.',
    )
  }

  return timeoutMs
}

/** Settles with `work`, or rejects with the signal's reason as soon as it aborts, even if `work` never settles. */
async function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: (() => void) | undefined

  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })

  try {
    return await Promise.race([work, aborted])
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort)
    }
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
    redirect: 'manual',
    signal: transport.signal,
    ...(request.body === undefined ? {} : { method: 'POST', body: request.body }),
  }
  const { origin } = new URL(url)
  const anyOrigin = request.redirects === 'anyOrigin'

  let target = new URL(url)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (
      (!anyOrigin && target.origin !== origin) ||
      !/^https?:$/.test(target.protocol) ||
      target.username ||
      target.password
    ) {
      break
    }

    // eslint-disable-next-line no-await-in-loop -- Validate each destination before resending the headers.
    const response = await transport.fetcher(target.href, init)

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

  throw new transport.source.error('upstreamFailure', transport.source.name + ' returned an unexpected redirect.')
}

async function accept(opened: Opened, request: ReadRequest, source: Source): Promise<ReadBytes> {
  const { response } = opened
  const failure = rejection(response, request, source)

  if (failure) {
    const explained = await explain(failure, opened, request)

    await discard(response)
    throw explained
  }

  if (!response.body) {
    throw new source.error('invalidDocument', source.name + ' returned an empty response.', {
      status: response.status,
    })
  }

  const bytes = await readBounded(response.body, request.maxBytes, source)

  return { bytes, url: opened.location, headers: response.headers }
}

async function explain(failure: RitaglioError, opened: Opened, request: ReadRequest): Promise<RitaglioError> {
  const { response } = opened
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const describe =
    !response.ok && response.body && type && request.contentTypes?.includes(type)
      ? request.explain?.(failure)
      : undefined

  if (!describe || !response.body) {
    return failure
  }

  try {
    const bytes = await readPrefix(response.body, Math.min(request.maxBytes, EXPLAIN_BYTES), EXPLAIN_MS)

    return describe(decode({ bytes, url: opened.location, headers: response.headers }, request))
  } catch {
    // The body is a courtesy. The failure it would describe is still the one to report.
    return failure
  }
}

function decode({ bytes, url, headers }: ReadBytes, request: ReadRequest): ReadDocument {
  const text = decoderFor(request.charset ?? 'utf-8', headers.get('content-type'), bytes).decode(bytes)

  return { text, url, headers }
}

function rejection(response: Response, request: ReadRequest, source: Source): RitaglioError | undefined {
  const { status } = response
  const options = { status }

  if (response.ok) {
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()

    if (type && request.contentTypes && !request.contentTypes.includes(type)) {
      return new source.error(
        'invalidDocument',
        source.name + ' returned ' + type + ' instead of ' + request.contentTypes.join(' or ') + '.',
        { status, contentType: type },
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
    return new source.error('accessDenied', source.name + ' denied access (HTTP ' + status + ').', options)
  }

  if (status === 429) {
    return new source.error('rateLimited', source.name + ' rate limited the request.', {
      status,
      retryAfterMs: retryAfterMs(response.headers),
    })
  }

  return new source.error('upstreamFailure', source.name + ' returned HTTP ' + status + '.', options)
}

/**
 * Milliseconds until the provider accepts another request: `Retry-After` in seconds or as an HTTP date, else GitHub's
 * `x-ratelimit-reset` when `x-ratelimit-remaining` is 0. A time in the past gives 0.
 */
export function retryAfterMs(headers: Headers): number | undefined {
  const retryAfter = headers.get('retry-after')?.trim()

  if (retryAfter) {
    if (/^\d+$/.test(retryAfter)) {
      return Number(retryAfter) * 1000
    }

    const date = Date.parse(retryAfter)

    if (Number.isFinite(date)) {
      return Math.max(0, date - now())
    }
  }

  const reset = headers.get('x-ratelimit-reset')?.trim()

  if (headers.get('x-ratelimit-remaining') === '0' && reset && /^\d+$/.test(reset)) {
    return Math.max(0, Number(reset) * 1000 - now())
  }

  return undefined
}

function isMissing(status: number): boolean {
  return status === 404 || status === 410
}

function tooLarge(source: Source, maxBytes: number, status?: number): RitaglioError {
  return new source.error(
    'responseTooLarge',
    source.name + ' returned a document larger than ' + maxBytes + ' bytes.',
    { status },
  )
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined)
}

const BOMS: [number[], string][] = [
  [[0xef, 0xbb, 0xbf], 'utf-8'],
  [[0xfe, 0xff], 'utf-16be'],
  [[0xff, 0xfe], 'utf-16le'],
]
const HTML_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i
const XML_ENCODING = /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)["']/

/** Picks the decoder for a body from its first bytes, as section 5.5 of the API design describes. */
function decoderFor(charset: 'utf-8' | 'html' | 'xml', contentType: string | null, head: Uint8Array): TextDecoder {
  if (charset === 'utf-8') {
    return new TextDecoder()
  }

  const bom = BOMS.find(([bytes]) => bytes.every((byte, index) => head[index] === byte))

  if (bom) {
    return decoder(bom[1])
  }

  const declared = /;\s*charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType ?? '')?.[1]

  if (declared) {
    return decoder(declared)
  }

  const prefix = new TextDecoder('latin1').decode(head.subarray(0, PRESCAN_BYTES))
  const sniffed =
    charset === 'html' && !/^text\/(?:x-)?markdown(?:\s*;|$)/i.test(contentType ?? '')
      ? HTML_CHARSET.exec(prefix)?.[1]
      : charset === 'xml'
        ? XML_ENCODING.exec(prefix)?.[1]
        : undefined

  // A declaration readable as ASCII cannot be UTF-16, so HTML treats it as UTF-8.
  return decoder(sniffed && !/^utf-?16/i.test(sniffed) ? sniffed : 'utf-8')
}

function decoder(label: string): TextDecoder {
  try {
    return new TextDecoder(label)
  } catch {
    return new TextDecoder()
  }
}

async function readBounded(body: ReadableStream<Uint8Array>, limit: number, source: Source): Promise<Uint8Array> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []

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

      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }

  return concat(chunks, size)
}

/** The first `limit` bytes of a body, or as many as arrive within `ms`. The rest is not read. */
async function readPrefix(body: ReadableStream<Uint8Array>, limit: number, ms: number): Promise<Uint8Array> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  // Cancelling ends the pending read, so the loop below keeps what has arrived.
  const timer = setTimeout(() => void reader.cancel().catch(() => undefined), ms)

  let size = 0

  try {
    while (size < limit) {
      // eslint-disable-next-line no-await-in-loop -- Stream chunks arrive in order.
      const chunk = await reader.read()

      if (chunk.done) {
        break
      }

      size += chunk.value.byteLength
      chunks.push(chunk.value)
    }
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }

  return concat(chunks, size).subarray(0, limit)
}

function concat(chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1 && chunks[0]) {
    return chunks[0]
  }

  const bytes = new Uint8Array(size)

  let offset = 0

  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  return bytes
}
