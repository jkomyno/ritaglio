import { expect, test } from 'bun:test'
import { discover, openAlexProvider } from 'ritaglio/discovery'
import { isRitaglioError } from 'ritaglio/errors'

import type { DiscoveryContext, OpenAlexOptions } from 'ritaglio/discovery'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

const signal = new AbortController().signal
const identifier = 'W7240026611'
const arxivDoi = 'https://doi.org/10.48550/arxiv.2611.34923'
const workUrl = 'https://openalex.org/' + identifier
const arxivUrl = 'https://arxiv.org/abs/2611.34923'

function runContext(fetcher: Fetch, limit = 10): DiscoveryContext {
  return { fetch: fetcher, signal, limit }
}

function search(scope: DiscoveryContext, options: OpenAlexOptions = {}) {
  const provider = openAlexProvider(options)

  if (!provider.search) {
    throw new Error('Expected OpenAlex search')
  }

  return provider.search(scope)
}

function expand(
  candidate: { url: string },
  scope: DiscoveryContext,
  options: OpenAlexOptions = { from: '2026-11-01', to: '2026-11-30', venue: 'S4363606243' },
) {
  const provider = openAlexProvider(options)

  if (!provider.expand) {
    throw new Error('Expected OpenAlex expand')
  }

  return provider.expand(candidate, scope)
}

function work() {
  return {
    id: workUrl,
    doi: arxivDoi,
    display_name: 'Mixture-of-Loops Transformer',
    publication_date: '2026-11-25',
    primary_location: {
      landing_page_url: arxivUrl,
      pdf_url: 'https://arxiv.org/pdf/2611.34923',
      source: { id: 'https://openalex.org/S4306400194', display_name: 'arXiv' },
    },
    locations: [
      {
        landing_page_url: arxivUrl,
        pdf_url: 'https://arxiv.org/pdf/2611.34923',
        source: { id: 'https://openalex.org/S4306400194', display_name: 'arXiv' },
      },
    ],
    abstract_inverted_index: { Looped: [0], transformers: [1, 3], learn: [2] },
  }
}

function works(results: unknown[], count = results.length): Response {
  return Response.json({ meta: { count, per_page: results.length, page: 1 }, results })
}

function paper(id: number, title: string, date = '2026-11-25') {
  return {
    id: 'https://openalex.org/W' + id,
    doi: null,
    display_name: title,
    publication_date: date,
    primary_location: null,
    locations: [],
  }
}

function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  )
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : ''
}

function invalid(options: unknown) {
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Runtime-invalid options are what this test checks.
  return openAlexProvider(options as OpenAlexOptions)
}

test('searches every query independently and prefers the arXiv spelling', async () => {
  const requests: URL[] = []
  const page = await search(
    runContext(async (input, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-key')

      const url = new URL(input)

      requests.push(url)

      if (url.searchParams.get('search') === '"looped transformers"') {
        return works([work()], 124)
      }

      if (url.searchParams.get('search') === 'IPASIR') {
        return works([{ ...work(), id: 'https://openalex.org/W7225240308', doi: null }], 1)
      }

      throw new Error('Unexpected request')
    }, 4),
    {
      query: ['"looped transformers"', 'IPASIR'],
      from: '2026-11-01',
      to: '2026-11-30',
      venue: 'NeurIPS',
      sort: 'newest',
      apiKey: 'fixture-key',
    },
  )

  expect(requests).toHaveLength(2)

  for (const url of requests) {
    expect(url.origin).toBe('https://api.openalex.org')
    expect(url.pathname).toBe('/works')
    expect(url.searchParams.get('per_page')).toBe('2')
    expect(url.searchParams.get('sort')).toBe('publication_date:desc')
    expect(url.searchParams.get('filter')).toContain('from_publication_date:2026-11-01')
    expect(url.searchParams.get('filter')).toContain('to_publication_date:2026-11-30')
    expect(url.searchParams.get('filter')).toContain('locations.source.id:S4363606243')
    expect(url.searchParams.has('api_key')).toBe(false)
    expect(url.href).not.toContain('fixture-key')
  }

  expect(page.truncated).toBe(true)
  expect(page.matches).toHaveLength(2)
  expect(page.matches[0]).toEqual({
    candidate: {
      url: arxivUrl,
      aliases: [workUrl, arxivDoi, 'https://arxiv.org/pdf/2611.34923'],
      title: 'Mixture-of-Loops Transformer',
      publishedAt: '2026-11-25',
      venue: { id: 'S4306400194', name: 'arXiv' },
      abstract: 'Looped transformers learn transformers',
    },
    relation: 'search',
    evidence: '"looped transformers"',
  })
  expect(page.matches[1].relation).toBe('search')
  expect(page.matches[1].evidence).toBe('IPASIR')
  expect(page.matches[1].candidate.url).toBe(arxivUrl)
})

