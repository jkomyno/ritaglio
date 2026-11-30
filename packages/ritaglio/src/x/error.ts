import { ERROR_CODES, RitaglioError } from '../errors'

/**
 * Every code an `XError` can carry: the shared `EXTRACTION_ERROR_CODES` and `unsupportedContent`, for a post without
 * text, media, or article content Ritaglio can render.
 */
export const X_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/x'] = ERROR_CODES['ritaglio/x']

export type XErrorCode = (typeof X_ERROR_CODES)[number]

/** Thrown by `extractX` or `listXPosts` with a code from {@link X_ERROR_CODES}. */
export class XError extends RitaglioError<'ritaglio/x'> {
  readonly moduleName = 'ritaglio/x'
  override name = 'XError'
}
