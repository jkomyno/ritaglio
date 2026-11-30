import { describe, expect, test } from 'bun:test'
import { discover, linkProvider, type DiscoveryProvider } from 'ritaglio/discovery'

const a = 'https://example.com/a'
const b = 'https://example.com/b'
const c = 'https://example.com/c'
const d = 'https://example.com/d'
const p = 'https://example.com/p'

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function graphProvider(
  graph: Record<string, readonly string[]>,
  delays: Record<string, number> = {},
  calls: string[] = [],
): DiscoveryProvider {
  return {
    name: 'graph',
    async expand(candidate) {
      calls.push(candidate.url)
      await sleep(delays[candidate.url] ?? 0)

      return {
        matches: (graph[candidate.url] ?? []).map((url) => ({
          candidate: { url },
          relation: 'link',
          evidence: candidate.url,
        })),
      }
    },
  }
}

function link(from: string, to: string) {
  return { candidate: { url: to }, relation: 'link', evidence: from }
}

function page(matches: ReturnType<typeof link>[], truncated = false) {
  return Promise.resolve({ matches, truncated })
}

async function failure(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => undefined,
    (error: unknown) => error,
  )
}

function relevant<T extends { relation: string }>(edges: readonly T[]): T[] {
  return edges.filter((edge) => edge.relation !== 'seed')
}

