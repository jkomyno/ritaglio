import { YouTubeError } from './error'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import type { Session } from '../internal/request'

const PLAYER_URL = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false'
const PLAYER_MAX_BYTES = 4 * 1024 * 1024
const TRANSCRIPT_MAX_BYTES = 16 * 1024 * 1024

/**
 * InnerTube clients, the identities YouTube's own apps send. The Android app's caption URLs work without the
 * proof-of-origin token the website's need. The website's answer carries the publish date, which the app's lacks.
 */
const CLIENTS = {
  android: { clientName: 'ANDROID', clientVersion: '20.10.38' },
  web: { clientName: 'WEB', clientVersion: '2.20251120.01.00' },
} as const

export type PlayerClient = keyof typeof CLIENTS

/** Asks InnerTube's player endpoint about one video, as the given client. */
export async function readPlayer(session: Session, id: string, client: PlayerClient): Promise<Record<string, unknown>> {
  const { text } = await session.read(PLAYER_URL, {
    accept: 'application/json',
    contentTypes: ['application/json'],
    maxBytes: PLAYER_MAX_BYTES,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: CLIENTS[client] }, videoId: id }),
  })
  const player = asRecord(parseJson(text))

  if (!player) {
    throw new YouTubeError('invalidDocument', 'Invalid YouTube player response.')
  }

  return player
}

export interface CaptionTrack {
  readonly url: string
  /** BCP 47, as YouTube labels the track. */
  readonly language: string
  /** YouTube's speech recognition wrote it. */
  readonly generated: boolean
}

/**
 * The caption track in the language the video is spoken in. That language comes from the audio track YouTube marks
 * as original, else from the automatic captions, which YouTube makes only in the spoken language. Without either, the
 * default caption track stands in, which can be a translation.
 */
export function originalTrack(player: Record<string, unknown>): CaptionTrack | undefined {
  const list = asRecord(asRecord(player.captions)?.playerCaptionsTracklistRenderer)
  const entries = Array.isArray(list?.captionTracks) ? list.captionTracks : []
  const tracks = entries.map(captionTrack)
  const valid = tracks.filter((track) => track !== undefined)
  const spoken = originalAudioLanguage(player) ?? valid.find((track) => track.generated)?.language

  if (spoken) {
    const base = primary(spoken)
    const ranked = [
      (track: CaptionTrack) => !track.generated && track.language === spoken,
      (track: CaptionTrack) => !track.generated && primary(track.language) === base,
      (track: CaptionTrack) => track.generated && track.language === spoken,
      (track: CaptionTrack) => track.generated && primary(track.language) === base,
    ]

    for (const matches of ranked) {
      const track = valid.find(matches)

      if (track) {
        return track
      }
    }
  }

  const audioTracks = Array.isArray(list?.audioTracks) ? list.audioTracks : []
  const audio = asRecord(
    audioTracks[typeof list?.defaultAudioTrackIndex === 'number' ? list.defaultAudioTrackIndex : 0],
  )
  const fallback = audio?.defaultCaptionTrackIndex

  return (typeof fallback === 'number' ? tracks[fallback] : undefined) ?? valid[0]
}

function captionTrack(value: unknown): CaptionTrack | undefined {
  const track = asRecord(value)
  const baseUrl = track?.baseUrl

  if (typeof baseUrl !== 'string' || typeof track?.languageCode !== 'string' || !URL.canParse(baseUrl)) {
    return undefined
  }

  const url = new URL(baseUrl)

  // Only YouTube's own caption endpoint, so a response cannot point the next request elsewhere.
  if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/api/timedtext') {
    return undefined
  }

  url.searchParams.set('fmt', 'json3')
  return { url: url.href, language: track.languageCode, generated: track.kind === 'asr' }
}

function primary(language: string): string {
  return language.split('-')[0]?.toLowerCase() ?? language
}

