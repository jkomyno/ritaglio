import { expect, test } from 'bun:test'
import { listXPosts, XError } from 'ritaglio/x'

const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <link>https://teapawt.org/Other/status/999</link>
    <description><![CDATA[<p>Rust repost</p>]]></description>
  </item>
  <item>
    <link>https://teapawt.org/Writer/status/123#r</link>
    <pubDate>Thu, 26 Nov 2026 12:22:22 GMT</pubDate>
    <description><![CDATA[<p>Notes on <b>Rust</b> &amp; Bun</p><blockquote><p>Quoted text</p></blockquote>]]></description>
  </item>
  <item>
    <link>https://x.com/writer/status/123</link>
    <description><![CDATA[<p>Rust duplicate</p>]]></description>
  </item>
  <item>
    <link>https://example.org/Writer/status/777</link>
    <description><![CDATA[<p>Rust on another site</p>]]></description>
  </item>
  <item>
    <link>https://teapawt.org/Writer/status/122</link>
    <description><![CDATA[<p>More about TypeScript</p>]]></description>
  </item>
</channel></rss>`

function rss(body: string): Response {
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } })
}

async function fetchFeed(): Promise<Response> {
  return rss(feed)
}

async function unexpectedFetch(): Promise<Response> {
  throw new Error('Unexpected request')
}

test('lists recent posts by handle with canonical URLs and feed text', async () => {
  const posts = await listXPosts(' @Writer ', {
    fetch: async (url) => {
      expect(url).toBe('https://teapawt.org/writer/rss')

      return rss(feed)
    },
  })

  expect(posts).toEqual([
    {
      id: '123',
      canonicalUrl: 'https://x.com/Writer/status/123',
      authorHandle: 'Writer',
      text: 'Notes on Rust & Bun',
      publishedAt: '2026-11-26T12:22:22.000Z',
    },
    {
      id: '122',
      canonicalUrl: 'https://x.com/Writer/status/122',
      authorHandle: 'Writer',
      text: 'More about TypeScript',
    },
  ])
})

test('filters feed text before limiting matches', async () => {
  const fetch = fetchFeed

  expect((await listXPosts('writer', { fetch, query: ' TYPESCRIPT ', limit: 1 })).map(({ id }) => id)).toEqual(['122'])
  expect(await listXPosts('writer', { fetch, query: 'Quoted text' })).toEqual([])
  expect((await listXPosts('writer', { fetch, limit: 1 })).map(({ id }) => id)).toEqual(['123'])
})

test('rejects invalid handles and limits before requesting the feed', async () => {
  const errors = await Promise.allSettled([
    listXPosts('https://x.com/writer', { fetch: unexpectedFetch }),
    listXPosts('writer', { fetch: unexpectedFetch, limit: 0 }),
  ])
  const codes = errors.map((result) => {
    const error: unknown = result.status === 'rejected' ? result.reason : undefined

    return error instanceof XError ? error.code : undefined
  })

  expect(codes).toEqual(['invalidOptions', 'invalidOptions'])
})

test('reports an incompatible response separately from an empty feed', async () => {
  const posts = await listXPosts('writer', { fetch: async () => rss('<rss><channel/></rss>') })

  expect(posts).toEqual([])

  const error = await listXPosts('writer', { fetch: async () => rss('<html>Confirm this search</html>') }).catch(
    (reason: unknown) => reason,
  )

  expect(error).toBeInstanceOf(XError)
  expect(error).toMatchObject({ code: 'invalidDocument' })
})
