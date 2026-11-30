import { expect, test } from 'bun:test'
import { extractReddit } from 'ritaglio/reddit'

const url = 'https://www.reddit.com/r/example/comments/abc123/results/'
const short = 'https://redd.it/abc123'
const benchmark = '| batch | GiB |\n| --- | --- |\n| 256 | 3.2 |\n\n    model --batch 256\n    model --batch 512'
const base = {
  id: 'abc123',
  title: 'Results',
  selftext: benchmark,
  is_self: true,
  subreddit: 'example',
  author: 'tester',
  permalink: '/r/example/comments/abc123/results/',
  subreddit_type: 'public',
}
const payload = (overrides: Record<string, unknown> = {}) => ({
  kind: 'Listing',
  data: { children: [{ kind: 't3', data: { ...base, ...overrides } }] },
})
const from = (value: unknown) => async () => Response.json(value)

test('preserves source Markdown exactly and identifies the same post from a short link', async () => {
  const post = await extractReddit(short + '?share_id=xyz', {
    fetch: async (input, init) => {
      const request = new URL(input)

      expect(request.origin + request.pathname).toBe('https://arctic-shift.photon-reddit.com/api/posts/ids')
      expect(request.searchParams.get('ids')).toBe('abc123')
      expect(request.searchParams.get('md2html')).toBe('true')
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return Response.json({
        data: [
          { ...base, created_utc: 0, thumbnail: 'self', selftext_html: '<p>Run the <strong>benchmark</strong>.</p>' },
        ],
      })
    },
  })

  expect(post).toMatchObject({
    id: 'abc123',
    provider: 'arcticShift',
    publishedAt: '1970-01-01T00:00:00.000Z',
    description: 'Run the benchmark.',
    canonicalUrl: url,
    authorMarkdown: benchmark,
    postType: 'self',
    author: 'tester',
    links: [],
  })
  expect(post.markdown).toBe('# Results\n\n' + benchmark + '\n')
  expect(post.thumbnailUrl).toBeUndefined()
  expect(post.destinationUrl).toBeUndefined()
})

test('keeps the submission destination and links in its attached text, including on a media post', async () => {
  const dest = 'https://example.org/demo.mp4'
  const paper = 'https://example.org/paper?a=1&b=2'
  const post = await extractReddit(url, {
    provider: 'reddit',
    fetch: from(
      payload({
        is_self: false,
        url: 'https://example.org/old',
        url_overridden_by_dest: dest,
        thumbnail: 'https://example.org/poster.jpg',
        selftext: 'Read the [paper](' + paper + ').',
        selftext_html:
          '<p><a href="https://example.org/paper?a=1&amp;b=2">paper</a><a href="' +
          dest +
          '">video</a><a href="javascript:void(0)">skip</a></p>',
      }),
    ),
  })

  expect(post).toMatchObject({
    postType: 'link',
    canonicalUrl: url,
    thumbnailUrl: 'https://example.org/poster.jpg',
    destinationUrl: dest,
    links: [dest, paper],
  })
  expect(post.markdown).toContain('Read the [paper](<' + paper + '>).')
  expect(post.markdown).toContain('[Linked post](<' + dest + '>)')

  const linkOnly = await extractReddit(url, {
    provider: 'reddit',
    fetch: from(payload({ is_self: false, selftext: '', url: paper })),
  })

  expect(linkOnly.markdown).toBe('# Results\n\n[Linked post](<' + paper + '>)\n')
})

test('sends a supplied bearer token only to the Reddit OAuth API', async () => {
  let calls = 0
  const extraction = extractReddit(short, {
    env: { REDDIT_ACCESS_TOKEN: 'fixture' },
    fetch: async (input, init) => {
      calls++
      expect(new URL(input).origin).toBe('https://oauth.reddit.com')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture')
      expect(init?.redirect).toBe('manual')
      return Response.redirect('https://other.example/collect')
    },
  })

  expect(await extraction.catch((e: unknown) => e)).toMatchObject({ code: 'upstreamFailure' })
  expect(calls).toBe(1)
})

test('accepts historical anonymous listings without subreddit visibility and fails closed for credentialed reads', async () => {
  const fetch = from(payload({ subreddit_type: undefined, author: '[deleted]' }))
  const post = await extractReddit(short, { provider: 'reddit', fetch })

  expect(post.author).toBeUndefined()
  expect(post.authorMarkdown).toBe(benchmark)
  const credentialed = extractReddit(short, { fetch, env: { REDDIT_ACCESS_TOKEN: 'fixture' } })

  expect(await credentialed.catch((e: unknown) => e)).toMatchObject({ code: 'unavailable' })
})

test.each([
  'https://reddit.com.evil.example/comments/abc123',
  'https://other.example/abc123',
  url + 'comment123/',
  'https://www.reddit.com/r/example/',
])('rejects unsupported URL %s before fetching', async (input) => {
  const result = await extractReddit(input, {
    fetch: () => {
      throw Error('Unexpected fetch')
    },
  }).catch((e: unknown) => e)

  expect(result).toMatchObject({ code: 'invalidUrl' })
})