test('balances each topical query with newest first and deduplicates within its pair', async () => {
  const requests: URL[] = []
  const page = await search(
    runContext(async (input) => {
      const url = new URL(input)
      const term = url.searchParams.get('search')
      const newest = url.searchParams.get('sort') === 'publication_date:desc'

      requests.push(url)

      if (term === 'one') {
        return newest
          ? works([paper(1, 'one newest'), paper(2, 'one second')])
          : works([paper(1, 'one default'), paper(3, 'one third')])
      }

      if (term === 'two') {
        return newest ? works([paper(1, 'two newest')]) : works([paper(1, 'two default')])
      }

      throw new Error('Unexpected request')
    }, 8),
    { query: ['one', 'two'], sort: 'balanced' },
  )

  expect(
    requests.map((url) => [
      url.searchParams.get('search'),
      url.searchParams.get('sort'),
      url.searchParams.get('per_page'),
    ]),
  ).toEqual([
    ['one', 'publication_date:desc', '2'],
    ['one', null, '2'],
    ['two', 'publication_date:desc', '2'],
    ['two', null, '2'],
  ])
  expect(page.matches.map((match) => [match.evidence, match.candidate.title])).toEqual([
    ['one', 'one newest'],
    ['one', 'one second'],
    ['one', 'one third'],
    ['two', 'two newest'],
  ])
  expect(page.truncated).toBeUndefined()
})

test('reserves the odd balanced slot for newest and makes one newest call for one slot', async () => {
  const odd: URL[] = []

  await search(
    runContext(async (input) => {
      odd.push(new URL(input))
      return works([])
    }, 3),
    { query: ['one'], sort: 'balanced' },
  )

  expect(odd.map((url) => [url.searchParams.get('sort'), url.searchParams.get('per_page')])).toEqual([
    ['publication_date:desc', '2'],
    [null, '1'],
  ])

  const single: URL[] = []

  await search(
    runContext(async (input) => {
      single.push(new URL(input))
      return works([])
    }, 1),
    { query: ['one'], sort: 'balanced' },
  )

  expect(single.map((url) => [url.searchParams.get('sort'), url.searchParams.get('per_page')])).toEqual([
    ['publication_date:desc', '1'],
  ])
})

test('keeps a balanced list when its default pass fails', async () => {
  const page = await search(
    runContext(async (input) => {
      const url = new URL(input)
      const newest = url.searchParams.get('sort') === 'publication_date:desc'

      if (url.searchParams.get('search') === 'one') {
        return newest ? works([paper(1, 'one newest')]) : new Response('default failed', { status: 500 })
      }

      return newest ? works([paper(2, 'two newest')]) : works([paper(2, 'two default')])
    }, 4),
    { query: ['one', 'two'], sort: 'balanced' },
  )

  expect(page.matches.map((match) => [match.evidence, match.candidate.title])).toEqual([
    ['one', 'one newest'],
    ['two', 'two newest'],
  ])
  expect(page.truncated).toBe(true)
})

test('orders incoming citations newest first', async () => {
  const sorts: (string | null)[] = []

  await expand(
    { url: arxivUrl },
    runContext(async (input) => {
      const url = new URL(input)

      if (url.pathname.startsWith('/works/doi:')) {
        return Response.json(work())
      }

      if (url.pathname === '/works') {
        sorts.push(url.searchParams.get('sort'))
        expect(url.searchParams.get('filter')).toContain('cites:' + identifier)

        return works([])
      }

      throw new Error('Unexpected request')
    }, 2),
    { sort: 'newest', directions: ['cited-by'] },
  )

  expect(sorts).toEqual(['publication_date:desc'])
})

