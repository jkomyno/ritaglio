import { webUrl } from '../internal/url'
import { DomUtils, parseDocument } from 'htmlparser2'
import { escapeMarkdown, formatDestination } from '../internal/markdown'
import { permalink, postId, providerName, readPost, type ExtractRedditOptions, type RedditSource } from './api'
import { RedditError } from './error'
import { runExtraction } from '../internal/request'

export type { ExtractRedditOptions, RedditSource } from './api'
export { RedditError, REDDIT_ERROR_CODES, type RedditErrorCode } from './error'

export interface RedditExtraction {
  source: RedditSource
  id: string
  subreddit: string
  author?: string
  canonicalUrl: string
  title: string
  description?: string
  thumbnailUrl?: string
  publishedAt?: string
  kind: 'self' | 'link'
  body: string
  destinationUrl?: string
  links: string[]
  markdown: string
}

function submission(
  post: Record<string, unknown>,
  id: string,
  source: RedditSource,
  requireVisibility: boolean,
): RedditExtraction {
  const path = typeof post.permalink === 'string' && permalink.exec(post.permalink)
  const subreddit = post.subreddit

  if (
    !path ||
    path[2] !== id ||
    typeof subreddit !== 'string' ||
    path[1]?.toLowerCase() !== subreddit.toLowerCase() ||
    typeof post.is_self !== 'boolean' ||
    typeof post.title !== 'string' ||
    !post.title.trim() ||
    typeof post.selftext !== 'string'
  ) {
    throw new RedditError('invalid_document', 'Invalid Reddit submission.')
  }

  if (
    post.removed_by_category ||
    post.selftext.trim() === '[removed]' ||
    post.selftext.trim() === '[deleted]' ||
    ((requireVisibility || post.subreddit_type !== undefined) &&
      !['public', 'restricted'].includes(String(post.subreddit_type)))
  ) {
    throw new RedditError('unavailable', 'Expected an available public post.')
  }

  const canonicalUrl = 'https://www.reddit.com' + post.permalink
  const destinationUrl = post.is_self ? undefined : webUrl(post.url_overridden_by_dest ?? post.url)

  if (!post.is_self && !destinationUrl) {
    throw new RedditError('invalid_document', 'Invalid Reddit link destination.')
  }

  const links = new Set<string>(destinationUrl ? [destinationUrl] : [])
  const body = post.selftext

  let description: string | undefined

  if (typeof post.selftext_html === 'string') {
    const nodes = parseDocument(post.selftext_html).children
    const lead = DomUtils.findOne((node) => node.name === 'p', nodes)

    description = lead ? DomUtils.textContent(lead).replace(/\s+/g, ' ').trim() || undefined : undefined
    const anchors = DomUtils.findAll((n) => n.name === 'a', nodes)

    for (const anchor of anchors) {
      const href = webUrl(anchor.attribs.href, canonicalUrl)

      if (href) {
        links.add(href)
      }
    }
  }

  const markdown =
    [
      '# ' + escapeMarkdown(post.title),
      body,
      destinationUrl && '[Linked post](' + formatDestination(destinationUrl) + ')',
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  const published = typeof post.created_utc === 'number' ? new Date(post.created_utc * 1000) : undefined

  return {
    source,
    description,
    thumbnailUrl: webUrl(post.thumbnail),
    publishedAt: published && Number.isFinite(published.getTime()) ? published.toISOString() : undefined,
    id,
    subreddit,
    author: typeof post.author === 'string' && post.author !== '[deleted]' ? post.author : undefined,
    canonicalUrl,
    title: post.title,
    kind: post.is_self ? 'self' : 'link',
    body,
    destinationUrl,
    links: [...links],
    markdown,
  }
}

/**
 * Extracts a public Reddit submission. URL-only calls read the Arctic Shift archive; a token in
 * `env.REDDIT_ACCESS_TOKEN` selects Reddit's API.
 *
 * @throws {RedditError} With a code from `REDDIT_ERROR_CODES`: `invalid_url` before any request, `unavailable` for a
 * missing or deleted post, or a shared transport code.
 */
export async function extractReddit(url: string, options: ExtractRedditOptions = {}): Promise<RedditExtraction> {
  const id = postId(url)
  const token = options.env?.REDDIT_ACCESS_TOKEN
  const source = options.source ?? (token ? 'reddit' : 'arctic-shift')

  return runExtraction({ name: providerName(source), error: RedditError }, options, async (session) => {
    const post = await readPost(session, id, source, token)

    return submission(post, id, source, source === 'arctic-shift' || !!token)
  })
}
