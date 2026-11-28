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