test('balances incoming citations and keeps the newest pass first', async () => {
  const requests: URL[] = []
  const page = await expand(
    { url: arxivUrl },
    runContext(async (input) => {
      const url = new URL(input)
      const newest = url.searchParams.get('sort') === 'publication_date:desc'

      requests.push(url)

      if (url.pathname.startsWith('/works/doi:')) {
        return Response.json(work())
      }

      if (url.pathname === '/works') {
        return newest
          ? works([paper(1, 'cited newest'), paper(2, 'cited second')])
          : works([paper(1, 'cited default'), paper(3, 'cited third')])
      }

      throw new Error('Unexpected request')
    }, 4),
    { sort: 'balanced', directions: ['cited-by'] },
  )

  expect(
    requests
      .filter((url) => url.pathname === '/works')
      .map((url) => [url.searchParams.get('sort'), url.searchParams.get('per_page')]),
  ).toEqual([
    ['publication_date:desc', '2'],
    [null, '2'],
  ])
  expect(page.matches.map((match) => [match.relation, match.candidate.title])).toEqual([
    ['cited-by', 'cited newest'],
    ['cited-by', 'cited second'],
    ['cited-by', 'cited third'],
  ])
})

test('keeps a balanced list when later requests hit the graph budget', async () => {
  const provider = openAlexProvider({ query: ['one', 'two'], sort: 'balanced' })
  const calls: URL[] = []
  const bounded = await discover({
    providers: [provider],
    maxDepth: 0,
    perExpansion: 4,
    maxRequests: 3,
    fetch: async (input) => {
      const url = new URL(input)

      calls.push(url)

      return works([paper(calls.length, 'call ' + calls.length)])
    },
  })

  expect(
    calls.map((url) => [
      url.searchParams.get('search'),
      url.searchParams.get('sort'),
      url.searchParams.get('per_page'),
    ]),
  ).toEqual([
    ['one', 'publication_date:desc', '1'],
    ['one', null, '1'],
    ['two', 'publication_date:desc', '1'],
  ])
  expect(bounded.requests).toBe(3)
  expect(bounded.nodes.map((node) => node.title)).toEqual(['call 1', 'call 2', 'call 3'])
  expect(bounded.truncated).toContain('requests')
  expect(bounded.truncated).toContain('openalex:page')

  const secondCalls: URL[] = []
  const capped = await discover({
    providers: [provider],
    maxDepth: 0,
    perExpansion: 4,
    maxRequests: 2,
    fetch: async (input) => {
      secondCalls.push(new URL(input))

      return works([paper(secondCalls.length, 'second ' + secondCalls.length)])
    },
  })

  expect(secondCalls).toHaveLength(2)
  expect(capped.requests).toBe(2)
  expect(capped.nodes.map((node) => node.title)).toEqual(['second 1', 'second 2'])
  expect(capped.issues).toEqual([])
  expect(capped.truncated).toContain('requests')
  expect(capped.truncated).toContain('openalex:page')
})

test('walks both citation directions with their own filters and budget shares', async () => {
  const requests: URL[] = []
  const page = await expand(
    { url: 'https://arxiv.org/abs/2611.34923' },
    runContext(async (input) => {
      const url = new URL(input)

      requests.push(url)

      if (url.pathname === '/works/doi:10.48550/arxiv.2611.34923') {
        return Response.json(work())
      }

      if (url.pathname === '/works/' + identifier + '/references') {
        expect(url.searchParams.get('per_page')).toBe('2')
        expect(url.searchParams.has('filter')).toBe(false)

        return Response.json({
          meta: { count: 5, per_page: 2, page: 1 },
          references: [
            {
              work_id: 'https://openalex.org/W7225240308',
              raw_doi: '10.48550/arxiv.2611.05234',
              raw_reference_string: 'ARLoop: Fully-Open Pre-trained Looped Transformers',
            },
            { raw_reference_string: 'A bibliography line OpenAlex could not match' },
          ],
        })
      }

      if (url.pathname === '/works') {
        const filter = url.searchParams.get('filter') ?? ''

        expect(filter).toContain('cites:' + identifier)
        expect(filter).toContain('from_publication_date:2026-11-01')
        expect(filter).toContain('to_publication_date:2026-11-30')
        expect(filter).toContain('locations.source.id:S4363606243')
        expect(url.searchParams.get('per_page')).toBe('2')

        return works([{ ...work(), id: 'https://openalex.org/W7225246804' }], 3)
      }

      throw new Error('Unexpected request')
    }, 4),
  )

  expect(requests.map((url) => url.pathname)).toEqual([
    '/works/doi:10.48550/arxiv.2611.34923',
    '/works/' + identifier + '/references',
    '/works',
  ])
  expect(page.truncated).toBe(true)
  expect(page.source).toEqual({
    url: arxivUrl,
    aliases: [workUrl, arxivDoi, 'https://arxiv.org/pdf/2611.34923'],
    title: 'Mixture-of-Loops Transformer',
    publishedAt: '2026-11-25',
    venue: { id: 'S4306400194', name: 'arXiv' },
    abstract: 'Looped transformers learn transformers',
  })
  expect(page.matches).toHaveLength(2)
  expect(page.matches[0]).toMatchObject({
    candidate: {
      url: 'https://arxiv.org/abs/2611.05234',
      aliases: ['https://doi.org/10.48550/arxiv.2611.05234', 'https://openalex.org/W7225240308'],
    },
    relation: 'references',
    evidence: 'ARLoop: Fully-Open Pre-trained Looped Transformers',
  })
  expect(page.matches[1].relation).toBe('cited-by')
  expect(page.matches[1].candidate.url).toBe(arxivUrl)
})

