import { escapeMarkdown, formatDestination, longestBacktickRun, wrapInlineCode } from '../internal/markdown'
import { markdownMath } from './math'
import { DomUtils, ElementType } from 'htmlparser2'

type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>
type Child = Element['children'][number]

/**
 * One formula from a paper's HTML version. `mathml` is always present. `tex` and `markdownTex` are present when the
 * source gives them. `display` is true for a block formula.
 */
export interface ArxivFormula {
  tex?: string
  markdownTex?: string
  mathml: string
  display: boolean
  sourceUrl: string
  section?: string
}

function linkTarget(value: string | undefined, base: string): string | undefined {
  if (!value || !URL.canParse(value, base)) {
    return undefined
  }

  const url = new URL(value, base)

  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
}

/**
 * Whether an empty HTML comment must separate `right` from text ending in `tail`, to preserve a word or adjacent
 * formula on either side of a dollar delimiter. Only the last code point of `tail` matters, and two UTF-16 units
 * cover an astral one.
 */
function needsSeparator(tail: string, right: string): boolean {
  return (
    (tail.endsWith('$') && /^[\p{L}\p{N}$]/u.test(right)) ||
    (right.startsWith('$') && /[\p{L}\p{N}]$/u.test(tail.slice(-2)))
  )
}

/** Joins inline Markdown in linear time. Checking the whole accumulated string on every append was quadratic. */
export class InlineJoiner {
  private readonly parts: string[] = []
  private tail = ''

  /** Appends `part`, separated from the text before it when a dollar delimiter would otherwise merge them. */
  join(part: string): void {
    if (!part) {
      return
    }

    if (needsSeparator(this.tail, part)) {
      this.parts.push('<!---->')
    }

    this.append(part)
  }

  /** Appends `part` as is. */
  append(part: string): void {
    if (part) {
      this.parts.push(part)
      this.tail = part
    }
  }

  toString(): string {
    return this.parts.join('')
  }
}

export function escapeProse(value: string): string {
  return escapeMarkdown(value).replaceAll('$', '&#36;')
}

export function renderPaper(
  article: Element,
  html: string,
  htmlUrl: string,
): { markdown: string; formulas: ArxivFormula[]; links: string[]; images: string[] } {
  const formulas: ArxivFormula[] = []
  const links = new Set<string>()
  const images = new Set<string>()

  function render(node: Child, section?: string, equationCell = false): string {
    if (node.type === ElementType.Text) {
      return escapeProse(node.data.replace(/\s+/gu, ' '))
    }

    if (node.type !== ElementType.Tag) {
      return ''
    }

    const { name: tag, attribs: attrs } = node
    const classes = (attrs.class ?? '').split(/\s+/)

    if (
      ['nav', 'footer', 'script', 'style', 'button', 'svg'].includes(tag) ||
      classes.includes('ltx_authors') ||
      classes.includes('ltx_title_document')
    ) {
      return ''
    }

    if (tag === 'section' && attrs.id) {
      section = attrs.id
    }

    if (tag === 'td') {
      equationCell = classes.includes('ltx_eqn_cell')
    }

    if (tag === 'math') {
      const annotation = DomUtils.findOne(
        (item) => item.name === 'annotation' && item.attribs.encoding === 'application/x-tex',
        node.children,
      )
      const tex = (annotation && DomUtils.textContent(annotation).trim()) || attrs.alttext?.trim()
      const display = attrs.display === 'block' || equationCell
      const fragment = attrs.id || section
      const sourceUrl = fragment ? htmlUrl + '#' + encodeURIComponent(fragment) : htmlUrl
      const markdownTex = markdownMath(node, tex)

      formulas.push({
        markdownTex,
        tex,
        display,
        sourceUrl,
        section,
        mathml:
          node.startIndex !== null && node.endIndex !== null
            ? html.slice(node.startIndex, node.endIndex + 1)
            : DomUtils.getOuterHTML(node),
      })

      if (!markdownTex) {
        return '[Formula](' + formatDestination(sourceUrl) + ')'
      }

      return display ? '\n\n$$\n' + markdownTex + '\n$$\n\n' : '$' + markdownTex + '$'
    }

    if (tag === 'img') {
      const src = linkTarget(attrs.src, htmlUrl)

      if (!src) {
        return ''
      }

      images.add(src)
      return '![' + escapeMarkdown(attrs.alt || 'Figure') + '](' + formatDestination(src) + ')'
    }

    if (tag === 'br') {
      return '\n'
    }

    if (tag === 'code') {
      return wrapInlineCode(DomUtils.textContent(node))
    }

    if (tag === 'pre') {
      const code = DomUtils.textContent(node)
      const fence = '`'.repeat(Math.max(3, longestBacktickRun(code) + 1))

      return '\n\n' + fence + '\n' + code + '\n' + fence + '\n\n'
    }

    if (tag === 'ol' || tag === 'ul') {
      const marker = tag === 'ol' ? '1. ' : '- '
      const items = node.children.filter((child) => child.type === ElementType.Tag && child.name === 'li')

      return '\n\n' + items.map((child) => marker + render(child, section, equationCell).trim()).join('\n') + '\n\n'
    }

    const joiner = new InlineJoiner()

    for (const child of node.children) {
      joiner.join(render(child, section, equationCell))
    }

    const inner = joiner.toString()

    if (!inner.trim()) {
      return inner
    }

    if (/^h[1-6]$/.test(tag)) {
      return '\n\n' + '#'.repeat(Number(tag[1])) + ' ' + inner.trim() + '\n\n'
    }

    if (tag === 'a') {
      const href = linkTarget(attrs.href, htmlUrl)

      if (!href) {
        return inner
      }

      links.add(href)
      return '[' + inner.trim() + '](' + formatDestination(href) + ')'
    }

    if (tag === 'blockquote') {
      return (
        '\n\n' +
        inner
          .trim()
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n') +
        '\n\n'
      )
    }

    if (tag === 'strong' || tag === 'b') {
      return '**' + inner + '**'
    }

    if (tag === 'em' || tag === 'i') {
      return '*' + inner + '*'
    }

    if (tag === 'td' || tag === 'th') {
      return ' ' + inner + ' '
    }

    if (['p', 'section', 'figure', 'figcaption', 'tr', 'div', 'table'].includes(tag)) {
      return '\n\n' + inner.trim() + '\n\n'
    }

    return inner
  }

  const markdown = render(article)
    .replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
    .trim()

  return { markdown, formulas, links: [...links], images: [...images] }
}
