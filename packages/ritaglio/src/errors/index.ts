/**
 * Failure codes shared by every source. A source adds a code of its own only for a failure no other source can report.
 *
 * - `invalidUrl`: the input is not a URL this source accepts. Thrown before any request.
 * - `invalidOptions`: a caller option is out of range, such as `timeoutMs` or an empty Hugging Face `revision`.
 *   Thrown before any request.
 * - `unavailable`: the document does not exist, was removed, or is not public (HTTP 404 or 410). X also reports HTTP 401
 *   and 403 this way, because FxEmbed uses them for protected posts, and Hugging Face reports an anonymous HTTP 401 for
 *   repository metadata this way, because the Hub answers it for missing and private repositories.
 * - `accessDenied`: the provider refused the request (HTTP 401 or 403).
 * - `rateLimited`: the provider asked the caller to slow down (HTTP 429, or a GitHub 403 with rate-limit headers).
 *   `retryAfterMs` says when to retry, when the provider said so.
 * - `timeout`: the extraction exceeded `timeoutMs`.
 * - `responseTooLarge`: a response exceeded the source's size limit.
 * - `invalidDocument`: a successful response could not be read as the expected document.
 * - `upstreamFailure`: any other HTTP failure, an unexpected redirect, or a network error.
 */
export const EXTRACTION_ERROR_CODES: readonly [
  'invalidUrl',
  'invalidOptions',
  'unavailable',
  'accessDenied',
  'rateLimited',
  'timeout',
  'responseTooLarge',
  'invalidDocument',
  'upstreamFailure',
] = Object.freeze([
  'invalidUrl',
  'invalidOptions',
  'unavailable',
  'accessDenied',
  'rateLimited',
  'timeout',
  'responseTooLarge',
  'invalidDocument',
  'upstreamFailure',
] as const)

export type ExtractionErrorCode = (typeof EXTRACTION_ERROR_CODES)[number]

/** Every module that throws Ritaglio errors, with its closed list of codes. */
export interface ErrorCodeTable {
  /** The root router: a URL no allowed source accepts, or a bad `sources` list. */
  readonly ritaglio: readonly ['invalidUrl', 'invalidOptions']
  readonly 'ritaglio/article': typeof EXTRACTION_ERROR_CODES
  readonly 'ritaglio/arxiv': typeof EXTRACTION_ERROR_CODES
  /** The discovery providers: OpenAlex transport and payload failures. */
  readonly 'ritaglio/discovery': typeof EXTRACTION_ERROR_CODES
  /** Adds `emptyRepository`: the repository exists but has no commits. */
  readonly 'ritaglio/github': readonly [...typeof EXTRACTION_ERROR_CODES, 'emptyRepository']
  readonly 'ritaglio/hackernews': typeof EXTRACTION_ERROR_CODES
  readonly 'ritaglio/huggingface': typeof EXTRACTION_ERROR_CODES
  readonly 'ritaglio/job': typeof EXTRACTION_ERROR_CODES
  readonly 'ritaglio/reddit': typeof EXTRACTION_ERROR_CODES
  /** Adds `unsupportedContent`: the post has no text, media, or article content Ritaglio can render. */
  readonly 'ritaglio/x': readonly [...typeof EXTRACTION_ERROR_CODES, 'unsupportedContent']
  readonly 'ritaglio/schema': readonly ['invalidDocument']
  readonly 'ritaglio/youtube': typeof EXTRACTION_ERROR_CODES
}

/** The one list of modules and their codes. Every per-source `*_ERROR_CODES` list derives from it. */
export const ERROR_CODES: ErrorCodeTable = Object.freeze({
  ritaglio: Object.freeze(['invalidUrl', 'invalidOptions'] as const),
  'ritaglio/article': EXTRACTION_ERROR_CODES,
  'ritaglio/arxiv': EXTRACTION_ERROR_CODES,
  'ritaglio/discovery': EXTRACTION_ERROR_CODES,
  'ritaglio/github': Object.freeze([...EXTRACTION_ERROR_CODES, 'emptyRepository'] as const),
  'ritaglio/hackernews': EXTRACTION_ERROR_CODES,
  'ritaglio/huggingface': EXTRACTION_ERROR_CODES,
  'ritaglio/job': EXTRACTION_ERROR_CODES,
  'ritaglio/reddit': EXTRACTION_ERROR_CODES,
  'ritaglio/x': Object.freeze([...EXTRACTION_ERROR_CODES, 'unsupportedContent'] as const),
  'ritaglio/schema': Object.freeze(['invalidDocument'] as const),
  'ritaglio/youtube': EXTRACTION_ERROR_CODES,
})

/** The package entry that raised an error: `ritaglio` for the router, else the source's subpath. */
export type RitaglioModuleName = keyof ErrorCodeTable

