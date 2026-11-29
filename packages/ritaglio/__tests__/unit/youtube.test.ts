import { expect, test } from 'bun:test'
import { classify, extract } from 'ritaglio'
import { extractYouTube } from 'ritaglio/youtube'

const id = 'abcDEF_12-x'
const url = 'https://www.youtube.com/watch?v=' + id
const timedtext = (lang: string, kind?: string) =>
  'https://www.youtube.com/api/timedtext?v=' + id + '&lang=' + lang + (kind ? '&kind=' + kind : '') + '&fmt=srv3'

interface Fixture {
  details?: Record<string, unknown> | undefined
  playability?: Record<string, unknown>
  tracks?: Record<string, unknown>[]
  audioTracks?: Record<string, unknown>[]
  formats?: Record<string, unknown>[]
  web?: () => Response
  captions?: Record<string, unknown[]>
}

const details = {
  videoId: id,
  title: 'Building a *fast* parser',
  author: 'Example Channel',
  channelId: 'UC123',
  lengthSeconds: '754',
  keywords: ['parsing', 'rust'],
  shortDescription:
    'Slides: https://example.org/slides.\nCode at https://example.org/repo_(v2)\n\n# not a heading\n-----',
  thumbnail: {
    thumbnails: [
      { url: 'https://i.ytimg.com/vi/' + id + '/default.jpg', width: 120 },
      { url: 'https://i.ytimg.com/vi/' + id + '/sddefault.jpg', width: 640 },
    ],
  },
}

const cue = (tStartMs: number, text: string) => ({ tStartMs, dDurationMs: 2000, segs: [{ utf8: text }] })

const field = (number: number, bytes: number[]) => [(number << 3) | 2, bytes.length, ...bytes]
const utf8 = (value: string) => [...new TextEncoder().encode(value)]

