import { describe, expect, test } from 'bun:test'
import { literatureNeighbors, rankLiterature } from 'ritaglio/discovery'
import { isRitaglioError } from 'ritaglio/errors'

import type {
  DiscoveryEdge,
  DiscoveryNode,
  DiscoveryResult,
  LiteratureNeighbor,
  RankedLiterature,
} from 'ritaglio/discovery'

function node(id: string, extra: Partial<DiscoveryNode> = {}): DiscoveryNode {
  return { id, url: id, depth: 0, kept: true, ...extra }
}

function edge(parent: string | undefined, target: string, relation: string, evidence?: string): DiscoveryEdge {
  return {
    ...(parent === undefined ? {} : { parent }),
    relation,
    ...(evidence === undefined ? {} : { evidence }),
    depth: 0,
    target,
  }
}

function graph(nodes: readonly DiscoveryNode[], edges: readonly DiscoveryEdge[]): DiscoveryResult {
  return { nodes, edges, issues: [], truncated: [], requests: 0 }
}

function ids(entries: readonly { readonly node: DiscoveryNode }[]): string[] {
  return entries.map((entry) => entry.node.id)
}

function rankedEntry(entries: readonly RankedLiterature[], id: string): RankedLiterature {
  const found = entries.find((entry) => entry.node.id === id)

  if (found === undefined) {
    throw new Error('Expected ranked entry ' + id)
  }

  return found
}

function neighborOf(neighbors: readonly LiteratureNeighbor[], id: string): LiteratureNeighbor {
  const found = neighbors.find((neighbor) => neighbor.node.id === id)

  if (found === undefined) {
    throw new Error('Expected neighbor ' + id)
  }

  return found
}

function invalid(work: () => unknown): unknown {
  try {
    work()
  } catch (error) {
    return error
  }

  return undefined
}

describe('rankLiterature', () => {
  test('scores a title hit above an abstract hit and matches phrases at token boundaries', () => {
    const g = graph(
      [
        node('seed'),
        node('title', { title: 'Graph Neural Networks for Forecasting' }),
        node('both', { title: 'Graph Neural Networks', abstract: 'Graph neural networks forecast.' }),
        node('abstract', { title: 'Forecasting', abstract: 'We use graph neural networks.' }),
        node('boundary', { title: 'Subgraph Neural Networked Things' }),
      ],
      [edge(undefined, 'seed', 'seed')],
    )
    const ranked = rankLiterature(g, { terms: ['graph neural networks'] })

    expect(ids(ranked)).toEqual(['title', 'both', 'abstract', 'boundary'])
    expect(ranked.map((entry) => entry.score)).toEqual([4, 4, 2, 0])
    expect(rankedEntry(ranked, 'title').matchedTerms).toEqual(['graph neural networks'])
    expect(rankedEntry(ranked, 'both').matchedTerms).toEqual(['graph neural networks'])
    expect(rankedEntry(ranked, 'boundary').matchedTerms).toEqual([])
    expect(rankedEntry(ranked, 'title').citationSeeds).toEqual([])
  })

  test('counts distinct terms independently and follows only citation edges from a seed', () => {
    const g = graph(
      [
        node('a'),
        node('b'),
        node('direct', { title: 'Forecasting direct' }),
        node('far', { title: 'Citations' }),
        node('bridge', { kept: false }),
        node('behindBridge'),
        node('cycleA'),
        node('cycleB'),
        node('searchOnly', { title: 'Forecasting' }),
      ],
      [
        edge(undefined, 'a', 'seed'),
        edge(undefined, 'b', 'seed'),
        edge('a', 'direct', 'references'),
        edge('b', 'direct', 'cited-by'),
        edge('direct', 'far', 'references'),
        edge('a', 'bridge', 'references'),
        edge('bridge', 'behindBridge', 'references'),
        edge('a', 'cycleA', 'references'),
        edge('cycleA', 'cycleB', 'references'),
        edge('cycleB', 'cycleA', 'references'),
        edge(undefined, 'searchOnly', 'search', 'forecasting'),
        edge(undefined, 'searchOnly', 'search', 'citations'),
        edge(undefined, 'searchOnly', 'search', 'forecasting'),
        edge('a', 'searchOnly', 'link'),
        edge(undefined, 'a', 'search', 'graph'),
      ],
    )
    const ranked = rankLiterature(g, { terms: ['forecasting'] })

    expect(ids(ranked)).toEqual(['direct', 'searchOnly', 'cycleA', 'far', 'behindBridge', 'cycleB'])
    expect(rankedEntry(ranked, 'direct').score).toBe(10)
    expect(rankedEntry(ranked, 'direct').citationSeeds).toEqual([
      { id: 'a', depth: 1 },
      { id: 'b', depth: 1 },
    ])
    expect(rankedEntry(ranked, 'searchOnly').score).toBe(6)
    expect(rankedEntry(ranked, 'searchOnly').searchQueries).toEqual(['forecasting', 'citations'])
    expect(rankedEntry(ranked, 'searchOnly').citationSeeds).toEqual([])
    expect(rankedEntry(ranked, 'cycleA').citationSeeds).toEqual([{ id: 'a', depth: 1 }])
    expect(rankedEntry(ranked, 'far').citationSeeds).toEqual([
      { id: 'a', depth: 2 },
      { id: 'b', depth: 2 },
    ])
    expect(rankedEntry(ranked, 'behindBridge').citationSeeds).toEqual([{ id: 'a', depth: 2 }])
    expect(ids(ranked)).not.toContain('bridge')
    expect(ids(ranked)).not.toContain('a')
    expect(ids(ranked)).not.toContain('b')
  })

  test('applies the limit, keeps graph order for ties, and rejects invalid options', () => {
    const g = graph(
      [node('seed'), node('first'), node('second'), node('third', { kept: false }), node('fourth')],
      [edge(undefined, 'seed', 'seed')],
    )

    expect(ids(rankLiterature(g))).toEqual(['first', 'second', 'fourth'])
    expect(ids(rankLiterature(g, { limit: 2 }))).toEqual(['first', 'second'])
    expect(rankLiterature(g, { limit: 0 })).toEqual([])

    for (const options of [{ limit: -1 }, { limit: 1.5 }]) {
      const error = invalid(() => rankLiterature(g, options))

      expect(isRitaglioError(error, 'ritaglio/discovery')).toBe(true)
      expect(isRitaglioError(error) && error.code).toBe('invalidOptions')
    }

    // @ts-expect-error - terms outside a list must still be rejected at runtime.
    const termsError = invalid(() => rankLiterature(g, { terms: 'graph' }))

    expect(isRitaglioError(termsError, 'ritaglio/discovery')).toBe(true)
    expect(isRitaglioError(termsError) && termsError.code).toBe('invalidOptions')
  })
})

