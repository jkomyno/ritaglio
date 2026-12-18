export interface TranscriptParagraph {
  startMs: number
  text: string
}

const PARAGRAPH_MS = 20_000
// Automatic captions have no punctuation, so a paragraph also needs a hard limit.
const MAX_PARAGRAPH_MS = 60_000
const SENTENCE_END = /[.!?…。！？]$/

/** Groups cues into paragraphs: a paragraph closes at the first sentence end after 20 s, and always after 60 s. */
export function transcriptParagraphs(segments: readonly { startMs: number; text: string }[]): TranscriptParagraph[] {
  const paragraphs: TranscriptParagraph[] = []

  let open: { startMs: number; cues: string[] } | undefined

  for (const segment of segments) {
    open ??= { startMs: segment.startMs, cues: [] }
    open.cues.push(segment.text)

    const elapsed = segment.startMs - open.startMs

    if (elapsed >= MAX_PARAGRAPH_MS || (elapsed >= PARAGRAPH_MS && SENTENCE_END.test(segment.text))) {
      paragraphs.push({ startMs: open.startMs, text: open.cues.join(' ') })
      open = undefined
    }
  }

  if (open) {
    paragraphs.push({ startMs: open.startMs, text: open.cues.join(' ') })
  }

  return paragraphs
}

/** `m:ss`, or `h:mm:ss` from one hour. */
export function formatTimestamp(ms: number): string {
  const total = Math.floor(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = String(total % 60).padStart(2, '0')

  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds : minutes + ':' + seconds
}
