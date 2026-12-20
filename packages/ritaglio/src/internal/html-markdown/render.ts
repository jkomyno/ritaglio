import { webUrl } from '../url'
import { DomUtils, ElementType } from 'htmlparser2'
import { escapeMarkdown, formatDestination, longestBacktickRun, wrapInlineCode } from '../markdown'
import { articleSemantics } from './semantics'
import { omit, type Child, type Element } from './dom'

const tableRow = (cells: string[]) => '| ' + cells.join(' | ') + ' |'

const blockTags = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'main',
  'aside',
  'figure',
  'figcaption',
  'dl',
  'dt',
  'dd',
  'details',
  'summary',
  'address',
])
const block = (text: string) => (text.trim() ? '\n\n' + text.trim() + '\n\n' : '')

// Collapse whitespace at sibling boundaries only. Embedded fenced code is opaque.
function join(parts: string[]): string {
  const out: string[] = []

  let space = ''

  for (const part of parts) {
    if (!part) {
      continue
    }

    const left = part.trimStart()
    const core = left.trimEnd()
    const gap = space + part.slice(0, part.length - left.length)
    const separator = gap.includes('\n\n') ? '\n\n' : gap.includes('\n') ? '\n' : gap ? ' ' : ''

    if (core) {
      out.push(separator, core)
      space = left.slice(core.length)
    } else {
      space = separator
    }
  }

  return out.join('') + space
}

function codeText(node: Child): string {
  if (node.type === ElementType.Text) {
    return node.data
  }

  if (node.type !== ElementType.Tag || omit(node)) {
    return ''
  }

  if (node.name === 'br') {
    return '\n'
  }

  // Some highlighters use adjacent line elements without newline text nodes.
  const parts: string[] = []

  let previousLine = false

  for (const child of node.children) {
    const line =
      child.type === ElementType.Tag && (child.name === 'div' || child.attribs.class?.split(/\s+/).includes('line'))
    const part = codeText(child)

    // Explicit highlighter lines own their contents. Plain div wrappers often
    // include the separator as a trailing text node instead.
    if (line && previousLine && (child.attribs.class?.split(/\s+/).includes('line') || !parts.at(-1)?.endsWith('\n'))) {
      parts.push('\n')
    }

    parts.push(part)
    previousLine = line
  }

  return parts.join('')
}

export interface HtmlMarkdown {
  markdown: string
  links: string[]
  images: string[]
}

/**
 * Renders HTML nodes as Markdown. Relative links resolve against `base`, relative images against `imageBase`, and
 * fragment links within `articleUrl` become footnotes. An `h1` equal to `title` is left out.
 */
