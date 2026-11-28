import type { UrlReferenceOf } from '../internal/reference'

export const permalink: RegExp = /^\/(?:r\/([\w]+)\/)?comments\/([a-z0-9]+)(?:\/[^/]+)?\/?$/i

/** Matches a Reddit post permalink or redd.it post URL. Never throws. */
export function matchRedditUrl(input: string): UrlReferenceOf<'reddit'> | undefined {
  const url = URL.canParse(input) ? new URL(input) : undefined

  if (url?.protocol !== 'https:' || url.port || url.username || url.password) {
    return undefined
  }

  const id =
    url.hostname === 'redd.it'
      ? /^\/([a-z0-9]+)\/?$/i.exec(url.pathname)?.[1]
      : /^(?:(?:www|old|new|np)\.)?reddit\.com$/.test(url.hostname)
        ? permalink.exec(url.pathname)?.[2]
        : undefined

  return id ? { source: 'reddit', key: 'reddit:' + id.toLowerCase(), id: id.toLowerCase() } : undefined
}
