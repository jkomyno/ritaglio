import { expect, test } from 'bun:test'
import { extract } from 'ritaglio'
import { extractHackerNews } from 'ritaglio/hackernews'

test('reads the Dropbox story and caps its live Hacker News discussion', async () => {
  const url = 'https://news.ycombinator.com/item?id=8863'
  const item = await extract(url, { sources: ['hackernews'], hackernews: { maxComments: 2 } })

  expect(item.kind).toBe('story')
  expect(item.title).toContain('Dropbox')
  expect(item.citationUrl).toBe(url)
  expect(item.destinationUrl).toContain('getdropbox.com')
  expect(item.commentCount).toBeGreaterThan(2)
  expect(item.comments).toHaveLength(2)
  expect(item.markdown).toContain('Showing 2 of ' + item.commentCount + ' comments')
}, 30_000)

test('reads a live comment permalink without credentials', async () => {
  const url = 'https://news.ycombinator.com/item?id=2921983'
  const item = await extractHackerNews(url, { maxComments: 1 })

  expect(item.kind).toBe('comment')
  expect(item.author).toBe('norvig')
  expect(item.citationUrl).toBe(url)
  expect(item.markdown).toContain('with your compliments.')
  expect(item.comments).toHaveLength(1)
}, 30_000)
