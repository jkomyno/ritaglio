import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code a `HackerNewsError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const HACKERNEWS_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/hackernews'] = ERROR_CODES['ritaglio/hackernews']

export type HackerNewsErrorCode = (typeof HACKERNEWS_ERROR_CODES)[number]

/** Thrown by `extractHackerNews` with a code from {@link HACKERNEWS_ERROR_CODES}. */
export class HackerNewsError extends RitaglioError<'ritaglio/hackernews'> {
  readonly moduleName = 'ritaglio/hackernews'
  override name = 'HackerNewsError'
}
