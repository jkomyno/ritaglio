import { escapeMarkdown, formatDestination, longestBacktickRun, wrapInlineCode } from '../internal/markdown'
import { partitionSpannedText } from './spans'
import type { XContentBlock, XContentDocument, XContentMedia, XInlineSpan } from './types'

export function serializeXContent(document: XContentDocument): string {
  const sections: string[] = []

  if (document.kind === 'article' && document.title) {
    sections.push(`# ${escapeMarkdown(document.title)}`)
    sections.push(formatByline(document.author.name, document.author.handle))
  }

  const renderedBlocks = renderBlocks(document.blocks)

  if (renderedBlocks) {
    sections.push(renderedBlocks)
  }

  if (document.kind !== 'article') {
    sections.push(...document.media.map(renderMedia))
  }

  if (document.quote) {
    const attribution = formatByline(document.quote.author.name, document.quote.author.handle)
    const parts = [renderInline(document.quote.text, document.quote.spans), ...document.quote.media.map(renderMedia)]
    const lines = parts
      .filter(Boolean)
      .join('\n\n')
      .split('\n')
      .map((line) => '> ' + line)

    lines.push(`>`, `> ${attribution}`)

    if (document.quote.url) {
      lines.push(`> [View quoted post](${formatDestination(document.quote.url)})`)
    }

    sections.push(lines.join('\n'))
  }

  sections.push(`[View on X](${formatDestination(document.canonicalUrl)})`)
  return `${sections.join('\n\n').trim()}\n`
}

function renderMedia(media: XContentMedia): string {
  const alt = escapeMarkdown(media.altText || (media.type === 'image' ? 'Image' : 'Video poster'))

  if (media.type === 'image') {
    return `![${alt}](${formatDestination(media.url)})`
  }

  const videoParts = media.posterUrl ? [`![${alt}](${formatDestination(media.posterUrl)})`] : []

  videoParts.push(`[Video](${formatDestination(media.url)})`)
  return videoParts.join('\n\n')
}

function renderBlocks(blocks: XContentBlock[]): string {
  const rendered: Array<{ content: string; list: boolean }> = []

  for (const block of blocks) {
    const content = renderBlock(block)

    if (!content) {
      continue
    }

    rendered.push({ content, list: isListBlock(block) })
  }

  return rendered.reduce((output, current, index) => {
    if (index === 0) {
      return current.content
    }

    const previous = rendered[index - 1]

    return `${output}${previous?.list && current.list ? '\n' : '\n\n'}${current.content}`
  }, '')
}

function renderBlock(block: XContentBlock): string {
  if (block.type === 'media' && block.media) {
    return renderMedia(block.media)
  }

  const content = renderInline(block.text, block.spans ?? [])

  if (!content && block.type !== 'code') {
    return ''
  }

  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(block.level ?? 2)} ${content}`
    case 'ordered-list-item':
      return renderListItem('1. ', block.depth ?? 0, content)
    case 'unordered-list-item':
      return renderListItem('- ', block.depth ?? 0, content)
    case 'blockquote':
      return content
        .split('\n')
        .map((line) => `> ${escapeLineLeadingBlockMarker(line)}`)
        .join('\n')
    case 'code': {
      const fence = '`'.repeat(Math.max(3, longestBacktickRun(block.text) + 1))

      return `${fence}${block.language ?? ''}\n${block.text}\n${fence}`
    }
    case 'media':
    case 'paragraph':
      return content.split('\n').map(escapeLineLeadingBlockMarker).join('\n')
    default:
      return block.type satisfies never
  }
}

// Matches a line-leading ATX heading or unordered-list bullet so plain text
// that merely starts with "# " or "- " (common in real post text) doesn't
// get reinterpreted as a different block type by downstream Markdown
// renderers. `*`, `+`, and `_` markers are already covered by
// escapeMarkdown's global character escape.
const HEADING_OR_BULLET_RE = /^( {0,3})(#{1,6}|-)(?=[ \t]|$)/
// Ordered-list marker: escape the "." or ")" delimiter, not the leading
// digits -- CommonMark backslash-escapes only apply to ASCII punctuation.
const ORDERED_LIST_RE = /^( {0,3})(\d{1,9})([.)])(?=[ \t]|$)/