/** The language of the audio track tagged `acont=original`, on a video with dubbed tracks. */
function originalAudioLanguage(player: Record<string, unknown>): string | undefined {
  const formats = asRecord(player.streamingData)?.adaptiveFormats

  for (const format of Array.isArray(formats) ? formats : []) {
    const { audioTrack, xtags } = asRecord(format) ?? {}
    const tags = typeof xtags === 'string' && asRecord(audioTrack) ? decodeTags(xtags) : undefined

    if (tags?.get('acont') === 'original') {
      return tags.get('lang')
    }
  }

  return undefined
}

/**
 * Reads a format's `xtags`: URL-safe base64 of a protobuf message whose repeated field 1 holds key (field 1) and
 * value (field 2) strings. Anything else yields no tags.
 */
function decodeTags(encoded: string): Map<string, string> {
  const tags = new Map<string, string>()

  let bytes: Uint8Array

  try {
    bytes = Uint8Array.from(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0))
  } catch {
    return tags
  }

  for (const entry of fields(bytes, 1)) {
    const [key] = fields(entry, 1)
    const [value] = fields(entry, 2)

    if (key && value) {
      tags.set(new TextDecoder().decode(key), new TextDecoder().decode(value))
    }
  }

  return tags
}

/** The length-delimited values of field `number` in a protobuf message. Stops at anything it cannot skip. */
function fields(bytes: Uint8Array, number: number): Uint8Array[] {
  const values: Uint8Array[] = []

  let offset = 0

  const varint = (): number | undefined => {
    let value = 0

    for (let shift = 0; shift < 35 && offset < bytes.length; shift += 7) {
      const byte = bytes[offset++] ?? 0

      value += (byte & 0x7f) * 2 ** shift

      if (byte < 0x80) {
        return value
      }
    }

    return undefined
  }

  while (offset < bytes.length) {
    const key = varint()

    if (key === undefined) {
      break
    }

    if ((key & 7) === 0 && varint() !== undefined) {
      continue
    }

    const length = (key & 7) === 2 ? varint() : undefined

    if (length === undefined || offset + length > bytes.length) {
      break
    }

    if (key >>> 3 === number) {
      values.push(bytes.subarray(offset, offset + length))
    }

    offset += length
  }

  return values
}

export interface TranscriptSegment {
  /** Milliseconds from the start of the video. */
  startMs: number
  durationMs: number
  text: string
}

/** Zero-width characters that styled caption tracks put around their text. */
const INVISIBLE = /[\u200b-\u200d\u2060\ufeff]/g

/** Reads a caption track in YouTube's `json3` format: one event per cue, its text split across `segs`. */
export async function readTranscript(session: Session, track: CaptionTrack): Promise<TranscriptSegment[]> {
  const { text } = await session.read(track.url, { accept: 'application/json', maxBytes: TRANSCRIPT_MAX_BYTES })
  const events = asRecord(parseJson(text))?.events

  if (!Array.isArray(events)) {
    throw new YouTubeError('invalidDocument', 'Invalid YouTube caption track.')
  }

  const segments: TranscriptSegment[] = []

  for (const value of events) {
    const event = asRecord(value)
    const segs = Array.isArray(event?.segs) ? event.segs : []
    const words = segs
      .map((seg) => asRecord(seg)?.utf8)
      .filter((word) => typeof word === 'string')
      .join('')
      .replace(INVISIBLE, '')
      .replace(/\s+/g, ' ')
      .trim()
    const previous = segments.at(-1)

    // Styled tracks draw each cue twice, as text and as its outline, at the same moment.
    if (
      words &&
      typeof event?.tStartMs === 'number' &&
      !(previous?.startMs === event.tStartMs && previous.text === words)
    ) {
      segments.push({
        startMs: event.tStartMs,
        durationMs: typeof event.dDurationMs === 'number' ? event.dDurationMs : 0,
        text: words,
      })
    }
  }

  return segments
}
