import { normalizeAuthorMarkdown } from '../internal/author-markdown'
import { escapeMarkdown } from '../internal/markdown'
import { ArticleError } from './error'
import { errorPage, previewCard } from './metadata'
import { PDF_TYPE, readPdf } from '../internal/pdf'
import { runExtraction, type ReadDocument, type ReadRequest, type Session, type Source } from '../internal/request'
import { declaredWebLinks, type ArticleDeclaredLink } from './declared-links'
import { parsePage } from './document'
import { readEntry } from './feed'
import { renderContent } from '../internal/html-markdown/render'
import { matchArticleUrl } from './url'
import { compact } from '../internal/record'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { RitaglioError } from '../errors'
import type { CommonOptions } from '../internal/options'
import type { JobFacts } from '../internal/job-facts'

export {
  ArticleError,
  ARTICLE_ERROR_CODES,
  type ArticleErrorCode,
  type ArticleErrorOptions,
  type ArticleErrorPage,
} from './error'
export type { ArticleDeclaredLink } from './declared-links'
export type { JobEmployment, JobFacts, JobSalary, JobSalaryPeriod, JobWorkplace } from '../internal/job-facts'

/** Settings for `ritaglio/article`. `ExtractOptions` accepts them under `article`. */
export interface ArticleSettings {
  /**
   * `auto`, the default, reads an advertised RSS or Atom feed when the page body is thin. `prefer` uses a matching
   * feed entry whenever there is one. `off` never reads the feed.
   */
  readonly feed?: 'auto' | 'prefer' | 'off' | undefined
  /** Requests native Markdown first, with HTML as an acceptable alternative. Defaults to false. */
  readonly preferMarkdown?: boolean | undefined
  /**
   * Reads a URL that answers with a PDF as the text of its pages. Defaults to true. With `false` the PDF is not
   * downloaded, and the call throws `invalidDocument` with `contentType: 'application/pdf'`.
   */
  readonly pdf?: boolean | undefined
}

export interface ExtractArticleOptions extends CommonOptions, ArticleSettings {}

export interface ArticleExtraction extends ExtractionEnvelope<'article'> {
  authors: string[]
  publishedAt?: string
  language?: string
  description?: string
  thumbnailUrl?: string
  /**
   * Whether the body came from the page, from a matching feed entry, from the text the page declares outside its
   * body (a `JobPosting` in its JSON-LD, or a description long enough to be the whole text), or from the pages of a
   * PDF the URL answered with.
   */
  bodyFrom: 'page' | 'feed' | 'declared' | 'pdf'
  /** `bodyFrom: 'pdf'` only. The number of pages in the PDF. */
  pageCount?: number
  /**
   * `bodyFrom: 'pdf'` only. How many pages were read, from the first. Lower than `pageCount` when the deadline came
   * before the last page.
   */
  pagesRead?: number
  feedUrl?: string
  /** Documentation and API links advertised by the publisher. */
  declaredLinks?: ArticleDeclaredLink[]
  /**
   * What the job posting the page declares in its JSON-LD states about the job, such as on a company's own careers
   * page. `ritaglio/job` reads the same facts, and job boards' own data besides.
   */
  job?: JobFacts
}

const PUBLISHER: Source = { name: 'The publisher', error: ArticleError }
const MAX_BYTES = 8 * 1024 * 1024
const PAGE_TYPES = ['text/html', 'application/xhtml+xml']
const MARKDOWN_TYPES = ['text/markdown', 'text/x-markdown']
const FEED_TYPES = ['application/rss+xml', 'application/atom+xml', 'application/xml', 'text/xml']
/** The Markdown length under which a page's body is too thin to stand alone, and a feed or declared text may replace it. */
const THIN_BODY = 320
/**
 * The share of the page body's length a `JobPosting` needs to replace it. A posting that long is the whole posting
 * without the page's header, breadcrumbs, and application form, while a shorter one is a summary.
 */
const POSTING_SHARE = 0.5
/** Statuses a publisher answers with when the article is behind a login or a paywall. */
const REFUSED = new Set([401, 402, 403])

