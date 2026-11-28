import { EXTRACTION_ERROR_CODES, RitaglioError } from '../errors'

/** Every code an `RedditError` can carry. This source adds none to the shared {@link EXTRACTION_ERROR_CODES}. */
export const REDDIT_ERROR_CODES: typeof EXTRACTION_ERROR_CODES = EXTRACTION_ERROR_CODES

export type RedditErrorCode = (typeof REDDIT_ERROR_CODES)[number]

/** Thrown by `extractReddit` with a code from {@link REDDIT_ERROR_CODES}. */
export class RedditError extends RitaglioError {
  readonly moduleName = 'ritaglio/reddit'
  override name = 'RedditError'
}
