export function formatDestination(value: string): string {
  return `<${value.replaceAll('\\', '%5C').replaceAll('>', '%3E')}>`
}

export function wrapInlineCode(value: string): string {
  const fence = '`'.repeat(Math.max(1, longestBacktickRun(value) + 1))
  const padding = value.startsWith('`') || value.endsWith('`') ? ' ' : ''

  return `${fence}${padding}${value}${padding}${fence}`
}

export function longestBacktickRun(value: string): number {
  let longest = 0

  for (const match of value.matchAll(/`+/g)) {
    longest = Math.max(longest, match[0].length)
  }

  return longest
}

export function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_[\]<>])/g, '\\$1')
}

// A line-leading ATX heading or `-` or `+` bullet, so plain text that starts with "# " or "- " stays a paragraph.
// `*` and `_` markers are already covered by escapeMarkdown's global character escape.
const HEADING_OR_BULLET_RE = /^( {0,3})(#{1,6}|[-+])(?=[ \t]|$)/
// A line of only `=` or `-`, which would turn the line above into a setext heading or draw a thematic break.
const UNDERLINE_RE = /^( {0,3})[-=][-= \t]*$/
// Ordered-list marker: escape the "." or ")" delimiter, not the leading digits -- CommonMark backslash-escapes only
// apply to ASCII punctuation.
const ORDERED_LIST_RE = /^( {0,3})(\d{1,9})([.)])(?=[ \t]|$)/

/** Escapes the marker that would make one line of plain text start a heading, a list item, or a thematic break. */
export function escapeLineLeadingBlockMarker(line: string): string {
  const marker = HEADING_OR_BULLET_RE.exec(line) ?? UNDERLINE_RE.exec(line)

  if (marker) {
    const indent = marker[1] ?? ''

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