/** One InnerTube `xtags` value: key and value pairs as protobuf, in URL-safe base64. */
function xtags(tags: Record<string, string>): string {
  const bytes = Object.entries(tags).flatMap(([key, value]) =>
    field(1, [...field(1, utf8(key)), ...field(2, utf8(value))]),
  )

  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

function youtube(fixture: Fixture, requests: { url: string; client?: string }[] = []) {
  return async (input: string, init?: RequestInit) => {
    const request = new URL(input)

    if (request.pathname === '/youtubei/v1/player') {
      const body = typeof init?.body === 'string' ? init.body : ''
      const client = /"clientName":"(\w+)"/.exec(body)?.[1]

      expect(init?.method).toBe('POST')
      expect(body).toContain('"videoId":"' + id + '"')
      requests.push({ url: input, client })

      if (client === 'WEB') {
        return (
          fixture.web?.() ??
          Response.json({ microformat: { playerMicroformatRenderer: { publishDate: '2024-05-01T08:00:00-07:00' } } })
        )
      }

      return Response.json({
        playabilityStatus: fixture.playability ?? { status: 'OK' },
        videoDetails: 'details' in fixture ? fixture.details : details,
        captions: fixture.tracks && {
          playerCaptionsTracklistRenderer: {
            captionTracks: fixture.tracks,
            audioTracks: fixture.audioTracks ?? [{ defaultCaptionTrackIndex: 0 }],
            defaultAudioTrackIndex: 0,
          },
        },
        streamingData: { adaptiveFormats: fixture.formats ?? [] },
      })
    }

    requests.push({ url: input })
    expect(request.searchParams.get('fmt')).toBe('json3')
    return Response.json({ events: fixture.captions?.[request.searchParams.get('lang') ?? ''] ?? [] })
  }
}

test('reads the title, the description and the transcript in the spoken language', async () => {
  const requests: { url: string; client?: string }[] = []
  const video = await extractYouTube('https://youtu.be/' + id + '?t=42', {
    fetch: youtube(
      {
        // The automatic track names the spoken language; the uploader's track in it wins over the machine's.
        tracks: [
          { baseUrl: timedtext('fr'), languageCode: 'fr' },
          { baseUrl: timedtext('de', 'asr'), languageCode: 'de', kind: 'asr' },
          { baseUrl: timedtext('de-DE'), languageCode: 'de-DE' },
        ],
        captions: {
          'de-DE': [
            { tStartMs: 0, dDurationMs: 99_000, wWinId: 1 },
            cue(500, '\u200bHallo [alle]'),
            cue(500, '\u200bHallo [alle]'),
            { tStartMs: 1500, aAppend: 1, segs: [{ utf8: '\n' }] },
            cue(21_000, 'Erster Satz.'),
            cue(25_000, 'Zweiter Teil'),
          ],
        },
      },
      requests,
    ),
  })

  expect(video).toMatchObject({
    source: 'youtube',
    schemaVersion: 1,
    id,
    canonicalUrl: url,
    citationUrl: url,
    title: 'Building a *fast* parser',
    author: 'Example Channel',
    channelId: 'UC123',
    durationSeconds: 754,
    publishedAt: '2024-05-01T15:00:00.000Z',
    thumbnailUrl: 'https://i.ytimg.com/vi/' + id + '/sddefault.jpg',
    keywords: ['parsing', 'rust'],
    description: details.shortDescription,
    links: ['https://example.org/slides', 'https://example.org/repo_(v2)'],
    images: [],
    transcript: {
      language: 'de-DE',
      generated: false,
      segments: [
        { startMs: 500, durationMs: 2000, text: 'Hallo [alle]' },
        { startMs: 21_000, durationMs: 2000, text: 'Erster Satz.' },
        { startMs: 25_000, durationMs: 2000, text: 'Zweiter Teil' },
      ],
      text: 'Hallo [alle] Erster Satz. Zweiter Teil',
    },
  })
  expect(video.markdown).toBe(
    [
      '# Building a \\*fast\\* parser',
      'Slides: [https://example.org/slides](<https://example.org/slides>).\\\n' +
        'Code at [https://example.org/repo\\_(v2)](<https://example.org/repo_(v2)>)',
      '\\# not a heading\\\n\\-----',
      '## Transcript',
      '[0:00](<' + url + '&t=0s>) Hallo \\[alle\\] Erster Satz.',
      '[0:25](<' + url + '&t=25s>) Zweiter Teil',
    ].join('\n\n') + '\n',
  )
  // The transcript and the publish date are read in parallel, after the player.
  expect(requests[0]?.client).toBe('ANDROID')
  expect(requests.map(({ client }) => client ?? 'captions').toSorted()).toEqual(['ANDROID', 'WEB', 'captions'])
})

test('writes the transcript without timestamps when asked, through the router too', async () => {
  const fixture: Fixture = {
    tracks: [{ baseUrl: timedtext('en', 'asr'), languageCode: 'en', kind: 'asr' }],
    captions: { en: [cue(0, 'Hello there.'), cue(25_000, 'Second part.'), cue(30_000, 'More')] },
  }
  const direct = await extractYouTube(url, { timestamps: false, fetch: youtube(fixture) })
  const routed = await extract(url, { youtube: { timestamps: false }, fetch: youtube(fixture) })

  expect(direct.markdown).toEndWith('## Transcript\n\nHello there. Second part.\n\nMore\n')
  expect(routed.markdown).toBe(direct.markdown)
  expect(direct.transcript?.segments.map(({ startMs }) => startMs)).toEqual([0, 25_000, 30_000])
})

test('skips the publish date request when asked', async () => {
  const requests: { url: string; client?: string }[] = []
  const fixture: Fixture = {
    tracks: [{ baseUrl: timedtext('en', 'asr'), languageCode: 'en', kind: 'asr' }],
    captions: { en: [cue(0, 'Hello there.')] },
  }
  const video = await extract(url, { youtube: { publishedAt: false }, fetch: youtube(fixture, requests) })

  expect(video.source === 'youtube' && video.publishedAt).toBeUndefined()
  expect(video.source === 'youtube' && video.transcript?.text).toBe('Hello there.')
  expect(requests.map(({ client }) => client ?? 'captions')).toEqual(['ANDROID', 'captions'])
})

test('takes the spoken language from the original audio track of a dubbed video', async () => {
  const video = await extractYouTube(url, {
    fetch: youtube({
      formats: [
        { audioTrack: { id: 'es.3' }, xtags: xtags({ acont: 'dubbed', lang: 'es' }) },
        { audioTrack: { id: 'en-US.4' }, xtags: xtags({ acont: 'original', lang: 'en-US' }) },
      ],
      tracks: [
        { baseUrl: timedtext('es'), languageCode: 'es' },
        { baseUrl: timedtext('en', 'asr'), languageCode: 'en', kind: 'asr' },
        { baseUrl: timedtext('en'), languageCode: 'en' },
      ],
      captions: { en: [cue(0, 'Hello')] },
    }),
  })

  expect(video.transcript).toMatchObject({ language: 'en', generated: false, text: 'Hello' })
})

test('falls back to the automatic track, then to the default caption track', async () => {
  const generated = await extractYouTube(url, {
    fetch: youtube({
      tracks: [
        { baseUrl: timedtext('en'), languageCode: 'en' },
        { baseUrl: timedtext('it', 'asr'), languageCode: 'it', kind: 'asr' },
      ],
      captions: { it: [cue(0, 'ciao')] },
    }),
  })

  expect(generated.transcript).toMatchObject({ language: 'it', generated: true })

  const fallback = await extractYouTube(url, {
    fetch: youtube({
      tracks: [
        { baseUrl: timedtext('en'), languageCode: 'en' },
        { baseUrl: timedtext('es'), languageCode: 'es' },
      ],
      audioTracks: [{ defaultCaptionTrackIndex: 1 }],
      captions: { es: [cue(0, 'hola')] },
    }),
  })

  expect(fallback.transcript).toMatchObject({ language: 'es', generated: false })
})

test('returns a video without captions, and without a publish date when the website client fails', async () => {
  const requests: { url: string; client?: string }[] = []
  const video = await extractYouTube('https://www.youtube.com/shorts/' + id, {
    fetch: youtube(
      {
        details: { ...details, shortDescription: '', lengthSeconds: '0', keywords: undefined },
        web: () => new Response(null, { status: 500 }),
      },
      requests,
    ),
  })

  expect(video.transcript).toBeUndefined()
  expect(video.publishedAt).toBeUndefined()
  expect(video.durationSeconds).toBeUndefined()
  expect(video.keywords).toEqual([])
  expect(video.markdown).toBe('# Building a \\*fast\\* parser\n')
  expect(requests.map(({ client }) => client)).toEqual(['ANDROID', 'WEB'])
})

test('requests captions only from YouTube itself', async () => {
  const requests: { url: string; client?: string }[] = []
  const video = await extractYouTube(url, {
    fetch: youtube(
      {
        tracks: [
          { baseUrl: 'https://evil.example/api/timedtext?lang=en', languageCode: 'en', kind: 'asr' },
          { baseUrl: 'https://www.youtube.com/redirect?lang=en', languageCode: 'en' },
        ],
      },
      requests,
    ),
  })

  expect(video.transcript).toBeUndefined()
  expect(requests.every(({ url: requested }) => requested.startsWith('https://www.youtube.com/youtubei/'))).toBe(true)
})

test.each([
  [{ status: 'ERROR', reason: 'This video is unavailable' }, undefined, 'unavailable'],
  [{ status: 'UNPLAYABLE' }, undefined, 'unavailable'],
  [{ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' }, undefined, 'accessDenied'],
  [undefined, undefined, 'invalidDocument'],
  [{ status: 'OK' }, { ...details, videoId: 'other_video' }, 'invalidDocument'],
  [{ status: 'OK' }, { ...details, title: ' ' }, 'invalidDocument'],
])('reports playability %p as %s', async (playability, video, code) => {
  const result = extractYouTube(url, {
    fetch: async () => Response.json({ playabilityStatus: playability, videoDetails: video }),
  })

  expect(await result.catch((error: unknown) => error)).toMatchObject({ code, moduleName: 'ritaglio/youtube' })
})

test.each([
  ['https://www.youtube.com/watch?v=' + id + '&list=PL1&t=10s'],
  ['https://m.youtube.com/watch?v=' + id],
  ['https://music.youtube.com/watch?v=' + id],
  ['https://youtube.com/shorts/' + id + '/'],
  ['https://www.youtube.com/live/' + id],
  ['https://www.youtube.com/embed/' + id],
  ['https://www.youtube-nocookie.com/embed/' + id],
  ['https://youtu.be/' + id],
])('classifies %s as the video', (input) => {
  expect(classify(input)).toEqual({ source: 'youtube', key: 'youtube:' + id, id })
})

test.each([
  'http://www.youtube.com/watch?v=' + id,
  'https://www.youtube.com/watch?v=short',
  'https://www.youtube.com/watch',
  'https://www.youtube.com/@channel',
  'https://www.youtube.com/playlist?list=PL1',
  'https://www.youtube-nocookie.com/shorts/' + id,
  'https://youtube.com.evil.example/watch?v=' + id,
  'https://youtu.be/' + id + '/extra',
])('rejects %s before fetching', async (input) => {
  const result = await extractYouTube(input, {
    fetch: () => {
      throw new Error('Unexpected fetch')
    },
  }).catch((error: unknown) => error)

  expect(result).toMatchObject({ code: 'invalidUrl' })
})
