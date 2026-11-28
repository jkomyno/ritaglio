import type { UrlReferenceOf } from '../internal/reference'
import { webUrl } from '../internal/url'

/** Matches any absolute HTTP or HTTPS URL without credentials. Never throws. */
export function matchArticleUrl(input: string): UrlReferenceOf<'article'> | undefined {
  const url = webUrl(input)

  return url ? { source: 'article', key: 'article:' + url.split('#')[0], url } : undefined
}
