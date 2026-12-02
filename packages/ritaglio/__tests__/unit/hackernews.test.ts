import { expect, expectTypeOf, test } from 'bun:test'
import { classify, extract } from 'ritaglio'
import {
  HACKERNEWS_ERROR_CODES,
  HackerNewsError,
  extractHackerNews,
  type HackerNewsExtraction,
} from 'ritaglio/hackernews'
import { EXTRACTION_ERROR_CODES } from 'ritaglio/errors'

import comment from '../fixtures/hackernews/comment.json'
import linkStory from '../fixtures/hackernews/link-story.json'
import textStory from '../fixtures/hackernews/text-story.json'

const itemUrl = 'https://news.ycombinator.com/item?id='
const storyUrl = itemUrl + '8863'

// Trimmed from Algolia's item responses for 8863, 121003, and 2921983.
const from = (body: unknown) => async () => Response.json(body)

test('classifies alternate Hacker News URLs and routes to Algolia without credentials', async () => {
  const spelling = 'http://www.news.ycombinator.com/item?id=008863#10343'

  expect(classify(spelling)).toEqual({ source: 'hackernews', id: '8863', key: 'hackernews:8863' })
  const result = await extract(spelling, {
    sources: ['hackernews'],
    env: { GITHUB_TOKEN: 'ignored' },
    fetch: async (url, init) => {
      expect(url).toBe('https://hn.algolia.com/api/v1/items/8863')
      expect(init?.method ?? 'GET').toBe('GET')
      expect(init?.credentials).toBe('omit')
      const headers = new Headers(init?.headers)

      expect(headers.has('Authorization')).toBe(false)
      expect(headers.has('Cookie')).toBe(false)

      return Response.json(linkStory)
    },
  })

  expectTypeOf(result).toEqualTypeOf<HackerNewsExtraction>()
  expect(result).toMatchObject({
    id: '8863',
    source: 'hackernews',
    kind: 'story',
    title: 'My YC app: Dropbox - Throw away your USB drive',
    author: 'dhouston',
    points: 104,
    publishedAt: '2007-04-04T19:16:40.000Z',
    canonicalUrl: storyUrl,
    citationUrl: storyUrl,
    destinationUrl: 'http://www.getdropbox.com/u/2/screencast.html',
    commentCount: 8,
    images: [],
  })
  expect(result.links[0]).toBe(linkStory.url)
  expect(result.markdown).toContain('[Linked story](<http://www.getdropbox.com/u/2/screencast.html>)')
  expect(result.markdown).toContain('- dhouston · [2007-04-04T19:22:55.000Z](<' + itemUrl + '8865>)')
})

test('preserves the reply tree and indents deeply nested replies', async () => {
  const result = await extractHackerNews(storyUrl, { fetch: from(linkStory) })
  const leaf = result.comments[3]?.children[0]?.children[0]?.children[0]?.children[0]

  expect(leaf).toMatchObject({ id: '10343', author: 'jganetsk', depth: 4, children: [] })
  expect(result.markdown).toContain(
    '\n        - ' + leaf?.author + ' · [' + leaf?.publishedAt + '](<' + itemUrl + '10343>)',
  )
  expect(result.markdown).toContain('\n          I think user experience can and will be duplicated.')
  expect(result.markdown).not.toContain('maxComments')
})

test('reads text stories and keeps paragraph, emphasis, and link formatting', async () => {
  const result = await extractHackerNews(itemUrl + '121003', { fetch: from(textStory) })

  expect(result.title).toBe('Ask HN: The Arc Effect')
  expect(result.kind).toBe('story')
  expect(result.destinationUrl).toBeUndefined()
  expect(result.markdown).toContain('*or* HN: the Next Iteration\n\nI get the impression')
  expect(result.comments[0]?.markdown).toContain(
    '[http://ycombinator.com/images/news.yc.1year.png](<http://ycombinator.com/images/news.yc.1year.png>)',
  )
  expect(result.links[0]).toBe('http://ycombinator.com/images/news.yc.1year.png')
})

test('reads a comment permalink and counts its replies without including the comment itself', async () => {
  const result = await extractHackerNews(itemUrl + '2921983#2922097', { fetch: from(comment) })

  expect(result).toMatchObject({
    id: '2921983',
    kind: 'comment',
    title: 'norvig on Hacker News',
    author: 'norvig',
    publishedAt: '2011-08-24T18:38:47.000Z',
    citationUrl: itemUrl + '2921983',
    canonicalUrl: itemUrl + '2921983',
    commentCount: 1,
    comments: [{ id: '2922097', depth: 0, author: 'pchristensen' }],
  })
  expect(result.points).toBeUndefined()
  expect(result.destinationUrl).toBeUndefined()
  expect(result.markdown).toContain('with your compliments.\n\nTell you what')
})

