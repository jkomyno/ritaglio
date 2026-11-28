import { wrapInlineCode } from '../internal/markdown'
import { DomUtils, parseDocument } from 'htmlparser2'
import { readDocument, type ArxivFetch } from './fetch'
import { portableSource } from './math'
import { escapeProse, joinInline, renderPaper, type ArxivFormula } from './paper'
import { ArxivError, parseArxivUrl, type ArxivReference } from './reference'

export { ArxivError, parseArxivUrl, type ArxivErrorCode, type ArxivReference } from './reference'
export type { ArxivFormula } from './paper'

export interface ExtractArxivOptions {
  fetch?: ArxivFetch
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

function readMetadata(html: string, reference: ArxivReference) {
  const doc = parseDocument(html)
  const tags = DomUtils.getElementsByTagName('meta', doc.children)
  const values = (key: string) =>
    tags
      .filter((tag) => (tag.attribs.name ?? tag.attribs.property) === key)
      .map((tag) => tag.attribs.content?.trim())
      .filter((value): value is string => Boolean(value))
  const url = values('og:url')[0] ?? ''
  const pinned = url.startsWith('https://arxiv.org/abs/') ? parseArxivUrl(url) : undefined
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

async function extract(reference: ArxivReference, fetcher: ArxivFetch, signal: AbortSignal): Promise<ArxivExtraction> {
  const landing = await readDocument(reference.abstractUrl, fetcher, signal, false)
  const metadata = readMetadata(landing, reference)
  const { htmlUrl, title, authors, abstract, pdfUrl, abstractUrl } = metadata
  const html = htmlUrl ? await readDocument(htmlUrl, fetcher, signal, true) : undefined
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

export async function extractArxiv(url: string, options: ExtractArxivOptions = {}): Promise<ArxivExtraction> {
  const reference = parseArxivUrl(url)
  const deadline = AbortSignal.timeout(options.timeoutMs ?? 20_000)
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline

  signal.throwIfAborted()

  try {
    return await extract(reference, options.fetch ?? fetch, signal)
  } catch (error) {
    if (options.signal?.aborted) {
      throw options.signal.reason
    }

    if (deadline.aborted) {
      throw new ArxivError('timeout', 'arXiv exceeded the request deadline.')
    }

    if (error instanceof ArxivError) {
      throw error
    }

    throw new ArxivError('upstream_failure', 'Could not read the arXiv document.')
  }
}