/** Keeps what a refused page says about itself, so a caller can still show a title and an image for the link. */
function describeRefusal(failure: RitaglioError): ((document: ReadDocument) => RitaglioError) | undefined {
  const { status, retryAfterMs } = failure

  if (status === undefined || !REFUSED.has(status) || !(failure instanceof ArticleError)) {
    return undefined
  }

  return (document) => {
    const page = previewCard(document.text, document.url)

    return page ? new ArticleError(failure.code, failure.message, { status, retryAfterMs, page }) : failure
  }
}

// Publishers redirect across origins (www, regional and AMP hosts), and these requests carry no credentials.
const PAGE: ReadRequest = {
  accept: PAGE_TYPES.join(', '),
  contentTypes: PAGE_TYPES,
  maxBytes: MAX_BYTES,
  charset: 'html',
  redirects: 'anyOrigin',
  explain: describeRefusal,
}
const MARKDOWN_PAGE: ReadRequest = {
  ...PAGE,
  accept: 'text/markdown, text/x-markdown, text/html;q=0.9, application/xhtml+xml;q=0.9',
  contentTypes: [...MARKDOWN_TYPES, ...PAGE_TYPES],
}
const FEED: ReadRequest = {
  accept: FEED_TYPES.join(', '),
  contentTypes: FEED_TYPES,
  maxBytes: MAX_BYTES,
  charset: 'xml',
  redirects: 'anyOrigin',
}
const PDF: ReadRequest = {
  accept: PDF_TYPE,
  contentTypes: [PDF_TYPE],
  maxBytes: 32 * 1024 * 1024,
  redirects: 'anyOrigin',
}

/** The name of the file a URL points to, without its extension, for a PDF that declares no title. */
function fileTitle(url: string): string {
  const name = new URL(url).pathname
    .split('/')
    .findLast(Boolean)
    ?.replace(/\.pdf$/i, '')

  try {
    return (name && decodeURIComponent(name)) || url
  } catch {
    return name || url
  }
}

/** Reads the PDF a URL answered with. The page request stopped at the headers, so this is the only download. */
async function pdfArticle(url: string, session: Session): Promise<ArticleExtraction> {
  const { bytes, url: location } = await session.readBytes(url, PDF)
  const { title = fileTitle(location), ...pdf } = await readPdf(bytes, {
    source: PUBLISHER,
    session,
    failure: { status: 200, contentType: PDF_TYPE },
  })

  return {
    source: 'article',
    canonicalUrl: location,
    citationUrl: location,
    title,
    markdown: '# ' + escapeMarkdown(title) + '\n\n' + pdf.markdown + '\n',
    links: [],
    images: [],
    authors: pdf.authors,
    publishedAt: pdf.createdAt,
    bodyFrom: 'pdf',
    pageCount: pdf.pageCount,
    pagesRead: pdf.pagesRead,
  }
}

/** Whether a failed page request says that the URL answers with a PDF. */
function isPdfResponse(error: unknown): boolean {
  return error instanceof ArticleError && error.code === 'invalidDocument' && error.contentType === PDF_TYPE
}

function markdownPage(document: ReadDocument): ArticleExtraction | undefined {
  const url = document.url
  const text = document.text.replace(/^---[^\S\n]*\n(?=[\w-]+[ \t]*:)[\s\S]*?\n---[^\S\n]*(?:\n|$)/, '')
  const content = normalizeAuthorMarkdown(text, { linkBase: url, imageBase: url })

  if (!content.markdown.trim()) {
    return undefined
  }

  const title = markdownTitle(content.markdown) ?? url
  const declaredLinks = declaredWebLinks(document.headers.get('link'), url)

  return {
    source: 'article',
    canonicalUrl: url,
    citationUrl: url,
    title,
    markdown: content.markdown.trimEnd() + '\n',
    links: content.links,
    images: content.images,
    authors: [],
    bodyFrom: 'page',
    ...(declaredLinks.length ? { declaredLinks } : {}),
  }
}

