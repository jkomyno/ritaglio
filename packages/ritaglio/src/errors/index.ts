/**
 * The package subpath of the source that raised an error.
 */
export type RitaglioModuleName =
  | 'ritaglio/article'
  | 'ritaglio/arxiv'
  | 'ritaglio/github'
  | 'ritaglio/huggingface'
  | 'ritaglio/reddit'
  | 'ritaglio/x'

/**
 * Failure codes shared by every source. A source adds a code of its own only for a failure no other source can report.
 *
 * - `invalid_url`: the input is not a URL this source accepts. Thrown before any request.
 * - `unavailable`: the document does not exist, was removed, or is not public (HTTP 404 or 410). X also reports HTTP 401
 *   and 403 this way, because FxEmbed uses them for protected posts.
 * - `access_denied`: the provider refused the request (HTTP 401 or 403).
 * - `rate_limited`: the provider asked the caller to slow down (HTTP 429, or a GitHub 403 with rate-limit headers).
 * - `timeout`: the extraction exceeded `timeoutMs`.
 * - `response_too_large`: a response exceeded the source's size limit.
 * - `invalid_document`: a successful response could not be read as the expected document.
 * - `upstream_failure`: any other HTTP failure, an unexpected redirect, or a network error.
 */
export const EXTRACTION_ERROR_CODES: readonly [
  'invalid_url',
  'unavailable',
  'access_denied',
  'rate_limited',
  'timeout',
  'response_too_large',
  'invalid_document',
  'upstream_failure',
] = Object.freeze([
  'invalid_url',
  'unavailable',
  'access_denied',
  'rate_limited',
  'timeout',
  'response_too_large',
  'invalid_document',
  'upstream_failure',
] as const)

export type ExtractionErrorCode = (typeof EXTRACTION_ERROR_CODES)[number]

export interface RitaglioErrorOptions {
  /** HTTP status of the upstream response that caused the failure. */
  readonly status?: number | undefined
  readonly cause?: unknown
}

/**
 * Base class of every error a Ritaglio source throws.
 *
 * Each source throws its own subclass, such as `GitHubError`, with a `code` from that source's closed list. Branch on
 * `code` and `moduleName` rather than on the concrete class: they survive duplicate package copies, where
 * `instanceof` does not. Use {@link isRitaglioError} in a `catch` clause.
 */
export abstract class RitaglioError<Code extends string = ExtractionErrorCode> extends Error {
  abstract readonly moduleName: RitaglioModuleName
  readonly code: Code
  /** HTTP status of the upstream response that caused the failure, when one did. */
  readonly status: number | undefined

  constructor(code: Code, message: string, options: RitaglioErrorOptions = {}) {
    super(message, 'cause' in options ? { cause: options.cause } : undefined)
    this.code = code
    this.status = options.status
  }
}

/** Structural shape of every Ritaglio error, independent of class identity. */
export interface RitaglioErrorShape {
  readonly moduleName: RitaglioModuleName
  readonly code: string
  readonly message: string
  readonly status?: number | undefined
}

/**
 * Whether `value` is an error thrown by a Ritaglio source. Structural, so it also recognizes an error from another realm
 * or a duplicate copy of the package.
 */
export function isRitaglioError(value: unknown): value is RitaglioErrorShape {
  if (value instanceof RitaglioError) {
    return true
  }

  if (!(value instanceof Error) || !('moduleName' in value) || !('code' in value)) {
    return false
  }

  return (
    typeof value.moduleName === 'string' && value.moduleName.startsWith('ritaglio/') && typeof value.code === 'string'
  )
}
