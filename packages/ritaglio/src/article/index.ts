import { webUrl } from '../internal/url'
import { escapeMarkdown } from '../internal/markdown'
import { ArticleError } from './error'
import { runExtraction, type ReadRequest, type Source } from '../internal/request'
import { parsePage } from './document'
import { readEntry } from './feed'
import { renderContent, type ArticleContent } from './markdown'

import type { ArticleMetadata } from './metadata'

export { ArticleError, ARTICLE_ERROR_CODES, type ArticleErrorCode } from './error'

export interface ExtractArticleOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  timeoutMs?: number
  feed?: 'auto' | 'prefer' | 'off'
}

export interface ArticleExtraction extends ArticleContent, ArticleMetadata {
  title: string
  canonicalUrl: string
  source: 'page' | 'feed'
  feedUrl?: string
}

const PUBLISHER: Source = { name: 'The publisher', error: ArticleError }
const MAX_BYTES = 8 * 1024 * 1024
const PAGE_TYPES = ['text/html', 'application/xhtml+xml']
const FEED_TYPES = ['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml']
// Publishers redirect across origins (www, regional and AMP hosts), and these requests carry no credentials.
const PAGE: ReadRequest = {
  accept: PAGE_TYPES.join(', '),
  contentTypes: PAGE_TYPES,
  maxBytes: MAX_BYTES,
  redirects: 'follow',
}
const FEED: ReadRequest = {
  accept: FEED_TYPES.join(', '),
  contentTypes: FEED_TYPES,
  maxBytes: MAX_BYTES,
  redirects: 'follow',
}

/**
 * Extracts a public HTML article as Markdown, falling back to a matching full-text RSS or Atom entry.
 *
 * @throws {ArticleError} With a code from `ARTICLE_ERROR_CODES`: `invalid_url` before any request,
 * `invalid_document` for a non-HTML response or a page without a readable body, or a shared transport code.
 */
export async function extractArticle(input: string, options: ExtractArticleOptions = {}): Promise<ArticleExtraction> {
  const url = webUrl(input)

  if (!url) {
    throw new ArticleError('invalid_url', 'Expected an absolute HTTP or HTTPS article URL.')
  }

  return runExtraction(PUBLISHER, options, async (session) => {
    const document = await session.read(url, PAGE)
    const page = parsePage(document.text, document.url)
    const { canonicalUrl, feedUrl } = page
    const policy = options.feed ?? 'auto'

    let title = page.title
    let content = renderContent(page.nodes, page.base, document.url, title)
    let source: ArticleExtraction['source'] = 'page'

    if (feedUrl && policy !== 'off' && (policy === 'prefer' || content.markdown.length < 320)) {
      try {
        const feed = await session.read(feedUrl, FEED)
        const entry = readEntry(feed.text, feed.url, [url, document.url, canonicalUrl], title)

        if (entry && (policy === 'prefer' || entry.markdown.length > content.markdown.length)) {
          title = entry.title
          content = entry
          source = 'feed'
        }
      } catch (error) {
        // A broken feed can still accompany a perfectly usable page.
        if (session.signal.aborted || !content.markdown) {
          throw error
        }
      }
    }

    session.signal.throwIfAborted()

    if (!content.markdown) {
      throw new ArticleError('invalid_document', 'The document contains no readable article body.')
    }

    const markdown = (title ? '# ' + escapeMarkdown(title) + '\n\n' : '') + content.markdown + '\n'

    return {
      ...content,
      markdown,
      title,
      canonicalUrl,
      feedUrl,
      source,
      authors: page.authors,
      publishedAt: page.publishedAt,
      language: page.language,
      description: page.description,
      thumbnailUrl: page.thumbnailUrl,
    }
  })
}