test('selects replies breadth-first and keeps the full count', async () => {
  const result = await extract(storyUrl, {
    fetch: from(linkStory),
    hackernews: { maxComments: 4 },
    sources: ['hackernews'],
  })

  expect(result.commentCount).toBe(8)
  expect(result.comments.map(({ id }) => id)).toEqual(['8865', '8869', '8870', '8958'])
  expect(result.comments[3]?.children).toEqual([])
  expect(result.markdown).toContain('Showing 4 of 8 comments (maxComments).')
  expect(result.markdown).not.toContain(itemUrl + '8969')

  const withoutReplies = await extractHackerNews(storyUrl, { fetch: from(linkStory), hackernews: { maxComments: 0 } })

  expect(withoutReplies.comments).toEqual([])
  expect(withoutReplies.commentCount).toBe(8)
  expect(withoutReplies.markdown).toContain('Showing 0 of 8 comments (maxComments).')

  const oneReply = await extractHackerNews(storyUrl, { fetch: from(linkStory), maxComments: 1 })

  expect(oneReply.comments.map(({ id }) => id)).toEqual(['8865'])
})

test('limits the default to 50 comments even when the provider returns a larger tree', async () => {
  const replies = Array.from({ length: 60 }, (_, index) => ({ ...comment, children: [], id: index + 10_000 }))
  const result = await extractHackerNews(storyUrl, { fetch: from({ ...linkStory, children: replies }) })

  expect(result.comments).toHaveLength(50)
  expect(result.commentCount).toBe(60)
  expect(result.markdown).toContain('Showing 50 of 60 comments (maxComments).')
})

test('renders HTML code safely and quotes unsupported tags and literal Markdown', async () => {
  const result = await extractHackerNews(itemUrl + '2921983', {
    fetch: from({
      ...comment,
      children: [],
      text:
        '<p># Plain [text](javascript:bad) <em>only</em> <code>a &lt; b ` c</code></p>' +
        '<pre><code>&lt;script&gt;\n\n```\n  done</code></pre>' +
        '<p><a href="/item?id=1&amp;foo=2">safe</a> <a href="javascript&#x3a;alert(1)">blocked</a> ' +
        '<a href="https://user:pass@example.com">credentials</a> <img src="https://example.com/photo.jpg"> ' +
        '<script>alert(1)</script> &lt;iframe&gt; &amp;lt;</p>',
    }),
  })

  expect(result.markdown).toContain('\\# Plain \\[text\\](javascript:bad) *only* ``a < b ` c``')
  expect(result.markdown).toContain('````\n<script>\n\n```\n  done\n````')
  expect(result.markdown).toContain('[safe](<' + itemUrl + '1&foo=2>) blocked credentials')
  expect(result.markdown).toContain('\\<img src="https://example.com/photo.jpg"\\>')
  expect(result.markdown).toContain('\\<script\\>alert(1)\\</script\\> \\<iframe\\> &amp;lt;')
  expect(result.links).toEqual([itemUrl + '1&foo=2'])
  expect(result.images).toEqual([])
})

const unexpectedFetch = (): never => {
  throw new Error('Unexpected fetch')
}

test.each([itemUrl, itemUrl + 'oops', itemUrl + '1&id=2', 'https://news.ycombinator.com/item'])(
  'rejects an invalid id before any request for %s',
  async (url) => {
    expect(classify(url)).toBeUndefined()
    const routed = await extract(url, { fetch: unexpectedFetch }).catch((error: unknown) => error)
    const direct = await extractHackerNews(url, { fetch: unexpectedFetch }).catch((error: unknown) => error)

    expect(routed).toMatchObject({ code: 'invalidUrl' })
    expect(direct).toBeInstanceOf(HackerNewsError)
    expect(direct).toMatchObject({ code: 'invalidUrl' })
  },
)

test('rejects an invalid cap before requesting the item', async () => {
  const error = await extractHackerNews(storyUrl, { maxComments: -1, fetch: unexpectedFetch }).catch(
    (caught: unknown) => caught,
  )

  expect(error).toMatchObject({ code: 'invalidOptions' })
})

test.each([
  [404, 'unavailable'],
  [403, 'accessDenied'],
  [429, 'rateLimited'],
  [503, 'upstreamFailure'],
] as const)('maps Algolia HTTP %i to %s', async (status, code) => {
  const error = await extractHackerNews(itemUrl + '999999999', {
    fetch: async () => new Response(null, { status }),
  }).catch((caught: unknown) => caught)

  expect(HACKERNEWS_ERROR_CODES).toBe(EXTRACTION_ERROR_CODES)
  expect(error).toMatchObject({ name: 'HackerNewsError', code, status })
})

test.each([{ dead: true }, { deleted: true }])('reports an unavailable item %#', async (visibility) => {
  const error = await extractHackerNews(storyUrl, { fetch: from({ ...linkStory, ...visibility }) }).catch(
    (caught: unknown) => caught,
  )

  expect(error).toMatchObject({ code: 'unavailable' })
})

test.each(['{', JSON.stringify({ ...linkStory, children: [null] }), JSON.stringify({ ...linkStory, id: 1 })])(
  'reports unreadable or mismatched item data %#',
  async (body) => {
    const error = await extractHackerNews(storyUrl, {
      fetch: async () => new Response(body, { headers: { 'content-type': 'application/json' } }),
    }).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'upstreamFailure' })
  },
)
