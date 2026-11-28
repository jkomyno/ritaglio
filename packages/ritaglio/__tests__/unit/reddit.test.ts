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

      expect(request.origin).toBe('https://www.reddit.com')
      expect(request.searchParams.get('id')).toBe('t3_abc123')
      expect(request.searchParams.get('raw_json')).toBe('1')
      expect(new Headers(init?.headers).has('authorization')).toBe(false)
      return Response.json(payload())
    },
  })

  expect(post).toMatchObject({
    id: 'abc123',
    canonicalUrl: url,
    body: benchmark,
    kind: 'self',
    author: 'tester',
    links: [],
  })
  expect(post.markdown).toBe('# Results\n\n' + benchmark + '\n')
  expect(post.destinationUrl).toBeUndefined()
})

test('keeps the submission destination and links in its attached text, including on a media post', async () => {
  const dest = 'https://example.org/demo.mp4'
  const paper = 'https://example.org/paper?a=1&b=2'
  const post = await extractReddit(url, {
    fetch: from(
      payload({
        is_self: false,
        url: 'https://example.org/old',
        url_overridden_by_dest: dest,
        selftext: 'Read the [paper](' + paper + ').',
        selftext_html:
          '<p><a href="https://example.org/paper?a=1&amp;b=2">paper</a><a href="' +
          dest +
          '">video</a><a href="javascript:void(0)">skip</a></p>',
      }),
    ),
  })

  expect(post).toMatchObject({ kind: 'link', canonicalUrl: url, destinationUrl: dest, links: [dest, paper] })
  expect(post.markdown).toContain('Read the [paper](' + paper + ').')
  expect(post.markdown).toContain('[Linked post](<' + dest + '>)')

  const linkOnly = await extractReddit(url, { fetch: from(payload({ is_self: false, selftext: '', url: paper })) })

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

  expect(await extraction.catch((e: unknown) => e)).toMatchObject({ code: 'upstream_failure' })
  expect(calls).toBe(1)
})

test('accepts historical anonymous listings without subreddit visibility and fails closed for credentialed reads', async () => {
  const fetch = from(payload({ subreddit_type: undefined, author: '[deleted]' }))
  const post = await extractReddit(short, { fetch })

  expect(post.author).toBeUndefined()
  expect(post.body).toBe(benchmark)
  const credentialed = extractReddit(short, { fetch, env: { REDDIT_ACCESS_TOKEN: 'fixture' } })

  expect(await credentialed.catch((e: unknown) => e)).toMatchObject({ code: 'post_unavailable' })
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

  expect(result).toMatchObject({ code: 'invalid_url' })
})

test.each([
  [payload({ id: 'other' }), 'invalid_document'],
  [payload({ permalink: '/r/elsewhere/comments/abc123/results/' }), 'invalid_document'],
  [payload({ selftext: '[removed]' }), 'post_unavailable'],
  [payload({ removed_by_category: 'moderator' }), 'post_unavailable'],
  [payload({ subreddit_type: 'private' }), 'post_unavailable'],
  [{ kind: 'Listing', data: { children: [] } }, 'post_unavailable'],
])('handles missing or inconsistent submission data %#', async (value, code) => {
  expect(await extractReddit(url, { fetch: from(value) }).catch((e: unknown) => e)).toMatchObject({ code })
})

test.each([
  [403, 'unauthorized'],
  [429, 'rate_limited'],
  [404, 'post_unavailable'],
  [503, 'upstream_failure'],
  [200, 'invalid_document'],
])('handles a non-JSON HTTP %i response', async (status, code) => {
  expect(
    await extractReddit(url, { fetch: async () => new Response('<title>Reddit</title>', { status }) }).catch(
      (e: unknown) => e,
    ),
  ).toMatchObject({ code })
})
