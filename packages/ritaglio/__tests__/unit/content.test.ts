import { expect, test } from 'bun:test'
import { parseAST, renderToHtml } from 'md4x/napi'
import { extractX } from 'ritaglio/x'

const root = 'https://x.com/writer/status/123'
const author = { screen_name: 'writer', id: '99' }

function extract(fields: Record<string, unknown>) {
  const status = { id: '123', author, ...fields }

  return extractX(root, { fetch: async () => Response.json({ code: 200, status, thread: [status] }) })
}

test('renders direct media, quote-only posts, media-only quotes and their attribution', async () => {
  const photo = { type: 'photo', url: 'https://pbs.twimg.com/photo.jpg', alt_text: 'a [plot]' }
  const video = {
    type: 'video',
    url: 'https://video.twimg.com/movie.mp4',
    thumbnail_url: 'https://pbs.twimg.com/poster.jpg',
  }
  const { markdown, posts } = await extract({
    media: { all: [photo, photo] },
    quote: { author: { screen_name: 'peer' }, url: 'https://x.com/peer/status/22', media: { all: [video] } },
  })

  expect(markdown).toContain('![a \\[plot\\]](<https://pbs.twimg.com/photo.jpg>)')
  expect(markdown).toContain('> [Video](<https://video.twimg.com/movie.mp4>)')
  expect(markdown).toContain('> ![Video poster](<https://pbs.twimg.com/poster.jpg>)')
  expect(markdown).toContain('> [View quoted post](<https://x.com/peer/status/22>)')
  expect(posts[0]?.media).toHaveLength(1)
  const quoteOnly = await extract({ quote: { author, text: 'Only quoted https://example.org/read.' } })

  expect(quoteOnly.markdown).toContain('> Only quoted [https://example.org/read](<https://example.org/read>).')
})

test('keeps expanded destinations, drops attachment placeholders and strips share tracking', async () => {
  const { markdown } = await extract({
    text: '😀 Read https://example.org/wiki/A_(B).',
    raw_text: { text: '😀 Read https://t.co/one https://t.co/media' },
  })

  expect(markdown).toBe(
    '😀 Read [https://example.org/wiki/A\\_(B)](<https://example.org/wiki/A_(B)>).\n\n[View on X](<' + root + '>)\n',
  )
})

test('renders note text and rich spans across paragraphs', async () => {
  const { markdown, posts } = await extract({
    is_note_tweet: true,
    text: 'preview',
    raw_text: {
      text: 'Intro\n\nbold docs',
      facets: [
        { type: 'bold', indices: [7, 11] },
        { type: 'url', indices: [12, 16], replacement: 'https://example.org/full' },
      ],
    },
  })

  expect(posts[0]?.postType).toBe('note')
  expect(markdown).toContain('Intro\n\n**bold** [docs](<https://example.org/full>)')
})

const atom = (key: number) => ({ type: 'atomic', text: ' ', entityRanges: [{ key }] })

test('preserves article block order, inline styles, code fences, embedded posts and MP4 selection', async () => {
  const { markdown, posts } = await extract({
    text: 'preview',
    article: {
      title: 'Field notes',
      cover_media: { media_info: { __typename: 'ApiImage', original_img_url: 'https://cdn.example/cover.jpg' } },
      content: {
        blocks: [
          { type: 'header-two', text: 'Tools' },
          {
            type: 'unstyled',
            text: 'Visit docs',
            inlineStyleRanges: [{ offset: 6, length: 4, style: 'Italic' }],
            entityRanges: [{ key: 2, offset: 6, length: 4 }],
          },
          atom(0),
          { type: 'code-block', text: 'before ``` after' },
          atom(1),
        ],
        entityMap: [
          { key: '0', value: { type: 'MEDIA', data: { mediaItems: [{ mediaId: '1234' }] } } },
          { key: '1', value: { type: 'TWEET', data: { tweetId: '45' } } },
          { key: '2', value: { type: 'LINK', data: { url: 'https://example.org/docs' } } },
        ],
      },
      media_entities: [
        {
          media_id: '1234',
          media_info: {
            __typename: 'ApiVideo',
            video_info: {
              variants: [
                { content_type: 'video/mp4', bitrate: 100, url: 'https://cdn.example/low.mp4' },
                { content_type: 'application/x-mpegURL', url: 'https://cdn.example/stream.m3u8' },
                { content_type: 'video/mp4', bitrate: 500, url: 'https://cdn.example/high.mp4' },
              ],
            },
          },
        },
      ],
    },
  })

  expect(posts[0]?.postType).toBe('article')
  expect(posts[0]?.media.map((media) => media.type)).toEqual(['image', 'video'])
  expect(markdown).toContain(
    '# Field notes\n\nBy writer (@writer)\n\n![Image](<https://cdn.example/cover.jpg>)\n\n## Tools\n\nVisit _[docs](<https://example.org/docs>)_\n\n[Video](<https://cdn.example/high.mp4>)\n\n````\nbefore ``` after\n````\n\n[https://x.com/i/status/45](<https://x.com/i/status/45>)',
  )
  expect(markdown).not.toContain('preview')
})

test('drops unsafe media and reports skipped article blocks', async () => {
  const { posts, markdown } = await extract({
    article: {
      title: 'Test',
      content: { blocks: [{ type: 'unstyled', text: 'ok' }, { type: 'unknown' }] },
      cover_media: { media_info: { __typename: 'ApiImage', original_img_url: 'javascript:alert(1)' } },
    },
  })

  expect(posts[0]?.warnings).toEqual(['unsafeMediaDropped', 'unsupportedBlock'])
  expect(markdown).not.toContain('javascript')
})

test('preserves word-internal emphasis in a Markdown reader', async () => {
  const { markdown } = await extract({
    is_note_tweet: true,
    raw_text: { text: 'abcd', facets: [{ type: 'italic', indices: [1, 3] }] },
  })

  expect(parseAST(markdown).nodes[0]).toEqual(['p', {}, 'a', ['em', {}, 'bc'], 'd'])
})

test('preserves crossing strong and word-internal emphasis ranges', async () => {
  const { markdown } = await extract({
    is_note_tweet: true,
    raw_text: {
      text: 'abcd',
      facets: [
        { type: 'italic', indices: [1, 3] },
        { type: 'bold', indices: [2, 4] },
      ],
    },
  })

  expect(renderToHtml(markdown)).toContain('<p>a<em>b</em><strong><em>c</em>d</strong></p>')
})
