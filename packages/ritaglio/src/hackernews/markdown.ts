import { DomUtils, ElementType, parseDocument } from 'htmlparser2'
import {
  escapeLineLeadingBlockMarker,
  escapeMarkdown,
  formatDestination,
  longestBacktickRun,
  wrapInlineCode,
} from '../internal/markdown'
import { webUrl } from '../internal/url'

type ChildNode = ReturnType<typeof parseDocument>['children'][number]

/** Quotes text from a provider before adding Markdown syntax. */
export function escapeText(text: string): string {
  return escapeMarkdown(text.replaceAll('&', '&amp;')).replaceAll('|', '\\|')
}

/** Converts HN's small HTML subset. Any other markup is rendered literally. */
export function renderBody(html: string, base: string, links: Set<string>): string {
  const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true })

  function render(node: ChildNode): string {
    if (node.type === ElementType.Text) {
      return escapeText(node.data.replace(/\s+/g, ' '))
    }

    if (node.type === ElementType.Tag) {
      switch (node.name) {
        case 'p':
          return '\n\n' + node.children.map(render).join('').trim() + '\n\n'
        case 'i':
        case 'em': {
          const content = node.children.map(render).join('')
          const emphasis = content.trim()

          return emphasis ? content.replace(emphasis, () => '*' + emphasis + '*') : content
        }
        case 'code': {
          const code = DomUtils.textContent(node).replace(/\s*\n\s*/g, ' ')

          return code ? wrapInlineCode(code) : ''
        }
        case 'pre': {
          const code = DomUtils.textContent(node)
            .replace(/\r\n?/g, '\n')
            .replace(/^\n|\n$/g, '')
          const fence = '`'.repeat(Math.max(3, longestBacktickRun(code) + 1))

          return '\n\n' + fence + '\n' + code + '\n' + fence + '\n\n'
        }
        case 'a': {
          const href = webUrl(node.attribs.href, base)
          const label = node.children.map(render).join('').trim()

          if (!href) {
            return label
          }

          links.add(href)
          return '[' + (label || escapeText(href)) + '](' + formatDestination(href) + ')'
        }
      }
    }

    return node.startIndex !== null && node.endIndex !== null
      ? escapeText(html.slice(node.startIndex, node.endIndex + 1).replace(/\s+/g, ' '))
      : ''
  }

  // Escape block markers in prose while preserving the code and emphasis we just emitted.
  const lines = doc.children.map(render).join('').trim().split('\n')
  const markdown: string[] = []

  let fence: string | undefined

  for (const line of lines) {
    if (fence) {
      markdown.push(line)

      if (line === fence) {
        fence = undefined
      }
    } else if (line || markdown.at(-1) !== '') {
      fence = /^`{3,}$/.exec(line)?.[0]
      markdown.push(escapeLineLeadingBlockMarker(line))
    }
  }

  return markdown.join('\n')
}
