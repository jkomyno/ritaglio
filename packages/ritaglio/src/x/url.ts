import { XToMarkdownError, type XPostReference } from './types'

const ALLOWED_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'])
const HANDLE_PATTERN = /^[A-Za-z0-9_]{1,15}$/
const ID_PATTERN = /^\d+$/

export function parseXPostUrl(input: string): XPostReference {
  if (input.length > 2_048) {
    throw invalidUrl()
  }

  let url: URL

  try {
    url = new URL(input)
  } catch {
    throw invalidUrl()
  }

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
    throw invalidUrl()
  }

  const parts = url.pathname.split('/').filter(Boolean)

  if (parts.length !== 3 || (parts[1] !== 'status' && parts[1] !== 'article') || !ID_PATTERN.test(parts[2] ?? '')) {
    throw invalidUrl()
  }

  const first = parts[0]

  if (!first || (first !== 'i' && !HANDLE_PATTERN.test(first))) {
    throw invalidUrl()
  }

  const id = parts[2]

  if (!id) {
    throw invalidUrl()
  }

  const handle = first === 'i' ? undefined : first
  const reference: XPostReference = {
    id,
    canonicalUrl: `https://x.com/${handle ?? 'i'}/status/${id}`,
  }

  if (handle) {
    reference.handle = handle
  }

  return reference
}

function invalidUrl(): XToMarkdownError {
  return new XToMarkdownError('invalid_url', 'Provide a public X or Twitter post or article URL.')
}