test('walks a DOI candidate and preserves the DOI as its identity', async () => {
  const page = await expand(
    { url: arxivDoi },
    runContext(async (input) => {
      const url = new URL(input)

      if (url.pathname === '/works/doi:10.48550/arxiv.2611.34923') {
        return Response.json({ ...work(), locations: [], primary_location: null })
      }

      if (url.pathname.endsWith('/references')) {
        return Response.json({
          meta: { count: 1 },
          references: [{ work_id: 'W7225240308', raw_doi: '10.1145/1234.5678' }],
        })
      }

      return works([], 0)
    }, 2),
  )

  expect(page.source?.url).toBe(arxivUrl)
  expect(page.source?.aliases).toEqual([workUrl, arxivDoi])
  expect(page.matches[0]?.relation).toBe('references')
  expect(page.matches[0]?.candidate).toEqual({
    url: 'https://doi.org/10.1145/1234.5678',
    aliases: ['https://openalex.org/W7225240308'],
  })
})

test('strips the arXiv version for the DOI lookup', async () => {
  const paths: string[] = []
  const page = await expand(
    { url: 'https://arxiv.org/abs/2611.34923v3' },
    runContext(async (input) => {
      const url = new URL(input)

      paths.push(url.pathname)

      if (url.pathname.startsWith('/works/doi:')) {
        return Response.json({ ...work(), locations: [], primary_location: null })
      }

      if (url.pathname.endsWith('/references')) {
        return Response.json({ meta: { count: 0 }, references: [] })
      }

      return works([], 0)
    }),
  )

  expect(paths[0]).toBe('/works/doi:10.48550/arxiv.2611.34923')
  expect(page.source?.url).toBe(arxivUrl)
})

test('reports the matched source from any location when the primary location is a preprint', async () => {
  const page = await search(
    runContext(async () =>
      works([
        {
          ...work(),
          locations: [
            ...work().locations,
            {
              landing_page_url: 'https://proceedings.neurips.cc/paper/1',
              source: { id: 'https://openalex.org/S4363606243', display_name: 'NeurIPS' },
            },
          ],
        },
      ]),
    ),
    { query: ['looped transformers'], venue: 'NIPS' },
  )

  expect(page.matches[0]?.candidate.venue).toEqual({ id: 'S4363606243', name: 'NeurIPS' })
})

test('caps one page at 100 results', async () => {
  const pages: (string | null)[] = []
  const page = await search(
    runContext(async (input) => {
      pages.push(new URL(input).searchParams.get('per_page'))
      return works([])
    }, 250),
    { query: ['looped transformers'] },
  )

  expect(pages).toEqual(['100'])
  expect(page.truncated).toBeUndefined()
})

test('keeps completed query pages when another query fails', async () => {
  const page = await search(
    runContext(async (input) => {
      if (new URL(input).searchParams.get('search') === 'one') {
        throw new Error('first query failed')
      }

      return works([work()])
    }, 4),
    { query: ['one', 'two'] },
  )

  expect(page.matches).toHaveLength(1)
  expect(page.matches[0]?.evidence).toBe('two')
  expect(page.truncated).toBe(true)
})

test('propagates a typed failure when every query fails', async () => {
  const error = await failure(
    search(
      runContext(async () => {
        throw new Error('every query failed')
      }, 4),
      { query: ['one', 'two'] },
    ),
  )

  expect(isRitaglioError(error, 'ritaglio/discovery')).toBe(true)
  expect(isRitaglioError(error) && error.code).toBe('upstreamFailure')
})