function escapeLineLeadingBlockMarker(line: string): string {
  const headingOrBullet = HEADING_OR_BULLET_RE.exec(line)

  if (headingOrBullet) {
    const indent = headingOrBullet[1] ?? ''

    return `${indent}\\${line.slice(indent.length)}`
  }

  const ordered = ORDERED_LIST_RE.exec(line)

  if (ordered) {
    const indent = ordered[1] ?? ''
    const digits = ordered[2] ?? ''
    const delimiter = ordered[3] ?? ''
    const rest = line.slice(indent.length + digits.length + delimiter.length)

    return `${indent}${digits}\\${delimiter}${rest}`
  }

  return line
}

function isListBlock(block: XContentBlock): boolean {
  return block.type === 'ordered-list-item' || block.type === 'unordered-list-item'
}

function renderListItem(marker: string, depth: number, content: string): string {
  const indent = '    '.repeat(Math.max(0, depth))
  const continuation = `${indent}${' '.repeat(marker.length)}`

  return `${indent}${marker}${content.replaceAll('\n', `\n${continuation}`)}`
}

function renderInline(text: string, spans: XInlineSpan[]): string {
  let output = ''
  let wrappers: string[] = []

  const italic = italicWrapper(text, spans)

  for (const segment of partitionSpannedText(text, spans)) {
    const nextWrappers = [
      ...(segment.marks.has('bold') ? ['bold'] : []),
      ...(segment.marks.has('italic') ? [italic] : []),
      ...(segment.url ? [`link:${segment.url}`] : []),
    ]
    const shared = commonPrefixLength(wrappers, nextWrappers)

    for (let wrapper = wrappers.length - 1; wrapper >= shared; wrapper -= 1) {
      const current = wrappers[wrapper]

      if (current !== undefined) {
        output += closeWrapper(current)
      }
    }

    for (let wrapper = shared; wrapper < nextWrappers.length; wrapper += 1) {
      const next = nextWrappers[wrapper]

      if (next !== undefined) {
        output += openWrapper(next)
      }
    }

    output += segment.marks.has('code') ? wrapInlineCode(segment.text) : escapeMarkdown(segment.text)
    wrappers = nextWrappers
  }

  for (let wrapper = wrappers.length - 1; wrapper >= 0; wrapper -= 1) {
    const current = wrappers[wrapper]

    if (current !== undefined) {
      output += closeWrapper(current)
    }
  }

  return output
}

// An underscore within a word is literal. With mixed strong and emphasis ranges,
// adjacent asterisks can also merge into one delimiter run.
function italicWrapper(text: string, spans: XInlineSpan[]): string {
  const insideWord = (offset: number) =>
    /[\p{L}\p{N}\p{M}]$/u.test(text.slice(Math.max(0, offset - 2), offset)) &&
    /^[\p{L}\p{N}\p{M}]/u.test(text.slice(offset, offset + 2))
  const intraword = spans.some(
    (span) => span.marks?.includes('italic') && (insideWord(span.offset) || insideWord(span.offset + span.length)),
  )

  if (!intraword) {
    return '_'
  }

  return spans.some((span) => span.marks?.includes('bold')) ? '<em>' : '*'
}

function commonPrefixLength(left: string[], right: string[]): number {
  let index = 0

  while (index < left.length && left[index] === right[index]) {
    index += 1
  }

  return index
}

function openWrapper(wrapper: string): string {
  if (wrapper === 'bold') {
    return '**'
  }

  if (wrapper === '*' || wrapper === '_' || wrapper === '<em>') {
    return wrapper
  }

  return '['
}

function closeWrapper(wrapper: string): string {
  if (wrapper === 'bold') {
    return '**'
  }

  if (wrapper === '*' || wrapper === '_') {
    return wrapper
  }

  if (wrapper === '<em>') {
    return '</em>'
  }

  return `](${formatDestination(wrapper.slice('link:'.length))})`
}

function formatByline(name: string, handle: string): string {
  const safeName = escapeMarkdown(name)
  const safeHandle = escapeMarkdown(handle)

  return safeName ? `By ${safeName} (@${safeHandle})` : `By @${safeHandle}`
}