describe('literatureNeighbors', () => {
  const focal = node('focal', { aliases: ['https://example.com/focal-alias'] })
  const g = graph(
    [focal, node('refA'), node('citedB'), node('citedC'), node('linked')],
    [
      edge('focal', 'refA', 'references', 'ref-1'),
      edge('focal', 'refA', 'references', 'ref-2'),
      edge('citedB', 'focal', 'references'),
      edge('focal', 'citedC', 'cited-by'),
      edge('focal', 'linked', 'link'),
      edge('focal', 'focal', 'references'),
      edge('ghost', 'focal', 'references'),
      edge(undefined, 'focal', 'seed'),
    ],
  )

  test('groups evidence by related paper and direction, reversing edges whose focal endpoint is the target', () => {
    const neighbors = literatureNeighbors(g, 'focal')

    expect(neighbors.map((neighbor) => [neighbor.node.id, neighbor.relation])).toEqual([
      ['refA', 'references'],
      ['citedB', 'cited-by'],
      ['citedC', 'cited-by'],
    ])
    expect(neighborOf(neighbors, 'refA').edges.map((entry) => entry.evidence)).toEqual(['ref-1', 'ref-2'])
    expect(neighborOf(neighbors, 'citedB').edges).toEqual([edge('citedB', 'focal', 'references')])
    expect(neighborOf(neighbors, 'citedC').edges).toEqual([edge('focal', 'citedC', 'cited-by')])
  })

  test('identifies the focal paper by URL or alias and returns nothing for an unknown identity', () => {
    expect(ids(literatureNeighbors(g, 'focal'))).toEqual(['refA', 'citedB', 'citedC'])
    expect(ids(literatureNeighbors(g, 'https://example.com/focal-alias'))).toEqual(['refA', 'citedB', 'citedC'])
    expect(literatureNeighbors(g, 'missing')).toEqual([])
  })
})