describe('discover', () => {
  test('walks stable breadth-first layers and reconciles a cycle', async () => {
    const calls: string[] = []
    const provider = graphProvider(
      { [a]: [b, c], [b]: [d], [c]: [d], [d]: [a] },
      { [a]: 20, [b]: 10, [c]: 0, [d]: 0 },
      calls,
    )
    const result = await discover({ seeds: [a], providers: [provider], maxDepth: 3 })

    expect(calls).toEqual([a, b, c, d])
    expect(result.nodes.map((node) => node.url)).toEqual([a, b, c, d])
    expect(result.nodes.map((node) => node.depth)).toEqual([0, 1, 1, 2])
    expect(relevant(result.edges).map((edge) => [edge.parent, edge.target, edge.evidence])).toEqual([
      ['article:' + a, 'article:' + b, a],
      ['article:' + a, 'article:' + c, a],
      ['article:' + b, 'article:' + d, b],
      ['article:' + c, 'article:' + d, c],
      ['article:' + d, 'article:' + a, d],
    ])
    expect(result.edges.filter((edge) => edge.relation === 'seed')).toEqual([
      { relation: 'seed', depth: 0, target: 'article:' + a },
    ])
    expect(result.requests).toBe(0)
    expect(result.truncated).toEqual([])
  })

  test('applies keep and expand before any network work', async () => {
    const calls: string[] = []
    const provider = graphProvider({ [a]: [b] }, {}, calls)
    const pruned = await discover({
      seeds: [a],
      providers: [provider],
      maxDepth: 2,
      decide: () => ({ keep: true, expand: false }),
    })

    expect(calls).toEqual([])
    expect(pruned.nodes.map((node) => node.url)).toEqual([a])
    expect(relevant(pruned.edges)).toEqual([])
    expect(pruned.requests).toBe(0)

    const skipped = await discover({
      seeds: [a],
      providers: [provider],
      maxDepth: 2,
      decide: (candidate) => ({ keep: candidate.url === a, expand: candidate.url === a }),
    })

    expect(calls).toEqual([a])
    expect(skipped.nodes.map((node) => node.url)).toEqual([a])
    expect(relevant(skipped.edges)).toEqual([])

    const bridge = await discover({
      seeds: [a],
      providers: [provider],
      maxDepth: 2,
      decide: (candidate) => ({ keep: candidate.url === b, expand: true }),
    })

    expect(bridge.nodes.map((node) => [node.url, node.kept, node.depth])).toEqual([
      [a, false, 0],
      [b, true, 1],
    ])
    expect(relevant(bridge.edges).map((edge) => [edge.parent, edge.target])).toEqual([['article:' + a, 'article:' + b]])
  })

  test('reports a failed search and still traverses the seeds', async () => {
    const flaky: DiscoveryProvider = {
      name: 'flaky',
      async search() {
        throw new Error('query service offline')
      },
    }
    const result = await discover({
      seeds: [{ url: a, title: 'A paper' }],
      providers: [flaky, graphProvider({ [a]: [b] })],
      maxDepth: 1,
    })

    expect(result.issues).toEqual([{ provider: 'flaky', parent: undefined, message: 'query service offline' }])
    expect(result.nodes.map((node) => [node.url, node.title])).toEqual([
      [a, 'A paper'],
      [b, undefined],
    ])
    expect(result.requests).toBe(0)
  })

  test('keeps search provenance at depth zero even when maxDepth is zero', async () => {
    const provider: DiscoveryProvider = {
      name: 'search',
      search: () => page([{ candidate: { url: b }, relation: 'search', evidence: '"exact query"' }]),
    }
    const result = await discover({ seeds: [a], providers: [provider], maxDepth: 0 })

    expect(result.nodes.map((node) => [node.url, node.depth])).toEqual([
      [a, 0],
      [b, 0],
    ])
    expect(relevant(result.edges)).toEqual([
      {
        provider: 'search',
        relation: 'search',
        evidence: '"exact query"',
        depth: 0,
        target: 'article:' + b,
      },
    ])
    expect(result.requests).toBe(0)
  })

  test('keeps a pinned arXiv seed and every spelling alias', async () => {
    const pinned = 'https://arxiv.org/abs/2506.11992v2'
    const pdf = 'https://arxiv.org/pdf/2506.11992'
    const calls: string[] = []
    const provider: DiscoveryProvider = {
      name: 'papers',
      search: () => page([{ candidate: { url: pdf }, relation: 'search', evidence: 'bounds' }]),
      async expand(candidate) {
        calls.push(candidate.url)
        return { matches: [] }
      },
    }
    const result = await discover({ seeds: [pinned], providers: [provider], maxDepth: 1 })

    expect(calls).toEqual([pinned])
    expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0]).toMatchObject({
      id: 'arxiv:2506.11992',
      url: pinned,
      depth: 0,
      kept: true,
    })
    expect(result.nodes[0]?.aliases).toContain(pdf)
    expect(result.nodes[0]?.aliases).toContain('https://arxiv.org/abs/2506.11992')
  })

  test('keeps a selected GitHub comment distinct from its issue', async () => {
    const issue = 'https://github.com/o/r/issues/1'
    const comment = issue + '#issuecomment-2'
    const result = await discover({ seeds: [comment, issue], providers: [] })

    expect(result.nodes.map((node) => node.id)).toEqual(['github:o/r/issues/1#issuecomment-2', 'github:o/r/issues/1'])
    expect(result.nodes.map((node) => node.url)).toEqual([comment, issue])
  })

  test('enforces the node, edge, request, and page budgets', async () => {
    const nodes = await discover({
      seeds: [a],
      providers: [{ name: 'p', search: () => page([link(a, b), link(a, c)]) }],
      maxNodes: 1,
    })

    expect(nodes.nodes.map((node) => node.url)).toEqual([a])
    expect(nodes.truncated).toEqual(['nodes'])

    const offline = await discover({
      seeds: [a],
      providers: [{ name: 'p', search: () => page([link(a, b)]) }],
      maxDepth: 1,
      maxRequests: 0,
    })

    expect(offline.nodes.map((node) => node.url)).toEqual([a, b])
    expect(offline.requests).toBe(0)
    expect(offline.truncated).toEqual([])

    const blocked = await discover({
      seeds: [a],
      providers: [
        {
          name: 'p',
          async expand(_candidate, context) {
            await context.fetch('https://example.com/blocked')
            return { matches: [] }
          },
        },
      ],
      maxDepth: 1,
      maxRequests: 0,
    })

    expect(blocked.nodes.map((node) => node.url)).toEqual([a])
    expect(blocked.requests).toBe(0)
    expect(blocked.truncated).toContain('requests')
    expect(blocked.issues).toHaveLength(1)

    const edges = await discover({
      seeds: [a],
      providers: [graphProvider({ [a]: [b, c] })],
      maxDepth: 1,
      maxEdges: 2,
    })

    expect(edges.nodes).toHaveLength(3)
    expect(edges.edges).toHaveLength(2)
    expect(edges.truncated).toContain('edges')

    const perPage = await discover({
      seeds: [a],
      providers: [graphProvider({ [a]: [b, c] })],
      maxDepth: 1,
      perExpansion: 1,
    })

    expect(perPage.nodes.map((node) => node.url)).toEqual([a, b])
    expect(perPage.truncated).toContain('graph:page')

    const pages = await discover({
      seeds: [a],
      providers: [{ name: 'p', search: () => page([], true) }],
    })

    expect(pages.truncated).toContain('p:page')
  })

  test('admits results in provider order under maxNodes, not completion order', async () => {
    const slow: DiscoveryProvider = {
      name: 'slow',
      async search() {
        await sleep(30)
        return { matches: [{ candidate: { url: b }, relation: 'search', evidence: 'slow' }] }
      },
    }
    const fast: DiscoveryProvider = {
      name: 'fast',
      search: () => page([{ candidate: { url: c }, relation: 'search', evidence: 'fast' }]),
    }
    const result = await discover({ providers: [slow, fast], maxNodes: 1 })

    expect(result.nodes.map((node) => node.url)).toEqual([b])
    expect(result.truncated).toContain('nodes')
  })

  test('bounds concurrent fetches at concurrency one', async () => {
    let active = 0
    let peak = 0
    const fetch = async () => {
      active++
      peak = Math.max(peak, active)
      await sleep(10)
      active--
      return new Response('{}', { headers: { 'content-type': 'application/json' } })
    }
    const provider: DiscoveryProvider = {
      name: 'fan-out',
      async search(context) {
        await Promise.all([1, 2, 3].map((index) => context.fetch('https://example.com/' + index)))
        return { matches: [] }
      },
    }
    const result = await discover({ providers: [provider], concurrency: 1, fetch, maxDepth: 0 })

    expect(peak).toBe(1)
    expect(result.requests).toBe(3)
  })

  test('marks the request budget as truncated when fan-out waiters are denied', async () => {
    let calls = 0

    const fetch = async () => {
      calls++
      await sleep(2)
      return new Response('{}')
    }
    const provider: DiscoveryProvider = {
      name: 'fan-out',
      async search(context) {
        await Promise.allSettled([1, 2, 3, 4, 5, 6].map((index) => context.fetch('https://example.com/' + index)))
        return { matches: [] }
      },
    }
    const result = await discover({ providers: [provider], concurrency: 1, maxRequests: 3, fetch })

    expect(calls).toBe(3)
    expect(result.requests).toBe(3)
    expect(result.truncated).toEqual(['requests'])
  })

  test('cancels an unread body when a fetch resolves after caller cancellation', async () => {
    let cancelled = false
    const controller = new AbortController()
    const fetch = async () => {
      await sleep(20)
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled = true
          },
        }),
      )
    }
    const provider: DiscoveryProvider = {
      name: 'slow',
      async search(context) {
        await context.fetch('https://example.com/slow')
        return { matches: [] }
      },
    }
    const work = discover({ providers: [provider], signal: controller.signal, fetch })

    controller.abort(new Error('stop'))

    expect(await failure(work)).toEqual(new Error('stop'))

    await sleep(40)
    expect(cancelled).toBe(true)
  })

  test('merges two alias keys and remaps both ends of their edges', async () => {
    const arxiv = 'https://arxiv.org/abs/2506.11992'
    const pdf = 'https://arxiv.org/pdf/2506.11992'
    const doi = 'https://doi.org/10.1000/xyz'
    const dx = 'https://dx.doi.org/10.1000/XYZ'
    const provider: DiscoveryProvider = {
      name: 'merge',
      async expand(candidate) {
        if (candidate.url === p) {
          return {
            matches: [
              { candidate: { url: arxiv, aliases: [pdf] }, relation: 'link', evidence: p },
              { candidate: { url: doi, aliases: [dx] }, relation: 'link', evidence: p },
            ],
          }
        }

        if (candidate.url === arxiv) {
          return { matches: [{ candidate: { url: arxiv, aliases: [doi] }, relation: 'link', evidence: arxiv }] }
        }

        if (candidate.url === doi) {
          return { matches: [{ candidate: { url: c }, relation: 'link', evidence: doi }] }
        }

        return { matches: [] }
      },
    }
    const result = await discover({ seeds: [p], providers: [provider], maxDepth: 2 })

    expect(result.nodes.map((node) => node.id)).toEqual(['article:' + p, 'arxiv:2506.11992', 'article:' + c])
    const merged = result.nodes.find((node) => node.id === 'arxiv:2506.11992')

    expect(merged?.aliases).toContain(pdf)
    expect(merged?.aliases).toContain(doi)
    expect(merged?.aliases).toContain(dx)
    const endpoints = relevant(result.edges).map((edge) => [edge.parent, edge.target])

    expect(endpoints).toContainEqual(['article:' + p, 'arxiv:2506.11992'])
    expect(endpoints).toContainEqual(['arxiv:2506.11992', 'article:' + c])
  })

  test('rejects with the caller abort reason and with the deadline reason', async () => {
    const reason = new Error('caller stopped the run')
    const controller = new AbortController()

    controller.abort(reason)

    expect(await failure(discover({ seeds: [a], providers: [], signal: controller.signal }))).toBe(reason)

    const hanging: DiscoveryProvider = { name: 'hanging', search: () => new Promise(() => {}) }

    expect(await failure(discover({ providers: [hanging], timeoutMs: 20 }))).toBeDefined()
  })

  test('validates options before any provider runs', async () => {
    let called = false
    const provider: DiscoveryProvider = {
      name: 'p',
      search: () => {
        called = true
        return page([])
      },
    }

    expect(await failure(discover({ providers: [provider], maxDepth: -1 }))).toBeInstanceOf(Error)
    expect(await failure(discover({ providers: [provider], concurrency: 5 }))).toBeInstanceOf(Error)
    expect(await failure(discover({ providers: [provider], maxRequests: 1.5 }))).toBeInstanceOf(Error)
    expect(await failure(discover({ providers: [provider], seeds: ['ftp://example.com/a'] }))).toBeInstanceOf(Error)
    expect(called).toBe(false)
  })
})

