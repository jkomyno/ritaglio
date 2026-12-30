import { wrapInlineCode } from '../internal/markdown'
import { DomUtils, parseDocument } from 'htmlparser2'
import { portableSource } from './math'
import { escapeProse, InlineJoiner, renderPaper, type ArxivFormula } from './paper'
import { ArxivError } from './error'
import { matchArxivUrl } from './url'
import { PDF_TYPE, readPdf } from '../internal/pdf'
import { runExtraction, type ReadRequest, type Session, type Source } from '../internal/request'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'
import type { UrlReferenceOf } from '../internal/reference'

export { ArxivError, ARXIV_ERROR_CODES, type ArxivErrorCode } from './error'
export type { ArxivFormula } from './paper'

/** A form an arXiv paper can be read from. */
export type ArxivFormat = 'html' | 'pdf' | 'abstract'

/** Settings for `ritaglio/arxiv`. `ExtractOptions` accepts them under `arxiv`. */
export interface ArxivSettings<F extends ArxivFormat = ArxivFormat> {
  /**
   * The formats to try, in order. The first one that can be read is returned. Defaults to
   * `['html', 'pdf', 'abstract']`. `['pdf']` reads the PDF even when arXiv has an HTML rendering, and a list without
   * `pdf` never downloads one. The URL's own spelling (`/abs/`, `/html/`, or `/pdf/`) does not choose the format.
   */
  readonly formats?: readonly [F, ...F[]] | undefined
}

export interface ExtractArxivOptions<F extends ArxivFormat = ArxivFormat> extends CommonOptions, ArxivSettings<F> {}

/** A format that was tried before the returned one, and why it could not be used. */
export interface ArxivSkippedFormat {
  format: ArxivFormat
  /** `missing`: arXiv does not offer it. Otherwise the code of the error that reading it raised. */
  reason: 'missing' | 'invalidDocument' | 'responseTooLarge'
}

/** The fields every arXiv result carries, whichever format it was read from. */
export interface ArxivPaper extends ExtractionEnvelope<'arxiv'> {
  id: string
  version: number
  /** The abstract page of the retrieved version. */
  abstractUrl: string
  pdfUrl: string
  authors: string[]
  abstract: string
  /** Empty unless `format` is `html`. PDF text does not keep a formula's structure. */
  formulas: ArxivFormula[]
  /** The formats tried before the returned one, in order. Empty when the first requested format was read. */
  skipped: ArxivSkippedFormat[]
}

type ArxivBody =
  | { format: 'html'; htmlUrl: string; pageCount?: undefined; pagesRead?: undefined }
  | { format: 'pdf'; htmlUrl?: undefined; pageCount: number; pagesRead: number }
  | { format: 'abstract'; htmlUrl?: undefined; pageCount?: undefined; pagesRead?: undefined }

/**
 * An arXiv paper. `format` says what `markdown` holds: `html` is the full text with formulas and adds `htmlUrl`,
 * `pdf` is the text of each page and adds `pageCount` and `pagesRead`, which is lower than `pageCount` when the
 * deadline came before the last page. `abstract` is the abstract alone. `F` narrows the type to the formats that were
 * requested.
 */
export type ArxivExtraction<F extends ArxivFormat = ArxivFormat> = ArxivPaper & Extract<ArxivBody, { format: F }>

type ArxivReference = UrlReferenceOf<'arxiv'>

function readMetadata(html: string, reference: ArxivReference) {
  const doc = parseDocument(html)
  const tags = DomUtils.getElementsByTagName('meta', doc.children)
  const values = (key: string) =>
    tags
      .filter((tag) => (tag.attribs.name ?? tag.attribs.property) === key)
      .map((tag) => tag.attribs.content?.trim())
      .filter((value): value is string => Boolean(value))
  const url = values('og:url')[0] ?? ''
  // A malformed upstream `og:url` makes the document invalid; the caller's URL was already accepted.
  const pinned = url.startsWith('https://arxiv.org/abs/') ? matchArxivUrl(url) : undefined
  const title = values('citation_title')[0]?.replace(/[\r\n]+/g, ' ')
  const abstract = values('citation_abstract')[0]

  if (
    !pinned?.version ||
    pinned.id !== reference.id ||
    (reference.version && pinned.version !== reference.version) ||
    !title ||
    !abstract
  ) {
    throw new ArxivError('invalidDocument', 'arXiv metadata does not identify the requested paper and version.')
  }

  const authors = values('citation_author')
  const paper = pinned.id + 'v' + pinned.version
  const htmlUrl = 'https://arxiv.org/html/' + paper
  const hasHtml = DomUtils.existsOne(
    (tag) =>
      tag.name === 'a' &&
      !!tag.attribs.href &&
      URL.canParse(tag.attribs.href, pinned.abstractUrl) &&
      new URL(tag.attribs.href, pinned.abstractUrl).href === htmlUrl,
    doc.children,
  )

  return {
    id: pinned.id,
    version: pinned.version,
    abstractUrl: pinned.abstractUrl,
    pdfUrl: 'https://arxiv.org/pdf/' + paper,
    htmlUrl: hasHtml ? htmlUrl : undefined,
    title,
    abstract,
    authors,
  }
}

