import { describe, expect, it } from 'bun:test'
import { parseXPostUrl } from 'ritaglio/x'

describe('parseXPostUrl', () => {
  it.each([
    ['https://x.com/i/status/123?ref=home#fragment', undefined],
    ['https://www.x.com/example_user/status/123', 'example_user'],
    ['https://twitter.com/example/status/123', 'example'],
    ['https://www.twitter.com/example/status/123', 'example'],
  ] as const)('normalizes supported status URLs', (url, handle) => {
    const expected = {
      id: '123',
      canonicalUrl: `https://x.com/${handle ?? 'i'}/status/123`,
    }

    if (handle) {
      Object.assign(expected, { handle })
    }

    expect(parseXPostUrl(url)).toEqual(expected)
  })

  it.each([
    ['https://x.com/alexeixbt/article/2083512257808417082', 'alexeixbt'],
    ['https://x.com/alexeixbt/article/2083512257808417082/', 'alexeixbt'],
  ] as const)('normalizes article URLs to the status canonical form', (url, handle) => {
    expect(parseXPostUrl(url)).toEqual({
      id: '2083512257808417082',
      handle,
      canonicalUrl: `https://x.com/${handle}/status/2083512257808417082`,
    })
  })

  it.each([
    'http://x.com/i/status/123',
    'https://x.com.evil.example/i/status/123',
    'https://user:pass@x.com/i/status/123',
    'https://x.com:443/i/status/123',
    'https://x.com/i/status/not-a-number',
    'https://x.com/i/status/123/extra',
    'https://x.com/example/articles/123',
    'https://x.com/a-hyphen/status/123',
  ])('rejects unsupported or ambiguous input', (url) => {
    expect(() => parseXPostUrl(url)).toThrow(expect.objectContaining({ code: 'invalid_url' }))
  })
})
