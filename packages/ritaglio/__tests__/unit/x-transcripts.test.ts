import { expect, test } from 'bun:test'
import { extract, type Fetch } from 'ritaglio'
import { extractX } from 'ritaglio/x'

const url = 'https://x.com/writer/status/123?s=20'
const cdn = 'https://video.twimg.com'
const video = `${cdn}/video.mp4`
const master = `${cdn}/clip/master.m3u8`
const tweet = 'The demo is ready.'
const attachment = { type: 'video', url: video, formats: [null, { container: 'm3u8', url: master }] }

function fixture(
  routes: ReadonlyMap<string, () => Response>,
  post: Record<string, unknown> = { text: tweet, media: { all: [attachment] } },
) {
  const requests: string[] = []
  const fetch: Fetch = async (target) => {
    requests.push(target)

    if (target === 'https://api.fxtwitter.com/2/status/123') {
      return Response.json({
        code: 200,
        status: { id: '123', author: { screen_name: 'writer' }, ...post },
      })
    }

    return routes.get(target)?.() ?? new Response(null, { status: 404 })
  }

  return { fetch, requests }
}

function playlistDocument(text: string) {
  return new Response('#EXTM3U\n' + text, { headers: { 'Content-Type': 'application/x-mpegURL' } })
}

function captionsDocument(text: string) {
  return new Response('WEBVTT\r\n\r\n' + text, { headers: { 'Content-Type': 'text/vtt' } })
}

const track = '#EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="en",DEFAULT=YES,URI="captions/track.m3u8"'
const trackUrl = `${cdn}/clip/captions/track.m3u8`
// The second cue comes 65 seconds after the first, past the 60-second limit of a paragraph.
const paused = new Map([
  [master, () => playlistDocument(track)],
  [trackUrl, () => playlistDocument('#EXTINF:70,\none.vtt\n#EXT-X-ENDLIST')],
  [
    `${cdn}/clip/captions/one.vtt`,
    () =>
      captionsDocument(
        '00:00.000 --> 00:02.000\nBefore the pause\n\n' +
          '01:05.000 --> 01:07.000\nafter it,\n\n' +
          '01:07.000 --> 01:09.000\nand *onward*',
      ),
  ],
])

test('reads timed captions by default, through the public router', async () => {
  const segment = '00:00.060 --> 00:01.500 align:start\r\n<X-word-ms ms=100,130>Start &amp; run</X-word-ms>'
  const { fetch, requests } = fixture(
    new Map([
      [master, () => new Response(null, { status: 302, headers: { Location: '/new/master.m3u8' } })],
      [
        `${cdn}/new/master.m3u8`,
        () =>
          playlistDocument(
            '#EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="en",DEFAULT=NO,URI="track.m3u8",' +
              'CHARACTERISTICS="twitter.show-text-when-muted,twitter.auto-generated"\n' +
              '#EXT-X-MEDIA:TYPE=AUDIO,URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvideo.m3u8',
          ),
      ],
      [
        `${cdn}/new/track.m3u8`,
        () => playlistDocument('#EXTINF:2,\n/subtitles/one.vtt\n#EXTINF:2,\n/subtitles/two.vtt\n#EXT-X-ENDLIST'),
      ],
      [`${cdn}/subtitles/one.vtt`, () => captionsDocument(`cue-1\r\n${segment}`)],
      [
        `${cdn}/subtitles/two.vtt`,
        () => captionsDocument(`${segment}\r\n\r\n00:01.200 --> 00:03.250\r\n&lt;demo&gt;\r\n[done]`),
      ],
    ]),
  )
  const result = await extract(url, { fetch, x: { mode: 'post' } })

  expect(result).toMatchObject({
    source: 'x',
    citationUrl: 'https://x.com/writer/status/123',
    posts: [
      {
        media: [
          {
            url: video,
            transcript: {
              language: 'en',
              generated: true,
              text: 'Start & run <demo> [done]',
              segments: [
                { startMs: 60, durationMs: 1440, text: 'Start & run' },
                { startMs: 1200, durationMs: 2050, text: '<demo> [done]' },
              ],
            },
          },
        ],
        warnings: [],
      },
    ],
  })
  expect(result.markdown).toBe(
    [
      tweet,
      `[Video](<${video}>)`,
      '> **Video transcript (auto-generated)**\n>\n> **0:00** Start & run \\<demo\\> \\[done\\]',
      '[View on X](<https://x.com/writer/status/123>)',
    ].join('\n\n') + '\n',
  )
  expect(requests).toEqual([
    'https://api.fxtwitter.com/2/status/123',
    master,
    `${cdn}/new/master.m3u8`,
    `${cdn}/new/track.m3u8`,
    `${cdn}/subtitles/one.vtt`,
    `${cdn}/subtitles/two.vtt`,
  ])
})

