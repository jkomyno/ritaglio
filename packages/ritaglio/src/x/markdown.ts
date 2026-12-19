import {
  escapeLineLeadingBlockMarker,
  escapeMarkdown,
  formatDestination,
  longestBacktickRun,
  wrapInlineCode,
} from '../internal/markdown'
import { formatTimestamp, transcriptParagraphs } from '../internal/transcript'
import { partitionSpannedText } from './spans'
import type { XBlock, XInlineSpan, XMedia, XPost, XTranscript } from './types'

export function serializeXContent(document: XPost): string {
  const sections: string[] = []

  if (document.postType === 'article' && document.title) {
    sections.push(`# ${escapeMarkdown(document.title)}`)
    sections.push(formatByline(document.author.name, document.author.handle))
  }

  const renderedBlocks = renderBlocks(document.blocks)

  if (renderedBlocks) {
    sections.push(renderedBlocks)
  }

  if (document.postType !== 'article') {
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

function renderMedia(media: XMedia): string {
  const alt = escapeMarkdown(media.altText || (media.type === 'image' ? 'Image' : 'Video poster'))

  if (media.type === 'image') {
    return `![${alt}](${formatDestination(media.url)})`
  }

  const videoParts = media.posterUrl ? [`![${alt}](${formatDestination(media.posterUrl)})`] : []

  videoParts.push(`[Video](${formatDestination(media.url)})`)

  if (media.transcript) {
    videoParts.push(renderTranscript(media.transcript))
  }

  return videoParts.join('\n\n')
}

/** One blockquote: a label, then each paragraph led by its timestamp. The quote marks where the spoken words end. */
function renderTranscript(transcript: XTranscript): string {
  const label = transcript.generated ? '**Video transcript (auto-generated)**' : '**Video transcript**'
  const paragraphs = transcriptParagraphs(transcript.segments).map(
    ({ startMs, text }) => `**${formatTimestamp(startMs)}** ${escapeMarkdown(text)}`,
  )

  return [label, ...paragraphs].map((line) => `> ${line}`).join('\n>\n')
}

function renderBlocks(blocks: XBlock[]): string {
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

function renderBlock(block: XBlock): string {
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
    case 'orderedListItem':
      return renderListItem('1. ', block.depth ?? 0, escapeLineLeadingBlockMarker(content))
    case 'unorderedListItem':
      return renderListItem('- ', block.depth ?? 0, escapeLineLeadingBlockMarker(content))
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

function isListBlock(block: XBlock): boolean {
  return block.type === 'orderedListItem' || block.type === 'unorderedListItem'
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
