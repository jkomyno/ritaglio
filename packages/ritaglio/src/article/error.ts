import { ERROR_CODES, RitaglioError } from '../errors'

import type { RitaglioErrorJson, RitaglioErrorOptions } from '../errors'

/** Every code an `ArticleError` can carry. This source adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const ARTICLE_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/article'] = ERROR_CODES['ritaglio/article']

export type ArticleErrorCode = (typeof ARTICLE_ERROR_CODES)[number]

/** What a page says about itself when its article could not be read. At least one field is set. */
export interface ArticleErrorPage {
  title?: string
  description?: string
  thumbnailUrl?: string
}

export interface ArticleErrorOptions extends RitaglioErrorOptions {
  readonly page?: ArticleErrorPage | undefined
}

/** Thrown by `extractArticle` with a code from {@link ARTICLE_ERROR_CODES}. */
export class ArticleError extends RitaglioError<'ritaglio/article'> {
  readonly moduleName = 'ritaglio/article'
  override name = 'ArticleError'
  /**
   * The page's own title, description, and preview image, when the publisher sent them with a response Ritaglio could
   * not read as an article. Set for a refused request (HTTP 401, 402, or 403) whose body carries Open Graph or Twitter
   * card tags, and for a page without a readable body.
   */
  readonly page: ArticleErrorPage | undefined

  constructor(code: ArticleErrorCode, message: string, options: ArticleErrorOptions = {}) {
    super(code, message, options)
    this.page = options.page
  }

  override toJSON(): RitaglioErrorJson<'ritaglio/article'> & { page?: ArticleErrorPage } {
    return this.page ? { ...super.toJSON(), page: this.page } : super.toJSON()
  }
}