test.each([
  [payload({ id: 'other' }), 'invalidDocument'],
  [payload({ permalink: '/r/elsewhere/comments/abc123/results/' }), 'invalidDocument'],
  [payload({ selftext: '[removed]' }), 'unavailable'],
  [payload({ removed_by_category: 'moderator' }), 'unavailable'],
  [payload({ subreddit_type: 'private' }), 'unavailable'],
  [{ kind: 'Listing', data: { children: [] } }, 'unavailable'],
])('handles missing or inconsistent submission data %#', async (value, code) => {
  expect(await extractReddit(url, { provider: 'reddit', fetch: from(value) }).catch((e: unknown) => e)).toMatchObject({
    code,
  })
})

test.each([
  [403, 'accessDenied'],
  [429, 'rateLimited'],
  [404, 'unavailable'],
  [503, 'upstreamFailure'],
  [200, 'invalidDocument'],
])('handles a non-JSON HTTP %i response', async (status, code) => {
  expect(
    await extractReddit(url, { fetch: async () => new Response('<title>Reddit</title>', { status }) }).catch(
      (e: unknown) => e,
    ),
  ).toMatchObject({ code })
})

test('reads a public archive record with its rendered links and keeps Reddit credentials on Reddit', async () => {
  const target = 'https://example.org/paper'
  const result = await extractReddit(short, {
    provider: 'arcticShift',
    env: { REDDIT_ACCESS_TOKEN: 'fixture' },
    fetch: async (input, init) => {
      const requestUrl = new URL(input)

      expect(requestUrl.origin + requestUrl.pathname).toBe('https://arctic-shift.photon-reddit.com/api/posts/ids')
      expect(requestUrl.searchParams.get('ids')).toBe('abc123')
      expect(requestUrl.searchParams.get('md2html')).toBe('true')
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return Response.json({
        data: [{ ...base, selftext: '[Paper](' + target + ')', selftext_html: '<a href="' + target + '">Paper</a>' }],
      })
    },
  })

  expect(result).toMatchObject({
    provider: 'arcticShift',
    canonicalUrl: url,
    links: [target],
    authorMarkdown: '[Paper](' + target + ')',
  })
})

test.each([
  [{ data: [] }, 'unavailable'],
  [{ data: [{ ...base, id: 'different' }] }, 'invalidDocument'],
  [{ data: [{ ...base, _meta: { was_deleted_later: true } }] }, 'unavailable'],
  [{ data: [{ ...base, removed_by_category: 'automod_filtered' }] }, 'unavailable'],
  [{ data: [{ ...base, subreddit_type: undefined }] }, 'unavailable'],
  [payload(), 'invalidDocument'],
])('handles missing, mismatched and unavailable archive records %#', async (document, code) => {
  const result = extractReddit(short, { provider: 'arcticShift', fetch: from(document) })

  expect(await result.catch((e: unknown) => e)).toMatchObject({ code })
})

test('ignores a creation time, author or thumbnail of the wrong type instead of failing', async () => {
  const post = await extractReddit(url, {
    provider: 'reddit',
    fetch: from(payload({ created_utc: '0', author: 7, thumbnail: false, selftext_html: 4 })),
  })

  expect(post.publishedAt).toBeUndefined()
  expect(post.author).toBeUndefined()
  expect(post.thumbnailUrl).toBeUndefined()
  expect(post.description).toBeUndefined()
})

test('leaves the publish date out when the timestamp is outside the date range', async () => {
  const post = await extractReddit(url, { provider: 'reddit', fetch: from(payload({ created_utc: 1e20 })) })

  expect(post.publishedAt).toBeUndefined()
})

test('rejects a submission whose required field has the wrong type', async () => {
  const error = await extractReddit(url, { provider: 'reddit', fetch: from(payload({ is_self: 'yes' })) }).catch(
    (caught: unknown) => caught,
  )

  expect(error).toMatchObject({ name: 'RedditError', code: 'invalidDocument' })
})

test('a visibility that is present but malformed is not read as an omitted one', async () => {
  for (const subreddit_type of [null, 7]) {
    // eslint-disable-next-line no-await-in-loop -- Each case is its own request.
    const error = await extractReddit(url, { provider: 'reddit', fetch: from(payload({ subreddit_type })) }).catch(
      (caught: unknown) => caught,
    )

    expect(error).toMatchObject({ name: 'RedditError', code: 'invalidDocument' })
  }
})

test('a link destination override wins over the url, and a malformed one is not skipped', async () => {
  const link = { is_self: false, url: 'https://example.org/post' }
  const read = (overrides: Record<string, unknown>) =>
    extractReddit(url, { provider: 'reddit', fetch: from(payload({ ...link, ...overrides })) })

  expect((await read({ url_overridden_by_dest: 'https://example.org/override' })).destinationUrl).toBe(
    'https://example.org/override',
  )
  expect((await read({ url_overridden_by_dest: null })).destinationUrl).toBe('https://example.org/post')
  expect(await read({ url_overridden_by_dest: 7 }).catch((caught: unknown) => caught)).toMatchObject({
    name: 'RedditError',
    code: 'invalidDocument',
  })
})
