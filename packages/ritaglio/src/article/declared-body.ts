import { parseDocument } from 'htmlparser2'
import { object, parse, string, transform, unknown, withDefault } from '../internal/parse'

import type { Child } from '../internal/html-markdown/dom'

/** A page's text as the page declares it outside its body, with what the declaration says about it. */
export interface DeclaredBody {
  /** A `JobPosting`, which is the publisher's whole posting, or a description long enough to be the whole text. */
  from: 'posting' | 'description'
  /** The text as HTML nodes, which render as any article body does. */
  nodes: Child[]
  title?: string
  /** The organization that declared the text, such as a job posting's hiring company. */
  author?: string
  publishedAt?: string
}

/**
 * The fewest words a page's description needs to be read as the page's text. A description written for a search
 * result or a link preview runs to 25 to 60 words. A job board that puts the whole posting in its description, such
 * as Gem, writes 400 words and more.
 */
const DESCRIPTION_MIN_WORDS = 200
/** A line that opens a list item: a bullet, or a number with a dot or a bracket. */
const LIST_ITEM = /^(?:[•·]\s*|[-–*]\s+|\d{1,3}[.)]\s+)(?=\S)/
/** The most words a line can have and still be read as the title of a section. */
const HEADING_MAX_WORDS = 8
/** How a sentence ends, which the title of a section does not. */
const SENTENCE_END = /[.!?:;,…]$/

const text = transform(string, (value) => value.trim() || undefined)
const jobPosting = object({
  '@type': transform(unknown, (type) => ([type].flat().includes('JobPosting') ? 'JobPosting' : undefined)),
  title: withDefault(text, undefined),
  /** The whole posting, as HTML. */
  description: text,
  datePosted: withDefault(text, undefined),
  hiringOrganization: withDefault(object({ name: text }), undefined),
})
const nodes = (html: string): Child[] => parseDocument(html).children

// Only the brackets are escaped. Entities stay, so a description escaped twice, as in `you&#39;ll`, reads right.
function escape(line: string): string {
  return line.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** A schema.org `JobPosting`, which a job board declares with the whole posting while JavaScript draws the page. */
function postingBody(entries: unknown[]): DeclaredBody | undefined {
  for (const entry of entries) {
    const posting = parse(jobPosting, entry).value

    if (posting) {
      return {
        from: 'posting',
        nodes: nodes(posting.description),
        title: posting.title,
        author: posting.hiringOrganization?.name,
        publishedAt: posting.datePosted,
      }
    }
  }

  return undefined
}

/** Whether a line could title a section: short, not an item, opened by a capital or a digit, and not a sentence. */
function isShort(line: string | undefined): boolean {
  return (
    line !== undefined &&
    !LIST_ITEM.test(line) &&
    /^[\p{Lu}\p{N}]/u.test(line) &&
    line.split(/\s+/).length <= HEADING_MAX_WORDS &&
    !SENTENCE_END.test(line)
  )
}

/**
 * Plain lines as HTML. A short line that is no sentence, stands alone, and has text after it titles a section, and a
 * run of lines that open with a bullet or a number is a list.
 */
function linesHtml(description: string): string {
  const lines = description
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  let html = ''
  let list = ''

  for (const [index, line] of lines.entries()) {
    const marker = LIST_ITEM.exec(line)?.[0]

    if (marker) {
      const tag = /^\d/.test(line) ? 'ol' : 'ul'

      if (list !== tag) {
        html += (list ? '</' + list + '>' : '') + '<' + tag + '>'
        list = tag
      }

      html += '<li>' + escape(line.slice(marker.length)) + '</li>'
      continue
    }

    if (list) {
      html += '</' + list + '>'
      list = ''
    }

    const heading =
      isShort(line) && !isShort(lines[index - 1]) && index + 1 < lines.length && !isShort(lines[index + 1])
    const tag = heading ? 'h2' : 'p'

    html += '<' + tag + '>' + escape(line) + '</' + tag + '>'
  }

  return html + (list ? '</' + list + '>' : '')
}

/**
 * The text a page declares outside its body: a `JobPosting` in its JSON-LD, or else a description long enough to be
 * the whole text.
 */
export function declaredBody(entries: unknown[], description: string | undefined): DeclaredBody | undefined {
  return (
    postingBody(entries) ??
    (description && (description.match(/\S+/g)?.length ?? 0) >= DESCRIPTION_MIN_WORDS
      ? { from: 'description', nodes: nodes(linesHtml(description)) }
      : undefined)
  )
}
