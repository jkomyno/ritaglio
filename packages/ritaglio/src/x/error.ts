import { EXTRACTION_ERROR_CODES, RitaglioError } from '../errors'

/**
 * Every code a `XError` can carry: the shared {@link EXTRACTION_ERROR_CODES} and
 * `unsupported_content`: the post has no text, media, or article content Ritaglio can render.
 */
export const X_ERROR_CODES: readonly [...typeof EXTRACTION_ERROR_CODES, 'unsupported_content'] = Object.freeze([
  ...EXTRACTION_ERROR_CODES,
  'unsupported_content',
] as const)

export type XErrorCode = (typeof X_ERROR_CODES)[number]

/** Thrown by `extractX` with a code from {@link X_ERROR_CODES}. */
export class XError extends RitaglioError<XErrorCode> {
  readonly moduleName = 'ritaglio/x'
  override name = 'XError'
}
