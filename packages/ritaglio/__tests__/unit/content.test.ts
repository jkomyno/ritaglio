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

test('links mentions, hashtags and cashtags where X links them', async () => {
  const text = 'Ask @poteto about #agents and $ANT, not @bad-handle'
  const { markdown, links } = await extract({
    text,
    raw_text: {
      text,
      facets: [
        { type: 'mention', indices: [4, 11], original: 'poteto', id: '1' },
        { type: 'hashtag', indices: [18, 25], original: 'agents' },
        { type: 'symbol', indices: [30, 34], original: 'ANT' },
        { type: 'mention', indices: [40, 44], original: 'bad-handle' },
      ],
    },
  })

  expect(markdown).toStartWith(
    'Ask [@poteto](<https://x.com/poteto>) about [#agents](<https://x.com/hashtag/agents>) and [$ANT](<https://x.com/search?q=%24ANT&src=cashtag_click>), not @bad-handle\n',
  )
  expect(links).toContain('https://x.com/poteto')
})

test('finds entities again when the plain text expands links', async () => {
  const { markdown } = await extract({
    text: 'Read https://example.org/a-long-path by @writer $USD',
    raw_text: {
      text: 'Read https://t.co/abc by @writer $USD',
      facets: [
        { type: 'url', indices: [5, 21], original: 'https://t.co/abc', replacement: 'https://example.org/a-long-path' },
        { type: 'mention', indices: [25, 32], original: 'writer' },
        { type: 'symbol', indices: [33, 37], original: 'USD' },
      ],
    },
  })

  expect(markdown).toStartWith(
    'Read [https://example.org/a-long-path](<https://example.org/a-long-path>) by [@writer](<https://x.com/writer>) [$USD](<https://x.com/search?q=%24USD&src=cashtag_click>)\n',
  )
})

test('skips entity text inside expanded links and words', async () => {
  const { markdown } = await extract({
    text: 'Read https://medium.com/@writer/post by me@writer.dev and @writer',
    raw_text: {
      text: 'Read https://t.co/abc by me@writer.dev and @writer',
      facets: [
        { type: 'url', indices: [5, 21], original: 'https://t.co/abc', replacement: 'https://medium.com/@writer/post' },
        { type: 'mention', indices: [43, 50], original: 'writer' },
      ],
    },
  })

  expect(markdown).toStartWith(
    'Read [https://medium.com/@writer/post](<https://medium.com/@writer/post>) by me@writer.dev and [@writer](<https://x.com/writer>)\n',
  )
})

test('links mentions in quoted posts and article blocks', async () => {
  const quoted = await extract({
    text: 'Look',
    quote: {
      author: { screen_name: 'peer' },
      text: 'cc https://example.org/x @writer',
      raw_text: {
        text: 'cc https://t.co/q @writer',
        facets: [
          { type: 'bold', indices: [0, 2] },
          { type: 'mention', indices: [18, 25], original: 'writer' },
        ],
      },
    },
  })

  expect(quoted.markdown).toContain(
    '> cc [https://example.org/x](<https://example.org/x>) [@writer](<https://x.com/writer>)',
  )

  const article = await extract({
    article: {
      title: 'Notes',
      content: {
        blocks: [
          {
            type: 'unstyled',
            text: 'Thanks @peer for #tips on $BTC',
            data: {
              mentions: [{ fromIndex: 7, toIndex: 12, text: 'peer' }],
              hashtags: [{ fromIndex: 17, toIndex: 22, text: 'tips' }],
              cashtags: [{ fromIndex: 26, toIndex: 30, text: 'BTC' }],
            },
          },
        ],
      },
    },
  })

  expect(article.markdown).toContain(
    'Thanks [@peer](<https://x.com/peer>) for [#tips](<https://x.com/hashtag/tips>) on [$BTC](<https://x.com/search?q=%24BTC&src=cashtag_click>)',
  )
  expect(article.posts[0]?.warnings).toEqual([])
})

test('renders the lines of a post that start with a bullet or a count as list items', async () => {
  const text = 'Follow:\n- @poteto (grokbot)\n• Plain\n\nSteps:\n1) one\n2) two\n\n5. not a list\n\nwho else?'
  const { markdown, posts } = await extract({
    text,
    raw_text: { text, facets: [{ type: 'mention', indices: [10, 17], original: 'poteto' }] },
  })

  expect(posts[0]?.blocks.map((block) => block.type)).toEqual([
    'paragraph',
    'unorderedListItem',
    'unorderedListItem',
    'paragraph',
    'orderedListItem',
    'orderedListItem',
    'paragraph',
    'paragraph',
  ])
  expect(markdown).toStartWith(
    'Follow:\n\n- [@poteto](<https://x.com/poteto>) (grokbot)\n- Plain\n\nSteps:\n\n1. one\n1. two\n\n5\\. not a list\n\nwho else?\n',
  )
  expect(renderToHtml(markdown)).toContain('<ul>')
  expect(renderToHtml(markdown)).toContain('<ol>')
})

test('keeps list items as text and clips formatting to them', async () => {
  const text = 'Steps:\n1. Install\n- - -\n• # Title'
  const { markdown } = await extract({
    is_note_tweet: true,
    raw_text: { text, facets: [{ type: 'bold', indices: [7, 17] }] },
  })

  expect(markdown).toStartWith('Steps:\n\n1. **Install**\n- \\- -\n- \\# Title\n')
  expect(renderToHtml(markdown)).not.toContain('<hr')
  expect(renderToHtml(markdown)).not.toContain('<h1')
})
