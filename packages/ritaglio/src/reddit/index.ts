import { webUrl } from '../internal/url'
import { DomUtils, parseDocument } from 'htmlparser2'
import { escapeMarkdown, formatDestination } from '../internal/markdown'
import { normalizeAuthorMarkdown } from '../internal/author-markdown'
import { credential } from '../internal/options'
import { providerName, readPost, type RedditProvider } from './api'
import { RedditError } from './error'
import { runExtraction } from '../internal/request'
import { matchRedditUrl, permalink } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'

export type { RedditProvider } from './api'
export { RedditError, REDDIT_ERROR_CODES, type RedditErrorCode } from './error'

/** Settings for `ritaglio/reddit`. `ExtractOptions` accepts them under `reddit`. */
export interface RedditSettings {
  /** Default: `reddit` when `env.REDDIT_ACCESS_TOKEN` is set, else `arcticShift`. */
  readonly provider?: RedditProvider | undefined
}

export interface ExtractRedditOptions extends CommonOptions, RedditSettings {}

/** The fields every Reddit result carries, whichever kind of post it is. */
export interface RedditPost extends ExtractionEnvelope<'reddit'> {
  provider: RedditProvider
  id: string
  subreddit: string
  author?: string
  description?: string
  thumbnailUrl?: string
  publishedAt?: string
  /** The submission's Markdown exactly as the author wrote it. Untrusted: it may contain raw HTML and any link scheme. */
  authorMarkdown: string
}

/**
 * A Reddit submission. `postType` is `self` for a text post and `link` for a post that points elsewhere, which adds
 * `destinationUrl`.
 */
export type RedditExtraction = RedditPost &
  ({ postType: 'self'; destinationUrl?: undefined } | { postType: 'link'; destinationUrl: string })

const REDDIT_BASE = 'https://www.reddit.com/'

function submission(
  post: Record<string, unknown>,
  id: string,
  provider: RedditProvider,
  requireVisibility: boolean,
): RedditExtraction {
  const path = typeof post.permalink === 'string' && permalink.exec(post.permalink)
  const subreddit = post.subreddit

  if (
    !path ||
    path[2] !== id ||
    typeof subreddit !== 'string' ||
    path[1]?.toLowerCase() !== subreddit.toLowerCase() ||
    typeof post.isSelf !== 'boolean' ||
    typeof post.title !== 'string' ||
    !post.title.trim() ||
    typeof post.selftext !== 'string'
  ) {
    throw new RedditError('invalidDocument', 'Invalid Reddit submission.')
  }

  if (
    post.removedByCategory ||
    post.selftext.trim() === '[removed]' ||
    post.selftext.trim() === '[deleted]' ||
    ((requireVisibility || post.subredditType !== undefined) &&
      !['public', 'restricted'].includes(String(post.subredditType)))
  ) {
    throw new RedditError('unavailable', 'Expected an available public post.')
  }

  const canonicalUrl = 'https://www.reddit.com' + post.permalink
  const destinationUrl = post.isSelf ? undefined : webUrl(post.urlOverriddenByDest ?? post.url)

  if (!post.isSelf && !destinationUrl) {
    throw new RedditError('invalidDocument', 'Invalid Reddit link destination.')
  }

  const links = new Set<string>(destinationUrl ? [destinationUrl] : [])
  const authorMarkdown = post.selftext
  // Reddit shows raw HTML as text, so escaping it matches what readers see.
  const body = normalizeAuthorMarkdown(authorMarkdown, { linkBase: REDDIT_BASE, imageBase: REDDIT_BASE })

  let description: string | undefined

  if (typeof post.selftextHtml === 'string') {
    const nodes = parseDocument(post.selftextHtml).children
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

  for (const link of body.links) {
    links.add(link)
  }

  const markdown =
    [
      '# ' + escapeMarkdown(post.title),
      body.markdown,
      destinationUrl && '[Linked post](' + formatDestination(destinationUrl) + ')',
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  const published = typeof post.createdUtc === 'number' ? new Date(post.createdUtc * 1000) : undefined
  const result: RedditPost = {
    source: 'reddit',
    schemaVersion: 1,
    canonicalUrl,
    citationUrl: canonicalUrl,
    title: post.title,
    markdown,
    links: [...links],
    images: body.images,
    provider,
    id,
    subreddit,
    author: typeof post.author === 'string' && post.author !== '[deleted]' ? post.author : undefined,
    description,
    thumbnailUrl: webUrl(post.thumbnail),
    publishedAt: published && Number.isFinite(published.getTime()) ? published.toISOString() : undefined,
    authorMarkdown,
  }

  return destinationUrl
    ? { ...result, postType: 'link', destinationUrl }
    : { ...result, postType: 'self', destinationUrl: undefined }
}

/**
 * Extracts a public Reddit submission. URL-only calls read the Arctic Shift archive; a token in
 * `env.REDDIT_ACCESS_TOKEN` selects Reddit's API.
 *
 * @throws {RedditError} With a code from `REDDIT_ERROR_CODES`: `invalidUrl` before any request, `unavailable` for a
 * missing or deleted post, or a shared transport code.
 */
export async function extractReddit(url: string, options: ExtractRedditOptions = {}): Promise<RedditExtraction> {
  const id = matchRedditUrl(url)?.id

  if (!id) {
    throw new RedditError('invalidUrl', 'Expected a Reddit post permalink or redd.it post URL.')
  }

  const token = credential(options.env, 'REDDIT_ACCESS_TOKEN')
  const provider = options.provider ?? (token ? 'reddit' : 'arcticShift')

  return runExtraction({ name: providerName(provider), error: RedditError }, options, async (session) => {
    const post = await readPost(session, id, provider, token)

    return submission(post, id, provider, provider === 'arcticShift' || !!token)
  })
}
