import { DomUtils, ElementType, parseDocument } from 'htmlparser2'
import { escapeMarkdown, formatDestination, longestBacktickRun, wrapInlineCode } from '../internal/markdown'
import { GitHubError } from './error'

type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>
type Child = Element['children'][number]

/** A repository's README, rendered as Markdown with links resolved against the commit. */
export interface GitHubReadme {
  path: string
  /** The README file at the commit. */
  sourceUrl: string
  markdown: string
}

interface RenderedReadme {
  readme: GitHubReadme
  links: string[]
  images: string[]
}

function destination(input: string | undefined, file: URL, prefix: string): string | undefined {
  if (!input || !input.trim() || !URL.canParse(input, file)) {
    return undefined
  }

  const url = new URL(input, file)

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return undefined
  }

  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(input.trim())) {
    return url.href
  }

  return prefix + url.pathname + url.search + url.hash
}

export function readReadme(html: string, repository: string, commit: string): RenderedReadme {
  const root = DomUtils.findOne(
    (node) => node.attribs.id === 'readme' && !!node.attribs['data-path'],
    parseDocument(html).children,
  )
  const path = root?.attribs['data-path']

  if (!root || !path || path.split('/').some((part) => !part || part === '..' || part === '.')) {
    throw new GitHubError('invalidDocument', 'GitHub returned a README without a valid path.')
  }

  const file = new URL('/' + path.split('/').map(encodeURIComponent).join('/'), 'https://github.com')
  const blob = 'https://github.com/' + repository + '/blob/' + commit
  const raw = 'https://raw.githubusercontent.com/' + repository + '/' + commit
  const links = new Set<string>()
  const images = new Set<string>()

  function render(node: Child): string {
    if (node.type === ElementType.Text) {
      return escapeMarkdown(node.data.replace(/\s+/g, ' '))
    }

    if (node.type !== ElementType.Tag) {
      return ''
    }

    const { name, attribs } = node
    const classes = (attribs.class ?? '').split(/\s+/)

    if (
      ['svg', 'button', 'style', 'script'].includes(name) ||
      classes.includes('anchor') ||
      attribs['aria-hidden'] === 'true'
    ) {
      return ''
    }

    if (name === 'img') {
      const src = destination(attribs['data-canonical-src'] || attribs.src, file, raw)

      if (!src) {
        return escapeMarkdown(attribs.alt ?? '')
      }

      images.add(src)
      return '![' + escapeMarkdown(attribs.alt ?? '') + '](' + formatDestination(src) + ')'
    }

    if (name === 'pre') {
      const code = DomUtils.textContent(node).replace(/\n$/, '')
      const fence = '`'.repeat(Math.max(3, longestBacktickRun(code) + 1))
      const language =
        node.parent &&
        'attribs' in node.parent &&
        /(?:^|\s)highlight-source-([\w+-]+)/.exec(node.parent.attribs.class ?? '')?.[1]

      return '\n\n' + fence + (language || '') + '\n' + code + '\n' + fence + '\n\n'
    }

    if (name === 'code') {
      return wrapInlineCode(DomUtils.textContent(node))
    }

    if (name === 'br') {
      return '  \n'
    }

    if (name === 'hr') {
      return '\n\n---\n\n'
    }

    if (name === 'input' && attribs.type === 'checkbox') {
      return 'checked' in attribs ? '[x] ' : '[ ] '
    }

    if (name === 'ol' || name === 'ul') {
      const start = Number(attribs.start ?? 1)
      const items = node.children.filter((child) => child.type === ElementType.Tag && child.name === 'li')

      return (
        '\n\n' +
        items
          .map((child, index) => {
            const prefix = name === 'ul' ? '- ' : String(start + index) + '. '

            return (
              prefix +
              render(child)
                .trim()
                .replaceAll('\n', '\n' + ' '.repeat(prefix.length))
            )
          })
          .join('\n') +
        '\n\n'
      )
    }

    if (name === 'table') {
      const rows = DomUtils.getElementsByTagName('tr', node.children).map((row) =>
        row.children
          .filter((child) => child.type === ElementType.Tag && ['td', 'th'].includes(child.name))
          .map((cell) => render(cell).trim().replaceAll('|', '\\|').replace(/\n+/g, '<br>')),
      )

      if (!rows[0]?.length) {
        return ''
      }

      const lines = [rows[0], rows[0].map(() => '---'), ...rows.slice(1)]

      return '\n\n' + lines.map((row) => '| ' + row.join(' | ') + ' |').join('\n') + '\n\n'
    }

    const parts: string[] = []

    for (const child of node.children) {
      const rendered = render(child)
      const part = parts.at(-1)?.endsWith('\n\n') ? rendered.trimStart() : rendered

      if (part) {
        parts.push(part)
      }
    }

    const content = parts.join('')

    if (/^h[1-6]$/.test(name)) {
      return '\n\n' + '#'.repeat(Number(name[1])) + ' ' + content.trim() + '\n\n'
    }

    if (name === 'a') {
      const href = destination(attribs.href, file, blob)

      if (!href) {
        return content
      }

      links.add(href)
      return '[' + (content.trim() || escapeMarkdown(href)) + '](' + formatDestination(href) + ')'
    }

    if (name === 'p' || name === 'summary') {
      return '\n\n' + content.trim() + '\n\n'
    }

    if (name === 'blockquote') {
      return (
        '\n\n' +
        content
          .trim()
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n') +
        '\n\n'
      )
    }

    if (name === 'strong' || name === 'b') {
      return '**' + content + '**'
    }

    if (name === 'em' || name === 'i') {
      return '*' + content + '*'
    }

    if (name === 'del') {
      return '~~' + content + '~~'
    }

    return content
  }

  const readme = { path, sourceUrl: blob + file.pathname, markdown: render(root).trim() }

  return { readme, links: [...links], images: [...images] }
}
