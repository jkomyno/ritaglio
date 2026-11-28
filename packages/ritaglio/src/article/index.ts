import { webUrl } from '../internal/url'
import { escapeMarkdown } from '../internal/markdown'
import { readBoundedText } from '../internal/text'
import { parsePage } from './document'
import { readEntry } from './feed'
import { renderContent, type ArticleContent } from './markdown'

import type { ArticleMetadata } from './metadata'

export type ArticleErrorCode =
  | 'invalid_url'
  | 'unavailable'
  | 'rate_limited'
  | 'invalid_document'
  | 'response_too_large'
  | 'upstream_failure'
  | 'timeout'

export class ArticleError extends Error {
  constructor(
    public readonly code: ArticleErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ArticleError'
  }
}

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

async function read(
  url: string,
  feed: boolean,
  fetcher: NonNullable<ExtractArticleOptions['fetch']>,
  signal: AbortSignal,
) {
  const response = await fetcher(url, {
    headers: {
      Accept: feed
        ? 'application/rss+xml, application/atom+xml, application/xml, text/xml'
        : 'text/html, application/xhtml+xml',
    },
    credentials: 'omit',
    signal,
  })
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const valid = feed
    ? ['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml']
    : ['text/html', 'application/xhtml+xml']

  if (!response.ok || !response.body || (mime && !valid.includes(mime))) {
    await response.body?.cancel()

    if (response.status === 429) {
      throw new ArticleError('rate_limited', 'The publisher rate limited the request.')
    }

    if (response.status === 404 || response.status === 410) {
      throw new ArticleError('unavailable', 'The publisher could not find the document.')
    }

    if (!response.ok) {
      throw new ArticleError('upstream_failure', 'The publisher returned HTTP ' + response.status)
    }

    throw new ArticleError('invalid_document', 'Unexpected document type.')
  }

  const text = await readBoundedText(
    response.body,
    8 * 1024 * 1024,
    () => new ArticleError('response_too_large', 'Document exceeds 8 MiB.'),
  )

  return { text, url: response.url || url }
}

export async function extractArticle(input: string, options: ExtractArticleOptions = {}): Promise<ArticleExtraction> {
  const url = webUrl(input)

  if (!url) {
    throw new ArticleError('invalid_url', 'Expected an absolute HTTP or HTTPS article URL.')
  }

  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const fetcher = options.fetch ?? fetch

  try {
    signal.throwIfAborted()
    const document = await read(url, false, fetcher, signal)
    const page = parsePage(document.text, document.url)
    const { canonicalUrl, feedUrl } = page
    const policy = options.feed ?? 'auto'

    let title = page.title
    let content = renderContent(page.nodes, page.base, document.url, title)
    let source: ArticleExtraction['source'] = 'page'

    if (feedUrl && policy !== 'off' && (policy === 'prefer' || content.markdown.length < 320)) {
      try {
        const feed = await read(feedUrl, true, fetcher, signal)
        const entry = readEntry(feed.text, feed.url, [url, document.url, canonicalUrl], title)

        if (entry && (policy === 'prefer' || entry.markdown.length > content.markdown.length)) {
          title = entry.title
          content = entry
          source = 'feed'
        }
      } catch (error) {
        // A broken feed can still accompany a perfectly usable page.
        if (signal.aborted || !content.markdown) {
          throw error
        }
      }
    }

    signal.throwIfAborted()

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
  } catch (error) {
    options.signal?.throwIfAborted()

    if (timeout.aborted) {
      throw new ArticleError('timeout', 'Article extraction exceeded the deadline.')
    }

    if (error instanceof ArticleError) {
      throw error
    }

    throw new ArticleError('upstream_failure', 'Could not retrieve the article.')
  }
}
