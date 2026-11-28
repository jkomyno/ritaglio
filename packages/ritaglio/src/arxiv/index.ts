import { wrapInlineCode } from '../internal/markdown'
import { DomUtils, parseDocument } from 'htmlparser2'
import { portableSource } from './math'
import { escapeProse, joinInline, renderPaper, type ArxivFormula } from './paper'
import { ArxivError } from './error'
import { parseArxivUrl, type ArxivReference } from './reference'
import { runExtraction, type ReadRequest, type Session, type Source } from '../internal/request'

export { ArxivError, ARXIV_ERROR_CODES, type ArxivErrorCode } from './error'
export { parseArxivUrl, type ArxivReference } from './reference'
export type { ArxivFormula } from './paper'

export interface ExtractArxivOptions {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  timeoutMs?: number
}

interface PaperMetadata {
  id: string
  version: number
  abstractUrl: string
  pdfUrl: string
  title: string
  authors: string[]
  abstract: string
  markdown: string
  formulas: ArxivFormula[]
  links: string[]
}

export type ArxivExtraction = PaperMetadata &
  ({ format: 'html'; htmlUrl: string } | { format: 'abstract'; htmlUrl?: undefined })

function pinnedReference(url: string): ArxivReference | undefined {
  try {
    return parseArxivUrl(url)
  } catch {
    // A malformed upstream `og:url` makes the document invalid; the caller's URL was already accepted.
    return undefined
  }
}

function readMetadata(html: string, reference: ArxivReference) {
  const doc = parseDocument(html)
  const tags = DomUtils.getElementsByTagName('meta', doc.children)
  const values = (key: string) =>
    tags
      .filter((tag) => (tag.attribs.name ?? tag.attribs.property) === key)
      .map((tag) => tag.attribs.content?.trim())
      .filter((value): value is string => Boolean(value))
  const url = values('og:url')[0] ?? ''
  const pinned = url.startsWith('https://arxiv.org/abs/') ? pinnedReference(url) : undefined
  const title = values('citation_title')[0]
  const abstract = values('citation_abstract')[0]

  if (
    !pinned?.version ||
    pinned.id !== reference.id ||
    (reference.version && pinned.version !== reference.version) ||
    !title ||
    !abstract
  ) {
    throw new ArxivError('invalid_document', 'arXiv metadata does not identify the requested paper and version.')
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
  let markdown = ''
  let offset = 0
  const spans = /\\\$|\$\$((?:\\.|[^$\\])+?)\$\$|\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$|\\\((.+?)\\\)|\\\[(.+?)\\\]/gs

  for (const match of text.matchAll(spans)) {
    markdown = joinInline(markdown, escapeProse(text.slice(offset, match.index)))
    const tex = match[1] ?? match[2] ?? match[3] ?? match[4]

    if (!tex) {
      markdown += '&#36;'
    } else if (!portableSource(tex)) {
      markdown += wrapInlineCode(tex)
    } else {
      const display = Boolean(match[1] || match[4])

      markdown = joinInline(markdown, display ? '\n\n$$\n' + tex.trim() + '\n$$\n\n' : '$' + tex.trim() + '$')
    }

    offset = match.index + match[0].length
  }

  return joinInline(markdown, escapeProse(text.slice(offset)))
}

const ARXIV: Source = { name: 'arXiv', error: ArxivError }

const HTML: ReadRequest = {
  accept: 'text/html',
  contentTypes: ['text/html', 'application/xhtml+xml'],
  maxBytes: 16 * 1024 * 1024,
}

async function readPaper(reference: ArxivReference, session: Session): Promise<ArxivExtraction> {
  const landing = (await session.read(reference.abstractUrl, HTML)).text
  const metadata = readMetadata(landing, reference)
  const { htmlUrl, title, authors, abstract, pdfUrl, abstractUrl } = metadata
  const html = htmlUrl ? (await session.readOptional(htmlUrl, HTML))?.text : undefined
  const header = '# ' + metadataMarkdown(title.replace(/[\r\n]+/g, ' ')) + '\n\n' + authors.map(escapeProse).join(' · ')
  const footer = '[arXiv](<' + abstractUrl + '>) · [PDF](<' + pdfUrl + '>)'

  if (html !== undefined && htmlUrl) {
    const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true })
    const article = DomUtils.findOne(
      (tag) => tag.name === 'article' && (tag.attribs.class ?? '').split(/\s+/).includes('ltx_document'),
      doc.children,
    )

    if (!article) {
      throw new ArxivError('invalid_document', 'arXiv HTML has no paper article.')
    }

    const body = renderPaper(article, html, htmlUrl)

    if (!body.markdown) {
      throw new ArxivError('invalid_document', 'arXiv returned an empty article.')
    }

    return {
      ...metadata,
      ...body,
      htmlUrl,
      format: 'html',
      markdown: [header, body.markdown, footer].join('\n\n') + '\n',
    }
  }

  return {
    ...metadata,
    htmlUrl: undefined,
    format: 'abstract',
    formulas: [],
    links: [],
    markdown: [header, '## Abstract', metadataMarkdown(abstract), footer].join('\n\n') + '\n',
  }
}

/**
 * Extracts a versioned arXiv paper as Markdown from its HTML rendering, or its abstract when arXiv offers only PDF.
 *
 * @throws {ArxivError} With a code from `ARXIV_ERROR_CODES`: `invalid_url` before any request, `unavailable` for a
 * missing paper or version, or a shared transport code.
 */
export async function extractArxiv(url: string, options: ExtractArxivOptions = {}): Promise<ArxivExtraction> {
  const reference = parseArxivUrl(url)

  return runExtraction(ARXIV, options, async (session) => readPaper(reference, session))
}