test('makes one request when transcripts are off', async () => {
  const { fetch, requests } = fixture(paused)
  const result = await extractX(url, { fetch, mode: 'post', transcripts: false })

  expect(requests).toEqual(['https://api.fxtwitter.com/2/status/123'])
  expect(result.posts[0].media[0]?.transcript).toBeUndefined()
  expect(result.markdown).toBe(`${tweet}\n\n[Video](<${video}>)\n\n[View on X](<https://x.com/writer/status/123>)\n`)
})

test('writes a transcript under its video as a blockquote of timestamped paragraphs', async () => {
  const { fetch } = fixture(paused)
  const { markdown } = await extractX(url, { fetch, mode: 'post' })

  expect(markdown).toBe(
    [
      tweet,
      `[Video](<${video}>)`,
      '> **Video transcript**\n>\n> **0:00** Before the pause after it,\n>\n> **1:07** and \\*onward\\*',
      '[View on X](<https://x.com/writer/status/123>)',
    ].join('\n\n') + '\n',
  )
})

test("nests a quoted post's video transcript inside the quote, before its byline", async () => {
  const { fetch } = fixture(paused, {
    text: 'Worth watching.',
    quote: {
      author: { name: 'Peer', screen_name: 'peer' },
      url: 'https://x.com/peer/status/22',
      text: 'Watch the demo.',
      media: { all: [attachment] },
    },
  })
  const { markdown, posts } = await extractX(url, { fetch, mode: 'post' })

  expect(posts[0].quote?.media[0]?.transcript?.text).toBe('Before the pause after it, and *onward*')
  expect(markdown).toBe(
    [
      'Worth watching.',
      '',
      '> Watch the demo.',
      '> ',
      `> [Video](<${video}>)`,
      '> ',
      '> > **Video transcript**',
      '> >',
      '> > **0:00** Before the pause after it,',
      '> >',
      '> > **1:07** and \\*onward\\*',
      '>',
      '> By Peer (@peer)',
      '> [View quoted post](<https://x.com/peer/status/22>)',
      '',
      '[View on X](<https://x.com/writer/status/123>)',
      '',
    ].join('\n'),
  )
})

test('returns the post without a transcript when the video has no subtitle rendition', async () => {
  const { fetch } = fixture(new Map([[master, () => playlistDocument('#EXT-X-STREAM-INF:BANDWIDTH=1000\nvideo.m3u8')]]))
  const result = await extractX(url, { fetch, mode: 'post' })

  expect(result.posts[0].media[0]?.transcript).toBeUndefined()
  expect(result.posts[0].warnings).toEqual([])
  expect(result.markdown).toStartWith(tweet)
})

test.each([
  ['missing', () => new Response(null, { status: 404 })],
  [
    'mapped',
    () => new Response('WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n00:00.000 --> 00:01.000\nReset.'),
  ],
] as const)('keeps the tweet without partial captions when a segment is %s', async (_kind, unavailable) => {
  const { fetch } = fixture(
    new Map([
      [master, () => playlistDocument(track)],
      [trackUrl, () => playlistDocument('#EXTINF:2,\none.vtt\n#EXTINF:2,\ntwo.vtt\n#EXT-X-ENDLIST')],
      [`${cdn}/clip/captions/one.vtt`, () => captionsDocument('00:00.000 --> 00:01.000\nA partial transcript.')],
      [`${cdn}/clip/captions/two.vtt`, unavailable],
    ]),
  )
  const result = await extractX(url, { fetch, mode: 'post' })

  expect(result.posts[0].media[0]?.transcript).toBeUndefined()
  expect(result.posts[0].warnings).toEqual(['transcriptUnavailable'])
  expect(result.markdown).toStartWith(tweet)
  expect(result.markdown).not.toContain('A partial transcript.')
})

test('does not follow caption URLs outside the X video CDN', async () => {
  const { fetch, requests } = fixture(
    new Map([
      [master, () => playlistDocument(track)],
      [trackUrl, () => playlistDocument('#EXTINF:2,\nhttps://other.example/captions.vtt\n#EXT-X-ENDLIST')],
    ]),
  )
  const result = await extractX(url, { fetch, mode: 'post' })

  expect(result.posts[0].warnings).toEqual(['transcriptUnavailable'])
  expect(requests).toEqual(['https://api.fxtwitter.com/2/status/123', master, trackUrl])
})
