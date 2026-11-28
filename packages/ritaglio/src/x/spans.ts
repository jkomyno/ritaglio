import type { XInlineMark, XInlineSpan } from './types'

export interface TextSegment {
  text: string
  start: number
  end: number
  marks: Set<XInlineMark>
  url: string | undefined
}

/**
 * Partitions `text` into ordered, non-overlapping segments at every span
 * boundary (clamped to `text`'s length), and resolves the marks/url active
 * over each segment. Spans with zero effective length after clamping are
 * ignored. Empty `text` or no spans yields a single unmarked segment
 * spanning the whole (possibly empty) string.
 */
export function partitionSpannedText(text: string, spans: XInlineSpan[] | undefined): TextSegment[] {
  const valid = (spans ?? [])
    .map((span) => ({
      ...span,
      offset: Math.max(0, Math.min(text.length, span.offset)),
      length: Math.max(0, Math.min(text.length - span.offset, span.length)),
    }))
    .filter((span) => span.length > 0)
  const points = new Set<number>([0, text.length])

  for (const span of valid) {
    points.add(span.offset)
    points.add(span.offset + span.length)
  }

  const sorted = [...points].toSorted((a, b) => a - b)
  const segments: TextSegment[] = []

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const start = sorted[i]
    const end = sorted[i + 1]

    if (start === undefined || end === undefined) {
      continue
    }

    if (start >= end) {
      continue
    }

    const active = valid.filter((span) => span.offset <= start && span.offset + span.length >= end)
    const marks = new Set<XInlineMark>(active.flatMap((span) => span.marks ?? []))
    const url = active.find((span) => span.url)?.url

    segments.push({ text: text.slice(start, end), start, end, marks, url })
  }

  return segments
}
