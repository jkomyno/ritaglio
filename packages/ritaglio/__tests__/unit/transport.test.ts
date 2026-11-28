import { expect, test } from 'bun:test'
import { extractX } from 'ritaglio/x'

const url = 'https://x.com/i/status/1'
const failureCases: [string, () => Response, string][] = [
  ['missing', () => new Response(null, { status: 404 }), 'content_unavailable'],
  ['rate limit', () => new Response(null, { status: 429 }), 'upstream_rate_limited'],
  ['JSON rate limit', () => Response.json({ code: 429 }), 'upstream_rate_limited'],
  ['redirect', () => Response.redirect('https://example.org'), 'upstream_unavailable'],
  ['non-JSON', () => new Response('<html>login</html>'), 'upstream_unavailable'],
  [
    'invalid JSON',
    () => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    'upstream_unavailable',
  ],
  [
    'different focal ID',
    () => Response.json({ code: 200, status: { id: '2', text: 'other' } }),
    'upstream_unavailable',
  ],
  ['empty post', () => Response.json({ code: 200, status: { id: '1', text: '' } }), 'unsupported_content'],
  [
    'large streamed body',
    () => new Response(new Uint8Array(2 * 1024 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } }),
    'upstream_unavailable',
  ],
]
test.each(failureCases)('%s has a stable error code', async (_name, response, code) => {
  expect(await extractX(url, { fetch: async () => response() }).catch((error: unknown) => error)).toMatchObject({
    code,
  })
})
test('a pre-aborted signal prevents a request', async () => {
  let requested = false
  const reason = new Error('cancelled')

  expect(
    await extractX(url, {
      signal: AbortSignal.abort(reason),
      fetch: async () => {
        requested = true
        return Response.json({})
      },
    }).catch((error: unknown) => error),
  ).toBe(reason)
  expect(requested).toBe(false)
})
