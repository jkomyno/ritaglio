import { DomUtils, parseDocument } from 'htmlparser2'

import type { ReadRequest, Session } from '../internal/request'
import { XError } from './error'
import type { XTranscript, XTranscriptSegment } from './types'

const VIDEO_ORIGIN = 'https://video.twimg.com'
const PLAYLIST: ReadRequest = {
  accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, text/plain',
  contentTypes: ['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'text/plain'],
  maxBytes: 256 * 1024,
}
const WEBVTT: ReadRequest = {
  accept: 'text/vtt, text/plain',
  contentTypes: ['text/vtt', 'text/plain'],
  maxBytes: 1024 * 1024,
}
const MAX_SEGMENTS = 64
const MEDIA_TAG = '#EXT-X-MEDIA:'
const HLS_ATTRIBUTE = /(?:^|,)\s*([A-Z0-9-]+)=(?:"([^"]*)"|([^,"\s]+))/g
const CUE_TIMING = /^((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})[ \t]+-->[ \t]+((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})(?:[ \t]|$)/

function captionUrl(value: string, base?: string): string {
  const url = URL.parse(value, base)

  if (url?.protocol !== 'https:' || url.origin !== VIDEO_ORIGIN || url.username || url.password) {
    throw new XError('invalidDocument', 'X returned a caption URL outside its video CDN.')
  }

  url.hash = ''
  return url.href
}

function playlistLines(body: string): string[] {
  const [header, ...lines] = body.trimStart().split(/\r\n?|\n/)

  if (header.trimEnd() !== '#EXTM3U') {
    throw new XError('invalidDocument', 'X returned an invalid HLS playlist.')
  }

  return lines.map((line) => line.trim()).filter(Boolean)
}

function subtitleTrack(lines: string[]): Map<string, string> | undefined {
  let first: Map<string, string> | undefined

  for (const line of lines) {
    if (!line.startsWith(MEDIA_TAG)) {
      continue
    }

    const attributes = new Map(
      Array.from(line.slice(MEDIA_TAG.length).matchAll(HLS_ATTRIBUTE), ([, key, quoted, bare]) => [
        key,
        quoted ?? bare,
      ]),
    )

    if (attributes.get('TYPE') !== 'SUBTITLES' || attributes.get('FORCED') === 'YES') {
      continue
    }

    if (attributes.get('DEFAULT') === 'YES') {
      return attributes
    }

    first ??= attributes
  }

  return first
}

function milliseconds(timestamp: string): number {
  const seconds = timestamp.split(':').reduce((total, part) => total * 60 + Number(part), 0)

  return Math.round(seconds * 1000)
}

function parseCues(body: string): XTranscriptSegment[] {
  const [header, ...blocks] = body.replaceAll(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)

  if (!/^\uFEFF?WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/.test(header)) {
    throw new XError('invalidDocument', 'X returned an invalid WebVTT segment.')
  }

  if (/^X-TIMESTAMP-MAP=/m.test(header)) {
    throw new XError('invalidDocument', 'X returned captions on a separate timestamp clock.')
  }

  const segments: XTranscriptSegment[] = []

  for (const block of blocks) {
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|\n|$)/.test(block)) {
      continue
    }

    const lines = block.split('\n')
    const timingIndex = lines[0].includes('-->') ? 0 : 1
    const timing = CUE_TIMING.exec(lines[timingIndex] ?? '')

    if (!timing) {
      continue
    }

    const startMs = milliseconds(timing[1])
    const endMs = milliseconds(timing[2])
    const payload = lines
      .slice(timingIndex + 1)
      .join(' ')
      .replaceAll(/<[^<>]*>/g, '')
      .replaceAll('<', '&lt;')
    const text = DomUtils.textContent(parseDocument(payload)).replace(/\s+/g, ' ').trim()

    if (text && Number.isSafeInteger(endMs) && endMs > startMs) {
      segments.push({ startMs, durationMs: endMs - startMs, text })
    }
  }

  return segments
}

export async function readVideoTranscript(session: Session, url: string): Promise<XTranscript | undefined> {
  const manifest = await session.read(captionUrl(url), PLAYLIST)
  const track = subtitleTrack(playlistLines(manifest.text))

  if (!track) {
    return undefined
  }

  const uri = track.get('URI')

  if (!uri) {
    throw new XError('invalidDocument', 'X returned an HLS subtitle track without a URI.')
  }

  const playlist = await session.read(captionUrl(uri, manifest.url), PLAYLIST)
  const lines = playlistLines(playlist.text)
  const segments = lines.filter((line) => !line.startsWith('#'))

  if (segments.length > MAX_SEGMENTS) {
    throw new XError('responseTooLarge', `X returned more than ${MAX_SEGMENTS} caption segments for one video.`)
  }

  if (!lines.includes('#EXT-X-ENDLIST') || segments.length === 0) {
    throw new XError('invalidDocument', 'X returned an incomplete HLS subtitle playlist.')
  }

  const urls = new Set(segments.map((segment) => captionUrl(segment, playlist.url)))
  const cues = new Map<string, XTranscriptSegment>()

  for (const segment of urls) {
    session.signal.throwIfAborted()
    // eslint-disable-next-line no-await-in-loop -- Bound the number of concurrent segment requests.
    const { text } = await session.read(segment, WEBVTT)

    for (const cue of parseCues(text)) {
      cues.set(JSON.stringify([cue.startMs, cue.durationMs, cue.text]), cue)
    }
  }

  if (cues.size === 0) {
    return undefined
  }

  const ordered = [...cues.values()].toSorted((left, right) => left.startMs - right.startMs)
  const language = track.get('LANGUAGE')

  return {
    ...(language ? { language } : {}),
    generated: track.get('CHARACTERISTICS')?.split(',').includes('twitter.auto-generated') ?? false,
    text: ordered.map((cue) => cue.text).join(' '),
    segments: ordered,
  }
}