function markdownTitle(markdown: string): string | undefined {
  let fence = ''

  for (const line of markdown.split('\n')) {
    if (fence) {
      if (/^ {0,3}(?:`{3,}|~{3,})[ \t]*$/.test(line) && line.trimStart().startsWith(fence)) {
        fence = ''
      }

      continue
    }

    fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? ''

    const heading = /^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line)?.[1]?.trim()

    if (heading) {
      return heading
    }
  }

  return undefined
}

/**
 * Extracts a public article as Markdown. An HTML page's declared `JobPosting` replaces a body it is at least half as
 * long as, and a page with a thin body falls back to a description long enough to be the whole text, then to a
 * matching full-text RSS or Atom entry. A URL that answers with a PDF is read as the text of its pages.
 *
 * @throws {ArticleError} With a code from `ARTICLE_ERROR_CODES`: `invalidUrl` before any request,
 * `invalidDocument` for an unsupported media type, a page without a readable body, or a PDF without text, or a shared
 * transport code. The error's `page` holds the page's title, description, and preview image when a refused or
 * unreadable page declared them.
 */
export async function extractArticle(input: string, options: ExtractArticleOptions = {}): Promise<ArticleExtraction> {
  const url = matchArticleUrl(input)?.url

  if (!url) {
    throw new ArticleError('invalidUrl', 'Expected an absolute HTTP or HTTPS article URL.')
  }

  return runExtraction(PUBLISHER, options, async (session) => {
    let document: ReadDocument

    try {
      document = await session.read(url, options.preferMarkdown ? MARKDOWN_PAGE : PAGE)
    } catch (error) {
      if (options.pdf !== false && isPdfResponse(error)) {
        return pdfArticle(url, session)
      }

      throw error
    }

    const mediaType = document.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()

    if (mediaType && MARKDOWN_TYPES.includes(mediaType)) {
      const result = markdownPage(document)

      if (result) {
        return result
      }

      document = await session.read(url, PAGE)
    }

    const page = parsePage(document.text, document.url, document.headers.get('link'))
    const { canonicalUrl, feedUrl, declaredLinks, declared } = page
    const policy = options.feed ?? 'auto'

    let title = page.title
    let content = renderContent(page.nodes, page.base, document.url, title)
    let bodyFrom: ArticleExtraction['bodyFrom'] = 'page'
    let { authors, publishedAt } = page

    if (declared) {
      const declaredTitle = declared.title ?? title
      const declaredContent = renderContent(declared.nodes, page.base, document.url, declaredTitle)
      const length = declaredContent.markdown.length

      // A job board declares the whole posting, which reads cleaner than its page and stands in when JavaScript
      // draws the page. A description stands in only for a body too thin to read.
      if (
        length > 0 &&
        (declared.from === 'posting'
          ? length >= content.markdown.length * POSTING_SHARE
          : content.markdown.length < THIN_BODY && length > content.markdown.length)
      ) {
        title = declaredTitle
        content = declaredContent
        bodyFrom = 'declared'
      }

      authors = authors.length > 0 || !declared.job?.company ? authors : [declared.job.company]
      publishedAt ??= declared.job?.publishedAt
    }

    if (feedUrl && policy !== 'off' && (policy === 'prefer' || content.markdown.length < THIN_BODY)) {
      try {
        const feed = await session.read(feedUrl, FEED)
        const entry = readEntry(feed.text, feed.url, [url, document.url, canonicalUrl], title)

        if (entry && (policy === 'prefer' || entry.markdown.length > content.markdown.length)) {
          title = entry.title
          content = entry
          bodyFrom = 'feed'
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
      throw new ArticleError('invalidDocument', 'The document contains no readable article body.', {
        page: errorPage({ title, description: page.description, thumbnailUrl: page.thumbnailUrl }),
      })
    }

    const markdown = (title ? '# ' + escapeMarkdown(title) + '\n\n' : '') + content.markdown + '\n'

    return {
      source: 'article',
      canonicalUrl,
      citationUrl: canonicalUrl,
      title: title || canonicalUrl,
      markdown,
      links: content.links,
      images: content.images,
      authors,
      publishedAt,
      language: page.language,
      description: page.description,
      thumbnailUrl: page.thumbnailUrl,
      bodyFrom,
      feedUrl,
      ...(declaredLinks.length ? { declaredLinks } : {}),
      ...(declared?.job && { job: compact(declared.job) }),
    }
  })
}