/** The codes one module can throw. */
export type ErrorCodeOf<M extends RitaglioModuleName> = ErrorCodeTable[M][number]

/** Every code any Ritaglio module can throw. */
export type RitaglioErrorCode = ErrorCodeOf<RitaglioModuleName>

export interface RitaglioErrorOptions {
  /** HTTP status of the upstream response that caused the failure. */
  readonly status?: number | undefined
  /** Milliseconds until the provider accepts another request. Only with `rateLimited`. */
  readonly retryAfterMs?: number | undefined
  /** Media type of a response that was not one the source reads. Only with `invalidDocument`. */
  readonly contentType?: string | undefined
  readonly cause?: unknown
}

/** What `RitaglioError#toJSON` returns, so a serialized error keeps its message. */
export interface RitaglioErrorJson<M extends RitaglioModuleName = RitaglioModuleName> {
  name: string
  moduleName: M
  code: ErrorCodeOf<M>
  message: string
  status?: number
  retryAfterMs?: number
  contentType?: string
}

/**
 * Base class of every error Ritaglio throws.
 *
 * Each source throws its own subclass, such as `GitHubError`, with a `code` from that source's closed list. Branch on
 * `code` and `moduleName` rather than on the concrete class: they survive duplicate package copies, where
 * `instanceof` does not. Use {@link isRitaglioError} in a `catch` clause.
 */
export abstract class RitaglioError<M extends RitaglioModuleName = RitaglioModuleName> extends Error {
  abstract readonly moduleName: M
  readonly code: ErrorCodeOf<M>
  /** HTTP status of the upstream response that caused the failure, when one did. */
  readonly status: number | undefined
  /** Milliseconds until the provider accepts another request, when it said so. Only with `rateLimited`. */
  readonly retryAfterMs: number | undefined
  /**
   * Media type of a successful response that was not one the source reads, or of a PDF that could not be read,
   * lowercase and without parameters, such as `'application/pdf'`. Only with `invalidDocument`.
   */
  readonly contentType: string | undefined

  constructor(code: ErrorCodeOf<M>, message: string, options: RitaglioErrorOptions = {}) {
    super(message, 'cause' in options ? { cause: options.cause } : undefined)
    this.code = code
    this.status = options.status
    this.retryAfterMs = options.retryAfterMs
    this.contentType = options.contentType
  }

  toJSON(): RitaglioErrorJson<M> {
    const json: RitaglioErrorJson<M> = {
      name: this.name,
      moduleName: this.moduleName,
      code: this.code,
      message: this.message,
    }

    if (this.status !== undefined) {
      json.status = this.status
    }

    if (this.retryAfterMs !== undefined) {
      json.retryAfterMs = this.retryAfterMs
    }

    if (this.contentType !== undefined) {
      json.contentType = this.contentType
    }

    return json
  }
}

/** Structural shape of one module's errors, independent of class identity. */
export interface RitaglioErrorShape<M extends RitaglioModuleName = RitaglioModuleName> extends Error {
  readonly moduleName: M
  readonly code: ErrorCodeOf<M>
  readonly status: number | undefined
  readonly retryAfterMs: number | undefined
  readonly contentType: string | undefined
  /** The fields above plus `name` and `message`, for logs and tool results. `JSON.stringify` calls it. */
  toJSON(): RitaglioErrorJson<M>
}

/** Any Ritaglio error, discriminated by `moduleName`, so a check on it narrows `code` to that module's list. */
export type AnyRitaglioError = { [M in RitaglioModuleName]: RitaglioErrorShape<M> }[RitaglioModuleName]

function isModuleName(value: unknown): value is RitaglioModuleName {
  return typeof value === 'string' && Object.hasOwn(ERROR_CODES, value)
}

/**
 * Whether `value` is an error thrown by Ritaglio, optionally by one module. Structural, so it also recognizes an error
 * from a duplicate copy of the package. It checks that `moduleName` names a Ritaglio module, that `code` is in that
 * module's list, and that the error has `toJSON`.
 */
export function isRitaglioError(value: unknown): value is AnyRitaglioError
export function isRitaglioError<M extends RitaglioModuleName>(
  value: unknown,
  moduleName: M,
): value is RitaglioErrorShape<M>

export function isRitaglioError(value: unknown, moduleName?: RitaglioModuleName): boolean {
  if (!(value instanceof Error) || !('moduleName' in value) || !('code' in value) || !('toJSON' in value)) {
    return false
  }

  const { moduleName: actual, code, toJSON } = value

  if (!isModuleName(actual) || (moduleName !== undefined && actual !== moduleName)) {
    return false
  }

  const codes: readonly string[] = ERROR_CODES[actual]

  return typeof code === 'string' && codes.includes(code) && typeof toJSON === 'function'
}
