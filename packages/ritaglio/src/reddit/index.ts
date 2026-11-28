import { DomUtils, parseDocument } from 'htmlparser2'
import { escapeMarkdown, formatDestination } from '../internal/markdown'
import { asRecord } from '../internal/record'
import { permalink, postId, readPost, RedditError, type ExtractRedditOptions } from './api'

export { RedditError, type ExtractRedditOptions, type RedditErrorCode } from './api'

export interface RedditExtraction {
  id: string
  subreddit: string
  author?: string
  canonicalUrl: string
  title: string
  kind: 'self' | 'link'
  body: string
  destinationUrl?: string
  links: string[]
  markdown: string
}

function webLink(value: unknown, base?: string): string | undefined {
  if (typeof value !== 'string' || !value.trim() || !URL.canParse(value, base)) {
    return undefined
  }

  const url = new URL(value, base)

  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
}

function submission(listing: unknown, id: string, authenticated: boolean): RedditExtraction {
  const data = asRecord(listing)
  const children = asRecord(data?.data)?.children

  if (data?.kind !== 'Listing' || !Array.isArray(children)) {
    throw new RedditError('invalid_document', 'Expected a Reddit post listing.')
  }

  if (!children.length) {
    throw new RedditError('post_unavailable', 'Reddit returned no post.')
  }

  const child = children.map(asRecord).find((n) => n?.kind === 't3' && asRecord(n.data)?.id === id)
  const post = asRecord(child?.data)
  const path = typeof post?.permalink === 'string' && permalink.exec(post.permalink)
  const subreddit = post?.subreddit

  if (
    !post ||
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
    ((authenticated || post.subreddit_type !== undefined) &&
      !['public', 'restricted'].includes(String(post.subreddit_type)))
  ) {
    throw new RedditError('post_unavailable', 'Expected an available public post.')
  }

  const canonicalUrl = 'https://www.reddit.com' + post.permalink
  const destinationUrl = post.is_self ? undefined : webLink(post.url_overridden_by_dest ?? post.url)

  if (!post.is_self && !destinationUrl) {
    throw new RedditError('invalid_document', 'Invalid Reddit link destination.')
  }

  const links = new Set<string>(destinationUrl ? [destinationUrl] : [])
  const body = post.selftext

  if (typeof post.selftext_html === 'string') {
    const anchors = DomUtils.findAll((n) => n.name === 'a', parseDocument(post.selftext_html).children)

    for (const anchor of anchors) {
      const href = webLink(anchor.attribs.href, canonicalUrl)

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

  return {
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
    const listing = await readPost(id, options, signal)

    signal.throwIfAborted()
    return submission(listing, id, !!options.env?.REDDIT_ACCESS_TOKEN)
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
