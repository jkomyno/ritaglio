import { expect, test } from 'bun:test'
import { extractX } from 'ritaglio/x'

const mediaCases = [
  { handle: 'sarahfim', id: '2124910095133745643', kind: 'video' },
  { handle: 'jkomyno', id: '2125160434386735562', kind: 'image', quote: '2125017221089108178' },
  { handle: 'jkomyno', id: '2123947636898300006', kind: 'video', quote: '2123511741317599281' },
  { handle: 'jkomyno', id: '2122084584166654458', kind: 'video' },
]
test.each(mediaCases)(
  'extracts $kind from $id',
  async ({ handle, id, kind, quote }) => {
    const { posts, markdown } = await extractX(`https://x.com/${handle}/status/${id}?s=20`, { timeoutMs: 15000 })
    const post = posts[0]

    expect(post?.id).toBe(id)
    const asset = post?.media.find((item) => item.type === kind)

    expect(asset?.url).toMatch(
      kind === 'video' ? /^https:\/\/video\.twimg\.com\/.+\.mp4(?:\?|$)/ : /^https:\/\/pbs\.twimg\.com\/media\//,
    )
    expect(markdown).toContain('(<' + asset?.url + '>)')

    if (quote) {
      expect(post?.quote?.url).toEndWith('/status/' + quote)
      expect(markdown).toContain('[View quoted post](<' + post?.quote?.url + '>)')
    }
  },
  20000,
)

test('extracts the bettermemory announcement and its English video captions', async () => {
  const { posts, markdown } = await extractX(
    'https://x.com/nikos1/status/2130025011218174113?a=OtEnNs8IVqhbr7ae-XA&s=20',
    {
      mode: 'post',
      transcripts: true,
    },
  )
  const transcript = posts[0].media.find((item) => item.type === 'video')?.transcript

  expect(transcript).toMatchObject({ language: 'en', generated: true })
  expect(transcript?.segments[0]?.startMs).toBeGreaterThanOrEqual(0)
  expect(markdown).toContain("Today we're open sourcing bettermemory.")
  expect(markdown).toContain('one line change')
}, 25000)

test('extracts the full article, headings and inline illustrations', async () => {
  const { posts, markdown } = await extractX('https://x.com/sarahfim/status/2125402373149557079', { timeoutMs: 15000 })

  expect(posts[0]?.postType).toBe('article')
  expect(markdown).toStartWith('# I reverse engineered Grok Bot, Muse and Instinct')
  expect(markdown).toMatch(/^# \*\*From an LLM to an agent\*\*$/m)
  expect(markdown).toMatch(/^#{1,3} Authenticating Tools$/m)
  expect(markdown).toContain('\n```json\n')
  expect(markdown).toContain('(<https://pbs.twimg.com/media/')
}, 20000)
test('expands the Astro issue link', async () => {
  const { markdown } = await extractX('https://x.com/jkomyno/status/2123101812458750458', { timeoutMs: 15000 })

  expect(markdown).toContain('(<https://github.com/withastro/astro/issues/18778>)')
}, 20000)
test('retrieves the nine linked Composio posts from the root alone', async () => {
  const { posts, markdown } = await extractX('https://x.com/composio/status/2125633766869913685', { timeoutMs: 15000 })

  expect(posts.map((post) => post.id)).toEqual([
    '2125633766869913685',
    '2125633769671369212',
    '2125633771743384025',
    '2125633774621000180',
    '2125633777334714403',
    '2125633779431534643',
    '2125633781591687355',
    '2125633783764246875',
    '2125633785827860611',
  ])
  expect(new Set(posts.map((post) => post.author.handle))).toEqual(new Set(['composio']))
  expect(markdown).toContain('(<https://x.com/composio/status/2125633785827860611>)')
}, 20000)