test('keeps the completed direction when the other direction fails', async () => {
  const page = await expand(
    { url: arxivUrl },
    runContext(async (input) => {
      const url = new URL(input)

      if (url.pathname.startsWith('/works/doi:')) {
        return Response.json(work())
      }

      if (url.pathname.endsWith('/references')) {
        return new Response('references failed', { status: 500 })
      }

      return works([{ ...work(), id: 'https://openalex.org/W7225246804' }], 1)
    }),
  )

  expect(page.matches).toHaveLength(1)
  expect(page.matches[0]?.relation).toBe('cited-by')
  expect(page.truncated).toBe(true)
})

test('propagates a typed failure when every direction fails', async () => {
  const error = await failure(
    expand(
      { url: arxivUrl },
      runContext(async (input) => {
        const url = new URL(input)

        if (url.pathname.startsWith('/works/doi:')) {
          return Response.json(work())
        }

        return new Response('direction failed', { status: 500 })
      }),
    ),
  )

  expect(isRitaglioError(error, 'ritaglio/discovery')).toBe(true)
  expect(isRitaglioError(error) && error.code).toBe('upstreamFailure')
})

test('makes no request for a candidate that is not a work, DOI, or arXiv paper', async () => {
  const page = await expand(
    { url: 'https://github.com/jkomyno/ritaglio' },
    runContext(async () => {
      throw new Error('Unexpected request')
    }),
  )

  expect(page).toEqual({ matches: [] })
})

test('splits a small limit across queries and reports the queries it skipped', async () => {
  const searches: string[] = []
  const page = await search(
    runContext(async (input) => {
      searches.push(new URL(input).searchParams.get('search') ?? '')
      return works([])
    }, 2),
    { query: ['one', 'two', 'three'] },
  )

  expect(searches).toEqual(['one', 'two'])
  expect(page).toEqual({ matches: [], truncated: true })
})

test('validates options before any request', () => {
  for (const options of [
    { from: '2026-11-31' },
    { from: '2026-2-01' },
    { from: '2026-12-01', to: '2026-11-01' },
    { venue: 'Neural Information Processing Systems' },
    { sort: 'popular' },
    { directions: ['citations'] },
    { query: [''] },
    { query: 'looped transformers' },
    { apiKey: 'two words' },
  ]) {
    let error: unknown

    try {
      invalid(options)
    } catch (thrown) {
      error = thrown
    }

    expect(isRitaglioError(error, 'ritaglio/discovery')).toBe(true)
    expect(isRitaglioError(error) && error.code).toBe('invalidOptions')
  }
})

test('reports an unusable payload as invalidDocument and keeps the API key out of the message', async () => {
  const key = 'secret-fixture-key'
  const malformed = await failure(
    search(
      runContext(async () => new Response('{', { headers: { 'content-type': 'application/json' } })),
      {
        query: ['looped transformers'],
        apiKey: key,
      },
    ),
  )

  expect(isRitaglioError(malformed, 'ritaglio/discovery')).toBe(true)
  expect(isRitaglioError(malformed) && malformed.code).toBe('invalidDocument')
  expect(message(malformed)).not.toContain(key)

  const partial = await failure(
    search(
      runContext(async () => Response.json({ meta: { count: 0 } })),
      { query: ['looped transformers'] },
    ),
  )

  expect(isRitaglioError(partial, 'ritaglio/discovery')).toBe(true)
  expect(isRitaglioError(partial) && partial.code).toBe('invalidDocument')

  const denied = await failure(
    search(
      runContext(async () => new Response('denied', { status: 500 })),
      {
        query: ['looped transformers'],
        apiKey: key,
      },
    ),
  )

  expect(isRitaglioError(denied, 'ritaglio/discovery')).toBe(true)
  expect(isRitaglioError(denied) && denied.code).toBe('upstreamFailure')
  expect(message(denied)).not.toContain(key)
})

test('propagates the caller signal reason without a request', async () => {
  const controller = new AbortController()
  const reason = new Error('caller stopped discovery')

  controller.abort(reason)

  const error = await failure(
    search(
      { fetch: async () => Response.json({ results: [] }), signal: controller.signal, limit: 2 },
      { query: ['x'] },
    ),
  )

  expect(error).toBe(reason)
})

test('rejects a work lookup without an ID', async () => {
  const error = await failure(
    expand(
      { url: arxivUrl },
      runContext(async (input) => {
        if (new URL(input).pathname.startsWith('/works/doi:')) {
          return Response.json({ display_name: 'No identity' })
        }

        return Response.json({ meta: { count: 0 }, results: [] })
      }),
    ),
  )

  expect(isRitaglioError(error, 'ritaglio/discovery')).toBe(true)
  expect(isRitaglioError(error) && error.code).toBe('invalidDocument')
})
