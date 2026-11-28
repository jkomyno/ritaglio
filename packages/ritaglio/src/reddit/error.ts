import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code a `RedditError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const REDDIT_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/reddit'] = ERROR_CODES['ritaglio/reddit']

export type RedditErrorCode = (typeof REDDIT_ERROR_CODES)[number]

/** Thrown by `extractReddit` with a code from {@link REDDIT_ERROR_CODES}. */
export class RedditError extends RitaglioError<'ritaglio/reddit'> {
  readonly moduleName = 'ritaglio/reddit'
  override name = 'RedditError'
}
