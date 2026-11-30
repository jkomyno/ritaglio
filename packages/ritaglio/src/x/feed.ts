import { DomUtils, parseDocument } from 'htmlparser2'
import { runExtraction, type ReadRequest, type Source } from '../internal/request'
import { webUrl } from '../internal/url'
import { XError } from './error'
import { isXHandle, matchXUrl } from './url'

import type { CommonOptions } from '../internal/options'

const TEAPAWT_ORIGIN = 'https://teapawt.org'
const TEAPAWT: Source = { name: 'Teapawt', error: XError }
const RSS_TYPES = ['application/rss+xml', 'application/xml', 'text/xml']
const FEED: ReadRequest = {
  accept: RSS_TYPES.join(', '),
  contentTypes: RSS_TYPES,
  charset: 'xml',
  maxBytes: 2 * 1024 * 1024,
}

export interface ListXPostsOptions extends Pick<CommonOptions, 'fetch' | 'signal' | 'timeoutMs'> {
  /** A case-insensitive substring of the post's feed text. Leading and trailing spaces are ignored. */
  readonly query?: string | undefined
  /** Maximum matches to return, a positive safe integer. Defaults to all matches from the feed. */
  readonly limit?: number | undefined
}

export interface XPostSummary {
  id: string
  canonicalUrl: string
  authorHandle: string
  /** Plain text from the feed. Use `extractX` for structured content, quotes, and media. */
  text: string
  /** ISO 8601 timestamp when the feed has a valid publication date. */
  publishedAt?: string
}

/** Lists a public account's recent posts from Teapawt RSS, in feed order. Accepts a handle with or without `@`. */
export async function listXPosts(handle: string, options: ListXPostsOptions = {}): Promise<XPostSummary[]> {
  const account = typeof handle === 'string' ? handle.trim().replace(/^@/, '').toLowerCase() : ''
  const { query, limit } = options

  if (!isXHandle(account)) {
    throw new XError('invalidOptions', 'Expected an X handle, such as @jkomyno.')
  }

  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new XError('invalidOptions', 'Expected limit to be a positive safe integer.')
  }

  if (query !== undefined && typeof query !== 'string') {
    throw new XError('invalidOptions', 'Expected query to be a string.')
  }

  const term = query?.trim().toLowerCase()
  const feedUrl = TEAPAWT_ORIGIN + '/' + account + '/rss'

  return runExtraction(TEAPAWT, options, async (session) => {
    const feed = await session.read(feedUrl, FEED)
    const doc = parseDocument(feed.text, { xmlMode: true })
    const rss = DomUtils.findOne((node) => node.name === 'rss', doc.children, false)
    const channel = rss && DomUtils.findOne((node) => node.name === 'channel', rss.children, false)

    if (!channel) {
      throw new XError('invalidDocument', 'Teapawt returned an incompatible RSS feed.')
    }

    const posts: XPostSummary[] = []
    const seen = new Set<string>()

    for (const item of DomUtils.getElementsByTagName('item', channel.children, false)) {
      const field = (name: string): string => {
        const node = DomUtils.findOne((child) => child.name === name, item.children, false)

        return node ? DomUtils.textContent(node).trim() : ''
      }
      const href = webUrl(field('link'), feed.url)
      const url = href && new URL(href)
      const reference = url && matchXUrl(url.origin === TEAPAWT_ORIGIN ? 'https://x.com' + url.pathname : url.href)

      // Reposts in this feed link to the original author's post.
      if (!reference || reference.handle?.toLowerCase() !== account || seen.has(reference.id)) {
        continue
      }

      const html = parseDocument(field('description'))
      // Teapawt puts the post text in the first paragraph and appends any quoted post and media after it.
      const body = DomUtils.findOne((node) => node.name === 'p', html.children, false)
      const text = body ? DomUtils.innerText(body).trim() : ''

      if (term && !text.toLowerCase().includes(term)) {
        continue
      }

      const timestamp = Date.parse(field('pubDate'))

      seen.add(reference.id)
      posts.push({
        id: reference.id,
        canonicalUrl: 'https://x.com/' + reference.handle + '/status/' + reference.id,
        authorHandle: reference.handle,
        text,
        ...(Number.isFinite(timestamp) ? { publishedAt: new Date(timestamp).toISOString() } : {}),
      })

      if (posts.length === limit) {
        break
      }
    }

    return posts
  })
}