export function renderContent(
  nodes: Child[],
  base: string,
  articleUrl: string,
  title: string,
  imageBase: string = base,
): HtmlMarkdown {
  const links = new Set<string>()
  const images = new Set<string>()
  const semantics = articleSemantics(nodes, base.split('#')[0] === articleUrl.split('#')[0])
  const usedNotes = new Map<Element, number>()

  let sectionUrl = articleUrl

  function render(node: Child): string {
    if (node.type === ElementType.Text) {
      return escapeMarkdown(node.data.replace(/\s+/gu, ' '))
    }

    if (node.type !== ElementType.Tag) {
      return ''
    }

    const { name, attribs: a } = node
    const children = () => join(node.children.map(render))
    const panel = semantics.panels.get(node)

    if (panel !== undefined) {
      return block((panel ? '**' + escapeMarkdown(panel) + '**\n\n' : '') + children().trim())
    }

    if (semantics.questions.has(node)) {
      return children().trim() || escapeMarkdown(a['aria-label'] ?? '')
    }

    if (
      omit(node) ||
      a.role === 'tablist' ||
      a.role === 'tab' ||
      semantics.definitions.has(node) ||
      semantics.backlinks.has(node)
    ) {
      return ''
    }

    const note = semantics.notes.get(node)

    if (note) {
      const number = usedNotes.get(note) ?? usedNotes.size + 1

      usedNotes.set(note, number)
      return '[^' + number + ']'
    }

    if (name === 'pre') {
      const code = codeText(node).replace(/\r\n?/g, '\n')
      const child = DomUtils.findOne((n) => n.name === 'code', node.children)
      const lang =
        a['data-language'] ??
        child?.attribs['data-language'] ??
        /(?:^|\s)(?:language-|lang-)([\w#+.-]+)/i.exec((a.class ?? '') + ' ' + (child?.attribs.class ?? ''))?.[1]
      const fence = '`'.repeat(Math.max(3, longestBacktickRun(code) + 1))

      return block(
        fence +
          (lang && /^[\w.+#-]+$/.test(lang) ? lang : '') +
          '\n' +
          code +
          (code.endsWith('\n') ? '' : '\n') +
          fence,
      )
    }

    if (name === 'code') {
      return wrapInlineCode(DomUtils.textContent(node))
    }

    if (name === 'br' || name === 'hr') {
      return name === 'br' ? '\\\n' : block('---')
    }

    if (name === 'img' || (name === 'object' && a.type === 'image/svg+xml')) {
      const srcset = (a['data-srcset'] || a.srcset || '')
        .trim()
        .split(/\s*,\s*/)[0]
        ?.split(/\s+/)[0]
      const picture = node.parent?.type === ElementType.Tag && node.parent.name === 'picture' ? node.parent : undefined
      const source = picture && DomUtils.findOne((n) => n.name === 'source', picture.children)?.attribs.srcset
      const src = [a['data-src'], a['data-lazy-src'], a.src, a.data, srcset, source?.trim().split(/[\s,]+/)[0]]
        .map((s) => webUrl(s, imageBase))
        .find(Boolean)

      if (!src || (a.width === '1' && a.height === '1')) {
        return ''
      }

      images.add(src)
      return '![' + escapeMarkdown(a.alt ?? a['aria-label'] ?? '') + '](' + formatDestination(src) + ')'
    }

    if (name === 'svg') {
      const svgTitle = node.children.find((n) => n.type === ElementType.Tag && n.name === 'title')
      const label = a['aria-label'] || (svgTitle && DomUtils.textContent(svgTitle))
      const figure = node.parent?.type === ElementType.Tag && node.parent.name === 'figure' ? node.parent : undefined
      const id = a.id || figure?.attribs.id
      const href = id ? webUrl('#' + id, articleUrl) : sectionUrl

      if (!label || !href) {
        return ''
      }

      links.add(href)
      const reference = '[' + escapeMarkdown(label) + '](' + formatDestination(href) + ')'
      const description = node.children.find((n) => n.type === ElementType.Tag && n.name === 'desc')
      const data = DomUtils.findAll((n) => n.name === 'title' && n.parent !== node, node.children)
      const values = new Set(data.map((n) => DomUtils.textContent(n).trim()).filter(Boolean))
      const details = [...values].map((value) => '- ' + escapeMarkdown(value)).join('\n')

      if (description || details) {
        return block(
          [reference, description && escapeMarkdown(DomUtils.textContent(description).trim()), details]
            .filter(Boolean)
            .join('\n\n'),
        )
      }

      return reference
    }

    if (name === 'math' || a.class?.split(/\s+/).includes('katex')) {
      const annotation = DomUtils.findOne(
        (n) => n.name === 'annotation' && n.attribs.encoding === 'application/x-tex',
        node.children,
      )
      const tex = annotation && DomUtils.textContent(annotation).trim()

      if (tex) {
        const display =
          a.display === 'block' ||
          (node.parent?.type === ElementType.Tag && node.parent.attribs.class?.split(/\s+/).includes('katex-display'))

        return display ? block('$$\n' + tex + '\n$$') : '$' + tex + '$'
      }
    }

    if (name === 'ul' || name === 'ol') {
      const items = node.children.filter(
        (n) => n.type === ElementType.Tag && n.name === 'li' && !semantics.definitions.has(n),
      )

      let index = Number.parseInt(a.start ?? '1', 10)

      return block(
        items
          .map((item) => {
            const marker = name === 'ul' ? '- ' : (Number.isFinite(index) ? index++ : 1) + '. '
            const lines = render(item).trim().split('\n')

            return marker + lines.join('\n' + ' '.repeat(marker.length))
          })
          .join('\n'),
      )
    }

    if (name === 'table') {
      // Layout tables can contain full articles or other tables.
      if (a.role === 'presentation' || DomUtils.findOne((n) => n.name === 'table', node.children)) {
        return children()
      }

      const caption = node.children.find((n) => n.type === ElementType.Tag && n.name === 'caption')
      const lead = caption ? block(render(caption)) : ''
      const rows = node.children.flatMap((group) => {
        if (group.type !== ElementType.Tag || omit(group)) {
          return []
        }

        return group.name === 'tr'
          ? [group]
          : group.children.filter((n): n is typeof group => n.type === ElementType.Tag && n.name === 'tr' && !omit(n))
      })
      const cells = rows.map((row) =>
        row.children
          .filter((n) => n.type === ElementType.Tag && (n.name === 'td' || n.name === 'th') && !omit(n))
          .map((n) => render(n).trim().replaceAll('|', '\\|').replace(/\n+/g, '<br>')),
      )
      const width = cells.reduce((n, row) => Math.max(n, row.length), 0)

      if (width === 0) {
        return children()
      }

      const header = rows[0].children.some(
        (n) => n.type === ElementType.Tag && n.name === 'th' && n.attribs.scope !== 'row' && !omit(n),
      )
        ? (cells.shift() ?? [])
        : []

      header.length = width

      return (
        lead + block([tableRow(header), tableRow(Array<string>(width).fill('---')), ...cells.map(tableRow)].join('\n'))
      )
    }

    if (/^h[1-6]$/.test(name)) {
      if (a.id) {
        sectionUrl = webUrl('#' + a.id, articleUrl) ?? articleUrl
      }

      if (name === 'h1' && DomUtils.textContent(node).trim().replace(/\s+/g, ' ') === title) {
        return ''
      }

      // A heading is already strong, so emphasis that covers all of it, as editors write, is left out.
      const heading = children()
        .trim()
        .replace(/^\*\*([^*]+)\*\*$/, '$1')

      return heading ? block('#'.repeat(Number(name[1])) + ' ' + heading) : ''
    }

    const inner = children()

    if (!inner.trim()) {
      return inner
    }

    if (name === 'a') {
      const href = webUrl(a.href, base)

      if (href) {
        links.add(href)
        return '[' + inner.trim() + '](' + formatDestination(href) + ')'
      }
    }

    if (name === 'blockquote') {
      return block(
        inner
          .trim()
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n'),
      )
    }

    const marker = ['strong', 'b'].includes(name)
      ? '**'
      : ['i', 'em'].includes(name)
        ? '*'
        : ['s', 'del'].includes(name)
          ? '~~'
          : ''

    if (marker) {
      return inner.replace(
        /^(\s*)([\s\S]*?)(\s*)$/,
        (_, before: string, value: string, after: string) => before + marker + value + marker + after,
      )
    }

    return blockTags.has(name) ? block(inner) : inner
  }

  const blocks = [join(nodes.map(render)).trim()]

  for (const [note, number] of usedNotes) {
    const content = join(note.children.map(render)).trim()

    blocks.push('[^' + number + ']: ' + content.replaceAll('\n', '\n    '))
  }

  return { markdown: blocks.filter(Boolean).join('\n\n'), links: [...links], images: [...images] }
}
