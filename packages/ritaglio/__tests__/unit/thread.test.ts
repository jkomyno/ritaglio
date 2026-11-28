import { expect, test } from 'bun:test'
import { extractX } from 'ritaglio/x'

const first = '2125633766869913685'
const rootUrl = 'https://x.com/writer/status/' + first

function row(id: string, parent?: string, author = '99', handle = 'writer') {
  return {
    id,
    author: { id: author, screen_name: handle },
    replying_to: parent ? { status: parent } : null,
    text: 'post ' + id,
  }
}

const root = row(first)
const second = '2125633766869913686'
const third = '2125633766869913687'
const last = '2125633785827860611'

test('recovers root-first branches by author ID and ancestry, despite shuffled rows, duplicates and cycles', async () => {
  const candidates = [
    row(third, second, '99', 'renamed'),
    row('55', '54'),
    row('54', '55'),
    row('44', first, '88'),
    row('45', '44'),
    row(last, first),
    row(second, first),
    root,
    row(second, first),
    row(first, third),
  ]
  const urls: string[] = []
  const result = await extractX(rootUrl + '?s=20', {
    fetch: async (url) => {
      urls.push(url)
      return Response.json({ code: 200, status: root, thread: candidates })
    },
  })

  expect(urls).toEqual(['https://api.fxtwitter.com/2/thread/' + first])
  expect(result.thread).toBe('returned')
  expect(result.posts.map((post) => post.id)).toEqual([first, second, third, last])
  expect(result.posts[2]?.canonicalUrl).toBe('https://x.com/renamed/status/' + third)
  expect(result.markdown.match(/\[View on X\]/g)).toHaveLength(4)
  expect(result.markdown).not.toContain('post 45')
})

test('returns the focal post when the provider cannot enumerate its thread', async () => {
  const result = await extractX(rootUrl, {
    fetch: async () => Response.json({ code: 200, status: root, thread: null }),
  })

  expect(result.thread).toBe('unavailable')
  expect(result.posts.map((post) => post.id)).toEqual([first])
})

test('a post-only request never includes replies', async () => {
  const result = await extractX(rootUrl, {
    mode: 'post',
    fetch: async (url) => {
      expect(url).toBe('https://api.fxtwitter.com/2/status/' + first)
      return Response.json({ code: 200, status: root, thread: [row(last, first)] })
    },
  })

  expect(result.thread).toBe('not_requested')
  expect(result.posts.map((post) => post.id)).toEqual([first])
})