// Landing-page metadata contains plain TeX without the article's presentation MathML.
function metadataMarkdown(text: string): string {
  const markdown = new InlineJoiner()

  let offset = 0
  const spans = /\\\$|\$\$((?:\\.|[^$\\])+?)\$\$|\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$|\\\((.+?)\\\)|\\\[(.+?)\\\]/gs

  for (const match of text.matchAll(spans)) {
    markdown.join(escapeProse(text.slice(offset, match.index)))
    const tex = match[1] ?? match[2] ?? match[3] ?? match[4]

    if (!tex) {
      markdown.append('&#36;')
    } else if (!portableSource(tex)) {
      markdown.append(wrapInlineCode(tex))
    } else {
      const display = Boolean(match[1] || match[4])

      markdown.join(display ? '\n\n$$\n' + tex.trim() + '\n$$\n\n' : '$' + tex.trim() + '$')
    }

    offset = match.index + match[0].length
  }

  markdown.join(escapeProse(text.slice(offset)))
  return markdown.toString()
}

const ARXIV: Source = { name: 'arXiv', error: ArxivError }

const HTML: ReadRequest = {
  accept: 'text/html',
  charset: 'html',
  contentTypes: ['text/html', 'application/xhtml+xml'],
  maxBytes: 16 * 1024 * 1024,
}

const PDF: ReadRequest = {
  accept: PDF_TYPE,
  contentTypes: [PDF_TYPE],
  maxBytes: 32 * 1024 * 1024,
}

const FORMATS: readonly ArxivFormat[] = ['html', 'pdf', 'abstract']

function isFormat(value: unknown): value is ArxivFormat {
  return FORMATS.some((format) => format === value)
}

function requestedFormats(formats: unknown): readonly ArxivFormat[] {
  if (formats === undefined) {
    return FORMATS
  }

  if (
    !Array.isArray(formats) ||
    formats.length === 0 ||
    new Set(formats).size !== formats.length ||
    !formats.every(isFormat)
  ) {
    throw new ArxivError(
      'invalidOptions',
      'Expected formats to list each of html, pdf, and abstract at most once, and at least one of them.',
    )
  }

  return formats
}

type Metadata = ReturnType<typeof readMetadata>
/** What one format contributes to the result. `undefined` when arXiv does not offer the format. */
type Body = ArxivBody & Pick<ArxivPaper, 'formulas' | 'links' | 'images'> & { body: string }

const readers: { [F in ArxivFormat]: (metadata: Metadata, session: Session) => Promise<Body | undefined> } = {
  html: async ({ htmlUrl }, session) => {
    const html = htmlUrl ? (await session.readOptional(htmlUrl, HTML))?.text : undefined

    if (html === undefined || !htmlUrl) {
      return undefined
    }

    const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true })
    const article = DomUtils.findOne(
      (tag) => tag.name === 'article' && (tag.attribs.class ?? '').split(/\s+/).includes('ltx_document'),
      doc.children,
    )

    if (!article) {
      throw new ArxivError('invalidDocument', 'arXiv HTML has no paper article.')
    }

    // What arXiv makes of a submission whose source only includes a finished PDF.
    if (/^See pages? [\w,{} -]+ of \S+\.pdf$/i.test(DomUtils.textContent(article).trim())) {
      throw new ArxivError('invalidDocument', 'arXiv HTML only points to an attached PDF.')
    }

    const { markdown, ...rest } = renderPaper(article, html, htmlUrl)

    if (!markdown) {
      throw new ArxivError('invalidDocument', 'arXiv returned an empty article.')
    }

    return { format: 'html', htmlUrl, body: markdown, ...rest }
  },
  pdf: async ({ pdfUrl, abstract }, session) => {
    const { bytes } = await session.readBytes(pdfUrl, PDF)
    const { pageCount, pagesRead, markdown } = await readPdf(bytes, { source: ARXIV, session })

    return {
      format: 'pdf',
      pageCount,
      pagesRead,
      body: '## Abstract\n\n' + metadataMarkdown(abstract) + '\n\n' + markdown,
      formulas: [],
      links: [],
      images: [],
    }
  },
  abstract: async ({ abstract }) => ({
    format: 'abstract',
    body: '## Abstract\n\n' + metadataMarkdown(abstract),
    formulas: [],
    links: [],
    images: [],
  }),
}

