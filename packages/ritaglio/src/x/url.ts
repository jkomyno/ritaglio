import type { UrlReferenceOf } from '../internal/reference'

const ALLOWED_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'])
const HANDLE_PATTERN = /^[A-Za-z0-9_]{1,15}$/
const ID_PATTERN = /^\d+$/

export function isXHandle(handle: string): boolean {
  return HANDLE_PATTERN.test(handle)
}

/** Matches a public X or Twitter post or article URL. Never throws. */
export function matchXUrl(input: string): UrlReferenceOf<'x'> | undefined {
  if (input.length > 2_048 || !URL.canParse(input)) {
    return undefined
  }

  const url = new URL(input)
  const authority = /^https:\/\/([^/?#]+)/i.exec(input)?.[1]?.toLowerCase()

  if (
    url.protocol !== 'https:' ||
    !ALLOWED_HOSTS.has(url.hostname) ||
    !authority ||
    !ALLOWED_HOSTS.has(authority) ||
    url.username !== '' ||
    url.password !== '' ||
    url.port !== ''
  ) {
    return undefined
  }

  const [first, route, id, ...rest] = url.pathname.split('/').filter(Boolean)

  if (
    !first ||
    !id ||
    rest.length > 0 ||
    (route !== 'status' && route !== 'article') ||
    !ID_PATTERN.test(id) ||
    !isXHandle(first)
  ) {
    return undefined
  }

  return first === 'i' ? { source: 'x', key: 'x:' + id, id } : { source: 'x', key: 'x:' + id, id, handle: first }
}
