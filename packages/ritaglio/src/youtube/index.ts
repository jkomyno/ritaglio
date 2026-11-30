import { escapeLineLeadingBlockMarker, escapeMarkdown, formatDestination } from '../internal/markdown'
import { asRecord } from '../internal/record'
import { runExtraction, type Session } from '../internal/request'
import { webUrl } from '../internal/url'
import { YouTubeError } from './error'
import { originalTrack, readPlayer, readTranscript, type TranscriptSegment } from './player'
import { matchYouTubeUrl, watchUrl } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'

export { YouTubeError, YOUTUBE_ERROR_CODES, type YouTubeErrorCode } from './error'
export type { TranscriptSegment as YouTubeTranscriptSegment } from './player'

/** Settings for `ritaglio/youtube`. `ExtractOptions` accepts them under `youtube`. */
export interface YouTubeSettings {
  /**
   * Default `true`: each transcript paragraph in `markdown` starts with a link to its moment in the video. `false`
   * writes the transcript as plain paragraphs. `transcript.segments` keeps the timings either way.
   */
  readonly timestamps?: boolean | undefined
  /**
   * Default `true`: a second player request reads the publish date. `false` skips it, so an extraction makes two
   * requests instead of three, and `publishedAt` is absent.
   */
  readonly publishedAt?: boolean | undefined
}

export interface ExtractYouTubeOptions extends CommonOptions, YouTubeSettings {}

export interface YouTubeTranscript {
  /** The caption track's BCP 47 language, such as `en` or `pt-BR`. */
  language: string
  /** `true` for YouTube's automatic speech recognition, `false` for captions the uploader provided. */
  generated: boolean
  /** The cues in order, with their timing. */
  segments: TranscriptSegment[]
  /** The cues' text joined by spaces. */
  text: string
}

export interface YouTubeExtraction extends ExtractionEnvelope<'youtube'> {
  /** The 11-character video id. */
  id: string
  /** The channel's name. */
  author: string
  channelId: string
  /** The description exactly as the uploader wrote it, as plain text. Empty when there is none. */
  description: string
  /** `undefined` for a live stream in progress. */
  durationSeconds?: number
  publishedAt?: string
  thumbnailUrl?: string
  keywords: string[]
  /** The captions in the language the video is spoken in. `undefined` when the video has no captions. */
  transcript?: YouTubeTranscript
}

/** The transcript breaks into a paragraph at the first sentence end after this many milliseconds. */
const PARAGRAPH_MS = 20_000
/** ...and unconditionally after this many, since automatic captions have no punctuation. */
const MAX_PARAGRAPH_MS = 60_000
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"]+/g

function videoDetails(player: Record<string, unknown>, id: string): Record<string, unknown> {
  const details = asRecord(player.videoDetails)

  if (!details) {
    const status = asRecord(player.playabilityStatus)
    const reason = typeof status?.reason === 'string' ? ': ' + status.reason : '.'

    if (typeof status?.status !== 'string') {
      throw new YouTubeError('invalidDocument', 'Invalid YouTube player response.')
    }

    // LOGIN_REQUIRED covers private and age-restricted videos and YouTube's bot check.
    throw status.status === 'LOGIN_REQUIRED'
      ? new YouTubeError('accessDenied', 'YouTube requires a signed-in viewer' + reason)
      : new YouTubeError('unavailable', 'YouTube cannot play this video' + reason)
  }

  if (
    details.videoId !== id ||
    typeof details.title !== 'string' ||
    !details.title.trim() ||
    typeof details.author !== 'string' ||
    typeof details.channelId !== 'string'
  ) {
    throw new YouTubeError('invalidDocument', 'Invalid YouTube video details.')
  }

  return details
}

/** The publish date from the website client's answer, which the Android client's lacks. Best effort. */
async function publishDate(session: Session, id: string): Promise<string | undefined> {
  try {
    const player = await readPlayer(session, id, 'web')
    const date = asRecord(asRecord(player.microformat)?.playerMicroformatRenderer)?.publishDate
    const time = typeof date === 'string' ? Date.parse(date) : Number.NaN

    return Number.isFinite(time) ? new Date(time).toISOString() : undefined
  } catch {
    return undefined
  }
}

function largestThumbnail(details: Record<string, unknown>): string | undefined {
  const thumbnails = asRecord(details.thumbnail)?.thumbnails

  let best: { url: string; width: number } | undefined

  for (const value of Array.isArray(thumbnails) ? thumbnails : []) {
    const thumbnail = asRecord(value)
    const url = webUrl(thumbnail?.url)
    const width = typeof thumbnail?.width === 'number' ? thumbnail.width : 0

    if (url && (!best || width > best.width)) {
      best = { url, width }
    }
  }

  return best?.url
}

