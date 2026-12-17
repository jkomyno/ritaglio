import { escapeLineLeadingBlockMarker } from '../internal/markdown'
import { ArxivError } from './error'
import { escapeProse } from './paper'

/** Pages read from one PDF. A longer paper keeps its first pages. */
export const MAX_PDF_PAGES = 500

export interface PdfBody {
  /** The number of pages in the PDF, which can exceed the number read. */
  pageCount: number
  markdown: string
}

function pageMarkdown(text: string, number: number): string {
  const lines = text
    .split('\n')
    .map((line) => escapeLineLeadingBlockMarker(escapeProse(line.trim())))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return lines ? '<!-- page ' + number + ' -->\n\n' + lines : ''
}

/**
 * Reads the text of a PDF, one block per page under a `<!-- page N -->` marker. Pages without text are left out.
 *
 * unpdf, and the PDF.js build inside it, load here and nowhere else, so a paper read from HTML never pays for them.
 *
 * @throws {ArxivError} `invalidDocument` when the bytes are not a readable PDF or no page has text.
 */
export async function readPdf(bytes: Uint8Array): Promise<PdfBody> {
  const { extractText, getDocumentProxy } = await import('unpdf')

  let pages: string[]
  let pageCount: number

  try {
    const pdf = await getDocumentProxy(bytes, { verbosity: 0 })

    try {
      const read = Array.from({ length: Math.min(pdf.numPages, MAX_PDF_PAGES) }, (_, index) => index + 1)
      const result = await extractText(pdf, { pages: read })

      pages = result.text
      pageCount = result.totalPages
    } finally {
      await pdf.loadingTask.destroy()
    }
  } catch (error) {
    throw new ArxivError('invalidDocument', 'arXiv returned a PDF that could not be read.', { cause: error })
  }

  const markdown = pages
    .map((text, index) => pageMarkdown(text, index + 1))
    .filter(Boolean)
    .join('\n\n')

  if (!markdown) {
    throw new ArxivError('invalidDocument', 'The arXiv PDF has no text.')
  }

  return { pageCount, markdown }
}
