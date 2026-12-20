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

// Only the brackets are escaped. Entities stay, so a text escaped twice, as in `you&#39;ll`, reads right.
function escape(line: string): string {
  return line.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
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
export function linesHtml(text: string): string {
  const lines = text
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

/** Text that may be HTML or plain lines, as HTML. Publishers write a JSON-LD description either way. */
export function textHtml(text: string): string {
  return /<[a-z][^>]*>/i.test(text) ? text : linesHtml(text)
}

/** A description long enough to be the page's whole text, as HTML. `undefined` for a summary. */
export function descriptionHtml(description: string | undefined): string | undefined {
  return description && (description.match(/\S+/g)?.length ?? 0) >= DESCRIPTION_MIN_WORDS
    ? linesHtml(description)
    : undefined
}
