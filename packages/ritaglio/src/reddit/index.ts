import { webUrl } from '../internal/url'
import { DomUtils, parseDocument } from 'htmlparser2'
import { escapeMarkdown, formatDestination } from '../internal/markdown'
import { permalink, postId, readPost, RedditError, type ExtractRedditOptions, type RedditSource } from './api'

export { RedditError, type ExtractRedditOptions, type RedditErrorCode, type RedditSource } from './api'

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
    throw new RedditError('post_unavailable', 'Expected an available public post.')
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

export async function extractReddit(url: string, options: ExtractRedditOptions = {}): Promise<RedditExtraction> {
  const id = postId(url)
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  signal.throwIfAborted()

  try {
    const source = options.source ?? (options.env?.REDDIT_ACCESS_TOKEN ? 'reddit' : 'arctic-shift')
    const post = await readPost(id, source, options, signal)

    signal.throwIfAborted()
    return submission(post, id, source, source === 'arctic-shift' || !!options.env?.REDDIT_ACCESS_TOKEN)
  } catch (error) {
    options.signal?.throwIfAborted()

    if (timeout.aborted) {
      throw new RedditError('timeout', 'Reddit exceeded the request deadline.')
    }

    if (error instanceof RedditError) {
      throw error
    }

    if (error instanceof SyntaxError) {
      throw new RedditError('invalid_document', 'Expected Reddit submission JSON.')
    }

    throw new RedditError('upstream_failure', 'Could not retrieve the Reddit post.')
  }
}
