import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code a `YouTubeError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const YOUTUBE_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/youtube'] = ERROR_CODES['ritaglio/youtube']

export type YouTubeErrorCode = (typeof YOUTUBE_ERROR_CODES)[number]

/** Thrown by `extractYouTube` with a code from {@link YOUTUBE_ERROR_CODES}. */
export class YouTubeError extends RitaglioError<'ritaglio/youtube'> {
  readonly moduleName = 'ritaglio/youtube'
  override name = 'YouTubeError'
}
