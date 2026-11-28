import { ERROR_CODES, RitaglioError } from '../errors'

/** Every code an `ArticleError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const ARTICLE_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/article'] = ERROR_CODES['ritaglio/article']

export type ArticleErrorCode = (typeof ARTICLE_ERROR_CODES)[number]

/** Thrown by `extractArticle` with a code from {@link ARTICLE_ERROR_CODES}. */
export class ArticleError extends RitaglioError<'ritaglio/article'> {
  readonly moduleName = 'ritaglio/article'
  override name = 'ArticleError'
}