describe('linkProvider', () => {
  const demo = 'https://example.com/posts/demo'
  const markup =
    '<html><head><title>Demo</title></head><body><article><h1>Demo</h1><p>Read <a href="https://example.com/guide">the guide</a> and <a href="/other">other notes</a>.</p></article></body></html>'

  function articleFetch(calls: string[]) {
    return async (input: string) => {
      calls.push(input)

      return new Response(markup, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
  }

  test('turns extraction hyperlinks into bounded link matches', async () => {
    const calls: string[] = []
    const result = await discover({
      seeds: [demo],
      providers: [linkProvider({ article: { feed: 'off' } })],
      maxDepth: 1,
      fetch: articleFetch(calls),
    })

    expect(calls).toEqual([demo])
    expect(result.nodes.map((node) => [node.url, node.depth, node.kept])).toEqual([
      [demo, 0, true],
      ['https://example.com/guide', 1, true],
      ['https://example.com/other', 1, true],
    ])
    expect(relevant(result.edges)).toEqual([
      {
        parent: 'article:' + demo,
        provider: 'ritaglio',
        relation: 'link',
        evidence: demo,
        depth: 1,
        target: 'article:https://example.com/guide',
      },
      {
        parent: 'article:' + demo,
        provider: 'ritaglio',
        relation: 'link',
        evidence: demo,
        depth: 1,
        target: 'article:https://example.com/other',
      },
    ])
    expect(result.requests).toBe(1)
  })

  test('does not fetch a candidate the policy prunes', async () => {
    const calls: string[] = []
    const result = await discover({
      seeds: [demo],
      providers: [linkProvider({ article: { feed: 'off' } })],
      maxDepth: 1,
      fetch: articleFetch(calls),
      decide: () => ({ keep: true, expand: false }),
    })

    expect(calls).toEqual([])
    expect(result.nodes.map((node) => node.url)).toEqual([demo])
    expect(result.requests).toBe(0)
  })

  test('filters in-page anchors before applying the link budget', async () => {
    const anchors =
      '<html><head><title>Demo</title></head><body><article><h1>Demo</h1><p><a href="#top">Top</a> and <a href="#install">Install</a>, then <a href="https://example.com/guide">the guide</a>.</p></article></body></html>'
    const result = await discover({
      seeds: [demo],
      providers: [linkProvider({ article: { feed: 'off' } })],
      maxDepth: 1,
      perExpansion: 1,
      fetch: async () => new Response(anchors, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    })

    expect(result.nodes.map((node) => node.url)).toEqual([demo, 'https://example.com/guide'])
    expect(result.truncated).toEqual([])
  })

  test('keeps a GitHub repository as the source URL and its README as link evidence', async () => {
    const repository = 'https://github.com/o/r'
    const sha = 'a'.repeat(40)
    const readme = 'https://github.com/o/r/blob/' + sha + '/README.md'
    const fetch = async (input: string) => {
      const url = new URL(input)

      if (url.pathname === '/repos/o/r') {
        return Response.json({
          private: false,
          fullName: 'o/r',
          defaultBranch: 'main',
          description: null,
          topics: [],
          stargazersCount: 0,
        })
      }

      if (url.pathname === '/repos/o/r/commits/main') {
        return new Response(sha, { headers: { 'content-type': 'text/plain' } })
      }

      if (url.pathname === '/repos/o/r/readme') {
        return new Response(
          '<div id="readme" data-path="README.md"><p><a href="https://example.com/doc">Doc</a></p></div>',
          {
            headers: { 'content-type': 'text/html' },
          },
        )
      }

      return new Response(null, { status: 404 })
    }
    const result = await discover({
      seeds: [repository],
      providers: [linkProvider()],
      maxDepth: 1,
      fetch,
    })

    expect(result.nodes.map((node) => node.url)).toEqual([repository, 'https://example.com/doc'])
    expect(relevant(result.edges)).toEqual([
      {
        parent: 'github:o/r',
        provider: 'ritaglio',
        relation: 'link',
        evidence: readme,
        depth: 1,
        target: 'article:https://example.com/doc',
      },
    ])
    expect(result.requests).toBe(3)
  })

  test('keeps a selected GitHub comment distinct from its unanchored issue', async () => {
    const issue = 'https://github.com/o/r/issues/1'
    const comment = issue + '#issuecomment-2'
    const fetch = async (input: string) => {
      const url = new URL(input)

      if (url.pathname === '/repos/o/r/issues/1') {
        return Response.json({
          state: 'open',
          htmlUrl: issue,
          number: 1,
          title: 'Issue',
          user: { login: 'author' },
          body: 'Issue body.',
        })
      }

      if (url.pathname === '/repos/o/r/issues/comments/2') {
        return Response.json({
          id: 2,
          issueUrl: 'https://api.github.com/repos/o/r/issues/1',
          user: { login: 'commenter' },
          body: 'See [docs](https://example.com/doc).',
        })
      }

      return new Response(null, { status: 404 })
    }
    const result = await discover({
      seeds: [comment],
      providers: [linkProvider()],
      maxDepth: 1,
      fetch,
    })

    expect(result.nodes.map((node) => node.url)).toEqual([comment, 'https://example.com/doc'])
    expect(result.nodes[0]?.aliases ?? []).not.toContain(issue)
    expect(relevant(result.edges)).toEqual([
      {
        parent: 'github:o/r/issues/1#issuecomment-2',
        provider: 'ritaglio',
        relation: 'link',
        evidence: comment,
        depth: 1,
        target: 'article:https://example.com/doc',
      },
    ])
    expect(result.requests).toBe(2)
  })
})
