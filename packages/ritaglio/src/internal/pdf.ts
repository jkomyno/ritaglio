import { escapeLineLeadingBlockMarker, escapeMarkdown } from './markdown'
import { object, parse, string, transform, withDefault } from './parse'
import { now, type Session, type Source } from './request'

import type { RitaglioErrorOptions } from '../errors'

/** The media type of a PDF, as a response declares it. */
export const PDF_TYPE = 'application/pdf'

/**
 * How long before the deadline the reading stops. What is left is enough to return the pages read so far, so a long
 * PDF ends as a shorter result and not as a timeout.
 */
const SPARE_MS = 500

export interface PdfDocument {
  /** The number of pages in the PDF. */
  pageCount: number
  /** How many pages were read, from the first. Fewer than `pageCount` when the deadline came before the last page. */
  pagesRead: number
  /** The text of each page under a `<!-- page N -->` marker. Pages without text are left out. */
  markdown: string
  /** The title the PDF's own metadata declares. */
  title: string | undefined
  /** The authors the PDF's own metadata declares, in its order. */
  authors: string[]
  /** When the PDF says it was created, as an ISO 8601 string. */
  createdAt: string | undefined
}

export interface ReadPdfOptions {
  /** Names the provider in messages and gives the class of the errors thrown. */
  readonly source: Source
  /** The extraction the PDF is read in. Its signal stops the reading, and its deadline ends it early. */
  readonly session: Pick<Session, 'signal' | 'deadline'>
  /** Added to every error thrown, such as the media type of the response. */
  readonly failure?: RitaglioErrorOptions | undefined
}

const PDF_DATE = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:Z|([+-])(\d{2})'?(\d{2})?'?)?/

/** A PDF date, such as `D:20241203101500+01'00'`, as an ISO 8601 string. Fails when it names no real day. */
const pdfDateToIso = transform(string, (text) => {
  const match = PDF_DATE.exec(text.trim())

  if (!match) {
    return undefined
  }

  const [
    ,
    year,
    month = '01',
    day = '01',
    hour = '00',
    minute = '00',
    second = '00',
    sign,
    hours = '00',
    minutes = '00',
  ] = match
  const offset = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes))
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  const isDay = Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31

  return isDay && Number.isFinite(utc) ? new Date(utc - offset * 60_000).toISOString() : undefined
})

/** One line of text without the runs of whitespace PDF producers leave in it. An empty one is absent. */
const line = withDefault(
  transform(string, (text) => text.replace(/\s+/g, ' ').trim() || undefined),
  undefined,
)

/** The entries of a PDF's information dictionary that Ritaglio reads. A PDF may omit each of them. */
const information = object({
  Title: line,
  Author: line,
  CreationDate: withDefault(pdfDateToIso, undefined),
})

function pageMarkdown(text: string, number: number): string {
  const lines = text
    .split('\n')
    .map((row) => escapeLineLeadingBlockMarker(escapeMarkdown(row.trim()).replaceAll('$', '&#36;')))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return lines ? '<!-- page ' + number + ' -->\n\n' + lines : ''
}

/**
 * Reads the text of a PDF one page at a time, each page under a `<!-- page N -->` marker, and releases a page before
 * it opens the next. A PDF has no page limit. The session's deadline is the limit: once a page with text is read and
 * the deadline is near, the reading stops and `pagesRead` says how far it got.
 *
 * unpdf, and the PDF.js build inside it, load here and nowhere else, so a document read from HTML never pays for them.
 *
 * @throws The source's error with `invalidDocument` when the bytes are not a readable PDF or no page has text.
 */
export async function readPdf(bytes: Uint8Array, { source, session, failure }: ReadPdfOptions): Promise<PdfDocument> {
  const { getDocumentProxy } = await import('unpdf')
  const stopAt = session.deadline === undefined ? Infinity : session.deadline - SPARE_MS
  const blocks: string[] = []

  let pageCount: number
  let pagesRead = 0
  let declared: { Title: string | undefined; Author: string | undefined; CreationDate: string | undefined } | undefined

  try {
    const pdf = await getDocumentProxy(bytes, { verbosity: 0 })

    try {
      pageCount = pdf.numPages
      // A PDF whose metadata cannot be read still has its pages.
      declared = parse(
        information,
        await pdf.getMetadata().then(
          ({ info }) => info,
          () => undefined,
        ),
      ).value

      for (let number = 1; number <= pageCount; number++) {
        session.signal.throwIfAborted()

        if (blocks.length > 0 && now() >= stopAt) {
          break
        }

        // eslint-disable-next-line no-await-in-loop -- One page is open at a time, so memory does not grow with the PDF.
        const page = await pdf.getPage(number)

        try {
          // eslint-disable-next-line no-await-in-loop -- One page is open at a time, so memory does not grow with the PDF.
          const content = await page.getTextContent()
          const text = content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')
          const block = pageMarkdown(text, number)

          if (block) {
            blocks.push(block)
          }
        } finally {
          page.cleanup()
        }

        pagesRead = number
      }
    } finally {
      await pdf.loadingTask.destroy()
    }
  } catch (error) {
    throw new source.error('invalidDocument', source.name + ' returned a PDF that could not be read.', {
      ...failure,
      cause: error,
    })
  }

  if (blocks.length === 0) {
    throw new source.error('invalidDocument', source.name + ' returned a PDF without text.', failure)
  }

  return {
    pageCount,
    pagesRead,
    markdown: blocks.join('\n\n'),
    title: declared?.Title,
    authors: declared?.Author?.split(/\s*(?:[;,&]|\band\b)\s*/).filter(Boolean) ?? [],
    createdAt: declared?.CreationDate,
  }
}