/** Plain text as Markdown: escaped, with its line breaks kept and its http(s) URLs as links. */
function plainText(text: string, links: Set<string>): string {
  return text
    .split(/\n[ \t]*\n\s*/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => escapeLineLeadingBlockMarker(linkify(line.trim(), links)))
        .filter(Boolean)
        .join('\\\n'),
    )
    .filter(Boolean)
    .join('\n\n')
}

function linkify(line: string, links: Set<string>): string {
  let output = ''
  let last = 0

  for (const match of line.matchAll(URL_IN_TEXT)) {
    // Sentence punctuation after a URL, and a closing parenthesis it did not open, belong to the text.
    const raw = match[0]
      .replace(/[.,;:!?'"]+$/, '')
      .replace(/\)+$/, (closing) => (match[0].includes('(') ? closing : ''))
    const href = webUrl(raw)

    output += escapeMarkdown(line.slice(last, match.index))
    last = match.index + raw.length

    if (href) {
      links.add(href)
      output += '[' + escapeMarkdown(raw) + '](' + formatDestination(href) + ')'
    } else {
      output += escapeMarkdown(raw)
    }
  }

  return output + escapeMarkdown(line.slice(last))
}

function timestamp(ms: number): string {
  const total = Math.floor(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = String(total % 60).padStart(2, '0')

  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds : minutes + ':' + seconds
}

/** Paragraphs of cues, each led by a link to its moment in the video unless `timestamps` is off. */
function renderTranscript(id: string, segments: TranscriptSegment[], timestamps: boolean): string {
  const paragraphs: string[] = []

  let start: number | undefined
  let words: string[] = []

  const close = () => {
    if (start !== undefined) {
      const text = escapeMarkdown(words.join(' '))
      const link = '[' + timestamp(start) + '](' + formatDestination(watchUrl(id, Math.floor(start / 1000))) + ')'

      paragraphs.push(timestamps ? link + ' ' + text : text)
    }

    start = undefined
    words = []
  }

  for (const segment of segments) {
    start ??= segment.startMs
    words.push(segment.text)

    const elapsed = segment.startMs - start

    if (elapsed >= MAX_PARAGRAPH_MS || (elapsed >= PARAGRAPH_MS && /[.!?…。！？]$/.test(segment.text))) {
      close()
    }
  }

  close()
  return paragraphs.join('\n\n')
}

/**
 * Extracts a public YouTube video's title, description, and transcript in the language it is spoken in. It reads
 * YouTube's InnerTube player endpoint, as YouTube's own apps do, and needs no API key.
 *
 * @throws {YouTubeError} With a code from `YOUTUBE_ERROR_CODES`: `invalidUrl` before any request, `unavailable`
 * for a missing or removed video, `accessDenied` for a private or age-restricted one, or a shared transport code.
 */
export async function extractYouTube(url: string, options: ExtractYouTubeOptions = {}): Promise<YouTubeExtraction> {
  const id = matchYouTubeUrl(url)?.id

  if (!id) {
    throw new YouTubeError('invalidUrl', 'Expected a YouTube video URL.')
  }

  return runExtraction({ name: 'YouTube', error: YouTubeError }, options, async (session) => {
    const player = await readPlayer(session, id, 'android')
    const details = videoDetails(player, id)
    const track = originalTrack(player)
    const [segments, publishedAt] = await Promise.all([
      track ? readTranscript(session, track) : undefined,
      options.publishedAt === false ? undefined : publishDate(session, id),
    ])
    const title = String(details.title)
    const description = typeof details.shortDescription === 'string' ? details.shortDescription : ''
    const links = new Set<string>()
    const canonicalUrl = watchUrl(id)
    const transcript =
      track && segments?.length
        ? {
            language: track.language,
            generated: track.generated,
            segments,
            text: segments.map((segment) => segment.text).join(' '),
          }
        : undefined
    const sections = ['# ' + escapeMarkdown(title), plainText(description, links)]

    if (transcript) {
      sections.push('## Transcript', renderTranscript(id, segments ?? [], options.timestamps !== false))
    }

    const duration = Number(details.lengthSeconds)

    return {
      source: 'youtube',
      schemaVersion: 1,
      canonicalUrl,
      citationUrl: canonicalUrl,
      title,
      markdown: sections.filter(Boolean).join('\n\n') + '\n',
      links: [...links],
      images: [],
      id,
      author: String(details.author),
      channelId: String(details.channelId),
      description,
      durationSeconds: duration > 0 ? duration : undefined,
      publishedAt,
      thumbnailUrl: largestThumbnail(details),
      keywords: Array.isArray(details.keywords)
        ? details.keywords.filter((keyword) => typeof keyword === 'string')
        : [],
      transcript,
    }
  })
}