/** Why a failed format gives way to the next one. Any other failure ends the extraction. */
function skipReason(error: unknown): ArxivSkippedFormat['reason'] | undefined {
  if (!(error instanceof ArxivError)) {
    return undefined
  }

  // A missing PDF is reported the way a missing HTML rendering is.
  return error.code === 'unavailable'
    ? 'missing'
    : error.code === 'invalidDocument' || error.code === 'responseTooLarge'
      ? error.code
      : undefined
}

async function readPaper(
  reference: ArxivReference,
  formats: readonly ArxivFormat[],
  session: Session,
): Promise<ArxivExtraction> {
  const landing = (await session.read(reference.abstractUrl, HTML)).text
  const metadata = readMetadata(landing, reference)
  const { htmlUrl: _advertised, ...paper } = metadata
  const header = '# ' + metadataMarkdown(paper.title) + '\n\n' + paper.authors.map(escapeProse).join(' · ')
  const footer = '[arXiv](<' + paper.abstractUrl + '>) · [PDF](<' + paper.pdfUrl + '>)'
  const skipped: ArxivSkippedFormat[] = []

  let last: unknown

  for (const format of formats) {
    try {
      // eslint-disable-next-line no-await-in-loop -- A format is read only after the one before it failed.
      const read = await readers[format](metadata, session)

      if (read) {
        const { body, ...rest } = read

        return {
          source: 'arxiv',
          canonicalUrl: 'https://arxiv.org/abs/' + paper.id,
          citationUrl: paper.abstractUrl,
          ...paper,
          ...rest,
          skipped,
          markdown: [header, body, footer].join('\n\n') + '\n',
        }
      }

      skipped.push({ format, reason: 'missing' })
    } catch (error) {
      const reason = session.signal.aborted ? undefined : skipReason(error)

      if (!reason) {
        throw error
      }

      skipped.push({ format, reason })
      last = error
    }
  }

  throw new ArxivError(
    'unavailable',
    'arXiv has no requested format of this paper that can be read: ' +
      skipped.map((skip) => skip.format + ' (' + skip.reason + ')').join(', ') +
      '.',
    { cause: last },
  )
}

/**
 * Extracts a versioned arXiv paper as Markdown. It tries each of `formats` in order and returns the first that can be
 * read: by default the HTML rendering, then the PDF, then the abstract. A format gives way to the next when arXiv does
 * not offer it, when it cannot be read, or when it is too large. Any other failure, such as a rate limit, is thrown.
 *
 * @throws {ArxivError} With a code from `ARXIV_ERROR_CODES`: `invalidUrl` or `invalidOptions` before any request,
 * `unavailable` for a missing paper or version or when none of `formats` can be read, or a shared transport code.
 */
export function extractArxiv<const F extends ArxivFormat>(
  url: string,
  options: ExtractArxivOptions<F> & { readonly formats: readonly [F, ...F[]] },
): Promise<ArxivExtraction<F>>
export function extractArxiv(url: string, options?: ExtractArxivOptions): Promise<ArxivExtraction>

export async function extractArxiv(url: string, options: ExtractArxivOptions = {}): Promise<ArxivExtraction> {
  const reference = matchArxivUrl(url)

  if (!reference) {
    throw new ArxivError('invalidUrl', 'Expected an HTTPS arXiv abstract, PDF, or HTML paper URL.')
  }

  const formats = requestedFormats(options.formats)

  return runExtraction(ARXIV, options, async (session) => readPaper(reference, formats, session))
}
