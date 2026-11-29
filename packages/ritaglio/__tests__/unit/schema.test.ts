import { expect, expectTypeOf, test } from 'bun:test'
import { extract } from 'ritaglio'
import { isRitaglioError } from 'ritaglio/errors'
import { parseExtraction } from 'ritaglio/schema'
import * as z from 'zod/mini'

const url = 'https://example.org/article'
const fetchArticle = async () =>
  new Response('<article><h1>Hello</h1><p>Article body.</p></article>', {
    headers: { 'content-type': 'text/html' },
  })

test('returns the caller schema’s transformed output with its inferred type', async () => {
  const schema = z.pipe(
    z.object({ title: z.string(), canonicalUrl: z.string() }),
    z.transform(async ({ title, canonicalUrl }) => ({
      path: new URL(canonicalUrl).pathname,
      label: title.toUpperCase(),
    })),
  )
  const result = parseExtraction(schema, extract(url, { fetch: fetchArticle }))

  expectTypeOf(result).toEqualTypeOf<Promise<{ path: string; label: string }>>()
  expect(await result).toEqual({ path: '/article', label: 'HELLO' })
})

test('exposes the schema issues with their paths on a typed error', async () => {
  const document = await extract(url, { fetch: fetchArticle })
  const error = await parseExtraction(z.object({ title: z.number() }), document).catch((failure: unknown) => failure)

  expect(isRitaglioError(error, 'ritaglio/schema')).toBe(true)
  expect(error).toMatchObject({ code: 'invalidDocument', issues: [{ path: ['title'] }] })
})
