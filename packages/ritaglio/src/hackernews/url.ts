import type { UrlReferenceOf } from '../internal/reference'

function itemUrl(input: string): URL | undefined {
  const url = URL.canParse(input) ? new URL(input) : undefined

  if (
    !url ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !['news.ycombinator.com', 'www.news.ycombinator.com'].includes(url.hostname) ||
    url.pathname !== '/item'
  ) {
    return undefined
  }

  return url
}

/** Whether the URL is an HN item page, even if it has a bad or missing id. */
export function isHackerNewsItemUrl(input: string): boolean {
  return itemUrl(input) !== undefined
}

/** Matches an HTTP or HTTPS Hacker News item permalink. Never throws. */
export function matchHackerNewsUrl(input: string): UrlReferenceOf<'hackernews'> | undefined {
  const url = itemUrl(input)

  if (!url || url.port || url.username || url.password) {
    return undefined
  }

  const [param, duplicate] = url.searchParams.getAll('id')

  if (!param || duplicate !== undefined || !/^\d+$/.test(param)) {
    return undefined
  }

  const id = param.replace(/^0+(?=\d)/, '')

  return { source: 'hackernews', key: 'hackernews:' + id, id }
}

export function hackerNewsPermalink(id: string): string {
  return 'https://news.ycombinator.com/item?id=' + id
}
